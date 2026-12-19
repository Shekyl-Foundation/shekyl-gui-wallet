// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
// BSD-3-Clause

//! Proofs in files.
//!
//! A proof is never shown and never crosses to the page: a reserve proof
//! runs to a million characters, and either kind is a disclosure. Proving
//! saves one to a file the person names; checking reads one they pick.
//!
//! The dialog is opened here, not by the page. The path a command reads or
//! writes is the one the dialog returned, so no page can name another.
//!
//! A saved file is new and this account's alone
//! ([`write_private`]), and nothing opens it. An opened file is untrusted:
//! its size is bounded before a byte is read, and its text goes through
//! core's one proof reader ([`ProofText`]), which keeps no more than the
//! largest proof of the kind.

use std::fs::File;
use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};

use shekyl_engine_core::engine::proofs::{ProofKind, ProofText, ProofsError};
use shekyl_os_account::private_file::{write_private, PrivateFileError};
use shekyl_wallet_contract::error::WalletRpcErrorCode;
use tauri::WebviewWindow;
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;

use crate::contract_error::ContractError;

/// A proof file may hold this many times its proof's characters. The rest
/// is whitespace: a final newline, or the line breaks of a proof wrapped by
/// a mail client or an editor, which the reader drops.
const FILE_PER_PROOF: usize = 2;

/// One read of a proof file.
const CHUNK_BYTES: usize = 64 * 1024;

fn noun(kind: ProofKind) -> &'static str {
    match kind {
        ProofKind::Tx => "payment proof",
        ProofKind::Reserve => "reserve proof",
    }
}

fn file_name(kind: ProofKind) -> &'static str {
    match kind {
        ProofKind::Tx => "shekyl-payment-proof.txt",
        ProofKind::Reserve => "shekyl-reserve-proof.txt",
    }
}

/// The largest file read for a proof of `kind`.
fn max_file_bytes(kind: ProofKind) -> u64 {
    u64::try_from(
        kind.armor()
            .max_armored_len()
            .saturating_mul(FILE_PER_PROOF),
    )
    .unwrap_or(u64::MAX)
}

/// Ask for a file name and save `proof` there. `None` when the person
/// closed the dialog, and nothing was written.
pub(crate) async fn save(
    window: &WebviewWindow,
    kind: ProofKind,
    proof: String,
) -> Result<Option<PathBuf>, ContractError> {
    save_where(proof, |taken| ask_save(window, kind, taken)).await
}

/// Ask for a file and read the proof of `kind` in it. `None` when the
/// person closed the dialog.
pub(crate) async fn open(
    window: &WebviewWindow,
    kind: ProofKind,
) -> Result<Option<String>, ContractError> {
    let Some(path) = ask_open(window, kind).await else {
        return Ok(None);
    };
    blocking(move || read(&path, kind)).await.map(Some)
}

async fn ask_save(window: &WebviewWindow, kind: ProofKind, taken: bool) -> Option<PathBuf> {
    let title = if taken {
        "That file already exists and is not replaced. Choose a new name".to_owned()
    } else {
        format!("Save the {}", noun(kind))
    };
    let dialog = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .set_file_name(file_name(kind))
        .add_filter("Text", &["txt"]);
    answered(|answer| dialog.save_file(answer)).await
}

async fn ask_open(window: &WebviewWindow, kind: ProofKind) -> Option<PathBuf> {
    let dialog = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(format!("Open a {}", noun(kind)));
    answered(|answer| dialog.pick_file(answer)).await
}

type Answer = Box<dyn FnOnce(Option<FilePath>) + Send>;

/// Show a dialog and wait for its answer without blocking a runtime thread.
async fn answered(show: impl FnOnce(Answer)) -> Option<PathBuf> {
    let (sender, answer) = oneshot::channel();
    show(Box::new(move |picked| {
        // Nobody waits when the command was dropped with the dialog open.
        drop(sender.send(picked));
    }));
    answer.await.ok().flatten()?.into_path().ok()
}

