#!/usr/bin/env python3
# Copyright (c) 2026, The Shekyl Foundation
#
# All rights reserved.
# BSD-3-Clause
"""Offline tests for core_archive.py: every check that refuses, refuses.

The network legs (gh) are exercised by the release dry run; these tests
cover what the script decides from bytes it already holds. The signature
tests make throwaway keys and skip when gpg is absent.
"""

import io
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import core_archive as ca  # noqa: E402

SHA = "df9910ecb81a7f8821b26ba37bad0642d001f866"


def tar_bz2(path, members):
    """members: {name: (bytes, mode)}; directories are implied."""
    with tarfile.open(path, "w:bz2") as t:
        for name, (data, mode) in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = mode
            t.addfile(info, io.BytesIO(data))


def linux_members(top="shekyl-x86_64-linux-gnu-df9910ecb"):
    return {
        f"{top}/shekyld": (b"daemon", 0o755),
        f"{top}/tor/tor": (b"tor", 0o755),
        f"{top}/tor/libevent-2.1.so.7": (b"lib", 0o644),
        f"{top}/tor-licenses/tor.txt": (b"licence", 0o644),
    }


class TmpCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp)


class RunTests(unittest.TestCase):
    def good(self):
        return {"path": ca.GITIAN_WORKFLOW, "conclusion": "success", "head_sha": SHA}

    def test_a_passed_gitian_run_is_usable(self):
        ca.check_run(self.good(), 1)

    def test_an_archive_is_named_with_the_build_core_s_xtask_gives_it(self):
        self.assertEqual(
            ca.archive_suffix("shekyl-x86_64-linux-gnu-3.1.0-989107dc1.tar.bz2", "x86_64-linux-gnu"),
            "3.1.0-989107dc1",
        )
        self.assertEqual(
            ca.archive_suffix("shekyl-x86_64-w64-mingw32-v3.1.0-alpha.13.zip", "x86_64-w64-mingw32"),
            "v3.1.0-alpha.13",
        )
        with self.assertRaisesRegex(ca.Refused, "not an archive for"):
            ca.archive_suffix("shekyl-x86_64-linux-gnu-.tar.bz2", "x86_64-linux-gnu")

    def test_the_daemon_reports_the_build_its_archive_is_named_with(self):
        self.assertEqual(
            ca.daemon_build("Shekyl 'Shekyl NG' (v3.1.0-989107dc1, protocol 3)\nOS: linux x86_64\n"),
            "3.1.0-989107dc1",
        )
        self.assertEqual(
            ca.daemon_build("Shekyl 'Shekyl NG' (v3.1.0-alpha.13-release, protocol 3)\n"),
            "v3.1.0-alpha.13",
        )
        with self.assertRaisesRegex(ca.Refused, "reports no build"):
            ca.daemon_build("shekyld: unknown option --version")


    def test_another_workflow_is_refused(self):
        run = dict(self.good(), path=".github/workflows/ci.yml")
        with self.assertRaisesRegex(ca.Refused, "not core's"):
            ca.check_run(run, 1)

    def test_a_failed_run_is_refused(self):
        run = dict(self.good(), conclusion="failure")
        with self.assertRaisesRegex(ca.Refused, "not success"):
            ca.check_run(run, 1)

    def test_an_artifact_without_a_sha256_digest_is_refused(self):
        with self.assertRaisesRegex(ca.Refused, "no sha256 digest"):
            ca.artifact_digest({"name": "gitian-Linux", "digest": None})
        self.assertEqual(ca.artifact_digest({"digest": "sha256:" + "a" * 64}), "a" * 64)


