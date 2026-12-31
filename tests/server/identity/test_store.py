"""Tests for provjup/identity/store.py: the rules of key-management §4.4 (monorepo PR #49)."""

from __future__ import annotations

import os
import stat
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

from provjup.identity.store import (
    STORE_DIR_NAME,
    IdentityStore,
    default_store_dir,
    store_is_inside,
)

POSIX_ONLY = pytest.mark.skipif(
    sys.platform == "win32", reason="POSIX file modes; DataHub servers run Linux"
)
SECRET = "ab" * 32


def _mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


@pytest.fixture
def open_umask() -> Iterator[None]:
    """The loosest umask, so the modes below come from the store, not the environment."""
    previous = os.umask(0)
    try:
        yield
    finally:
        os.umask(previous)


def test_stores_gets_and_deletes_values_across_instances(tmp_path: Path) -> None:
    directory = tmp_path / STORE_DIR_NAME
    IdentityStore(directory).store("provenance.studentMasterSecret", SECRET)
    IdentityStore(directory).store("provenance.studentCredential", '{"v":1}')

    reopened = IdentityStore(directory)
    assert reopened.get("provenance.studentMasterSecret") == SECRET
    assert reopened.get("provenance.studentCredential") == '{"v":1}'
    assert reopened.get("absent") is None

    reopened.delete("provenance.studentMasterSecret")
    assert IdentityStore(directory).get("provenance.studentMasterSecret") is None
    assert IdentityStore(directory).get("provenance.studentCredential") == '{"v":1}'


def test_reading_an_empty_store_creates_nothing(tmp_path: Path) -> None:
    assert IdentityStore(tmp_path / STORE_DIR_NAME).get("any") is None
    assert list(tmp_path.iterdir()) == []


def test_writes_only_the_store_file_inside_its_folder(tmp_path: Path) -> None:
    directory = tmp_path / "data" / STORE_DIR_NAME
    store = IdentityStore(directory)
    store.store("k", SECRET)
    store.store("k2", "v")
    store.delete("k2")
    written = sorted(p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*"))
    assert written == ["data", f"data/{STORE_DIR_NAME}", f"data/{STORE_DIR_NAME}/identity.json"]


@POSIX_ONLY
@pytest.mark.usefixtures("open_umask")
def test_the_file_is_0600_inside_a_0700_folder(tmp_path: Path) -> None:
    store = IdentityStore(tmp_path / STORE_DIR_NAME)
    store.store("provenance.studentMasterSecret", SECRET)
    assert _mode(store.path.parent) == 0o700
    assert _mode(store.path) == 0o600


@POSIX_ONLY
def test_loosened_modes_are_tightened_on_the_next_read(tmp_path: Path) -> None:
    store = IdentityStore(tmp_path / STORE_DIR_NAME)
    store.store("k", SECRET)
    os.chmod(store.path.parent, 0o755)
    os.chmod(store.path, 0o644)
    assert store.get("k") == SECRET
    assert _mode(store.path.parent) == 0o700
    assert _mode(store.path) == 0o600


@POSIX_ONLY
def test_a_linked_store_folder_is_refused(tmp_path: Path) -> None:
    # A link could point the secret into a workspace.
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (tmp_path / STORE_DIR_NAME).symlink_to(workspace, target_is_directory=True)
    with pytest.raises(PermissionError):
        IdentityStore(tmp_path / STORE_DIR_NAME).store("k", SECRET)
    assert list(workspace.iterdir()) == []


def test_the_default_folder_is_in_the_jupyter_data_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JUPYTER_DATA_DIR", str(tmp_path / "share" / "jupyter"))
    assert default_store_dir() == tmp_path / "share" / "jupyter" / STORE_DIR_NAME


def test_detects_an_assignment_folder_that_contains_the_store(tmp_path: Path) -> None:
    home = tmp_path / "home"
    directory = home / ".local" / "share" / "jupyter" / STORE_DIR_NAME
    assert store_is_inside(directory, home)
    assert store_is_inside(directory, directory)
    assert not store_is_inside(directory, home / "course" / "hw01")
    assert not store_is_inside(directory, tmp_path / "home2")
