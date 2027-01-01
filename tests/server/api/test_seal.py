"""Tests for provjup/api/seal.py."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from provjup.api.seal import MAX_PATHS, assignment_folder, hash_all, parse_hash, scan
from provjup.fs.paths import Rejected


def _assignment(tmp_path: Path) -> Path:
    folder = tmp_path / "data100" / "hw1"
    (folder / ".provenance").mkdir(parents=True)
    (folder / ".provenance-manifest").write_text("{}")
    return folder


def test_only_an_assignment_folder_inside_the_root_is_scanned(tmp_path: Path) -> None:
    folder = _assignment(tmp_path)
    assert assignment_folder(tmp_path, "data100/hw1") == folder.resolve()
    assert isinstance(assignment_folder(tmp_path, "data100"), Rejected)
    assert isinstance(assignment_folder(tmp_path, "../x"), Rejected)


def test_scan_reports_the_walk(tmp_path: Path) -> None:
    folder = _assignment(tmp_path)
    (folder / "hw.py").write_text("x")
    (folder / ".provenance" / "session-1.slog").write_text("")
    assert scan(folder) == {
        "paths": [".provenance-manifest", "hw.py"],
        "had_unreadable_dir": False,
        "symlink_paths": [],
    }


def test_hash_reports_each_path_in_order_and_the_logs(tmp_path: Path) -> None:
    folder = _assignment(tmp_path)
    (folder / "hw.py").write_bytes(b"x")
    (folder / ".provenance" / "session-ab.slog").write_bytes(b"line\n")
    result = hash_all(folder, ["hw.py", "gone.py"], ["session-ab.slog", "session-ab.slog.meta"])
    assert result == {
        "files": [
            {
                "path": "hw.py",
                "status": "present",
                "sha256": hashlib.sha256(b"x").hexdigest(),
                "real": "hw.py",
            },
            {"path": "gone.py", "status": "missing", "sha256": None, "real": None},
        ],
        "logs": {
            "session-ab.slog": hashlib.sha256(b"line\n").hexdigest(),
            "session-ab.slog.meta": hashlib.sha256(b"").hexdigest(),
        },
    }


def test_parses_a_hash_request() -> None:
    body = {"dir": "hw1", "paths": ["a.py"], "logs": ["session-1f.slog", "session-1f.slog.meta"]}
    assert parse_hash(json.dumps(body).encode()) == (
        "hw1",
        ["a.py"],
        ["session-1f.slog", "session-1f.slog.meta"],
    )


@pytest.mark.parametrize(
    "body",
    [
        b"not json",
        b"[]",
        json.dumps({"dir": 1, "paths": [], "logs": []}).encode(),
        json.dumps({"dir": "hw1", "paths": "a.py", "logs": []}).encode(),
        json.dumps({"dir": "hw1", "paths": [1], "logs": []}).encode(),
        json.dumps({"dir": "hw1", "paths": [], "logs": ["manifest.json"]}).encode(),
        json.dumps({"dir": "hw1", "paths": [], "logs": ["../session-1.slog"]}).encode(),
        json.dumps({"dir": "hw1", "paths": ["a"] * (MAX_PATHS + 1), "logs": []}).encode(),
    ],
)
def test_rejects_malformed_hash_requests(body: bytes) -> None:
    assert isinstance(parse_hash(body), Rejected)
