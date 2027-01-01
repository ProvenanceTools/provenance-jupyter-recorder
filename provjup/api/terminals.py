"""GET /provjup/terminals: raw facts about the server's open terminals, for `terminal.open`.

Response: 200 {"terminals": [{"name": str, "shell": str, "cwd": str | null,
               "shell_integration": bool}]}

JupyterLab's own terminals API gives only a name. The frontend also needs what VS Code reads
from a terminal: its shell, and its working folder, to record only terminals that belong to an
assignment. The terminal manager knows both, from the process it started. `cwd` is relative to
the server root with `/` separators, `""` for the root itself, and `null` when it is unknown or
outside the root. `shell_integration` is true when the server started the terminal with its
shell integration (`provjup/terminals/`). Nothing here builds a log entry.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import tornado.web
from jupyter_server.base.handlers import APIHandler

from ..terminals.shell_integration import INTEGRATED_ATTR


def _shell(process: Any) -> str:
    argv = getattr(process, "argv", None)
    if isinstance(argv, (list, tuple)) and argv and isinstance(argv[0], str):
        return str(argv[0])
    if isinstance(argv, str) and argv.strip():
        return argv.split()[0]
    return "unknown"


def _cwd(process: Any, root: Path) -> str | None:
    launch_dir = getattr(process, "launch_dir", None)
    if not isinstance(launch_dir, str) or not launch_dir:
        return None
    try:
        relative = Path(launch_dir).resolve().relative_to(root.resolve())
    except (OSError, ValueError):
        return None
    text = relative.as_posix()
    return "" if text == "." else text


def terminal_facts(terminals: Mapping[str, Any], root: Path) -> list[dict[str, str | bool | None]]:
    """Name, shell, folder and integration of each terminal. Pure, so tested without a server."""
    facts: list[dict[str, str | bool | None]] = []
    for name in sorted(terminals):
        process = getattr(terminals[name], "ptyproc", None)
        facts.append(
            {
                "name": name,
                "shell": _shell(process),
                "cwd": _cwd(process, root),
                "shell_integration": getattr(terminals[name], INTEGRATED_ATTR, False) is True,
            }
        )
    return facts


class TerminalsHandler(APIHandler):
    # Recorder requests are not student activity, so they never keep an idle server alive.
    _track_activity = False

    def initialize(self, root: Path) -> None:
        self.root = root

    @tornado.web.authenticated
    def get(self) -> None:
        manager = self.settings.get("terminal_manager")
        terminals = getattr(manager, "terminals", None)
        facts = terminal_facts(terminals, self.root) if isinstance(terminals, Mapping) else []
        self.finish(json.dumps({"terminals": facts}))
