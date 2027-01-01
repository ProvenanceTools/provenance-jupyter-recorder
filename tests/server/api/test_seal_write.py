"""Tests for provjup/api/seal_write.py's request parsing."""

from __future__ import annotations

import json

import pytest

from provjup.api.seal_write import parse_gitattributes, parse_pair
from provjup.fs.paths import Rejected


def test_parses_a_seal_write() -> None:
    body = {
        "dir": "hw1",
        "json": {"file": "a.json", "data": "{}"},
        "sig": {"file": "a.sig", "data": "ab"},
    }
    assert parse_pair(json.dumps(body).encode()) == ("hw1", (("a.json", b"{}"), ("a.sig", b"ab")))


@pytest.mark.parametrize(
    "body",
    [
        b"nope",
        b"[]",
        json.dumps({"dir": 1}).encode(),
        json.dumps({"dir": "hw1", "json": {"file": "a.json", "data": "{}"}}).encode(),
        json.dumps({"dir": "hw1", "json": "x", "sig": {"file": "a.sig", "data": "ab"}}).encode(),
        json.dumps(
            {
                "dir": "hw1",
                "json": {"file": "a.json", "data": 1},
                "sig": {"file": "a.sig", "data": ""},
            }
        ).encode(),
    ],
)
def test_rejects_malformed_seal_writes(body: bytes) -> None:
    assert isinstance(parse_pair(body), Rejected)


def test_parses_a_gitattributes_request() -> None:
    assert parse_gitattributes(b'{"dir": "hw1", "data": "* -text\\n"}') == ("hw1", b"* -text\n")
    assert isinstance(parse_gitattributes(b'{"dir": "hw1"}'), Rejected)
    assert isinstance(parse_gitattributes(b"[1]"), Rejected)
