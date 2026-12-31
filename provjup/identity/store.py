"""The student's identity store on a hub: one `0600` file in a `0700` folder.

On a desktop the master secret lives in the OS credential vault. A JupyterHub server has none,
so the monorepo's `key-management.md` §4.4 (request 4, monorepo PR #49) puts it here:

- a `0600` file inside a `0700` folder in the Jupyter data directory, outside every assignment
  folder;
- never in a workspace, `.provenance/`, a log, a bundle, `localStorage`, IndexedDB or cookies;
- in browser memory only while deriving the key.

This is the hub side of the frontend's `SecretStore` seam, ported from VS Code's
`SecretStorage` (`get`, `store`, `delete` by key). It holds the master secret and the
enrollment credentials together, as VS Code does, so a lost file reads as "not enrolled" rather
than as half an identity. The values are opaque strings: nothing here reads or builds them.
"""

from __future__ import annotations

import json
import os
import secrets
import stat
from pathlib import Path
from typing import Any

STORE_DIR_NAME = "provjup-identity"
STORE_FILE_NAME = "identity.json"
DIR_MODE = 0o700
FILE_MODE = 0o600


def default_store_dir() -> Path:
    """`<Jupyter data directory>/provjup-identity`, in the student's home directory on a hub."""
    from jupyter_core.paths import jupyter_data_dir

    return Path(jupyter_data_dir()) / STORE_DIR_NAME


def store_is_inside(store_dir: Path, folder: Path) -> bool:
    """Whether `folder` (an assignment folder) contains the store. Activation refuses if so."""
    return store_dir.resolve().is_relative_to(folder.resolve())


class IdentityStore:
    """String values by key, in one private file. Every write replaces the file atomically."""

    def __init__(self, directory: Path) -> None:
        self._dir = directory
        self._file = directory / STORE_FILE_NAME

    @property
    def path(self) -> Path:
        return self._file

    def get(self, key: str) -> str | None:
        value = self._read().get(key)
        return value if isinstance(value, str) else None

    def store(self, key: str, value: str) -> None:
        values = self._read()
        values[key] = value
        self._write(values)

    def delete(self, key: str) -> None:
        values = self._read()
        if key in values:
            del values[key]
            self._write(values)

    def _read(self) -> dict[str, Any]:
        if not self._file.exists():
            return {}
        self._make_private()
        data: Any = json.loads(self._file.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError(f"{self._file} is not a JSON object")
        return data

    def _write(self, values: dict[str, Any]) -> None:
        self._dir.parent.mkdir(parents=True, exist_ok=True)
        self._dir.mkdir(mode=DIR_MODE, exist_ok=True)
        self._make_private()
        data = json.dumps(values, sort_keys=True).encode("utf-8")
        # Staged in the same private folder, created 0600 from the start, so the secret is
        # never readable by anyone else, not even for a moment.
        temp = self._dir / f".{STORE_FILE_NAME}.{secrets.token_hex(8)}.tmp"
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | _O_BINARY, FILE_MODE)
        try:
            with os.fdopen(fd, "wb") as file:
                file.write(data)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temp, self._file)
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
        os.chmod(self._file, FILE_MODE)

    def _make_private(self) -> None:
        """Refuse a linked folder, and tighten modes a umask or a copy loosened."""
        if self._dir.is_symlink():
            raise PermissionError(f"{self._dir} must not be a symlink")
        if stat.S_IMODE(self._dir.stat().st_mode) != DIR_MODE:
            os.chmod(self._dir, DIR_MODE)
        if self._file.exists() and stat.S_IMODE(self._file.stat().st_mode) != FILE_MODE:
            os.chmod(self._file, FILE_MODE)


_O_BINARY: int = getattr(os, "O_BINARY", 0)
