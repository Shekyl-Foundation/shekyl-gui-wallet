#!/usr/bin/env bash
# Copyright (c) 2026, The Shekyl Foundation
#
# All rights reserved.
# BSD-3-Clause
#
# check_no_output_collision.sh <cargo-stderr-log>
#
# Fails if a `cargo test` build wrote two units to one output file. Cargo
# warns "output filename collision" (rust-lang/cargo issue 6313) and goes
# on: both units write the same file at the same time, and whichever lands
# last is what the next link reads. In this wallet that was the library: the
# abort profiles build it once with panic=abort for the binary and once with
# panic=unwind for the tests, and while it also had the cdylib and staticlib
# crate types, cargo gave both builds unhashed names. The binary then linked
# a half-written or unwind library and failed ("undefined symbol:
# shekyl_wallet_lib::run"), now and then.
#
# The log is the stderr of `cargo test --no-run` built with
# CARGO_TERM_COLOR=never, read from a file: the verdict never travels
# through a pipe (rule 46).
#
# Rule 47: a log that never planned the library's unit tests is not one
# this check can clear, so it fails too.
#
# Negative controls: test_check_no_output_collision.sh.

set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: check_no_output_collision.sh <cargo-stderr-log>" >&2
  exit 2
fi
log="$1"

if [ ! -s "$log" ]; then
  echo "::error::check_no_output_collision: $log is missing or empty" >&2
  exit 1
fi

# A coloured log is one this cannot read: cargo puts escape sequences
# inside the lines it matches (a colour reset after "Executable"), so the
# step that writes the log sets CARGO_TERM_COLOR=never, and a log with an
# escape byte is refused as unreadable, not judged.
esc=$'\x1b'
if grep -qF "$esc" "$log"; then
  echo "::error::check_no_output_collision: $log is coloured (it holds escape sequences), so it cannot be read; build with CARGO_TERM_COLOR=never" >&2
  exit 1
fi

# The collision first: a build that collided may also have failed before it
# listed any executable, and that build must fail as a collision.
collisions=0
while IFS= read -r line; do
  case "$line" in
    *"output filename collision"*)
      echo "$line" >&2
      collisions=$((collisions + 1))
      ;;
  esac
done <"$log"

if [ "$collisions" -ne 0 ]; then
  echo "::error::cargo test wrote $collisions output file(s) from two units (cargo issue 6313). Give each unit its own file: keep the library's crate-type to rlib (src-tauri/Cargo.toml, [lib])." >&2
  exit 1
fi

if ! grep -q 'Executable unittests src/lib.rs' "$log"; then
  echo "::error::check_no_output_collision: $log never built the library's unit tests; it is not a cargo test build log" >&2
  exit 1
fi

echo "ok   cargo test wrote every output file from one unit"
