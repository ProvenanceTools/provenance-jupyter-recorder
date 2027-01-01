"""Tests for provjup/seal/write.py: the rolling seal's pair write and `.gitattributes`."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from provjup.fs.paths import Rejected
from provjup.seal.write import GitAttributes, check_pair, ensure_gitattributes, write_pair

SESSION = "0f8e2a4c-1b3d-4e5f-9a7b-6c8d0e2f4a1b"
JSON = f"manifest-{SESSION}.json"
SIG = f"manifest-{SESSION}.sig"
Pair = tuple[tuple[str, bytes], tuple[str, bytes]]
POSIX = pytest.mark.skipif(sys.platform == "win32", reason="needs POSIX links")


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    (tmp_path / ".provenance").mkdir()
    (tmp_path / ".provenance-manifest").write_text("{}")
    return tmp_path


def _pair(json: bytes = b'{"a":1}', sig: bytes = b"ab") -> Pair:
    return ((JSON, json), (SIG, sig))


def test_writes_both_files_and_replaces_them_whole(folder: Path) -> None:
    assert write_pair(folder, _pair()) is None
    assert write_pair(folder, _pair(b"{}", b"cd")) is None
    assert (folder / ".provenance" / JSON).read_bytes() == b"{}"
    assert (folder / ".provenance" / SIG).read_bytes() == b"cd"
    assert sorted(p.name for p in folder.iterdir()) == [".provenance", ".provenance-manifest"]


@pytest.mark.parametrize(
    "names",
    [
        ("manifest.json", "manifest.sig"),
        (JSON, "manifest.sig"),
        (SIG, JSON),
        (JSON, "manifest-abc.sig"),
        (f"manifest-{SESSION.upper()}.json", f"manifest-{SESSION.upper()}.sig"),
        ("../manifest-a.json", "manifest-a.sig"),
        ("session-a.slog", "manifest-a.sig"),
    ],
)
def test_names_only_one_sessions_rolling_pair(names: tuple[str, str]) -> None:
    assert isinstance(check_pair(names), Rejected)


def test_accepts_the_rolling_pair() -> None:
    assert check_pair((JSON, SIG)) is None


def test_never_creates_a_missing_provenance_folder(tmp_path: Path) -> None:
    result = write_pair(tmp_path, _pair())
    assert result == Rejected(".provenance is missing")
    assert not (tmp_path / ".provenance").exists()


def test_stages_both_files_before_renaming_either(
    folder: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[list[str]] = []
    real_replace = os.replace

    def replace(src: str | Path, dst: str | Path) -> None:
        seen.append(sorted(p.name for p in folder.iterdir() if p.name.endswith(".tmp")))
        real_replace(src, dst)

    monkeypatch.setattr(os, "replace", replace)
    write_pair(folder, _pair())
    assert len(seen[0]) == 2  # both temps were on disk before the first rename
    assert len(seen[1]) == 1


def test_a_failed_second_rename_keeps_the_first_file_and_removes_the_other_temp(
    folder: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (folder / ".provenance" / SIG).write_bytes(b"old")
    real_replace = os.replace

    def replace(src: str | Path, dst: str | Path) -> None:
        if str(dst).endswith(".sig"):
            raise OSError(28, "No space left on device")
        real_replace(src, dst)

    monkeypatch.setattr(os, "replace", replace)
    with pytest.raises(OSError):
        write_pair(folder, _pair())
    assert (folder / ".provenance" / JSON).read_bytes() == b'{"a":1}'
    assert (folder / ".provenance" / SIG).read_bytes() == b"old"
    assert not [p for p in folder.iterdir() if p.name.endswith(".tmp")]


def test_a_failed_stage_renames_nothing(folder: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = 0
    real_fsync = os.fsync

    def fsync(fd: int) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError(5, "I/O error")
        real_fsync(fd)

    monkeypatch.setattr(os, "fsync", fsync)
    with pytest.raises(OSError):
        write_pair(folder, _pair())
    assert list((folder / ".provenance").iterdir()) == []
    assert not [p for p in folder.iterdir() if p.name.endswith(".tmp")]


@POSIX
def test_refuses_symlinked_folders_and_targets(
    folder: Path, tmp_path_factory: pytest.TempPathFactory
) -> None:
    (folder / ".provenance" / SIG).symlink_to(folder / "elsewhere")
    assert write_pair(folder, _pair()) == Rejected("target must not be a symlink")
    other = tmp_path_factory.mktemp("other")
    (other / ".provenance-manifest").write_text("{}")
    (other / ".provenance").symlink_to(folder / ".provenance")
    assert write_pair(other, _pair()) == Rejected(".provenance must not be a symlink")


def test_creates_gitattributes_once_and_never_overwrites(folder: Path) -> None:
    assert ensure_gitattributes(folder, b"* -text\n") == GitAttributes("created")
    assert ensure_gitattributes(folder, b"other\n") == GitAttributes(
        "already_present", existing="* -text\n"
    )
    assert (folder / ".provenance" / ".gitattributes").read_bytes() == b"* -text\n"


def test_returns_a_students_own_gitattributes_untouched(folder: Path) -> None:
    (folder / ".provenance" / ".gitattributes").write_bytes(b"*.slog text\n")
    outcome = ensure_gitattributes(folder, b"* -text\n")
    assert outcome == GitAttributes("already_present", existing="*.slog text\n")
    assert (folder / ".provenance" / ".gitattributes").read_bytes() == b"*.slog text\n"


def test_gitattributes_never_creates_the_provenance_folder(tmp_path: Path) -> None:
    assert ensure_gitattributes(tmp_path, b"* -text\n") == Rejected(".provenance is missing")


@POSIX
def test_a_linked_gitattributes_is_reported_as_a_link_and_neither_replaced_nor_read(
    folder: Path, tmp_path: Path
) -> None:
    # Git ignores an in-tree .gitattributes that is a link, so the browser must warn.
    target = tmp_path / "shared.gitattributes"
    target.write_bytes(b"* -text\n")
    (folder / ".provenance" / ".gitattributes").symlink_to(target)
    assert ensure_gitattributes(folder, b"* -text\n") == GitAttributes("already_present", link=True)
    (folder / ".provenance" / ".gitattributes").unlink()
    (folder / ".provenance" / ".gitattributes").symlink_to(tmp_path / "nowhere")
    assert ensure_gitattributes(folder, b"* -text\n") == GitAttributes("already_present", link=True)
    assert not (tmp_path / "nowhere").exists()


def test_a_gitattributes_it_cannot_create_fails_without_raising(
    folder: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: object, **__: object) -> None:
        raise PermissionError(13, "Permission denied")

    monkeypatch.setattr("builtins.open", refuse)
    outcome = ensure_gitattributes(folder, b"* -text\n")
    assert outcome == GitAttributes("failed", message="Permission denied")


def _git_at_least(major: int, minor: int) -> bool:
    git = shutil.which("git")
    if git is None:
        return False
    version = subprocess.run([git, "--version"], capture_output=True, text=True).stdout
    found = re.search(r"(\d+)\.(\d+)", version)
    return found is not None and (int(found[1]), int(found[2])) >= (major, minor)


@POSIX
@pytest.mark.skipif(not _git_at_least(2, 32), reason="needs git 2.32 or later")
def test_git_ignores_a_linked_gitattributes_which_is_why_it_is_reported(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    (repo / ".provenance").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(repo)], check=True)

    def text_attribute() -> str:
        result = subprocess.run(
            ["git", "check-attr", "text", "--", ".provenance/session-1.slog"],
            cwd=repo,
            capture_output=True,
            text=True,
            check=True,
        )
        return result.stdout.strip().rsplit(": ", 1)[-1]

    (repo / ".provenance" / ".gitattributes").write_text("* -text\n")
    assert text_attribute() == "unset"  # a real file protects the logs
    (repo / ".provenance" / ".gitattributes").unlink()
    (tmp_path / "shared").write_text("* -text\n")
    (repo / ".provenance" / ".gitattributes").symlink_to(tmp_path / "shared")
    assert text_attribute() == "unspecified"  # the same text behind a link does not
