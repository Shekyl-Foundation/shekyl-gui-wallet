#!/usr/bin/env python3
# Copyright (c) 2026, The Shekyl Foundation
#
# All rights reserved.
# BSD-3-Clause
"""Every source file that writes to disk has an inventory row.

Rule 48 (one owner per fact) says every persisted field is one of five kinds
and has one owner, and that each repository keeps an inventory held to what
its code persists. Rule 248 holds the GUI wallet's inventory. This gate holds
it to the code, in both directions.

The subjects are the source files under src-tauri/src that call a
filesystem write: `fs::write`, `File::create`, `File::options`,
`OpenOptions::new`, `fs::rename`, `fs::copy`, `create_dir_all`,
`fs::create_dir` or `write_private`; the `tokio::fs` forms match too. Test code is not read: a file named `tests.rs` or
`*_tests.rs`, a file under a `tests/` directory, and every item marked
`#[cfg(test)]`.

Rule 248 names each such file in the `Written by` column of one or more
inventory rows, or in its table of writes that keep nothing of the GUI's.
The gate fails when:

  - a source file writes to disk and no row names it;
  - a row names a source file that does not exist or writes nothing;
  - two inventory rows have one subject;
  - a row's kind is not one of the rule's five, `mixed`, `foreign` or
    `unclassified`;
  - a `record` row has no loss statement, a `cache` row does not say what
    fetching it again costs, or a `foreign` row does not say whether a
    secret of ours is in it;
  - a `mixed` or `unclassified` row names no lane that owns it;
  - src-tauri/src is missing, either table is missing, or the read finds
    fewer writing files or rows than its floor: an inventory held to
    nothing is not held (rule 47).

A file the GUI wallet keeps through a shekyl-core crate it links (the wallet's
own files, the channel key) is core's row (core rule 148), not this one's.
This gate does not see such a write and says so when it passes.

Usage:
  check_fact_inventory.py             check this checkout
  check_fact_inventory.py --selftest  plant each defect and require a failure
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INVENTORY = ".cursor/rules/248-one-owner-per-fact-gui.mdc"
SOURCE = "src-tauri/src"

# Fewer than these, and a green gate would mean the code or the rule was not
# read (rule 47). Each floor is below the count at the commit that added the
# gate (10 writing files, 6 inventory rows) and is not a pin: adding a file
# never trips it.
FLOOR_WRITERS = 6
FLOOR_ROWS = 4

KINDS = {"chain", "view", "record", "secret", "cache", "mixed", "foreign", "unclassified"}
WRITE = re.compile(
    r"\bfs::write\s*\(|\bFile::create\s*\(|\bFile::options\s*\(|\bOpenOptions::new\s*\(|\bfs::rename\s*\("
    r"|\bfs::copy\s*\(|\bcreate_dir_all\s*\(|\bfs::create_dir\s*\(|\bwrite_private\s*\("
)
CFG_TEST = re.compile(r"^\s*#\[cfg\(test\)\]\s*$")
INVENTORY_HEADER = "| Subject | Kind | Owner |"
NOTHING_HEADER = "| Written by | Why it keeps nothing of the GUI's |"
CODE = re.compile(r"`([^`]+)`")


def is_test_file(rel: str) -> bool:
    parts = rel.split("/")
    name = parts[-1]
    return name == "tests.rs" or name.endswith("_tests.rs") or "tests" in parts[:-1]


def production_text(text: str) -> str:
    """The text with each `#[cfg(test)]` item removed: the attribute's next
    item runs to the brace that closes its first `{`, or to a `;` met
    before any brace."""
    out: list[str] = []
    lines = text.split("\n")
    i = 0
    while i < len(lines):
        if not CFG_TEST.match(lines[i]):
            out.append(lines[i])
            i += 1
            continue
        depth = 0
        opened = False
        i += 1
        while i < len(lines):
            line = lines[i]
            i += 1
            for ch in line:
                if ch == "{":
                    depth += 1
                    opened = True
                elif ch == "}":
                    depth -= 1
                elif ch == ";" and not opened:
                    opened = True  # an item with no body ends here
                    depth = 0
                    break
            if opened and depth <= 0:
                break
    return "\n".join(out)


def writers(root: str) -> set[str]:
    """Source files, relative to src-tauri/src, whose production code writes."""
    base = os.path.join(root, SOURCE)
    if not os.path.isdir(base):
        raise SystemExit(f"FAIL: {SOURCE} not found; the gate has no subject (rule 47)")
    found: set[str] = set()
    for dirpath, _dirs, files in os.walk(base):
        for name in files:
            if not name.endswith(".rs"):
                continue
            path = os.path.join(dirpath, name)
            rel = os.path.relpath(path, base).replace(os.sep, "/")
            if is_test_file(rel):
                continue
            with open(path, encoding="utf-8") as f:
                if WRITE.search(production_text(f.read())):
                    found.add(rel)
    return found


def table(text: str, header: str) -> list[list[str]] | None:
    """The rows of the table whose header line starts with `header`, each a
    list of cells; None when no such table."""
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if line.startswith(header):
            rows = []
            for row in lines[i + 2 :]:
                if not row.startswith("|"):
                    break
                rows.append([c.strip() for c in row.strip().strip("|").split("|")])
            return rows
    return None


def named_files(cell: str) -> list[str]:
    return [m for m in CODE.findall(cell) if m.endswith(".rs")]


def check(root: str) -> list[str]:
    errors: list[str] = []
    path = os.path.join(root, INVENTORY)
    if not os.path.isfile(path):
        return [f"{INVENTORY} not found; the gate has no inventory (rule 47)"]
    with open(path, encoding="utf-8") as f:
        text = f.read()
    rows = table(text, INVENTORY_HEADER)
    nothing = table(text, NOTHING_HEADER)
    if rows is None:
        errors.append(f"{INVENTORY}: no table headed `{INVENTORY_HEADER}`")
        rows = []
    if nothing is None:
        errors.append(f"{INVENTORY}: no table headed `{NOTHING_HEADER}`")
        nothing = []
    if len(rows) < FLOOR_ROWS:
        errors.append(f"{INVENTORY}: {len(rows)} inventory rows, below the floor of {FLOOR_ROWS} (rule 47)")

    found = writers(root)
    if len(found) < FLOOR_WRITERS:
        errors.append(f"{SOURCE}: {len(found)} writing files, below the floor of {FLOOR_WRITERS} (rule 47)")

    named: set[str] = set()
    subjects: set[str] = set()
    for cells in rows:
        if len(cells) != 6:
            errors.append(f"inventory row has {len(cells)} cells, not 6: {' | '.join(cells)}")
            continue
        subject, kind, _owner, stamp, breach, written = cells
        subject = subject.strip("`")
        if subject in subjects:
            errors.append(f"{subject}: two inventory rows")
        subjects.add(subject)
        if kind not in KINDS:
            errors.append(f"{subject}: kind `{kind}` is not one of {sorted(KINDS)}")
        if kind == "record" and "Lost" not in stamp:
            errors.append(f"{subject}: a record states what its loss costs (`Lost: ...`)")
        if kind == "cache" and "Fetching it again:" not in stamp:
            errors.append(f"{subject}: a cache states what fetching it again costs (`Fetching it again: ...`)")
        if kind == "foreign" and "Secrets of ours:" not in stamp:
            errors.append(f"{subject}: a foreign store says whether a secret of ours is in it (`Secrets of ours: ...`)")
        if kind in {"mixed", "unclassified"} and "lane" not in breach.lower():
            errors.append(f"{subject}: a `{kind}` row names the lane that owns it")
        files = named_files(written)
        if not files:
            errors.append(f"{subject}: names no source file in `Written by`")
        named.update(files)
    for cells in nothing:
        files = named_files(cells[0]) if cells else []
        if len(cells) != 2 or not files or not cells[1]:
            errors.append(f"row of writes that keep nothing is malformed: {' | '.join(cells)}")
        named.update(files)

    for rel in sorted(found - named):
        errors.append(f"src-tauri/src/{rel} writes to disk and no row in {INVENTORY} names it")
    for rel in sorted(named - found):
        errors.append(f"{INVENTORY} names src-tauri/src/{rel}, which writes nothing (or does not exist)")
    return errors


def run(root: str) -> int:
    errors = check(root)
    if errors:
        print("FAIL: the GUI wallet's fact inventory (rule 248) does not match its code:")
        for e in errors:
            print(f"  {e}")
        return 1
    print(
        f"ok: {len(writers(root))} writing source files, each named in {INVENTORY}. "
        "Not seen here: what the wallet keeps through a shekyl-core crate (core rule 148)."
    )
    return 0


GOOD_RULE = f"""# planted
{INVENTORY_HEADER} Stamp, or why the chain cannot supply it and what its loss costs | Breach, and the lane that owns it | Written by |
| --- | --- | --- | --- | --- | --- |
| `a` | record | gui | Lost: nothing | | `a.rs` |
| `b` | view | gui | stamp | | `b.rs` |
| `c` | unclassified | gui | x | Rick's ruling, then the GUI lane | `c.rs` |
| `d` | record | gui | Lost: again | | `d.rs`, `e.rs` |
| `g` | cache | gui | Fetching it again: one read | | `a.rs` |
| `h` | foreign | web engine | Lost: its own state. Secrets of ours: none | | `b.rs` |

