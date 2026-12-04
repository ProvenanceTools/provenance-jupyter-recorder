"""`extension_hash`: the SHA-256 fingerprint of the installed labextension tree.

The byte-order algorithm pinned by the monorepo's `tools/extension-hash.ts` and its
`extension-hash.json` conformance vectors (monorepo request 3):

    sha256 over concat, for each file in ascending UTF-8 byte order of its
    '/'-separated relative path, of UTF-8(path) || 0x00 || file bytes

Paths use `/` on every platform and are hashed as given: no Unicode normalization, no case
folding. The sort key is the path's UTF-8 bytes. Python orders `str` by code point, which is
the same order, but sorting the bytes says what the format means.

The analyzer never recomputes the hash; it checks the value a bundle reports against its
allowlist. So it only has to agree with the release step that publishes the allowlist entry,
and the vectors pin that. This is the one format algorithm in `provjup/` (CLAUDE.md).
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Iterable
from pathlib import Path, PurePath

_READ_CHUNK = 1 << 16


def _sort_key(path: str) -> bytes:
    return path.encode("utf-8")


def tree_hash(files: Iterable[tuple[str, bytes]]) -> str:
    """The hash of files given as `('/'-separated relative path, bytes)`, in any order."""
    digest = hashlib.sha256()
    for path, content in sorted(files, key=lambda file: _sort_key(file[0])):
        digest.update(path.encode("utf-8"))
        digest.update(b"\x00")
        digest.update(content)
    return digest.hexdigest()


def tree_paths(root: Path) -> list[str]:
    """Every file under `root`, as `/`-separated relative paths in hashing order.

    `root` itself is resolved first, because `jupyter labextension develop` installs the
    labextension directory as a link to the package's build output.
    """
    base = root.resolve(strict=True)
    paths: list[str] = []
    for directory, _subdirs, names in os.walk(base):
        for name in names:
            relative = PurePath(os.path.relpath(os.path.join(directory, name), base))
            paths.append(relative.as_posix())
    # A name that is not valid UTF-8 (possible on POSIX) raises here: unexpected, never hashed.
    return sorted(paths, key=_sort_key)


def extension_hash(root: Path) -> str:
    """The `extension_hash` of the labextension tree installed at `root`.

    Reads one file at a time, so the tree is never held in memory. A missing or unreadable
    tree raises `OSError`: the caller decides what the seal reports.
    """
    base = root.resolve(strict=True)
    digest = hashlib.sha256()
    for path in tree_paths(base):
        digest.update(path.encode("utf-8"))
        digest.update(b"\x00")
        with open(base.joinpath(*path.split("/")), "rb") as file:
            while chunk := file.read(_READ_CHUNK):
                digest.update(chunk)
    return digest.hexdigest()
