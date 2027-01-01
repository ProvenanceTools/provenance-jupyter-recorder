"""The raw disk facts the rolling seal needs (Task 7.4): the files under an assignment folder,
and what is on disk at a given path.

Ported from the VS Code recorder's `io/workspace-walk.ts` and `io/workspace-file-read.ts`, which
both of its seals share. The browser decides everything else with log-core: each file's role,
which files the manifest lists, when a file may be called `missing`, the manifest and its
signature. This module only reports what is on disk, so nothing here builds a log entry.

The rules are VS Code's, because a file's status is a claim read by staff:

- The walk skips every folder named `.git` or `.provenance` at any depth (a submodule, or a
  nested assignment's signed files), and never follows a link. A link it skips is reported in
  `symlink_paths`, so a link the scope puts under review is not dropped without a trace.
- `missing` means exactly one thing: the path does not exist (`ENOENT`). Anything else that
  stops a read is `unreadable`, and a path that resolves, after every link, outside the
  assignment folder is `out_of_workspace`. Neither is ever `missing`.
- Only a regular file is read: a FIFO would block the read forever.

One difference: each folder is listed in sorted order, so the seal's file list is the same on
every filesystem and every checkpoint. VS Code keeps the operating system's order.
"""

from __future__ import annotations

import errno
import hashlib
import os
import stat
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

HARD_EXCLUDED_SEGMENTS = frozenset({".git", ".provenance"})
_CHUNK = 1024 * 1024


def has_hard_excluded_segment(relative: str) -> bool:
    """True if any `/`-separated segment is exactly `.git` or `.provenance`."""
    return any(segment in HARD_EXCLUDED_SEGMENTS for segment in relative.split("/"))


@dataclass
class Walk:
    paths: list[str] = field(default_factory=list)
    had_unreadable_dir: bool = False
    symlink_paths: list[str] = field(default_factory=list)


def walk_assignment(root: Path, relative: str = "") -> Walk:
    """Every file under `root`, as `/`-separated paths relative to it."""
    walk = Walk()
    try:
        with os.scandir(root.joinpath(*relative.split("/")) if relative else root) as it:
            entries = sorted(it, key=lambda e: e.name.encode("utf-8", "surrogateescape"))
    except OSError:
        walk.had_unreadable_dir = True
        return walk
    for entry in entries:
        child = f"{relative}/{entry.name}" if relative else entry.name
        try:
            if entry.is_symlink():
                if not has_hard_excluded_segment(child):
                    walk.symlink_paths.append(child)
            elif entry.is_dir(follow_symlinks=False):
                if entry.name in HARD_EXCLUDED_SEGMENTS:
                    continue
                inner = walk_assignment(root, child)
                walk.paths.extend(inner.paths)
                walk.symlink_paths.extend(inner.symlink_paths)
                walk.had_unreadable_dir = walk.had_unreadable_dir or inner.had_unreadable_dir
            elif entry.is_file(follow_symlinks=False):
                walk.paths.append(child)
        except OSError:
            walk.had_unreadable_dir = True
    return walk


Status = Literal["present", "missing", "unreadable", "out_of_workspace"]


@dataclass(frozen=True)
class FileState:
    path: str
    status: Status
    sha256: str | None = None
    # A present file's path with every link resolved, relative to the folder, `/`-separated. The
    # seal drops a file named twice under two spellings, as VS Code's does by real path.
    real: str | None = None


def _missing_or_unreadable(path: str, error: OSError) -> FileState:
    return FileState(path, "missing" if error.errno == errno.ENOENT else "unreadable")


def read_file(root: Path, real_root: str, relative: str) -> FileState:
    """What is on disk at `relative`, under `root`. `real_root` is `root` with links resolved."""
    absolute = os.path.join(root, *relative.split("/"))
    try:
        real = os.path.realpath(absolute, strict=True)
    except OSError as error:
        # Not verified, so not opened; classified as the read itself would fail.
        return _missing_or_unreadable(relative, error)
    if real != real_root and not real.startswith(real_root + os.sep):
        return FileState(relative, "out_of_workspace")
    try:
        if not stat.S_ISREG(os.stat(absolute).st_mode):
            return FileState(relative, "unreadable")
        digest = hashlib.sha256()
        with open(absolute, "rb") as source:
            while chunk := source.read(_CHUNK):
                digest.update(chunk)
    except OSError as error:
        return _missing_or_unreadable(relative, error)
    real_relative = Path(os.path.relpath(real, real_root)).as_posix()
    return FileState(relative, "present", digest.hexdigest(), real_relative)


EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


def hash_or_empty(path: Path) -> str:
    """sha256 of a log file, or of no bytes when it cannot be read, as VS Code's seal does:
    a `.slog` removed by a `git checkout` still gives a well-formed hash."""
    try:
        with open(path, "rb") as source:
            digest = hashlib.sha256()
            while chunk := source.read(_CHUNK):
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return EMPTY_SHA256
