"""The rolling seal's write routes (Task 7.4). The browser builds and signs the bytes.

- POST /provjup/seal/write: replace the session's rolling seal, both files staged first.
  Request body: {"dir": str, "json": {"file": str, "data": str}, "sig": {"file": str, "data": str}}
  Responses: 200 {}; 400 {"error": reason}; 500 {"error": reason, "disk_full": bool}.
- POST /provjup/seal/gitattributes: create `.provenance/.gitattributes` unless one is there.
  Request body: {"dir": str, "data": str}
  Responses: 200 {"kind": "created" | "already_present" | "failed", "existing"?, "link"?,
  "message"?};
  400 {"error": reason}.

`dir` is the assignment folder, relative to the server root; it must hold a manifest and an
existing `.provenance/`, which neither route creates. See `provjup/seal/write.py`.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import tornado.web

from ..fs.paths import Rejected
from ..seal.write import ensure_gitattributes, write_pair
from .seal import _SealHandler, assignment_folder
from .write_errors import write_error_body


def _file(raw: Any) -> tuple[str, bytes] | None:
    if not isinstance(raw, dict):
        return None
    name, data = raw.get("file"), raw.get("data")
    if not (isinstance(name, str) and isinstance(data, str)):
        return None
    return name, data.encode("utf-8")


def parse_pair(body: bytes) -> tuple[str, tuple[tuple[str, bytes], tuple[str, bytes]]] | Rejected:
    """Validate a seal write request. Pure, so it is tested without a server."""
    try:
        raw: Any = json.loads(body)
    except ValueError:
        return Rejected("body must be JSON")
    if not isinstance(raw, dict) or not isinstance(raw.get("dir"), str):
        return Rejected("dir must be a string")
    manifest, signature = _file(raw.get("json")), _file(raw.get("sig"))
    if manifest is None or signature is None:
        return Rejected("json and sig must each be {file, data} strings")
    return raw["dir"], (manifest, signature)


def parse_gitattributes(body: bytes) -> tuple[str, bytes] | Rejected:
    try:
        raw: Any = json.loads(body)
    except ValueError:
        return Rejected("body must be JSON")
    if not isinstance(raw, dict):
        return Rejected("body must be a JSON object")
    folder, data = raw.get("dir"), raw.get("data")
    if not (isinstance(folder, str) and isinstance(data, str)):
        return Rejected("dir and data must be strings")
    return folder, data.encode("utf-8")


class SealWriteHandler(_SealHandler):
    @tornado.web.authenticated
    async def post(self) -> None:
        request = parse_pair(self.request.body)
        if isinstance(request, Rejected):
            self._refuse(request)
            return
        folder = assignment_folder(self.root, request[0])
        if isinstance(folder, Rejected):
            self._refuse(folder)
            return
        # fsync can be slow on network storage, so it runs off the event loop.
        loop = asyncio.get_running_loop()
        try:
            refused = await loop.run_in_executor(None, write_pair, folder, request[1])
        except OSError as error:
            self.set_status(500)
            self.finish(json.dumps(write_error_body(error)))
            return
        if refused is not None:
            self._refuse(refused)
            return
        self.finish(json.dumps({}))


class GitAttributesHandler(_SealHandler):
    @tornado.web.authenticated
    async def post(self) -> None:
        request = parse_gitattributes(self.request.body)
        if isinstance(request, Rejected):
            self._refuse(request)
            return
        folder = assignment_folder(self.root, request[0])
        if isinstance(folder, Rejected):
            self._refuse(folder)
            return
        loop = asyncio.get_running_loop()
        outcome = await loop.run_in_executor(None, ensure_gitattributes, folder, request[1])
        if isinstance(outcome, Rejected):
            self._refuse(outcome)
            return
        body = {key: value for key, value in vars(outcome).items() if value is not None}
        self.finish(json.dumps(body))
