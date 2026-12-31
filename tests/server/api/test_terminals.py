"""Tests for provjup/api/terminals.py."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import tornado.web
from tornado.httputil import HTTPHeaders, HTTPServerRequest, RequestStartLine

from provjup.api.terminals import TerminalsHandler, terminal_facts


def _terminal(argv: Any = None, launch_dir: Any = None) -> SimpleNamespace:
    """A terminado terminal: its process records the command and the folder it started in."""
    return SimpleNamespace(ptyproc=SimpleNamespace(argv=argv, launch_dir=launch_dir))


def test_reports_shell_and_folder_relative_to_the_root(tmp_path: Path) -> None:
    (tmp_path / "data100" / "hw1").mkdir(parents=True)
    terminals = {
        "2": _terminal(["/bin/bash", "-l"], str(tmp_path / "data100" / "hw1")),
        "1": _terminal(["/bin/zsh"], str(tmp_path)),
    }
    assert terminal_facts(terminals, tmp_path) == [
        {"name": "1", "shell": "/bin/zsh", "cwd": "", "shell_integration": False},
        {"name": "2", "shell": "/bin/bash", "cwd": "data100/hw1", "shell_integration": False},
    ]


def test_reports_which_terminals_the_server_integrated(tmp_path: Path) -> None:
    integrated = _terminal(["/bin/bash", "--init-file", "provjup.bash", "-i"], str(tmp_path))
    integrated.provjup_shell_integration = True
    terminals = {"1": integrated, "2": _terminal(["/bin/zsh"], str(tmp_path))}
    assert [f["shell_integration"] for f in terminal_facts(terminals, tmp_path)] == [True, False]


def test_unknown_or_outside_folders_are_null(tmp_path: Path) -> None:
    outside = tmp_path.parent
    terminals = {
        "a": _terminal(["bash"], str(outside)),
        "b": _terminal(["bash"], None),
        "c": SimpleNamespace(),  # no process at all
    }
    assert [f["cwd"] for f in terminal_facts(terminals, tmp_path)] == [None, None, None]


def test_shell_from_a_command_string_or_unknown(tmp_path: Path) -> None:
    terminals = {
        "a": _terminal("powershell.exe -NoLogo", str(tmp_path)),
        "b": _terminal(None, str(tmp_path)),
        "c": _terminal([], str(tmp_path)),
    }
    assert [f["shell"] for f in terminal_facts(terminals, tmp_path)] == [
        "powershell.exe",
        "unknown",
        "unknown",
    ]


def _get(settings: dict[str, Any], root: Path) -> Any:
    start = RequestStartLine("GET", "/provjup/terminals", "HTTP/1.1")
    headers = HTTPHeaders({"Host": "localhost"})
    request = HTTPServerRequest(start_line=start, headers=headers, connection=MagicMock())
    handler = TerminalsHandler(tornado.web.Application(**settings), request, root=root)
    written: list[Any] = []
    handler.finish = lambda chunk=None, **_: written.append(chunk)  # type: ignore[method-assign]
    TerminalsHandler.get.__wrapped__(handler)  # type: ignore[attr-defined]
    return json.loads(written[0])


def test_the_route_reads_the_server_terminal_manager(tmp_path: Path) -> None:
    manager = SimpleNamespace(terminals={"1": _terminal(["/bin/bash"], str(tmp_path))})
    assert _get({"terminal_manager": manager}, tmp_path) == {
        "terminals": [{"name": "1", "shell": "/bin/bash", "cwd": "", "shell_integration": False}]
    }


def test_no_terminal_manager_means_no_terminals(tmp_path: Path) -> None:
    assert _get({}, tmp_path) == {"terminals": []}
