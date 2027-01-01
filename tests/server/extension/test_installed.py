"""Tests for provjup/extension/installed.py."""

from __future__ import annotations

from pathlib import Path

from provjup.extension.extension_hash import extension_hash
from provjup.extension.installed import InstalledHash, Unavailable, installed_dir


def _labextension(root: Path, marker: str) -> Path:
    directory = root / "provjup"
    (directory / "static").mkdir(parents=True)
    (directory / "package.json").write_text('{"name": "provjup"}')
    (directory / "static" / "remoteEntry.js").write_text(marker)
    return directory


def test_the_first_copy_on_the_search_path_is_the_one_jupyterlab_loads(tmp_path: Path) -> None:
    user, system = tmp_path / "user", tmp_path / "system"
    (user / "other").mkdir(parents=True)
    _labextension(system, "system")
    assert installed_dir([user, system]) == system / "provjup"
    first = _labextension(user, "user")
    assert installed_dir([user, system]) == first


def test_a_folder_without_package_json_is_not_an_installed_labextension(tmp_path: Path) -> None:
    (tmp_path / "provjup").mkdir()
    assert installed_dir([tmp_path, tmp_path / "missing"]) is None


def test_hashes_the_installed_tree(tmp_path: Path) -> None:
    directory = _labextension(tmp_path, "built")
    assert InstalledHash(lambda: directory).get() == extension_hash(directory)


def test_hashes_once_per_server(tmp_path: Path) -> None:
    calls: list[Path] = []

    def compute(directory: Path) -> str:
        calls.append(directory)
        return "ab" * 32

    installed = InstalledHash(lambda: tmp_path, compute)
    assert installed.get() == installed.get() == "ab" * 32
    assert calls == [tmp_path]


def test_a_failure_is_reported_and_tried_again_next_time(tmp_path: Path) -> None:
    outcomes: list[str | OSError] = [OSError(13, "Permission denied"), "cd" * 32]

    def compute(_: Path) -> str:
        outcome = outcomes.pop(0)
        if isinstance(outcome, OSError):
            raise outcome
        return outcome

    installed = InstalledHash(lambda: tmp_path, compute)
    assert installed.get() == Unavailable("could not read the labextension: Permission denied")
    assert installed.get() == "cd" * 32


def test_not_installed_is_unavailable() -> None:
    result = InstalledHash(lambda: None).get()
    assert result == Unavailable("the provjup labextension is not installed")
