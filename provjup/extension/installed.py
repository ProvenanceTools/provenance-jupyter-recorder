"""Finds provjup's own installed labextension and hashes it once per server.

The tree hashed is the one JupyterLab loads: the first `labextensions/provjup` on the search
path, as for every other labextension (`inventory.lab_extensions`). The files cannot change
while the server runs without a restart, so a hash that succeeded is kept. A failure is not
kept, so the next seal tries again.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

from .extension_hash import extension_hash

# `_jupyter_labextension_paths`'s `dest`, and the npm package name.
LABEXTENSION_NAME = "provjup"


@dataclass(frozen=True)
class Unavailable:
    reason: str


def installed_dir(paths: Iterable[Path], name: str = LABEXTENSION_NAME) -> Path | None:
    """The first `name` labextension directory on the search path, as JupyterLab picks it."""
    for root in paths:
        candidate = root / name
        if (candidate / "package.json").is_file():
            return candidate
    return None


class InstalledHash:
    """The installed labextension's `extension_hash`, computed on first use and then kept."""

    def __init__(
        self,
        locate: Callable[[], Path | None],
        compute: Callable[[Path], str] = extension_hash,
    ) -> None:
        self._locate = locate
        self._compute = compute
        self._lock = threading.Lock()
        self._hash: str | None = None

    def get(self) -> str | Unavailable:
        # Requests run on executor threads; the lock keeps two seals from hashing at once.
        with self._lock:
            if self._hash is None:
                directory = self._locate()
                if directory is None:
                    return Unavailable("the provjup labextension is not installed")
                try:
                    self._hash = self._compute(directory)
                except OSError as error:
                    return Unavailable(
                        f"could not read the labextension: {error.strerror or error}"
                    )
            return self._hash
