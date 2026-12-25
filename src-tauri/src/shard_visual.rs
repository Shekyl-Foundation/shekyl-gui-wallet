// Copyright (c) 2026, The Shekyl Foundation
//
// All rights reserved.
//
// Redistribution and use in source and binary forms, with or without modification, are
// permitted provided that the following conditions are met:
//
// 1. Redistributions of source code must retain the above copyright notice, this list of
//    conditions and the following disclaimer.
//
// 2. Redistributions in binary form must reproduce the above copyright notice, this list
//    of conditions and the following disclaimer in the documentation and/or other
//    materials provided with the distribution.
//
// 3. Neither the name of the copyright holder nor the names of its contributors may be
//    used to endorse or promote products derived from this software without specific
//    prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
// EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
// MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL
// THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
// STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
// THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

//! The candidate.v1 render and its cache, used by `get_shard_view`.
//!
//! A page cannot draw a shard. The coverage command fetches the aggregate
//! and this module turns it into a PNG. The picture is that shard's, never
//! a sample.

use std::fs;
use std::path::{Path, PathBuf};

use crate::account_root::AccountRoot;
use sha2::{Digest, Sha256};
use shekyl_shard_visual::{
    parameters_from_aggregate, parameters_with_hash_override, recipe_from_params,
    render_candidate_png_from_params, CandidateRecipe, ShardAggregate, VisualError,
    RENDER_REVISION,
};

pub(crate) const MIN_SIZE: u32 = 64;
pub(crate) const MAX_SIZE: u32 = 512;
pub(crate) const DEFAULT_SIZE: u32 = 192;

/// Bytes of the SHA-256 that leads each kept picture: a kept file is the
/// picture's digest, then the picture.
const PICTURE_DIGEST_LEN: usize = 32;

/// The longest kept file read back: the digest, then a picture of at most
/// [`MAX_SIZE`] on a side at 3 bytes a pixel (8-bit RGB, as the renderer
/// encodes it), allowed twice over for the PNG's filter bytes, chunks and
/// stored-block overhead. A longer file is damaged and is drawn again, never
/// read whole (rule 44).
const MAX_KEPT_LEN: u64 = PICTURE_DIGEST_LEN as u64 + 2 * 3 * (MAX_SIZE as u64) * (MAX_SIZE as u64);

/// Return the cached PNG for `cache_key` in `cache`, rendering and
/// persisting it on miss. With no cache directory (no per-account root:
/// [`cache_dir_in`]) the PNG is rendered and nothing is kept.
///
/// Concurrent renders for the same key can race on the write: both miss the
/// cache, both render, and the second `rename` may fail (especially on
/// platforms where rename refuses an existing destination). In that case the
/// other writer already produced a valid file — read it back rather than
/// failing a successful render.
pub(crate) fn render_cached(
    cache: Option<&Path>,
    cache_key: &str,
    aggregate: &ShardAggregate,
    hash_override: Option<[u8; 32]>,
    size: u32,
) -> Result<Vec<u8>, String> {
    let Some(dir) = cache else {
        return render_png(aggregate, hash_override, size).map_err(|e| e.to_string());
    };
    if let Some(png) = read_cache(dir, cache_key, size)? {
        return Ok(png);
    }
    let png = render_png(aggregate, hash_override, size).map_err(|e| e.to_string())?;
    match write_cache(dir, cache_key, size, &png) {
        Ok(()) => Ok(png),
        Err(write_err) => match read_cache(dir, cache_key, size)? {
            Some(cached) => Ok(cached),
            None => Err(write_err),
        },
    }
}

pub(crate) fn recipe_for(
    aggregate: &ShardAggregate,
    hash_override: Option<[u8; 32]>,
) -> CandidateRecipe {
    let params = if let Some(hash) = hash_override {
        parameters_with_hash_override(aggregate, hash)
    } else {
        parameters_from_aggregate(aggregate)
    };
    recipe_from_params(&params)
}

fn render_png(
    aggregate: &ShardAggregate,
    hash_override: Option<[u8; 32]>,
    size: u32,
) -> Result<Vec<u8>, VisualError> {
    // The override goes through the crate's own constructor so the PNG's
    // provenance chunks and the recipe agree (canonical=false); swapping
    // the hash on a cloned aggregate rendered the override as canonical.
    let params = if let Some(hash) = hash_override {
        parameters_with_hash_override(aggregate, hash)
    } else {
        parameters_from_aggregate(aggregate)
    };
    render_candidate_png_from_params(&params, size)
}

