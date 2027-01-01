"""Writes the rolling seal's files into `<assignment>/.provenance/`. The browser builds the bytes.

Ported from VS Code's `atomicWriteFilePair` (used by `io/rolling-seal-writer.ts`) and
`io/git-attributes-writer.ts`.

**The pair.** `manifest-<session>.json` and `.sig` are staged first: both temp files are written
and fsynced before either rename, so only the two renames are left between them. POSIX cannot
rename two files at once, so a reader looking between the renames sees a new `.json` beside
the old `.sig`; staging first shrinks that window to one syscall. A temp file that was never
renamed is removed. One already renamed is kept: it is a complete, fsynced file.

Temp files are staged in the assignment folder rather than in `.provenance/`, as in
`fs/atomic_write.py`, so Otter's export never lists a temp file that is then renamed away.

**No mkdir.** `.provenance/` is created by the log. If a `git checkout` removed it, the log this
seal would claim is gone too, and recreating the folder would leave a seal over a missing log.
The write is refused instead, and recording goes on.

**`.gitattributes`** is created exclusively and never overwritten: it may be a partner's, the
course's or the student's. If one is already there its text is returned, so the browser can
check it with log-core and warn when it does not protect the logs. A `.gitattributes` that is a
symbolic link is reported with `link` and is not read: git (2.32 and later) ignores an in-tree
`.gitattributes` that is a link, so it protects nothing, whatever it points at.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

from ..fs.atomic_write import _fsync_directory, temp_name
from ..fs.paths import Rejected
from ..fs.slog_append import PROVENANCE_DIR

# log-core's rolling-manifest filename rule. `manifest.json` and `manifest.sig` cannot match.
ROLLING_NAME = re.compile(r"^manifest-([0-9a-f-]+)\.(json|sig)$")
GITATTRIBUTES_NAME = ".gitattributes"
# An existing `.gitattributes` is read only to decide on a warning; this is plenty.
MAX_GITATTRIBUTES_READ = 64 * 1024


@dataclass(frozen=True)
class Staged:
    target: Path
    data: bytes


def check_pair(names: tuple[str, str]) -> Rejected | None:
    """The pair must be one session's `.json` then its `.sig`, by log-core's rule."""
    json_match, sig_match = (ROLLING_NAME.fullmatch(name) for name in names)
    if json_match is None or sig_match is None:
        return Rejected("files must be named manifest-<session>.json and .sig")
    if json_match[2] != "json" or sig_match[2] != "sig" or json_match[1] != sig_match[1]:
        return Rejected("files must be one session's .json, then its .sig")
    return None


def _provenance(folder: Path) -> Path | Rejected:
    provenance = folder / PROVENANCE_DIR
    if provenance.is_symlink():
        return Rejected(".provenance must not be a symlink")
    if not provenance.is_dir():
        return Rejected(".provenance is missing")
    return provenance


def write_pair(folder: Path, files: tuple[tuple[str, bytes], tuple[str, bytes]]) -> Rejected | None:
    """Replace the session's rolling seal in `folder/.provenance/`, both files staged first.

    Raises `OSError` if a disk write fails, after removing every temp file not yet renamed.
    """
    refused = check_pair((files[0][0], files[1][0]))
    if refused is not None:
        return refused
    provenance = _provenance(folder)
    if isinstance(provenance, Rejected):
        return provenance
    targets = [provenance / name for name, _ in files]
    if any(target.is_symlink() for target in targets):
        return Rejected("target must not be a symlink")

    staged: list[tuple[Path, Path]] = []
    renamed = 0
    try:
        for (name, data), target in zip(files, targets, strict=True):
            temp = folder / temp_name(name)
            with open(temp, "xb") as out:
                staged.append((temp, target))
                out.write(data)
                out.flush()
                os.fsync(out.fileno())
        for temp, target in staged:
            os.replace(temp, target)
            renamed += 1
    except BaseException:
        for temp, _ in staged[renamed:]:
            temp.unlink(missing_ok=True)
        raise
    _fsync_directory(provenance)
    return None


@dataclass(frozen=True)
class GitAttributes:
    """What happened. `existing` is the text already there, when it was not created.

    `link` marks an existing `.gitattributes` that is a symbolic link, which git ignores.
    """

    kind: str  # "created" | "already_present" | "failed"
    existing: str | None = None
    message: str | None = None
    link: bool | None = None


def ensure_gitattributes(folder: Path, data: bytes) -> GitAttributes | Rejected:
    """Create `folder/.provenance/.gitattributes` if it is not there. Never overwrites."""
    provenance = _provenance(folder)
    if isinstance(provenance, Rejected):
        return provenance
    path = provenance / GITATTRIBUTES_NAME
    try:
        # Exclusive: the kernel decides a race between two recorders, and an existing file
        # (or a link, even a dangling one) is never truncated.
        with open(path, "xb") as out:
            out.write(data)
        return GitAttributes("created")
    except FileExistsError:
        pass
    except OSError as error:
        return GitAttributes("failed", message=str(error.strerror or error))

    if path.is_symlink():
        # Left alone and not read through: git never reads it, so it protects nothing.
        return GitAttributes("already_present", link=True)
    try:
        with open(path, "rb") as existing:
            text = existing.read(MAX_GITATTRIBUTES_READ).decode("utf-8", errors="replace")
    except OSError as error:
        return GitAttributes("failed", message=str(error.strerror or error))
    return GitAttributes("already_present", existing=text)