/// Save `proof` at the first path `ask` gives that names no file yet.
/// `ask` is told whether the path before was taken.
async fn save_where<F, Asked>(proof: String, mut ask: F) -> Result<Option<PathBuf>, ContractError>
where
    F: FnMut(bool) -> Asked,
    Asked: Future<Output = Option<PathBuf>>,
{
    let text = std::sync::Arc::new(format!("{proof}\n"));
    let mut taken = false;
    while let Some(path) = ask(taken).await {
        let (target, text) = (path.clone(), text.clone());
        if blocking(move || write(&target, text.as_bytes())).await? {
            return Ok(Some(path));
        }
        taken = true;
    }
    Ok(None)
}

/// Write a new file only this account can read. `false` when something is
/// already at `path`, which is left as it was.
fn write(path: &Path, text: &[u8]) -> Result<bool, ContractError> {
    if path.symlink_metadata().is_ok() {
        return Ok(false);
    }
    match write_private(path, text) {
        Ok(()) => Ok(true),
        // Someone else's file, made since the look above.
        Err(PrivateFileError::Io(_, e)) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            Ok(false)
        }
        // Whether a file there now is this save's is not known, so nobody
        // is told to delete it.
        Err(e) => {
            let left = if path.symlink_metadata().is_ok() {
                " A file has that name now and may be incomplete."
            } else {
                ""
            };
            Err(ContractError::said(
                WalletRpcErrorCode::InternalError,
                format!("The proof could not be saved: {e}.{left}"),
            ))
        }
    }
}

fn refused(why: String) -> ContractError {
    ContractError::said(WalletRpcErrorCode::InvalidParams, why)
}

fn unreadable(e: &std::io::Error) -> ContractError {
    refused(format!("The file could not be read: {e}."))
}

fn too_large(kind: ProofKind) -> ContractError {
    refused(format!("That file is too large to be a {}.", noun(kind)))
}

/// The proof of `kind` in the file at `path`, in its canonical form. What
/// is judged is the open file, not its name: a name can be given to another
/// file between a look and the open.
fn read(path: &Path, kind: ProofKind) -> Result<String, ContractError> {
    let not_a_file = || refused("That is not a file.".to_owned());
    let file = open_at_once(path).map_err(|e| {
        // Windows refuses to open a folder; Unix opens it.
        if path.is_dir() {
            not_a_file()
        } else {
            unreadable(&e)
        }
    })?;
    let found = file.metadata().map_err(|e| unreadable(&e))?;
    if !found.is_file() {
        return Err(not_a_file());
    }
    if found.len() > max_file_bytes(kind) {
        return Err(too_large(kind));
    }
    read_text(file, kind)
}

/// Open for reading without waiting: a pipe nobody writes to would hold a
/// plain open for good.
fn open_at_once(path: &Path) -> std::io::Result<File> {
    let mut options = File::options();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NONBLOCK);
    options.open(path)
}

/// The proof of `kind` in `source`, read to its end. The size bound holds
/// here again, because a file can grow after its size was read: one byte
/// past the bound is refused, never left out.
fn read_text(source: impl Read, kind: ProofKind) -> Result<String, ContractError> {
    let limit = max_file_bytes(kind);
    let mut source = source.take(limit.saturating_add(1));
    let mut text = ProofText::new(kind);
    let mut chunk = vec![0u8; CHUNK_BYTES];
    loop {
        match source.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => text.push(&chunk[..n]).map_err(unreadable_proof)?,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(unreadable(&e)),
        }
    }
    if source.limit() == 0 {
        return Err(too_large(kind));
    }
    text.finish().map_err(unreadable_proof)
}

/// The reader's refusal, in its own words. They name the two kinds and
/// their prefixes and never quote the file. The contract's sentence for a
/// malformed proof says none of that.
fn unreadable_proof(e: ProofsError) -> ContractError {
    match e {
        ProofsError::Malformed(why) => ContractError::said(
            WalletRpcErrorCode::ProofMalformed,
            format!("That file cannot be checked: {why}"),
        ),
        other => ContractError::from_engine(other),
    }
}

