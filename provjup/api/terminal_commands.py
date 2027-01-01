"""Terminal commands, reported on Jupyter Server's event stream for terminal.command (Task 8.1).

A command is reported only when it ran in a folder the browser asked the server to watch
(`POST /provjup/watch`), so commands run anywhere else never leave the server. The check is made
when the command ends, so a terminal started before its assignment was registered (JupyterLab
recreating a terminal tab as the page loads) is reported once the folder is. `cwd` is the folder
the command started in, relative to the server root with `/` separators: as VS Code does, a
terminal follows the shell's `cd`. Nothing here builds a log entry.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..terminals.shell_integration import Command

COMMAND_SCHEMA_ID = (
    "https://github.com/ProvenanceTools/provenance-jupyter-recorder/events/terminal-command/v1"
)

COMMAND_SCHEMA: dict[str, Any] = {
    "$id": COMMAND_SCHEMA_ID,
    "version": "1",
    "title": "provjup terminal commands",
    "personal-data": True,
    "description": "A command run in a terminal, inside a watched assignment folder.",
    "type": "object",
    "required": ["terminal", "cwd", "command", "exit_code"],
    "properties": {
        "terminal": {"type": "string"},
        "cwd": {"type": "string"},
        "command": {"type": "string"},
        "exit_code": {"type": "integer"},
    },
}


def command_event(
    name: str, command: Command, server_root: Path, covers: Callable[[Path], bool]
) -> dict[str, Any] | None:
    """The event for one command, or `None` when it ran outside every watched folder."""
    cwd = Path(os.path.realpath(command.cwd))
    if not covers(cwd):
        return None
    try:
        relative = cwd.relative_to(Path(os.path.realpath(server_root))).as_posix()
    except ValueError:
        return None
    return {
        "terminal": name,
        "cwd": "" if relative == "." else relative,
        "command": command.command,
        "exit_code": command.exit_code,
    }


class TerminalCommands:
    """Reports the commands of integrated terminals through `emit`."""

    def __init__(
        self,
        server_root: Path,
        covers: Callable[[Path], bool],
        emit: Callable[[dict[str, Any]], None],
    ) -> None:
        self._server_root = server_root
        self._covers = covers
        self._emit = emit

    def report(self, terminal: Any, command: Command) -> None:
        name = getattr(terminal, "term_name", None)
        if not isinstance(name, str):
            return
        data = command_event(name, command, self._server_root, self._covers)
        if data is not None:
            self._emit(data)
