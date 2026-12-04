"""Reports changes on disk under an assignment folder, for the frontend's `fs.external_change`.

The server only says what changed and when it saw it. It never reads the files or builds a log
entry: the browser reads the bytes, compares them with its expected content and decides what to
record (decision 6a; CLAUDE.md "provjup/ moves bytes").

Two sources feed one batcher:

- `watchdog`, for immediate notice (decision 14);
- a slow sweep comparing each file's size and mtime, for whatever the watcher misses, such as
  writes NFS does not report. A path the watcher already reported is not reported again by the
  sweep.

Each batch covers `window_s` from its first notice, so a change is never held longer than that.
Within a batch every file gets at most one change (create, modify or delete, from its state
before and after the batch), and a moved git branch comes first, as one `git` entry, so the
browser can mark the files a pull wrote (monorepo request 13). Inside `.git/` only branch refs,
`packed-refs`, `HEAD` and `ORIG_HEAD` count; the rest of `.git/` is dropped.
"""

from __future__ import annotations

import asyncio
import os
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer
from watchdog.observers.api import BaseObserver

Op = Literal["create", "modify", "delete"]

# How long a batch stays open after its first notice. Short enough to keep each change
# separate in time; long enough that a pull's file writes and its ref move share a batch.
BATCH_WINDOW_S = 0.15
# The safety-net sweep. Slow on purpose: the watcher is the fast path.
SWEEP_INTERVAL_S = 10.0
# How long watchdog's threads wait per read. Its default of 1 s held Windows events for up to a
# second and merged two writes into one notice; 0.05 s measured about 55 ms end to end.
OBSERVER_TIMEOUT_S = 0.05

_GIT_REF_FILES = frozenset({"HEAD", "ORIG_HEAD", "packed-refs"})


@dataclass(frozen=True)
class Notice:
    """One observation. `path` is relative to the server root, with forward slashes."""

    kind: Literal["file", "git"]
    path: str
    op: Op
    seen_ms: int


def wall_ms() -> int:
    return time.time_ns() // 1_000_000


def _relative(path: str, base: str) -> str | None:
    try:
        rel = os.path.relpath(path, base)
    except ValueError:  # another drive, on Windows
        return None
    if rel == ".." or rel.startswith(".." + os.sep) or os.path.isabs(rel):
        return None
    return rel.replace(os.sep, "/")


def classify(
    absolute: str, server_root: str, git_dir: str | None
) -> tuple[Literal["file", "git"], str] | None:
    """What a raw path is: a tracked-candidate file, a git ref, or nothing (`None`)."""
    if git_dir is not None:
        in_git = _relative(absolute, git_dir)
        if in_git is not None:
            if in_git.endswith(".lock"):
                return None
            if in_git in _GIT_REF_FILES or in_git.startswith("refs/heads/"):
                rel = _relative(absolute, server_root)
                return None if rel is None else ("git", rel)
            return None
    rel = _relative(absolute, server_root)
    if rel is None or rel == ".":
        return None
    parts = rel.split("/")
    # Any other repository's internals, and JupyterLab's own checkpoint copies.
    if ".git" in parts or ".ipynb_checkpoints" in parts:
        return None
    return ("file", rel)


def merge(notices: Iterable[Notice]) -> list[Notice]:
    """One batch: a single `git` entry first, then at most one change per file, in seen order.

    A file's change comes from whether it existed before the batch (its first notice was not a
    create) and after it (its last notice was not a delete). A file created and deleted inside
    one batch is dropped; one deleted and recreated is a modify.
    """
    git: Notice | None = None
    first: dict[str, Notice] = {}
    last: dict[str, Notice] = {}
    for notice in notices:
        if notice.kind == "git":
            if git is None:
                git = Notice("git", notice.path, "modify", notice.seen_ms)
            continue
        first.setdefault(notice.path, notice)
        last[notice.path] = notice

    files: list[Notice] = []
    for path, start in first.items():
        existed = start.op != "create"
        exists = last[path].op != "delete"
        if existed and exists:
            op: Op = "modify"
        elif exists:
            op = "create"
        elif existed:
            op = "delete"
        else:
            continue
        files.append(Notice("file", path, op, start.seen_ms))
    files.sort(key=lambda n: n.seen_ms)
    return ([git] if git is not None else []) + files


Snapshot = dict[str, tuple[int, int]]


def snapshot(root: Path, server_root: Path) -> Snapshot:
    """Size and mtime of every file under `root`, keyed by server-relative path.

    Skips `.git` and `.ipynb_checkpoints` directories, as `classify` does.
    """
    found: Snapshot = {}
    base = str(server_root)
    for directory, subdirs, files in os.walk(root):
        subdirs[:] = [d for d in subdirs if d not in (".git", ".ipynb_checkpoints")]
        for name in files:
            full = os.path.join(directory, name)
            try:
                st = os.stat(full)
            except OSError:
                continue
            rel = _relative(full, base)
            if rel is not None:
                found[rel] = (st.st_size, st.st_mtime_ns)
    return found


