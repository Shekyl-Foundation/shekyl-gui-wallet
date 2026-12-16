#!/usr/bin/env bash
# Copyright (c) 2026, The Shekyl Foundation
#
# All rights reserved.
# BSD-3-Clause
#
# Negative controls for check_no_output_collision.sh (rule 50). A scratch
# crate shaped as the wallet is (a library with a binary and a test, built
# under an abort dev profile) is built with the repository's toolchain, so
# the check meets cargo's own warning, not a copy of its text:
#
#   red:     the library is also a cdylib, so two units write one file;
#            the check must fail on the collision itself, not on anything
#            else in the log.
#   control: the library is an rlib only; cargo must build it and the
#            check must pass.
#   subject: a log that built no library unit tests; the check must fail.
#   colour:  the rlib-only build with CARGO_TERM_COLOR=always; the check
#            must refuse the log as unreadable, not judge it.
#
# Each build sets its own colour, so the controls do not depend on the
# caller's environment (CI's toolchain step sets CARGO_TERM_COLOR=always).
# The scratch crate has no dependencies and builds in seconds.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GATE="$ROOT/scripts/ci/check_no_output_collision.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

CRATE="$WORK/crate"
mkdir -p "$CRATE/src" "$CRATE/tests"
cp "$ROOT/src-tauri/rust-toolchain.toml" "$CRATE/rust-toolchain.toml"
printf 'pub fn run() {}\n' >"$CRATE/src/lib.rs"
printf 'fn main() {\n    probe_lib::run()\n}\n' >"$CRATE/src/main.rs"
printf '#[test]\nfn links() {\n    probe_lib::run()\n}\n' >"$CRATE/tests/links.rs"

manifest() {
  cat >"$CRATE/Cargo.toml" <<EOF
[package]
name = "probe"
version = "0.0.0"
edition = "2021"
publish = false

[lib]
name = "probe_lib"
crate-type = $1

[profile.dev]
panic = "abort"

[workspace]
EOF
}

fail=0
# build <name> [colour]: colour is never unless given.
build() {
  local rc=0
  (cd "$CRATE" && CARGO_TERM_COLOR="${2:-never}" CARGO_TARGET_DIR="$WORK/target" cargo test --no-run) 2>"$WORK/$1.log" || rc=$?
  return "$rc"
}

# red: cargo may fail as well (the overwritten library has the other panic
# strategy); the check reads the log either way.
manifest '["cdylib", "rlib"]'
build red || true
if "$GATE" "$WORK/red.log" >/dev/null 2>"$WORK/red.verdict"; then
  echo "FAIL red: a cdylib beside the rlib passed the check" >&2
  fail=1
elif ! grep -q 'from two units (cargo issue 6313)' "$WORK/red.verdict"; then
  echo "FAIL red: a cdylib beside the rlib failed the check, but not as a collision:" >&2
  cat "$WORK/red.verdict" >&2
  fail=1
else
  echo "ok   red: a cdylib beside the rlib fails the check as a collision"
fi

# control
manifest '["rlib"]'
rc=0
build control || rc=$?
if [ "$rc" -ne 0 ]; then
  echo "FAIL control: cargo test --no-run on an rlib-only library failed ($rc)" >&2
  cat "$WORK/control.log" >&2
  fail=1
elif ! "$GATE" "$WORK/control.log"; then
  echo "FAIL control: an rlib-only library failed the check" >&2
  fail=1
else
  echo "ok   control: an rlib-only library passes the check"
fi

# subject: the control's log with the library's unit tests taken out.
grep -v 'Executable unittests src/lib.rs' "$WORK/control.log" >"$WORK/subject.log" || true
if "$GATE" "$WORK/subject.log" >/dev/null 2>"$WORK/subject.verdict"; then
  echo "FAIL subject: a log with no library unit tests passed the check" >&2
  fail=1
elif ! grep -q "never built the library's unit tests" "$WORK/subject.verdict"; then
  echo "FAIL subject: a log with no library unit tests failed the check, but not for that:" >&2
  cat "$WORK/subject.verdict" >&2
  fail=1
else
  echo "ok   subject: a log with no library unit tests fails the check"
fi

# colour: the same rlib-only crate, its log coloured.
build colour always || true
if "$GATE" "$WORK/colour.log" >/dev/null 2>"$WORK/colour.verdict"; then
  echo "FAIL colour: a coloured log passed the check" >&2
  fail=1
elif ! grep -q 'is coloured (it holds escape sequences)' "$WORK/colour.verdict"; then
  echo "FAIL colour: a coloured log failed the check, but not as unreadable:" >&2
  cat "$WORK/colour.verdict" >&2
  fail=1
else
  echo "ok   colour: a coloured log is refused as unreadable"
fi

if [ "$fail" -ne 0 ]; then
  exit 1
fi
echo "selftest: passed"