class ResolveSuffixTests(unittest.TestCase):
    """The name of a build resolved to its core commit, with gh stubbed."""

    COMMIT = "989107dc17" + "0" * 30

    def setUp(self):
        self.asked = []
        self.real = ca.gh_json

    def tearDown(self):
        ca.gh_json = self.real

    def answer(self, table):
        def gh_json(path):
            self.asked.append(path)
            if path not in table:
                raise ca.Refused(f"`gh api {path}` failed: gh: Not Found (HTTP 404)")
            return table[path]
        ca.gh_json = gh_json

    def test_a_commit_build_resolves_through_its_nine_hex_digits(self):
        self.answer({f"repos/{ca.CORE_REPO}/commits/989107dc1": {"sha": self.COMMIT}})
        self.assertEqual(ca.resolve_suffix("3.1.0-989107dc1"), self.COMMIT)
        self.assertEqual(self.asked, [f"repos/{ca.CORE_REPO}/commits/989107dc1"])

    def test_a_prerelease_commit_build_resolves_through_its_nine_hex_digits(self):
        self.answer({f"repos/{ca.CORE_REPO}/commits/989107dc1": {"sha": self.COMMIT}})
        self.assertEqual(ca.resolve_suffix("3.1.0-alpha.13-989107dc1"), self.COMMIT)
        self.assertEqual(self.asked, [f"repos/{ca.CORE_REPO}/commits/989107dc1"])

    def test_a_release_resolves_through_its_annotated_tag(self):
        self.answer({
            f"repos/{ca.CORE_REPO}/git/ref/tags/v3.1.0-alpha.13": {"object": {"type": "tag", "sha": "t" * 40}},
            f"repos/{ca.CORE_REPO}/git/tags/{'t' * 40}": {"object": {"type": "commit", "sha": self.COMMIT}},
        })
        self.assertEqual(ca.resolve_suffix("v3.1.0-alpha.13"), self.COMMIT)

    def test_a_commit_core_does_not_have_is_refused(self):
        self.answer({f"repos/{ca.CORE_REPO}/commits/989107dc1": {"sha": "f" * 40}})
        with self.assertRaisesRegex(ca.Refused, "names no core commit"):
            ca.resolve_suffix("3.1.0-989107dc1")

    def test_a_name_core_s_xtask_never_gives_is_refused_without_asking(self):
        self.answer({})
        for name in (
            "989107dc1", "main", "3.1.0", "v3.1", "v03.1.0",
            "3.1.0-989107DC1", "3.1.0-989107dc",
            # A commit build's version is one a release tag could carry.
            "main-989107dc1", "03.1.0-989107dc1", "3.1-989107dc1",
            "3.1.0.0-989107dc1", "3.1.0--989107dc1", "3.1.0-alpha_1-989107dc1",
            "-989107dc1",
        ):
            with self.assertRaisesRegex(ca.Refused, "not a name core's xtask gives a build"):
                ca.resolve_suffix(name)
        self.assertEqual(self.asked, [])


class ManifestTests(TmpCase):
    def write(self, text):
        p = self.tmp / ca.MANIFEST
        p.write_text(text, encoding="ascii")
        return p

    def test_the_line_for_the_name_gives_its_digest(self):
        m = self.write(f"{'a' * 64}  shekyl-x.zip\n{'b' * 64}  other\n")
        self.assertEqual(ca.manifest_digest(m, "shekyl-x.zip"), "a" * 64)

    def test_a_missing_line_is_refused(self):
        m = self.write(f"{'b' * 64}  other\n")
        with self.assertRaisesRegex(ca.Refused, "0 line"):
            ca.manifest_digest(m, "shekyl-x.zip")

    def test_a_duplicate_line_is_refused(self):
        m = self.write(f"{'a' * 64}  x\n{'b' * 64}  x\n")
        with self.assertRaisesRegex(ca.Refused, "2 line"):
            ca.manifest_digest(m, "x")

    def test_a_malformed_line_is_refused(self):
        m = self.write("not a digest line\n")
        with self.assertRaisesRegex(ca.Refused, "malformed"):
            ca.manifest_digest(m, "x")


