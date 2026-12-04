"""Tests for provjup/watch/fs_watcher.py."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from provjup.watch.fs_watcher import (
    Batcher,
    Notice,
    RootWatcher,
    classify,
    diff,
    find_git_dir,
    merge,
    snapshot,
)

SERVER = os.path.abspath("srv")


def _abs(*parts: str) -> str:
    return os.path.join(SERVER, *parts)


def _file(path: str, op: Any, seen: int) -> Notice:
    return Notice("file", path, op, seen)


# --- classify ----------------------------------------------------------------------------


def test_a_file_under_the_root_is_a_file() -> None:
    assert classify(_abs("hw1", "a.py"), SERVER, None) == ("file", "hw1/a.py")


def test_paths_outside_the_server_root_are_dropped() -> None:
    assert classify(os.path.abspath("elsewhere/a.py"), SERVER, None) is None
    assert classify(SERVER, SERVER, None) is None


@pytest.mark.parametrize(
    "inside",
    ["refs/heads/main", "refs/heads/topic/x", "packed-refs", "HEAD", "ORIG_HEAD"],
)
def test_branch_refs_are_git(inside: str) -> None:
    git = _abs("course", ".git")
    path = os.path.join(git, *inside.split("/"))
    assert classify(path, SERVER, git) == ("git", f"course/.git/{inside}")


@pytest.mark.parametrize(
    "inside", ["objects/ab/cdef", "index", "refs/heads/main.lock", "refs/remotes/origin/main"]
)
def test_other_git_internals_are_dropped(inside: str) -> None:
    git = _abs("course", ".git")
    assert classify(os.path.join(git, *inside.split("/")), SERVER, git) is None


def test_checkpoints_and_unknown_repositories_are_dropped() -> None:
    assert classify(_abs("hw1", ".ipynb_checkpoints", "a-checkpoint.ipynb"), SERVER, None) is None
    assert classify(_abs("hw1", "sub", ".git", "HEAD"), SERVER, None) is None


# --- merge --------------------------------------------------------------------------------


def test_one_change_per_file_from_its_state_before_and_after() -> None:
    batch = merge(
        [
            _file("a", "modify", 1),
            _file("b", "create", 2),
            _file("a", "modify", 3),
            _file("c", "delete", 4),
            _file("b", "modify", 5),
        ]
    )
    assert batch == [_file("a", "modify", 1), _file("b", "create", 2), _file("c", "delete", 4)]


def test_delete_then_create_is_a_modify_and_create_then_delete_is_nothing() -> None:
    # An editor's atomic save, and a temporary file.
    assert merge([_file("a", "delete", 1), _file("a", "create", 2)]) == [_file("a", "modify", 1)]
    assert merge([_file("t", "create", 1), _file("t", "delete", 2)]) == []


def test_a_moved_branch_comes_first_once() -> None:
    batch = merge(
        [
            _file("hw1/a.py", "modify", 10),
            Notice("git", ".git/refs/heads/main", "modify", 11),
            Notice("git", ".git/ORIG_HEAD", "create", 12),
            _file("hw1/b.py", "create", 13),
        ]
    )
    assert batch == [
        Notice("git", ".git/refs/heads/main", "modify", 11),
        _file("hw1/a.py", "modify", 10),
        _file("hw1/b.py", "create", 13),
    ]


def test_files_keep_the_order_they_were_seen_in() -> None:
    batch = merge([_file("z", "modify", 1), _file("a", "modify", 2)])
    assert [n.path for n in batch] == ["z", "a"]


# --- snapshot and diff -------------------------------------------------------------------


def test_diff_reports_creates_modifies_and_deletes() -> None:
    before = {"a": (1, 1), "b": (1, 1), "c": (1, 1)}
    after = {"a": (1, 1), "b": (2, 1), "d": (1, 1)}
    assert diff(before, after) == [("b", "modify"), ("c", "delete"), ("d", "create")]


def test_a_new_mtime_alone_is_a_modify() -> None:
    assert diff({"a": (1, 1)}, {"a": (1, 2)}) == [("a", "modify")]


def test_snapshot_skips_git_and_checkpoints(tmp_path: Path) -> None:
    root = tmp_path / "hw1"
    (root / ".git").mkdir(parents=True)
    (root / ".git" / "HEAD").write_text("x")
    (root / ".ipynb_checkpoints").mkdir()
    (root / ".ipynb_checkpoints" / "a-checkpoint.ipynb").write_text("x")
    (root / "sub").mkdir()
    (root / "sub" / "a.py").write_text("abc")
    found = snapshot(root, tmp_path)
    assert list(found) == ["hw1/sub/a.py"]
    assert found["hw1/sub/a.py"][0] == 3


# --- find_git_dir --------------------------------------------------------------------------


def test_finds_the_repository_above_the_folder(tmp_path: Path) -> None:
    (tmp_path / "course" / ".git").mkdir(parents=True)
    (tmp_path / "course" / "hw1").mkdir()
    assert find_git_dir(tmp_path / "course" / "hw1", tmp_path) == tmp_path / "course" / ".git"


def test_never_searches_above_the_server_root(tmp_path: Path) -> None:
    (tmp_path / ".git").mkdir()
    (tmp_path / "srv" / "hw1").mkdir(parents=True)
    assert find_git_dir(tmp_path / "srv" / "hw1", tmp_path / "srv") is None


# --- Batcher ------------------------------------------------------------------------------


class _Timers:
    def __init__(self) -> None:
        self.calls: list[tuple[float, Callable[[], None]]] = []

    def call_later(self, delay: float, callback: Callable[[], None]) -> None:
        self.calls.append((delay, callback))

    def fire(self) -> None:
        calls, self.calls = self.calls, []
        for _, callback in calls:
            callback()


def test_a_batch_closes_one_window_after_its_first_notice() -> None:
    timers, batches = _Timers(), list[list[Notice]]()
    batcher = Batcher(batches.append, timers.call_later, 0.15)
    batcher.add(_file("a", "modify", 1))
    batcher.add(_file("a", "modify", 2))
    assert [delay for delay, _ in timers.calls] == [0.15]  # later notices do not extend it
    assert batches == []
    timers.fire()
    assert batches == [[_file("a", "modify", 1)]]
    batcher.add(_file("b", "modify", 3))
    timers.fire()
    assert batches[1] == [_file("b", "modify", 3)]


def test_an_empty_batch_is_not_reported() -> None:
    timers, batches = _Timers(), list[list[Notice]]()
    batcher = Batcher(batches.append, timers.call_later)
    batcher.add(_file("t", "create", 1))
    batcher.add(_file("t", "delete", 2))
    timers.fire()
    assert batches == []


# --- RootWatcher --------------------------------------------------------------------------


class _FakeObserver:
    def __init__(self) -> None:
        self.scheduled: list[tuple[str, bool]] = []
        self.started = self.stopped = False

    def schedule(self, _handler: object, path: str, recursive: bool) -> None:
        self.scheduled.append((path, recursive))

    def start(self) -> None:
        self.started = True

    def stop(self) -> None:
        self.stopped = True

    def join(self, timeout: float) -> None:
        pass


def _watcher(
    root: Path, server: Path, batches: list[list[Notice]], loop: asyncio.AbstractEventLoop
) -> tuple[RootWatcher, _FakeObserver]:
    observer = _FakeObserver()
    watcher = RootWatcher(
        root,
        server,
        batches.append,
        loop,
        window_s=0,
        observer_factory=lambda: observer,  # type: ignore[arg-type,return-value]
    )
    return watcher, observer


def test_watches_a_repository_above_the_folder_too(tmp_path: Path) -> None:
    (tmp_path / "course" / ".git").mkdir(parents=True)
    root = tmp_path / "course" / "hw1"
    root.mkdir()
    loop = asyncio.new_event_loop()
    try:
        _, observer = _watcher(root, tmp_path, [], loop)
    finally:
        loop.close()
    assert observer.scheduled == [(str(root), True), (str(tmp_path / "course" / ".git"), True)]


def test_the_sweep_reports_only_what_the_watcher_missed(tmp_path: Path) -> None:
    root = tmp_path / "hw1"
    root.mkdir()
    (root / "a.py").write_text("a")
    (root / "b.py").write_text("b")

    async def run() -> list[list[Notice]]:
        batches: list[list[Notice]] = []
        watcher, observer = _watcher(root, tmp_path, batches, asyncio.get_running_loop())
        watcher.start()
        assert observer.started
        (root / "a.py").write_text("changed a")
        (root / "b.py").write_text("changed b")
        watcher.notice(str(root / "a.py"), "modify", 5)  # the watcher saw a.py only
        watcher.sweep(snapshot(root, tmp_path))
        await asyncio.sleep(0.01)
        watcher.sweep(snapshot(root, tmp_path))  # nothing new: nothing reported
        await asyncio.sleep(0.01)
        watcher.stop()
        assert observer.stopped
        return batches

    batches = asyncio.run(run())
    assert len(batches) == 1
    assert [(n.path, n.op) for n in batches[0]] == [("hw1/a.py", "modify"), ("hw1/b.py", "modify")]
    assert batches[0][0].seen_ms == 5


def test_a_path_the_sweep_skipped_is_reported_on_its_next_change(tmp_path: Path) -> None:
    root = tmp_path / "hw1"
    root.mkdir()
    (root / "a.py").write_text("a")

    async def run() -> list[list[Notice]]:
        batches: list[list[Notice]] = []
        watcher, _ = _watcher(root, tmp_path, batches, asyncio.get_running_loop())
        watcher.start()
        (root / "a.py").write_text("seen by the watcher")
        watcher.notice(str(root / "a.py"), "modify", 1)
        watcher.sweep(snapshot(root, tmp_path))
        await asyncio.sleep(0.01)
        (root / "a.py").write_text("missed by the watcher, much longer")
        watcher.sweep(snapshot(root, tmp_path))
        await asyncio.sleep(0.01)
        watcher.stop()
        return batches

    batches = asyncio.run(run())
    assert [[(n.path, n.op) for n in b] for b in batches] == [
        [("hw1/a.py", "modify")],
        [("hw1/a.py", "modify")],
    ]


def test_watchdog_reports_a_real_write(tmp_path: Path) -> None:
    # The one test on the real watcher. It waits on the event, not a fixed sleep.
    root = tmp_path / "hw1"
    root.mkdir()

    async def run() -> list[Notice]:
        got: asyncio.Queue[list[Notice]] = asyncio.Queue()
        watcher = RootWatcher(
            root, tmp_path, got.put_nowait, asyncio.get_running_loop(), window_s=0.05
        )
        watcher.start()
        try:
            await asyncio.sleep(0.2)  # let the OS watch settle
            (root / "new.py").write_text("x = 1\n")
            while True:
                batch = await asyncio.wait_for(got.get(), timeout=10)
                hits = [n for n in batch if n.path == "hw1/new.py"]
                if hits:
                    return hits
        finally:
            watcher.stop()

    hits = asyncio.run(run())
    assert hits[0].op in ("create", "modify")