/// Run file work off the runtime's threads.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ContractError> + Send + 'static,
) -> Result<T, ContractError> {
    tokio::task::spawn_blocking(work).await.unwrap_or_else(|e| {
        Err(ContractError::said(
            WalletRpcErrorCode::InternalError,
            format!("The file work did not finish: {e}."),
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const KINDS: [ProofKind; 2] = [ProofKind::Tx, ProofKind::Reserve];

    /// A directory of this test's own, removed when this is dropped: bind it,
    /// or it is gone before its path is used.
    struct TestDir(PathBuf);

    impl std::ops::Deref for TestDir {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn fresh_dir(label: &str) -> TestDir {
        let dir = std::env::temp_dir().join(format!("shekyl_proof_{label}_{}", std::process::id()));
        drop(std::fs::remove_dir_all(&dir));
        std::fs::create_dir_all(&dir).unwrap();
        TestDir(dir)
    }

    /// A proof string of `kind`, `chars` long. Its checksum is not a real
    /// one: the reader leaves that to the check.
    fn proof(kind: ProofKind, chars: usize) -> String {
        let prefix = kind.armor().prefix();
        format!("{prefix}{}", "A".repeat(chars - prefix.len()))
    }

    fn file(dir: &Path, text: &str) -> PathBuf {
        let path = dir.join("proof.txt");
        std::fs::write(&path, text).unwrap();
        path
    }

    /// What is saved is what is read back, for the largest proof of each
    /// kind. Red edit: a file bound of the proof's own length refuses the
    /// saved file's final newline.
    #[tokio::test]
    async fn the_largest_proof_of_each_kind_is_saved_and_read_back() {
        let dir = fresh_dir("largest");
        for kind in KINDS {
            let largest = proof(kind, kind.armor().max_armored_len());
            let path = dir.join(file_name(kind));
            let saved = save_where(largest.clone(), |_| {
                let path = path.clone();
                async move { Some(path) }
            })
            .await
            .expect("saved");
            assert_eq!(saved.as_deref(), Some(path.as_path()));
            assert_eq!(read(&path, kind).expect("read back"), largest);
        }
    }

    /// An existing file is never replaced: the person is asked again, told
    /// why, and the file keeps its bytes.
    #[tokio::test]
    async fn an_existing_file_is_kept_and_another_name_is_asked_for() {
        let dir = fresh_dir("taken");
        let old = file(&dir, "mine");
        let new = dir.join("new.txt");
        let mut asked = Vec::new();
        let saved = save_where("a proof".to_owned(), |taken| {
            asked.push(taken);
            let path = if taken { new.clone() } else { old.clone() };
            async move { Some(path) }
        })
        .await
        .expect("saved");
        assert_eq!(saved, Some(new.clone()));
        assert_eq!(asked, [false, true]);
        assert_eq!(std::fs::read_to_string(&old).unwrap(), "mine");
        assert_eq!(std::fs::read_to_string(&new).unwrap(), "a proof\n");
    }

    /// Closing the dialog saves nothing and is not a fault.
    #[tokio::test]
    async fn a_closed_dialog_saves_nothing() {
        let saved = save_where("a proof".to_owned(), |_| async { None }).await;
        assert_eq!(saved.expect("not a fault"), None);
    }

    /// A folder that cannot be written is said, and no file is claimed.
    #[tokio::test]
    async fn a_save_that_fails_says_so() {
        let dir = fresh_dir("missing");
        let path = dir.join("no-such-folder").join("p.txt");
        let refused = save_where("a proof".to_owned(), |_| {
            let path = path.clone();
            async move { Some(path) }
        })
        .await
        .expect_err("no folder");
        assert!(
            refused.message.starts_with("The proof could not be saved"),
            "{}",
            refused.message
        );
        assert!(
            !refused.message.contains("incomplete"),
            "{}",
            refused.message
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_saved_proof_is_this_accounts_alone() {
        use std::os::unix::fs::PermissionsExt;
        let dir = fresh_dir("mode");
        let path = dir.join("p.txt");
        assert!(write(&path, b"a proof").expect("written"));
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    /// On Windows the same is core's check of the file's descriptor.
    #[cfg(windows)]
    #[test]
    fn a_saved_proof_is_this_accounts_alone() {
        let dir = fresh_dir("mode");
        let path = dir.join("p.txt");
        assert!(write(&path, b"a proof").expect("written"));
        shekyl_os_account::private_file::check_private(&path).expect("this account's alone");
    }

    /// A proof wrapped on its way here reads as the one string.
    #[test]
    fn a_wrapped_proof_reads_unwrapped() {
        let dir = fresh_dir("wrapped");
        for kind in KINDS {
            let whole = proof(kind, kind.armor().max_armored_len());
            let wrapped: String = whole
                .as_bytes()
                .chunks(64)
                .map(|line| format!("{}\r\n", std::str::from_utf8(line).unwrap()))
                .collect();
            assert_eq!(read(&file(&dir, &wrapped), kind).expect("read"), whole);
        }
    }

    /// One character over the largest proof is refused by core's reader.
    #[test]
    fn a_proof_over_the_largest_is_refused() {
        let dir = fresh_dir("over");
        for kind in KINDS {
            let over = proof(kind, kind.armor().max_armored_len() + 1);
            let refused = read(&file(&dir, &over), kind).expect_err("over");
            assert_eq!(refused.code, "PROOF_MALFORMED");
            assert!(
                refused.message.contains("longer than"),
                "{}",
                refused.message
            );
        }
    }

    /// The size is judged before a byte is read. The file is sparse, so a
    /// read of it would meet zeros and be refused for its prefix instead.
    #[test]
    fn a_file_past_the_bound_is_refused_unread() {
        let dir = fresh_dir("huge");
        for kind in KINDS {
            let path = file(&dir, "");
            let huge = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
            huge.set_len(max_file_bytes(kind) + 1).unwrap();
            let refused = read(&path, kind).expect_err("huge");
            assert_eq!(
                refused.message,
                format!("That file is too large to be a {}.", noun(kind))
            );
        }
    }

    /// A file that grew past the bound after its size was read is refused,
    /// and one exactly at it is read. Red edit: stop at the bound, and the
    /// proof is accepted with the rest unseen.
    #[test]
    fn a_file_that_grows_past_the_bound_is_refused() {
        for kind in KINDS {
            let whole = proof(kind, kind.armor().max_armored_len());
            let mut text = whole.clone().into_bytes();
            text.resize(usize::try_from(max_file_bytes(kind)).unwrap(), b' ');
            assert_eq!(read_text(text.as_slice(), kind).expect("at it"), whole);
            text.push(b' ');
            let refused = read_text(text.as_slice(), kind).expect_err("past it");
            assert_eq!(refused.message, too_large(kind).message);
        }
    }

    /// A pipe with no writer is refused at once. Red edit: a plain open,
    /// which waits.
    #[cfg(unix)]
    #[test]
    fn a_pipe_is_refused_without_waiting() {
        let dir = fresh_dir("pipe");
        let pipe = dir.join("p.txt");
        assert!(std::process::Command::new("mkfifo")
            .arg(&pipe)
            .status()
            .expect("mkfifo runs")
            .success());
        let (sender, answer) = std::sync::mpsc::channel();
        std::thread::spawn(move || sender.send(read(&pipe, ProofKind::Tx)));
        let refused = answer
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("it does not wait")
            .expect_err("a pipe");
        assert_eq!(refused.message, "That is not a file.");
    }

    /// The other kind is named for what it is, and what is no proof never
    /// has its text repeated.
    #[test]
    fn the_wrong_file_is_named_and_not_quoted() {
        let dir = fresh_dir("wrong");
        let payment = file(&dir, &proof(ProofKind::Tx, 200));
        let refused = read(&payment, ProofKind::Reserve).expect_err("the other kind");
        assert_eq!(refused.code, "PROOF_MALFORMED");
        assert_eq!(
            refused.message,
            "That file cannot be checked: this is a payment proof, not a reserve proof"
        );
        let diary = file(&dir, "dear diary, a secret");
        for kind in KINDS {
            let refused = read(&diary, kind).expect_err("not a proof");
            assert!(!refused.message.contains("diary"), "{}", refused.message);
        }
        for empty in ["", "\n\n"] {
            read(&file(&dir, empty), ProofKind::Tx).expect_err("empty");
        }
    }

    #[test]
    fn a_folder_is_not_a_proof_file() {
        let refused = read(&fresh_dir("folder"), ProofKind::Tx).expect_err("a folder");
        assert_eq!(refused.message, "That is not a file.");
    }
}