{NOTHING_HEADER}
| --- | --- |
| `f.rs` | the person's file |
"""

GOOD_SOURCES = {
    "a.rs": "fn a() { std::fs::write(p, b); }",
    "b.rs": "fn b() { create_dir_all(p); }",
    "c.rs": "fn c() { File::create(p); }",
    "d.rs": "fn d() { fs::rename(a, b); }",
    "e.rs": "fn e() { OpenOptions::new(); }",
    "f.rs": "fn f() { write_private(p, t); }",
    "quiet.rs": "fn q() { read(p); }\n#[cfg(test)]\nmod tests {\n    fn t() { std::fs::write(p, b); }\n}\n",
    "quiet_fn.rs": "#[cfg(test)]\nfn t() {\n    std::fs::write(p, b);\n}\nfn q() {}\n",
    "x_tests.rs": "fn t() { std::fs::write(p, b); }",
    "sub/tests/y.rs": "fn t() { std::fs::write(p, b); }",
}


def plant(rule: str, sources: dict[str, str]) -> str:
    d = tempfile.mkdtemp(prefix="fact-inventory-")
    os.makedirs(os.path.join(d, ".cursor", "rules"))
    with open(os.path.join(d, INVENTORY), "w", encoding="utf-8") as f:
        f.write(rule)
    for rel, body in sources.items():
        p = os.path.join(d, SOURCE, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(body)
    return d


def selftest() -> int:
    global FLOOR_WRITERS, FLOOR_ROWS
    FLOOR_WRITERS, FLOOR_ROWS = 6, 4
    # Each planted defect, and words its failure must contain: a case that
    # failed for another reason (a floor) would not show its own check bites.
    cases = {
        "a writing file no row names": (
            GOOD_RULE, {**GOOD_SOURCES, "g.rs": "fn g() { fs::copy(a, b); }"}, "g.rs writes to disk"),
        "a file opened for writing with File::options": (
            GOOD_RULE, {**GOOD_SOURCES, "o.rs": "fn o() { File::options().write(true).open(p); }"}, "o.rs writes to disk"),
        "a test item's write is still read": (
            GOOD_RULE, {**GOOD_SOURCES, "quiet.rs": "fn q() { std::fs::write(p, b); }"}, "quiet.rs writes to disk"),
        "a row names a file that writes nothing": (
            GOOD_RULE, {**GOOD_SOURCES, "a.rs": "fn a() {}"}, "a.rs, which writes nothing"),
        "two rows, one subject": (
            GOOD_RULE.replace("| `b` | view", "| `a` | view"), GOOD_SOURCES, "two inventory rows"),
        "a kind the rule does not define": (
            GOOD_RULE.replace("| view |", "| scratch |"), GOOD_SOURCES, "kind `scratch`"),
        "a record with no loss statement": (
            GOOD_RULE.replace("Lost: nothing", "kept"), GOOD_SOURCES, "loss costs"),
        "a cache with no fetch cost": (
            GOOD_RULE.replace("Fetching it again: one read", "kept"), GOOD_SOURCES, "fetching it again costs"),
        "a foreign store with no word on our secrets": (
            GOOD_RULE.replace(". Secrets of ours: none", ""), GOOD_SOURCES, "a secret of ours"),
        "an unclassified row with no lane": (
            GOOD_RULE.replace("Rick's ruling, then the GUI lane", "open"), GOOD_SOURCES, "names the lane"),
        "no inventory table": (
            GOOD_RULE.replace(INVENTORY_HEADER, "| Thing | Kind | Owner |"), GOOD_SOURCES, "no table headed `| Subject"),
        "no table of writes that keep nothing": (
            GOOD_RULE.replace(NOTHING_HEADER, "| Other |"), GOOD_SOURCES, "no table headed `| Written by"),
        "fewer writing files than the floor": (
            GOOD_RULE.replace("| `f.rs` | the person's file |", "").replace(", `e.rs`", ""),
            {k: v for k, v in GOOD_SOURCES.items() if k not in ("e.rs", "f.rs")},
            "below the floor of 6"),
    }
    failed = False
    d = plant(GOOD_RULE, GOOD_SOURCES)
    try:
        errors = check(d)
        if errors:
            print("selftest: the planted good tree fails:", errors)
            failed = True
    finally:
        shutil.rmtree(d)
    for name, (rule, sources, expected) in cases.items():
        d = plant(rule, sources)
        try:
            errors = check(d)
            if not any(expected in e for e in errors):
                print(f"selftest: `{name}` did not fail with `{expected}`: {errors}")
                failed = True
        finally:
            shutil.rmtree(d)
    d = tempfile.mkdtemp(prefix="fact-inventory-")
    try:
        os.makedirs(os.path.join(d, ".cursor", "rules"))
        with open(os.path.join(d, INVENTORY), "w", encoding="utf-8") as f:
            f.write(GOOD_RULE)
        try:
            check(d)
            print("selftest: a missing src-tauri/src passed; it must fail")
            failed = True
        except SystemExit:
            pass
    finally:
        shutil.rmtree(d)
    if failed:
        return 1
    print(f"ok: the planted tree passes and each of {len(cases) + 1} planted defects fails")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args()
    return selftest() if args.selftest else run(ROOT)


if __name__ == "__main__":
    sys.exit(main())
