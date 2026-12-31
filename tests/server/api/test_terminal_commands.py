"""Tests for provjup/api/terminal_commands.py."""

from __future__ import annotations

import io
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from jupyter_events import EventLogger

from provjup.api.terminal_commands import (
    COMMAND_SCHEMA,
    COMMAND_SCHEMA_ID,
    TerminalCommands,
    command_event,
)
from provjup.terminals.shell_integration import Command


def _covers(*roots: Path) -> Any:
    return lambda path: any(r == path or r in path.parents for r in roots)


def test_reports_a_command_in_a_watched_folder_relative_to_the_root(tmp_path: Path) -> None:
    hw1 = (tmp_path / "data100" / "hw1").resolve()
    (hw1 / "src").mkdir(parents=True)
    event = command_event("1", Command(str(hw1 / "src"), "make", 2), tmp_path, _covers(hw1))
    assert event == {"terminal": "1", "cwd": "data100/hw1/src", "command": "make", "exit_code": 2}


def test_never_reports_a_command_outside_every_watched_folder(tmp_path: Path) -> None:
    hw1 = (tmp_path / "hw1").resolve()
    (tmp_path / "notes").mkdir()
    hw1.mkdir()
    covers = _covers(hw1)
    assert command_event("1", Command(str(tmp_path / "notes"), "ls", 0), tmp_path, covers) is None
    assert command_event("1", Command(str(tmp_path), "ls", 0), tmp_path, covers) is None


def test_the_watched_folder_is_checked_when_the_command_ends(tmp_path: Path) -> None:
    hw1 = (tmp_path / "hw1").resolve()
    hw1.mkdir()
    watched: list[Path] = []
    emitted: list[dict[str, Any]] = []
    commands = TerminalCommands(tmp_path, lambda p: any(r == p for r in watched), emitted.append)
    terminal = SimpleNamespace(term_name="1")
    commands.report(terminal, Command(str(hw1), "ls", 0))
    watched.append(hw1)  # the browser registers the folder after the terminal started
    commands.report(terminal, Command(str(hw1), "pytest", 1))
    commands.report(SimpleNamespace(), Command(str(hw1), "ls", 0))  # no name: not reported
    assert emitted == [{"terminal": "1", "cwd": "hw1", "command": "pytest", "exit_code": 1}]


def test_a_command_is_a_valid_event_on_the_event_stream() -> None:
    sink = io.StringIO()
    logger = EventLogger()
    logger.register_event_schema(COMMAND_SCHEMA)
    logger.register_handler(logging.StreamHandler(sink))
    data = {"terminal": "1", "cwd": "hw1", "command": "python hw.py", "exit_code": 0}
    logger.emit(schema_id=COMMAND_SCHEMA_ID, data=data)
    sent = json.loads(sink.getvalue())
    assert sent["__schema__"] == COMMAND_SCHEMA_ID
    assert {k: sent[k] for k in data} == data
