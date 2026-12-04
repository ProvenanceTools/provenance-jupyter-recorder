"""Tests for provjup/extension/extension_hash.py, gated by the monorepo's vectors."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from provjup.extension.extension_hash import extension_hash, tree_hash, tree_paths

FIXTURE = Path(__file__).parents[2] / "conformance" / "fixtures" / "extension-hash.json"


def _vectors() -> list[dict[str, Any]]:
    data: Any = json.loads(FIXTURE.read_text(encoding="utf-8"))
    vectors: list[dict[str, Any]] = data["vectors"]
    return vectors


def _files(vector: dict[str, Any]) -> list[tuple[str, bytes]]:
    return [(f["path"], bytes.fromhex(f["content_hex"])) for f in vector["files"]]


def _write_tree(root: Path, files: list[tuple[str, bytes]]) -> None:
    for path, content in files:
        target = root.joinpath(*path.split("/"))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)


def test_the_fixture_has_every_case_including_non_ascii_order() -> None:
    names = {vector["name"] for vector in _vectors()}
    assert {"empty", "single", "ascii_order", "non_ascii_order", "framing"} <= names


@pytest.mark.parametrize("vector", _vectors(), ids=lambda vector: str(vector["name"]))
def test_tree_hash_matches_each_vector(vector: dict[str, Any]) -> None:
    assert tree_hash(_files(vector)) == vector["hash"]


@pytest.mark.parametrize("vector", _vectors(), ids=lambda vector: str(vector["name"]))
def test_a_tree_on_disk_sorts_and_hashes_like_each_vector(
    vector: dict[str, Any], tmp_path: Path
) -> None:
    root = tmp_path / "labextension"
    root.mkdir()
    _write_tree(root, _files(vector))
    assert tree_paths(root) == vector["sorted_paths"]
    assert extension_hash(root) == vector["hash"]


def test_paths_use_forward_slashes_and_byte_order_not_utf16_order(tmp_path: Path) -> None:
    # U+1F600 is above U+FFFF: UTF-16 code-unit order (JavaScript's default sort) puts it
    # before U+FF21; UTF-8 byte order puts it after.
    _write_tree(tmp_path, [("static/\U0001f600.js", b"1"), ("static/Ａ.js", b"2")])
    assert tree_paths(tmp_path) == ["static/Ａ.js", "static/\U0001f600.js"]


def test_a_missing_tree_raises(tmp_path: Path) -> None:
    with pytest.raises(OSError):
        extension_hash(tmp_path / "absent")