class UnpackPlaceTests(TmpCase):
    def test_an_archive_is_placed_for_tauri_with_tor_executable(self):
        archives = self.tmp / "archives"
        archives.mkdir()
        tar_bz2(archives / "shekyl-x86_64-linux-gnu-df9910ecb.tar.bz2", linux_members())
        bins = self.tmp / "binaries"
        args = type("A", (), dict(
            archives=archives, host="x86_64-linux-gnu",
            tauri_triple="x86_64-unknown-linux-gnu", binaries=bins,
        ))
        ca.place_cmd(args)
        self.assertEqual((bins / "shekyld-x86_64-unknown-linux-gnu").read_bytes(), b"daemon")
        self.assertEqual(sorted(p.name for p in (bins / "tor").iterdir()), ["libevent-2.1.so.7", "tor"])
        if os.name != "nt":
            self.assertTrue(os.stat(bins / "tor" / "tor").st_mode & 0o100)

    def test_placing_over_an_existing_tor_is_refused(self):
        root = self.tmp / "root"
        for d in ("tor", "tor-licenses"):
            (root / d).mkdir(parents=True)
        (root / "shekyld").write_bytes(b"d")
        bins = self.tmp / "binaries"
        (bins / "tor").mkdir(parents=True)
        with self.assertRaisesRegex(ca.Refused, "clean tree"):
            ca.place(root, "x86_64-linux-gnu", "t", bins)

    def test_an_archive_without_tor_is_refused(self):
        root = self.tmp / "root"
        (root / "tor-licenses").mkdir(parents=True)
        (root / "shekyld").write_bytes(b"d")
        with self.assertRaisesRegex(ca.Refused, "no tor/"):
            ca.place(root, "x86_64-linux-gnu", "t", self.tmp / "b")

    def test_the_windows_sidecar_takes_the_exe(self):
        root = self.tmp / "root"
        for d in ("tor", "tor-licenses"):
            (root / d).mkdir(parents=True)
        (root / "shekyld.exe").write_bytes(b"pe")
        out = ca.place(root, "x86_64-w64-mingw32", "x86_64-pc-windows-msvc", self.tmp / "b")
        self.assertEqual(out.name, "shekyld-x86_64-pc-windows-msvc.exe")

    def test_two_top_level_entries_are_refused(self):
        a = self.tmp / "shekyl-x86_64-linux-gnu-x.tar.bz2"
        members = linux_members()
        members["stray"] = (b"x", 0o644)
        tar_bz2(a, members)
        with self.assertRaisesRegex(ca.Refused, "one top-level directory"):
            ca.unpack(a, self.tmp / "u")

    def test_a_zip_member_leaving_the_directory_is_refused(self):
        a = self.tmp / "shekyl-x86_64-w64-mingw32-x.zip"
        with zipfile.ZipFile(a, "w") as z:
            z.writestr("../evil", b"x")
        with self.assertRaisesRegex(ca.Refused, "unsafe member"):
            ca.unpack(a, self.tmp / "u")

    def test_two_archives_for_one_host_are_refused(self):
        for suffix in ("a", "b"):
            (self.tmp / f"shekyl-x86_64-linux-gnu-{suffix}.tar.bz2").write_bytes(b"")
        with self.assertRaisesRegex(ca.Refused, "2 archive"):
            ca.archive_for(self.tmp, "x86_64-linux-gnu")


def fake_runtime():
    """A 64-byte ELF64 header with no section headers: the runtime ends at 64."""
    head = bytearray(64)
    head[:6] = b"\x7fELF\x02\x01"
    head[0x28:0x30] = (64).to_bytes(8, "little")
    return bytes(head)


