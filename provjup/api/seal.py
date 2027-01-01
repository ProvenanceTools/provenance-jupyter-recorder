"""The rolling seal's read routes (Task 7.4). Both only report what is on disk.

- POST /provjup/seal/scan: every file under an assignment folder.
  Request body: {"dir": str}
  Response: 200 {"paths": [str], "had_unreadable_dir": bool, "symlink_paths": [str]}
- POST /provjup/seal/hash: what is at each path, and the session's log hashes.
  Request body: {"dir": str, "paths": [str], "logs": [str]}
  Response: 200 {"files": [{"path": str, "status": str, "sha256": str | null, "real": str | null}],
                 "logs": {name: sha256}}

`dir` is the assignment folder, relative to the server root; paths are relative to it, with
`/` separators. `logs` names the session's `.slog` and `.slog.meta` in its `.provenance/`; a log
that cannot be read hashes as no bytes, as in VS Code. Either route answers 400 {"error": reason}
for a refused folder or a malformed request. Reading runs off the event loop.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from dataclasses import asdict
from pathlib import Path
from typing import Any

import tornado.web
from jupyter_server.base.handlers import APIHandler

from ..fs.paths import Rejected, resolve_inside
from ..fs.slog_append import MANIFEST_NAMES, PROVENANCE_DIR
from ..seal.scan import hash_or_empty, read_file, walk_assignment

LOG_NAME = re.compile(r"^session-[0-9a-f-]+\.slog(\.meta)?$")
# Enough for any assignment; bounds the work one request can ask for.
MAX_PATHS = 100_000


def assignment_folder(root: Path, relative: str) -> Path | Rejected:
    """The assignment folder `relative`, which must hold a manifest, as for the log."""
    folder = resolve_inside(root, relative)
    if isinstance(folder, Rejected):
        return folder
    if not any((folder / name).is_file() for name in MANIFEST_NAMES):
        return Rejected("folder has no .provenance-manifest")
    return folder


def _body(body: bytes) -> dict[str, Any] | Rejected:
    try:
        raw: Any = json.loads(body)
    except ValueError:
        return Rejected("body must be JSON")
    if not isinstance(raw, dict) or not isinstance(raw.get("dir"), str):
        return Rejected("dir must be a string")
    return raw


def _strings(value: Any, name: str) -> list[str] | Rejected:
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        return Rejected(f"{name} must be a list of strings")
    if len(value) > MAX_PATHS:
        return Rejected(f"too many {name}")
    return value


def parse_hash(body: bytes) -> tuple[str, list[str], list[str]] | Rejected:
    """Validate a hash request. Pure, so it is tested without a server."""
    raw = _body(body)
    if isinstance(raw, Rejected):
        return raw
    paths = _strings(raw.get("paths"), "paths")
    if isinstance(paths, Rejected):
        return paths
    logs = _strings(raw.get("logs"), "logs")
    if isinstance(logs, Rejected):
        return logs
    if not all(LOG_NAME.fullmatch(name) for name in logs):
        return Rejected("logs must be named session-<uuid>.slog or .slog.meta")
    return raw["dir"], paths, logs


def scan(folder: Path) -> dict[str, Any]:
    return asdict(walk_assignment(folder))


def hash_all(folder: Path, paths: list[str], logs: list[str]) -> dict[str, Any]:
    real_root = os.path.realpath(folder)
    # One path at a time, in the order asked: the seal's file list keeps that order.
    files = [asdict(read_file(folder, real_root, path)) for path in paths]
    provenance = folder / PROVENANCE_DIR
    return {"files": files, "logs": {name: hash_or_empty(provenance / name) for name in logs}}


class _SealHandler(APIHandler):
    # Recorder requests are not student activity, so they never keep an idle server alive.
    _track_activity = False

    def initialize(self, root: Path) -> None:
        self.root = root

    def _refuse(self, rejected: Rejected) -> None:
        self.set_status(400)
        self.finish(json.dumps({"error": rejected.reason}))


class SealScanHandler(_SealHandler):
    @tornado.web.authenticated
    async def post(self) -> None:
        raw = _body(self.request.body)
        folder = raw if isinstance(raw, Rejected) else assignment_folder(self.root, raw["dir"])
        if isinstance(folder, Rejected):
            self._refuse(folder)
            return
        result = await asyncio.get_running_loop().run_in_executor(None, scan, folder)
        self.finish(json.dumps(result))


class SealHashHandler(_SealHandler):
    @tornado.web.authenticated
    async def post(self) -> None:
        request = parse_hash(self.request.body)
        folder = (
            request if isinstance(request, Rejected) else assignment_folder(self.root, request[0])
        )
        if isinstance(folder, Rejected):
            self._refuse(folder)
            return
        assert not isinstance(request, Rejected)
        _, paths, logs = request
        result = await asyncio.get_running_loop().run_in_executor(
            None, hash_all, folder, paths, logs
        )
        self.finish(json.dumps(result))
