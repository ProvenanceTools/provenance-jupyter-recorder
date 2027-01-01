"""Tests for provjup/seal/scan.py: VS Code's walk and read rules, in Python."""

from __future__ import annotations

import hashlib
import os
import sys
from pathlib import Path

import pytest

from provjup.seal.scan import (
    EMPTY_SHA256,
    FileState,
    has_hard_excluded_segment,
    hash_or_empty,
    read_file,
    walk_assignment,
)

POSIX = pytest.mark.skipif(sys.platform == "win32", reason="needs POSIX links, FIFOs or modes")


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _tree(root: Path, files: dict[str, bytes]) -> None:
    for rel, data in files.items():
        path = root.joinpath(*rel.split("/"))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def test_hard_excluded_segments_match_whole_segments_only() -> None:
    assert has_hard_excluded_segment(".git/config")
    assert has_hard_excluded_segment("vendor/lib/.git/HEAD")
    assert has_hard_excluded_segment("hw3/.provenance/manifest-x.json")
    assert not has_hard_excluded_segment(".github/ci.yml")
    assert not has_hard_excluded_segment("my.provenance/x")


def test_walks_every_file_in_sorted_order_skipping_git_and_provenance_at_any_depth(
    tmp_path: Path,
) -> None:
    _tree(
        tmp_path,
        {
            "b.py": b"",
            "a.ipynb": b"",
            "src/z.py": b"",
            "src/.git/HEAD": b"",
            ".git/config": b"",
            ".provenance/session-1.slog": b"",
            "hw3/.provenance/manifest-x.json": b"",
            ".provenance-manifest": b"{}",
        },
    )
    walk = walk_assignment(tmp_path)
    assert walk.paths == [".provenance-manifest", "a.ipynb", "b.py", "src/z.py"]
    assert walk.symlink_paths == [] and not walk.had_unreadable_dir


@POSIX
def test_never_follows_a_link_and_reports_the_ones_it_skipped(tmp_path: Path) -> None:
    _tree(tmp_path, {"real.py": b"x", "sub/inner.py": b"y"})
    (tmp_path / "link.py").symlink_to(tmp_path / "real.py")
    (tmp_path / "loop").symlink_to(tmp_path)  # a cycle, never walked into
    (tmp_path / "sub" / ".git").mkdir()
    (tmp_path / "sub" / ".git" / "l").symlink_to(tmp_path / "real.py")
    walk = walk_assignment(tmp_path)
    assert walk.paths == ["real.py", "sub/inner.py"]
    assert walk.symlink_paths == ["link.py", "loop"]


@POSIX
@pytest.mark.skipif(hasattr(os, "geteuid") and os.geteuid() == 0, reason="root reads anything")
def test_reports_a_folder_it_cannot_list(tmp_path: Path) -> None:
    _tree(tmp_path, {"ok.py": b"", "locked/secret.py": b""})
    (tmp_path / "locked").chmod(0)
    try:
        walk = walk_assignment(tmp_path)
    finally:
        (tmp_path / "locked").chmod(0o700)
    assert walk.paths == ["ok.py"] and walk.had_unreadable_dir


def test_a_present_file_carries_its_hash(tmp_path: Path) -> None:
    _tree(tmp_path, {"hw.py": b"print(1)\n"})
    state = read_file(tmp_path, os.path.realpath(tmp_path), "hw.py")
    assert state == FileState("hw.py", "present", _sha(b"print(1)\n"), "hw.py")


def test_missing_only_when_the_path_does_not_exist(tmp_path: Path) -> None:
    real = os.path.realpath(tmp_path)
    assert read_file(tmp_path, real, "gone.py") == FileState("gone.py", "missing")
    assert read_file(tmp_path, real, "no/such/dir.py") == FileState("no/such/dir.py", "missing")


def test_a_folder_is_unreadable_never_missing(tmp_path: Path) -> None:
    (tmp_path / "src").mkdir()
    assert read_file(tmp_path, os.path.realpath(tmp_path), "src").status == "unreadable"


def test_a_path_escaping_with_dotdot_is_out_of_workspace(tmp_path: Path) -> None:
    root = tmp_path / "hw1"
    root.mkdir()
    (tmp_path / "outside.py").write_bytes(b"x")
    state = read_file(root, os.path.realpath(root), "../outside.py")
    assert state.status == "out_of_workspace"


@POSIX
def test_links_are_followed_for_a_read_but_never_outside_the_folder(tmp_path: Path) -> None:
    root = tmp_path / "hw1"
    root.mkdir()
    (root / "real.py").write_bytes(b"x")
    (root / "inside.py").symlink_to(root / "real.py")
    (tmp_path / "shared.csv").write_bytes(b"1,2")
    (root / "data.csv").symlink_to(tmp_path / "shared.csv")
    (root / "dangling.py").symlink_to(root / "nowhere.py")
    real = os.path.realpath(root)
    assert read_file(root, real, "inside.py") == FileState(
        "inside.py", "present", _sha(b"x"), "real.py"
    )
    assert read_file(root, real, "data.csv").status == "out_of_workspace"
    assert read_file(root, real, "dangling.py").status == "missing"


@POSIX
def test_a_fifo_is_unreadable_and_never_opened(tmp_path: Path) -> None:
    os.mkfifo(tmp_path / "Main.java")
    assert read_file(tmp_path, os.path.realpath(tmp_path), "Main.java").status == "unreadable"


@POSIX
@pytest.mark.skipif(hasattr(os, "geteuid") and os.geteuid() == 0, reason="root reads anything")
def test_a_file_it_may_not_read_is_unreadable(tmp_path: Path) -> None:
    (tmp_path / "hw.py").write_bytes(b"x")
    (tmp_path / "hw.py").chmod(0)
    try:
        state = read_file(tmp_path, os.path.realpath(tmp_path), "hw.py")
    finally:
        (tmp_path / "hw.py").chmod(0o600)
    assert state.status == "unreadable"


def test_a_log_hashes_its_bytes_or_no_bytes_when_gone(tmp_path: Path) -> None:
    (tmp_path / "session-1.slog").write_bytes(b'{"seq":0}\n')
    assert hash_or_empty(tmp_path / "session-1.slog") == _sha(b'{"seq":0}\n')
    assert hash_or_empty(tmp_path / "session-2.slog") == EMPTY_SHA256 == _sha(b"")