/// LOAD-BEARING, NOT AN OPTIMIZATION — do not remove this cache.
///
/// Measured on the floor device of shekyl-core's rule 176 (Raspberry Pi 4, shekyl-core
/// `docs/benchmarks/shard_visual_budget_matrix_pi4_20260906T090000Z.txt`), a
/// single candidate.v1 render costs a median of **69–164 ms at 128px** and
/// **155–385 ms at 256px**. The 2026-09-06 amendment to *Performance targets*
/// (shekyl-core `docs/V3_SHARD_VISUALIZATION.md`) states the consequence
/// explicitly: the thumbnail and portfolio tiers stay interactive **only**
/// because this cache makes the cost once per shard per `RENDER_REVISION`
/// rather than once per view. Rendering per view on the floor device is a
/// visibly slow portfolio, which is the failure the spec's UX rules forbid.
///
/// The comment lives here, at the site, and not only in the design doc,
/// because a design doc does not defend a line of code from a cleanup PR.
pub(crate) fn cache_digest(
    id: &str,
    base_hash: [u8; 32],
    hash_override: Option<[u8; 32]>,
    size: u32,
) -> String {
    let hash = hash_override.unwrap_or(base_hash);
    let mut hasher = Sha256::new();
    // RENDER_REVISION invalidates cached PNGs when the crate's pixel
    // derivation changes under the same spec version (shekyl-core #617).
    hasher.update(b"shard-visual-v1");
    hasher.update(RENDER_REVISION.to_le_bytes());
    hasher.update(hash);
    hasher.update(id.as_bytes());
    hasher.update(size.to_le_bytes());
    hex::encode(hasher.finalize())
}

/// The render cache's directory's name in the GUI's directory in the
/// per-account root.
pub(crate) const CACHE_DIR_NAME: &str = "shard-visual";

/// The render cache: [`CACHE_DIR_NAME`] in the GUI's directory in the
/// per-account root ([`AccountRoot::settings_dir`]; core rule 83 IG-13),
/// never a cache folder found through `XDG_CACHE_HOME` or `HOME`, which
/// the regenesis upgrade does not clear. `None` when the start left no
/// root (no home, or a root it could not make): the PNG is then rendered
/// on every view and nothing is kept.
pub(crate) fn cache_dir_in(root: &AccountRoot) -> Option<PathBuf> {
    root.settings_dir().ok().map(|dir| dir.join(CACHE_DIR_NAME))
}

fn cache_path(dir: &Path, key: &str, size: u32) -> PathBuf {
    dir.join(format!("{key}_{size}.png"))
}

/// The kept picture for `key` at `size`, or `None` for a miss. The holder
/// of a cache checks it when it uses it (rule 248): the name already holds
/// the shard's hash, and the bytes are checked here. No file, a file too
/// long or too short, a digest that does not match, or a picture that does
/// not decode is a miss, and [`render_cached`] draws it again over the file.
/// The digest catches damage, not a hostile writer on the same account, who
/// can write a matching one.
fn read_cache(dir: &Path, key: &str, size: u32) -> Result<Option<Vec<u8>>, String> {
    let path = cache_path(dir, key, size);
    let Ok(meta) = fs::metadata(&path) else {
        return Ok(None);
    };
    if !meta.is_file() || meta.len() > MAX_KEPT_LEN {
        return Ok(None);
    }
    let kept = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(checked_picture(&kept).map(<[u8]>::to_vec))
}

/// The picture in a kept file, when its digest matches and it decodes.
fn checked_picture(kept: &[u8]) -> Option<&[u8]> {
    let (digest, png) = kept.split_at_checked(PICTURE_DIGEST_LEN)?;
    if png.is_empty() || Sha256::digest(png).as_slice() != digest {
        return None;
    }
    decodes(png).then_some(png)
}

/// Whether `png` decodes as a picture no larger than [`MAX_SIZE`] on a side.
/// The size is read from the header and bounded before the frame's buffer
/// is made (rule 44).
fn decodes(png: &[u8]) -> bool {
    let Ok(mut reader) = png::Decoder::new(std::io::Cursor::new(png)).read_info() else {
        return false;
    };
    let info = reader.info();
    if info.width > MAX_SIZE || info.height > MAX_SIZE {
        return false;
    }
    let Some(len) = reader.output_buffer_size() else {
        return false;
    };
    let mut frame = vec![0; len];
    reader.next_frame(&mut frame).is_ok()
}

