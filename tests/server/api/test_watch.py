"""Tests for provjup/api/watch.py."""

from __future__ import annotations

import asyncio
import io
import json
import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from jupyter_events import EventLogger

from provjup.api.watch import (
    SCHEMA,
    SCHEMA_ID,
    WatchService,
    event_data,
    parse_watch,
)
from provjup.fs.paths import Rejected
from provjup.watch.fs_watcher import Notice


def test_parses_a_root() -> None:
    assert parse_watch(json.dumps({"root": "hw1"}).encode()) == "hw1"
    assert parse_watch(json.dumps({"root": ""}).encode()) == ""


@pytest.mark.parametrize("body", [b"nope", b"[]", b"{}", json.dumps({"root": 1}).encode()])
def test_rejects_malformed_requests(body: bytes) -> None:
    assert isinstance(parse_watch(body), Rejected)


class _FakeWatcher:
    def __init__(self, root: Path, on_batch: Callable[[list[Notice]], None]) -> None:
        self.root = root
        self.on_batch = on_batch
        self.started = self.stopped = False

    def start(self) -> None:
        self.started = True

    def stop(self) -> None:
        self.stopped = True


def _service(
    server: Path, emitted: list[dict[str, Any]], max_roots: int = 32
) -> tuple[WatchService, list[_FakeWatcher]]:
    made: list[_FakeWatcher] = []

    def factory(root: Path, _server: Path, on_batch: Any, _loop: Any) -> Any:
        made.append(_FakeWatcher(root, on_batch))
        return made[-1]

    return WatchService(server, emitted.append, max_roots=max_roots, watcher_factory=factory), made


def test_watches_a_folder_once_and_reports_its_batches(tmp_path: Path) -> None:
    (tmp_path / "hw1").mkdir()
    emitted: list[dict[str, Any]] = []
    service, made = _service(tmp_path, emitted)
    loop = asyncio.new_event_loop()
    try:
        assert service.watch("hw1", loop) is None
        assert service.watch("hw1/", loop) is None  # the same folder
    finally:
        loop.close()
    assert len(made) == 1 and made[0].started
    made[0].on_batch([Notice("file", "hw1/a.py", "modify", 7)])
    assert emitted == [
        {
            "root": "hw1",
            "changes": [{"kind": "file", "path": "hw1/a.py", "op": "modify", "seen_ms": 7}],
        }
    ]
    service.stop()
    assert made[0].stopped


def test_covers_a_watched_folder_and_what_is_inside_it(tmp_path: Path) -> None:
    (tmp_path / "hw1" / "src").mkdir(parents=True)
    (tmp_path / "hw10").mkdir()
    service, _ = _service(tmp_path, [])
    loop = asyncio.new_event_loop()
    try:
        assert service.covers(tmp_path / "hw1") is False
        assert service.watch("hw1", loop) is None
    finally:
        loop.close()
    assert service.covers(tmp_path / "hw1") is True
    assert service.covers(tmp_path / "hw1" / "src") is True
    assert service.covers(tmp_path / "hw10") is False
    assert service.covers(tmp_path) is False


def test_the_server_root_itself_is_reported_as_empty(tmp_path: Path) -> None:
    emitted: list[dict[str, Any]] = []
    service, made = _service(tmp_path, emitted)
    loop = asyncio.new_event_loop()
    try:
        assert service.watch("", loop) is None
    finally:
        loop.close()
    made[0].on_batch([Notice("file", "a.py", "create", 1)])
    assert emitted[0]["root"] == ""


@pytest.mark.parametrize("root", ["../x", "/etc", "missing", "file.txt"])
def test_refuses_what_is_not_a_folder_inside_the_server(tmp_path: Path, root: str) -> None:
    (tmp_path / "file.txt").write_text("x")
    service, made = _service(tmp_path, [])
    loop = asyncio.new_event_loop()
    try:
        assert isinstance(service.watch(root, loop), Rejected)
    finally:
        loop.close()
    assert made == []


def test_caps_the_number_of_watched_folders(tmp_path: Path) -> None:
    for name in ("a", "b"):
        (tmp_path / name).mkdir()
    service, _ = _service(tmp_path, [], max_roots=1)
    loop = asyncio.new_event_loop()
    try:
        assert service.watch("a", loop) is None
        assert isinstance(service.watch("b", loop), Rejected)
    finally:
        loop.close()


def test_a_batch_is_a_valid_event_on_the_event_stream() -> None:
    sink = io.StringIO()
    logger = EventLogger()
    logger.register_event_schema(SCHEMA)
    logger.register_handler(logging.StreamHandler(sink))
    data = event_data(
        "hw1",
        [
            Notice("git", "course/.git/refs/heads/main", "modify", 1),
            Notice("file", "hw1/a.py", "create", 2),
        ],
    )
    logger.emit(schema_id=SCHEMA_ID, data=data)
    sent = json.loads(sink.getvalue())
    assert sent["__schema__"] == SCHEMA_ID
    assert sent["changes"] == data["changes"]
