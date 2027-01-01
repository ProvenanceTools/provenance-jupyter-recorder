"""Tests for provjup/api/write_errors.py and the write routes' 500 responses."""

from __future__ import annotations

import errno
import json
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import tornado.web
from tornado.httputil import HTTPHeaders, HTTPServerRequest, RequestStartLine

from provjup.api.log import LogAppendHandler
from provjup.api.write_errors import write_error_body


def test_a_full_disk_is_reported_as_such() -> None:
    body = write_error_body(OSError(errno.ENOSPC, "No space left on device"))
    assert body == {"error": "write failed: No space left on device", "disk_full": True}


def test_other_write_errors_are_not_a_full_disk() -> None:
    body = write_error_body(OSError(errno.EACCES, "Permission denied"))
    assert body == {"error": "write failed: Permission denied", "disk_full": False}


def test_the_append_route_returns_the_error_body_when_the_write_fails(tmp_path: Path) -> None:
    start = RequestStartLine("POST", "/provjup/log/append", "HTTP/1.1")
    headers = HTTPHeaders({"Host": "localhost"})
    body = json.dumps({"dir": "hw1", "file": "session-x.slog", "offset": 0, "data": "x"})
    request = HTTPServerRequest(
        start_line=start, headers=headers, body=body.encode(), connection=MagicMock()
    )
    handler = LogAppendHandler(tornado.web.Application(), request, root=tmp_path)
    written: list[Any] = []
    handler.finish = lambda chunk=None, **_: written.append(chunk)  # type: ignore[method-assign]
    full = OSError(errno.ENOSPC, "No space left on device")
    with patch("provjup.api.log.append_to_slog", side_effect=full):
        LogAppendHandler.post.__wrapped__(handler)  # type: ignore[attr-defined]
    assert handler.get_status() == 500
    assert json.loads(written[0]) == {
        "error": "write failed: No space left on device",
        "disk_full": True,
    }