fn write_cache(dir: &Path, key: &str, size: u32, png: &[u8]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut kept = Vec::with_capacity(PICTURE_DIGEST_LEN + png.len());
    kept.extend_from_slice(&Sha256::digest(png));
    kept.extend_from_slice(png);
    atomic_write(&cache_path(dir, key, size), &kept)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("png.part");
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use shekyl_shard_visual::fixtures;

    /// The render cache is in the GUI's directory in the per-account root
    /// (core rule 83 IG-13), and there is none without a root. Red edit:
    /// read the cache off the root's path whatever the start left (a
    /// `NotMade` root's path), and a cache write would make the root
    /// without its protections: the last assertion fails.
    #[test]
    fn the_render_cache_is_in_the_per_account_root_or_nowhere() {
        let root = std::env::temp_dir().join("shekyl-gui-shard-root");
        assert_eq!(
            cache_dir_in(&AccountRoot::Ready(root.clone())),
            Some(root.join("shekyl-gui-wallet").join("shard-visual"))
        );
        assert_eq!(cache_dir_in(&AccountRoot::NoHome), None);
        assert_eq!(cache_dir_in(&AccountRoot::not_made_at(root)), None);
    }

    /// With a cache directory a render is kept there and read back; with
    /// none it is drawn all the same and nothing is kept, so a wallet
    /// whose root could not be made still draws its cards. Red edit: skip
    /// the read in `render_cached` (render on every view, the cost the
    /// cache exists to spare the floor device): the last assertion fails.
    #[test]
    fn a_render_is_kept_in_its_cache_and_drawn_without_one() {
        let fixture = fixtures::all().into_iter().next().expect("a fixture");
        let key = cache_digest(&fixture.id, fixture.aggregate.shard_hash, None, MIN_SIZE);
        let base =
            std::env::temp_dir().join(format!("shekyl-gui-shard-cache-{}", std::process::id()));
        let dir = base.join(CACHE_DIR_NAME);

        let drawn = render_cached(None, &key, &fixture.aggregate, None, MIN_SIZE).expect("drawn");
        assert!(!drawn.is_empty());
        assert!(!base.exists(), "nothing is kept without a cache");

        let kept = render_cached(Some(&dir), &key, &fixture.aggregate, None, MIN_SIZE)
            .expect("drawn and kept");
        assert_eq!(kept, drawn);
        let path = cache_path(&dir, &key, MIN_SIZE);
        assert_eq!(fs::read(&path).expect("kept"), kept_file(&drawn));
        // A second view reads the kept file, not a fresh render: another
        // good picture kept under this name is the one served.
        let other = render_png(&fixture.aggregate, None, MIN_SIZE + 1).expect("another picture");
        assert_ne!(other, drawn);
        fs::write(&path, kept_file(&other)).unwrap();
        assert_eq!(
            render_cached(Some(&dir), &key, &fixture.aggregate, None, MIN_SIZE).unwrap(),
            other
        );
        fs::remove_dir_all(&base).unwrap();
    }

    /// A kept file is the picture's digest, then the picture.
    fn kept_file(png: &[u8]) -> Vec<u8> {
        [Sha256::digest(png).as_slice(), png].concat()
    }

    /// A damaged kept file is a miss (rule 248: a cache is checked when it
    /// is used): junk, a picture under the wrong digest, and junk under its
    /// own digest each return the real picture and are written over. Red
    /// edit: return `Some(&kept[PICTURE_DIGEST_LEN..])` from
    /// `checked_picture` without the checks: the first case serves junk.
    #[test]
    fn a_damaged_kept_picture_is_drawn_again() {
        let fixture = fixtures::all().into_iter().next().expect("a fixture");
        let key = cache_digest(&fixture.id, fixture.aggregate.shard_hash, None, MIN_SIZE);
        let base =
            std::env::temp_dir().join(format!("shekyl-gui-shard-damage-{}", std::process::id()));
        let dir = base.join(CACHE_DIR_NAME);
        let path = cache_path(&dir, &key, MIN_SIZE);
        let real = render_png(&fixture.aggregate, None, MIN_SIZE).expect("drawn");
        let mut wrong_digest = kept_file(&real);
        wrong_digest[0] ^= 1;
        let junk = vec![7u8; 40];

        for damaged in [junk.clone(), wrong_digest, kept_file(&junk)] {
            fs::create_dir_all(&dir).unwrap();
            fs::write(&path, &damaged).unwrap();
            let served = render_cached(Some(&dir), &key, &fixture.aggregate, None, MIN_SIZE)
                .expect("drawn again");
            assert_eq!(served, real);
            assert_eq!(fs::read(&path).expect("written over"), kept_file(&real));
        }
        fs::remove_dir_all(&base).unwrap();
    }

    /// The render cache is a cache (rule 248): deleting it loses nothing,
    /// and the next view keeps the same picture under the same name. Red
    /// edit: put the time in `cache_digest`, so a deleted
    /// cache comes back under another name: the path assertion fails.
    #[test]
    fn the_render_cache_rebuilds_when_deleted() {
        let fixture = fixtures::all().into_iter().next().expect("a fixture");
        let key = cache_digest(&fixture.id, fixture.aggregate.shard_hash, None, MIN_SIZE);
        let base =
            std::env::temp_dir().join(format!("shekyl-gui-shard-rebuild-{}", std::process::id()));
        let dir = base.join(CACHE_DIR_NAME);
        let path = cache_path(&dir, &key, MIN_SIZE);

        let first =
            render_cached(Some(&dir), &key, &fixture.aggregate, None, MIN_SIZE).expect("kept");
        let before = fs::read(&path).expect("kept");
        fs::remove_dir_all(&dir).unwrap();

        let key_again = cache_digest(&fixture.id, fixture.aggregate.shard_hash, None, MIN_SIZE);
        assert_eq!(cache_path(&dir, &key_again, MIN_SIZE), path);
        let drawn = render_cached(Some(&dir), &key_again, &fixture.aggregate, None, MIN_SIZE)
            .expect("drawn again");
        assert_eq!(drawn, first);
        assert_eq!(fs::read(&path).expect("kept again"), before);
        fs::remove_dir_all(&base).unwrap();
    }
}