def diff(before: Snapshot, after: Snapshot) -> list[tuple[str, Op]]:
    """What changed between two sweeps, in path order."""
    changes: list[tuple[str, Op]] = []
    for path in sorted(before.keys() | after.keys()):
        if path not in after:
            changes.append((path, "delete"))
        elif path not in before:
            changes.append((path, "create"))
        elif before[path] != after[path]:
            changes.append((path, "modify"))
    return changes


def find_git_dir(root: Path, server_root: Path) -> Path | None:
    """The `.git` directory of the repository holding `root`, searched up to the server root."""
    current = root
    while True:
        candidate = current / ".git"
        if candidate.is_dir():
            return candidate
        if current == server_root or current.parent == current:
            return None
        current = current.parent


class Batcher:
    """Collects notices on the event loop and hands each batch to `on_batch`.

    Runs on one asyncio loop. `call_later` is injected so tests control time.
    """

    def __init__(
        self,
        on_batch: Callable[[list[Notice]], None],
        call_later: Callable[[float, Callable[[], None]], object],
        window_s: float = BATCH_WINDOW_S,
    ) -> None:
        self._on_batch = on_batch
        self._call_later = call_later
        self._window_s = window_s
        self._pending: list[Notice] = []
        # Paths reported since the last sweep, which the sweep then leaves out.
        self.reported: set[str] = set()

    def add(self, notice: Notice) -> None:
        if not self._pending:
            self._call_later(self._window_s, self.flush)
        self._pending.append(notice)
        self.reported.add(notice.path)

    def flush(self) -> None:
        pending, self._pending = self._pending, []
        batch = merge(pending)
        if batch:
            self._on_batch(batch)


class _Handler(FileSystemEventHandler):
    def __init__(self, deliver: Callable[[str, Op, int], None]) -> None:
        self._deliver = deliver

    def on_any_event(self, event: FileSystemEvent) -> None:
        if event.is_directory:
            return
        seen = wall_ms()
        src = os.fsdecode(event.src_path)
        if event.event_type == "created":
            self._deliver(src, "create", seen)
        elif event.event_type == "modified":
            self._deliver(src, "modify", seen)
        elif event.event_type == "deleted":
            self._deliver(src, "delete", seen)
        elif event.event_type == "moved":
            self._deliver(src, "delete", seen)
            self._deliver(os.fsdecode(event.dest_path), "create", seen)


class RootWatcher:
    """Watches one assignment folder (and its repository's refs) until `stop`."""

    def __init__(
        self,
        root: Path,
        server_root: Path,
        on_batch: Callable[[list[Notice]], None],
        loop: asyncio.AbstractEventLoop,
        *,
        window_s: float = BATCH_WINDOW_S,
        sweep_s: float = SWEEP_INTERVAL_S,
        observer_factory: Callable[[], BaseObserver] | None = None,
    ) -> None:
        self._root = root
        self._server_root = server_root
        self._loop = loop
        self._sweep_s = sweep_s
        git_dir = find_git_dir(root, server_root)
        self._git_dir = None if git_dir is None else str(git_dir)
        self._batcher = Batcher(on_batch, loop.call_later, window_s)
        self._observer = (
            Observer(timeout=OBSERVER_TIMEOUT_S) if observer_factory is None else observer_factory()
        )
        self._sweep_task: asyncio.Task[None] | None = None
        self._last: Snapshot = {}

        handler = _Handler(self._from_thread)
        self._observer.schedule(handler, str(root), recursive=True)
        if git_dir is not None and _relative(str(git_dir), str(root)) is None:
            # The repository is above the assignment folder, so its refs need their own watch.
            self._observer.schedule(handler, str(git_dir), recursive=True)

    def start(self) -> None:
        self._last = snapshot(self._root, self._server_root)
        self._observer.start()
        self._sweep_task = self._loop.create_task(self._sweep_forever())

    def stop(self) -> None:
        if self._sweep_task is not None:
            self._sweep_task.cancel()
            self._sweep_task = None
        self._observer.stop()
        self._observer.join(timeout=5)

    def _from_thread(self, absolute: str, op: Op, seen_ms: int) -> None:
        # watchdog calls this on its own thread; the batcher lives on the loop.
        self._loop.call_soon_threadsafe(self.notice, absolute, op, seen_ms)

    def notice(self, absolute: str, op: Op, seen_ms: int) -> None:
        what = classify(absolute, str(self._server_root), self._git_dir)
        if what is not None:
            self._batcher.add(Notice(what[0], what[1], op, seen_ms))

    def sweep(self, current: Snapshot) -> None:
        """Report what changed since the last sweep and the watcher did not already report."""
        reported = set(self._batcher.reported)
        seen = wall_ms()
        for path, op in diff(self._last, current):
            if path not in reported:
                self._batcher.add(Notice("file", path, op, seen))
        self._last = current
        self._batcher.reported = set()

    async def _sweep_forever(self) -> None:
        while True:
            await asyncio.sleep(self._sweep_s)
            current = await self._loop.run_in_executor(
                None, snapshot, self._root, self._server_root
            )
            self.sweep(current)
