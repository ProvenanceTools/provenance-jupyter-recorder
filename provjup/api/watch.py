"""POST /provjup/watch: start reporting disk changes under an assignment folder.

Request body: {"root": str}, relative to the server root ("" for the root itself).
Responses: 200 {"schema_id": id}; 400 {"error": reason}.

Changes go out on Jupyter Server's event stream (decision 6a), one event per batch, under
`SCHEMA_ID`. The frontend already holds that connection, so nothing polls. Watching a folder
twice is a no-op, and every watch stops when the server does.
"""

from __future__ import annotations

import asyncio
import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

import tornado.web
from jupyter_server.base.handlers import APIHandler

from ..fs.paths import Rejected, resolve_inside
from ..watch.fs_watcher import Notice, RootWatcher

SCHEMA_ID = "https://github.com/ProvenanceTools/provenance-jupyter-recorder/events/fs-change/v1"
# Enough for every assignment a student keeps in one server, small enough to bound the watches.
MAX_ROOTS = 32

SCHEMA: dict[str, Any] = {
    "$id": SCHEMA_ID,
    "version": "1",
    "title": "provjup disk changes",
    "personal-data": True,
    "description": "Files that changed under a watched assignment folder, one batch per event.",
    "type": "object",
    "required": ["root", "changes"],
    "properties": {
        "root": {"type": "string"},
        "changes": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["kind", "path", "op", "seen_ms"],
                "properties": {
                    "kind": {"enum": ["file", "git"]},
                    "path": {"type": "string"},
                    "op": {"enum": ["create", "modify", "delete"]},
                    "seen_ms": {"type": "integer"},
                },
            },
        },
    },
}


def event_data(root: str, batch: list[Notice]) -> dict[str, Any]:
    return {
        "root": root,
        "changes": [
            {"kind": n.kind, "path": n.path, "op": n.op, "seen_ms": n.seen_ms} for n in batch
        ],
    }


def parse_watch(body: bytes) -> str | Rejected:
    try:
        raw: Any = json.loads(body)
    except ValueError:
        return Rejected("body must be JSON")
    if not isinstance(raw, dict) or not isinstance(raw.get("root"), str):
        return Rejected("root must be a string")
    root: str = raw["root"]
    return root


WatcherFactory = Callable[
    [Path, Path, Callable[[list[Notice]], None], asyncio.AbstractEventLoop], RootWatcher
]


class WatchService:
    """The watched folders of one server, each reporting through `emit`."""

    def __init__(
        self,
        server_root: Path,
        emit: Callable[[dict[str, Any]], None],
        *,
        max_roots: int = MAX_ROOTS,
        watcher_factory: WatcherFactory = RootWatcher,
    ) -> None:
        self._server_root = Path(os.path.realpath(server_root))
        self._emit = emit
        self._max_roots = max_roots
        self._factory = watcher_factory
        self._watchers: dict[Path, RootWatcher] = {}

    def watch(self, relative: str, loop: asyncio.AbstractEventLoop) -> None | Rejected:
        resolved = resolve_inside(self._server_root, relative)
        if isinstance(resolved, Rejected):
            return resolved
        if resolved in self._watchers:
            return None
        if not resolved.is_dir():
            return Rejected("root must be a folder")
        if len(self._watchers) >= self._max_roots:
            return Rejected("too many watched folders")

        rel = os.path.relpath(resolved, self._server_root).replace(os.sep, "/")
        root = "" if rel == "." else rel

        def on_batch(batch: list[Notice]) -> None:
            self._emit(event_data(root, batch))

        watcher = self._factory(resolved, self._server_root, on_batch, loop)
        watcher.start()
        self._watchers[resolved] = watcher
        return None

    def covers(self, path: Path) -> bool:
        """True when `path` is a watched folder or inside one. Links are resolved first."""
        resolved = Path(os.path.realpath(path))
        return any(root == resolved or root in resolved.parents for root in self._watchers)

    def stop(self) -> None:
        watchers, self._watchers = self._watchers, {}
        for watcher in watchers.values():
            watcher.stop()


class WatchHandler(APIHandler):
    # Recorder requests are not student activity, so they never keep an idle server alive.
    _track_activity = False

    def initialize(self, service: WatchService) -> None:
        self.service = service

    @tornado.web.authenticated
    def post(self) -> None:
        root = parse_watch(self.request.body)
        result = (
            root
            if isinstance(root, Rejected)
            else self.service.watch(root, asyncio.get_running_loop())
        )
        if isinstance(result, Rejected):
            self.set_status(400)
            self.finish(json.dumps({"error": result.reason}))
            return
        self.finish(json.dumps({"schema_id": SCHEMA_ID}))