class LaunchEnvTests(unittest.TestCase):
    PARENT = {"PATH": "/usr/bin", "LD_LIBRARY_PATH": "/elsewhere", "SystemRoot": "C:\\Windows"}

    def test_linux_points_the_loader_at_tor_s_own_directory_only(self):
        env = ca.launch_env(Path("/b/tor/tor"), Path("/t/blank"), "linux", self.PARENT)
        self.assertEqual(env, {"OPENSSL_CONF": "/t/blank", "LD_LIBRARY_PATH": "/b/tor"})

    def test_windows_carries_system_root_and_nothing_else_of_the_parent(self):
        env = ca.launch_env(Path("/b/tor/tor.exe"), Path("/t/blank"), "win32", self.PARENT)
        self.assertEqual(env, {"OPENSSL_CONF": "/t/blank", "SystemRoot": "C:\\Windows"})

    def test_macos_takes_nothing_from_the_parent(self):
        env = ca.launch_env(Path("/b/tor/tor"), Path("/t/blank"), "darwin", self.PARENT)
        self.assertEqual(env, {"OPENSSL_CONF": "/t/blank"})


class DaemonScratchTests(unittest.TestCase):
    """The scratch data directory `check-installed` gives the daemon has no
    directory above it that another account can write: the daemon refuses
    one, sticky or not (core's `config.data-dir.ancestor-writable`). Red
    edit: make it under the system temporary directory, and on Linux `/tmp`
    is found here."""

    @unittest.skipIf(os.name == "nt", "the daemon's ancestor rule is POSIX's")
    def test_no_directory_above_the_scratch_is_writable_by_another_account(self):
        with tempfile.TemporaryDirectory(prefix="core-archive-", dir=ca.daemon_scratch_parent()) as d:
            me = os.geteuid()
            for dir_ in [Path(d), *Path(d).parents]:
                st = os.stat(dir_)
                # The daemon's own predicate (shekyl-daemon-config's
                # `Entry::writer`): an owner other than root or this account
                # can write, because an owner can change the mode.
                others_write = bool(st.st_mode & 0o022) or st.st_uid not in (0, me)
                self.assertFalse(others_write, f"{dir_}: mode {st.st_mode & 0o7777:04o} uid {st.st_uid}")

    def test_windows_keeps_the_account_s_own_temporary_directory(self):
        self.assertIsNone(ca.daemon_scratch_parent("nt"))


class ElfTests(unittest.TestCase):
    def test_the_runtime_ends_after_its_section_headers(self):
        head = bytearray(fake_runtime())
        head[0x28:0x30] = (1000).to_bytes(8, "little")
        head[0x3A:0x3C] = (64).to_bytes(2, "little")
        head[0x3C:0x3E] = (3).to_bytes(2, "little")
        self.assertEqual(ca.elf_end(bytes(head)), 1000 + 64 * 3)

    def test_a_file_that_is_not_elf64_is_refused(self):
        with self.assertRaisesRegex(ca.Refused, "not a 64-bit"):
            ca.elf_end(b"MZ" + bytes(62))


