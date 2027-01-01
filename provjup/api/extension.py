"""Extension hash and installed-extension inventory endpoints.

- GET /provjup/extensions: the installed labextensions and server extensions.
  Response: 200 {"lab": [{"name", "version"}], "server": [{"name", "version", "enabled"}]}
- GET /provjup/extension-hash: the `extension_hash` of provjup's installed labextension, for
  the rolling seal (task 7.4). Computed once per server.
  Responses: 200 {"extension_hash": str}; 503 {"error": reason} when it cannot be computed.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from dataclasses import asdict
from typing import Any

import tornado.web
from jupyter_server.base.handlers import APIHandler

from ..extension.installed import InstalledHash, Unavailable
from ..extension.inventory import LabExtension, ServerExtension


class ExtensionsHandler(APIHandler):
    # Recorder requests are not student activity, so they never keep an idle server alive.
    _track_activity = False

    def initialize(
        self, inventory: Callable[[], tuple[list[LabExtension], list[ServerExtension]]]
    ) -> None:
        self.inventory = inventory

    @tornado.web.authenticated
    def get(self) -> None:
        lab, server = self.inventory()
        body: dict[str, Any] = {
            "lab": [asdict(e) for e in lab],
            "server": [asdict(e) for e in server],
        }
        self.finish(json.dumps(body))


class ExtensionHashHandler(APIHandler):
    # Recorder requests are not student activity, so they never keep an idle server alive.
    _track_activity = False

    def initialize(self, installed: InstalledHash) -> None:
        self.installed = installed

    @tornado.web.authenticated
    async def get(self) -> None:
        # The first request reads the whole labextension tree, so it runs off the event loop.
        result = await asyncio.get_running_loop().run_in_executor(None, self.installed.get)
        if isinstance(result, Unavailable):
            self.set_status(503)
            self.finish(json.dumps({"error": result.reason}))
            return
        self.finish(json.dumps({"extension_hash": result}))
