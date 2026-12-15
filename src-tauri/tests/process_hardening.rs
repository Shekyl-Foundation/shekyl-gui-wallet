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

//! The wallet hardens its process before anything else (shekyl-core
//! `shekyl_process::start`, `DAEMON_CONFIG_CUTOVER.md` DC-Q21, DC-F46),
//! observed from outside the real binary on Linux.
//!
//! The binary starts through a shell that raises its soft core limit to the
//! hard one, with no display it can reach, so it panics where the window
//! would open: after the hardening and the hook, before any window. Clearing
//! `WAYLAND_DISPLAY` is not enough for that, because libwayland then tries
//! `$XDG_RUNTIME_DIR/wayland-0`. So GTK's backend is pinned to X11
//! (`GDK_BACKEND`, GTK's variable, which the wallet does not read) with
//! `DISPLAY` unset. If the wallet still runs, it is killed at a deadline and
//! the test fails; it never waits on a window. The test waits for the end
//! without reaping the process (`waitid` with `WNOWAIT`). A
//! dead process's limits stay readable until it is reaped, so
//! `/proc/<pid>/limits` is read then: the core limit must be `0` on both
//! bounds. The panic's line on standard error must be the hook's, which
//! names the wallet. The dumpable flag leaves nothing to read once the
//! process is dead; core's own tests hold that the hardening clears it.
//!
//! A control runs first: `true`, started the same way, must end with a
//! non-zero core limit. If it does not, this host's hard limit is zero and
//! the check has no subject (core rule 47).
//!
//! Starting the binary makes this account's per-account root, as a first
//! start of the wallet does: the root is made before the window opens.
//!
//! **What turns this red.** `run` without its first statement: the wallet
//! ends with the core limit the shell gave it, and its panic line is the
//! runtime's.

#![cfg(target_os = "linux")]

use std::io::Read;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

/// How long the wallet has to end once it finds no display.
const END_WITHIN: Duration = Duration::from_secs(60);

/// How long the child's standard error may stay open once the child has
/// ended: only a process it started can hold it that long.
const READ_WITHIN: Duration = Duration::from_secs(10);

/// Raises the soft core limit to the hard one, then becomes `$0`.
const RAISE_THEN_EXEC: &str = r#"ulimit -Sc "$(ulimit -Hc)" && exec "$0""#;

/// `program` started through [`RAISE_THEN_EXEC`], with no display it can
/// reach and its standard error piped.
fn raised(program: &str) -> Command {
    let mut command = Command::new("sh");
    command
        .args(["-c", RAISE_THEN_EXEC])
        .arg(program)
        .env("GDK_BACKEND", "x11")
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    command
}

/// How `child` ended: the core row of its limits, read after it ended and
/// before it is reaped; its status; and its standard error. A child still
/// running at [`END_WITHIN`] is killed and the test fails.
fn ended(mut child: Child) -> (String, ExitStatus, String) {
    let mut pipe = child.stderr.take().expect("piped stderr");
    // Read on a thread, and wait for it with a bound: the read ends at EOF,
    // which a process the child started can hold off after the child ends.
    // The thread is never joined. The failure paths do not wait for it,
    // and a thread still blocked here when the test binary exits ends with
    // the process, so it cannot hang the run; joining it would bring back
    // the unbounded wait.
    let (sent, read) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        drop(sent.send(pipe.read_to_string(&mut text).map(|_| text)));
    });
    let pid = child.id();
    let deadline = Instant::now() + END_WITHIN;
    loop {
        // SAFETY: `siginfo_t` is plain data, and all-zero is a valid value
        // of it; `waitid` writes into this live local and nothing else, and
        // `si_pid` reads the field it wrote, which stays zero while the
        // child runs (`WNOHANG`). `WNOWAIT` leaves an ended child unreaped,
        // so `pid` stays this child's until `wait`.
        #[allow(unsafe_code)]
        let (rc, ended_pid) = unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            let rc = libc::waitid(
                libc::P_PID,
                pid,
                &raw mut info,
                libc::WEXITED | libc::WNOWAIT | libc::WNOHANG,
            );
            (rc, info.si_pid())
        };
        assert_eq!(rc, 0, "waitid: {}", std::io::Error::last_os_error());
        if ended_pid != 0 {
            break;
        }
        if Instant::now() >= deadline {
            drop(child.kill());
            drop(child.wait());
            panic!("{pid} was still running after {END_WITHIN:?}: it reached a display");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let limits = std::fs::read_to_string(format!("/proc/{pid}/limits"))
        .unwrap_or_else(|e| panic!("read /proc/{pid}/limits after it ended: {e}"));
    let row = limits
        .lines()
        .find(|line| line.starts_with("Max core file size"))
        .unwrap_or_else(|| panic!("no core row in /proc/{pid}/limits:\n{limits}"))
        .to_owned();
    let status = child.wait().expect("reap the child");
    let stderr = read
        .recv_timeout(READ_WITHIN)
        .unwrap_or_else(|_| {
            panic!(
                "{pid} ended, and its standard error was still open {READ_WITHIN:?} later: \
                 a process it started holds it"
            )
        })
        .expect("read the child's standard error");
    (row, status, stderr)
}

/// The soft and hard bounds of a core row.
fn bounds(row: &str) -> (String, String) {
    let fields: Vec<&str> = row.split_whitespace().collect();
    match fields.as_slice() {
        ["Max", "core", "file", "size", soft, hard, ..] => ((*soft).to_owned(), (*hard).to_owned()),
        _ => panic!("an unexpected core row: {row}"),
    }
}

#[test]
fn the_wallet_hardens_its_process_before_its_window() {
    let (row, status, stderr) = ended(raised("true").spawn().expect("spawn the control"));
    assert!(
        status.success(),
        "the control failed: {status}; stderr:\n{stderr}"
    );
    let (soft, _) = bounds(&row);
    assert_ne!(
        soft, "0",
        "the control ended with a core limit of 0: this host's hard core limit is 0, so a \
         hardened wallet would read the same and the check has no subject ({row})"
    );

    let wallet = raised(env!("CARGO_BIN_EXE_shekyl-wallet"))
        .spawn()
        .expect("spawn the wallet");
    let (row, status, stderr) = ended(wallet);
    assert!(
        !status.success(),
        "the wallet ran with no display and ended cleanly: {status}; stderr:\n{stderr}"
    );
    assert_eq!(
        bounds(&row),
        ("0".to_owned(), "0".to_owned()),
        "the wallet ended with a core limit ({row}); stderr:\n{stderr}"
    );
    assert!(
        stderr.contains("shekyl-wallet: panic in thread"),
        "the panic's line is not the hook's; stderr:\n{stderr}"
    );
}