@unittest.skipUnless(shutil.which("mksquashfs") and shutil.which("unsquashfs"), "squashfs-tools is not installed")
class AppImageTests(TmpCase):
    def setUp(self):
        super().setUp()
        root = self.tmp / "root"
        (root / "usr" / "bin").mkdir(parents=True)
        (root / "usr" / "bin" / "app").write_bytes(b"app")
        image = self.tmp / "image.sqfs"
        subprocess.run(["mksquashfs", str(root), str(image), "-quiet", "-comp", "gzip"],
                       check=True, capture_output=True)
        self.appimage = self.tmp / "app.AppImage"
        self.appimage.write_bytes(fake_runtime() + image.read_bytes())
        self.bins = self.tmp / "binaries"
        (self.bins / "tor").mkdir(parents=True)
        (self.bins / "tor" / "tor").write_bytes(b"pinned tor")
        (self.bins / "tor" / "tor").chmod(0o755)
        (self.bins / "tor-licenses").mkdir()
        (self.bins / "tor-licenses" / "tor.txt").write_bytes(b"licence")
        self.conf = self.tmp / "tauri.conf.json"
        self.conf.write_text('{"productName": "Shekyl Wallet"}', encoding="utf-8")

    def args(self, **kw):
        return type("A", (), dict(appimage=self.appimage, binaries=self.bins, tauri_conf=self.conf, **kw))

    def test_tor_goes_in_under_the_resource_directory_with_the_runtime_kept(self):
        ca.appimage_add_tor(self.args())
        self.assertEqual(self.appimage.read_bytes()[:64], fake_runtime())
        out = self.tmp / "out"
        ca.appimage_unpack(type("A", (), dict(appimage=self.appimage, dest=out)))
        tor = out / "usr" / "lib" / "Shekyl Wallet" / "tor" / "tor"
        self.assertEqual(tor.read_bytes(), b"pinned tor")
        self.assertTrue(os.stat(tor).st_mode & 0o100)
        self.assertEqual((out / "usr" / "bin" / "app").read_bytes(), b"app")
        self.assertTrue((out / "usr" / "lib" / "Shekyl Wallet" / "tor-licenses" / "tor.txt").is_file())

    def test_an_appimage_that_already_holds_tor_is_refused(self):
        ca.appimage_add_tor(self.args())
        with self.assertRaisesRegex(ca.Refused, "already holds tor/"):
            ca.appimage_add_tor(self.args())

    def test_an_appimage_with_no_squashfs_after_its_runtime_is_refused(self):
        self.appimage.write_bytes(fake_runtime() + b"not a squashfs")
        with self.assertRaisesRegex(ca.Refused, "no squashfs"):
            ca.appimage_add_tor(self.args())


@unittest.skipUnless(shutil.which("gpg"), "gpg is not installed")
class SignatureTests(TmpCase):
    def key(self, home, name):
        env = dict(os.environ, GNUPGHOME=str(home))
        subprocess.run(
            ["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase", "",
             "--quick-gen-key", name, "ed25519", "sign", "1d"],
            env=env, check=True, capture_output=True,
        )
        out = subprocess.run(
            ["gpg", "--batch", "--with-colons", "--list-keys", name],
            env=env, check=True, capture_output=True, text=True,
        ).stdout
        fpr = next(ln.split(":")[9] for ln in out.splitlines() if ln.startswith("fpr:"))
        block = subprocess.run(
            ["gpg", "--batch", "--armor", "--export", name],
            env=env, check=True, capture_output=True, text=True,
        ).stdout
        return env, fpr, block

    def setUp(self):
        super().setUp()
        home = self.tmp / "gnupg"
        home.mkdir(mode=0o700)
        self.env, self.fpr, self.block = self.key(home, "signer@example.invalid")
        self.manifest = self.tmp / ca.MANIFEST
        self.manifest.write_text(f"{'a' * 64}  x\n", encoding="ascii")
        self.signature = self.tmp / ca.SIGNATURE
        subprocess.run(
            ["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--armor",
             "--detach-sign", "--output", str(self.signature), str(self.manifest)],
            env=self.env, check=True, capture_output=True,
        )

    def tearDown(self):
        subprocess.run(["gpgconf", "--kill", "gpg-agent"], env=self.env, capture_output=True)
        super().tearDown()

    def test_the_pinned_signer_verifies(self):
        ca.check_manifest_signature(self.manifest, self.signature, self.block, self.fpr)

    def test_a_signature_by_another_key_is_refused(self):
        with self.assertRaisesRegex(ca.Refused, "not the pinned subkey"):
            ca.check_manifest_signature(self.manifest, self.signature, self.block, "F" * 40)

    def test_an_edited_manifest_is_refused(self):
        self.manifest.write_text(f"{'b' * 64}  x\n", encoding="ascii")
        with self.assertRaisesRegex(ca.Refused, "does not verify"):
            ca.check_manifest_signature(self.manifest, self.signature, self.block, self.fpr)


if __name__ == "__main__":
    unittest.main()
