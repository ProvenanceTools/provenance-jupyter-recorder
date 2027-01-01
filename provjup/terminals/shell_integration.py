"""Shell integration for JupyterLab's bash terminals, for terminal.command (Task 8.1).

JupyterLab terminals have none, so the server adds it as VS Code does: a bash terminal starts
with `provjup.bash` as its init file, which loads the student's usual startup files and then
marks each command (see the script). Each terminal gets a passive reader among terminado's
clients; it sees the terminal's output as the browser does and turns the markers into commands.
The markers are left in the output: the terminal view ignores them.

Only bash started as JupyterLab starts it (`bash`, `bash -l`, `bash -i`, `bash --login`) is
integrated. Any other shell or argument list is started unchanged, and its terminal reports
`shell_integration: false`.

Nothing here builds a log entry: a command is a raw fact (terminal, folder, command line, exit
code) that `api/terminal_commands.py` reports to the browser.
"""

from __future__ import annotations

import base64
import binascii
import os
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SCRIPT = Path(__file__).with_name("provjup.bash")
PREFIX = "\x1b]6973;provjup;"
END = "\x07"
# A marker longer than this (a pasted script as one command line) is dropped, not buffered.
MAX_MARKER = 256 * 1024
LOGIN_ENV = "PROVJUP_SHELL_LOGIN"
_LOGIN_FLAGS = frozenset({"-l", "--login"})
_ALLOWED_FLAGS = _LOGIN_FLAGS | {"-i"}


@dataclass(frozen=True)
class Plan:
    """How to start an integrated terminal: the argv, and what to add to its environment."""

    argv: list[str]
    env: dict[str, str]


def integration_plan(argv: Sequence[str], script: Path = SCRIPT) -> Plan | None:
    """The integrated start for `argv`, or `None` to start it unchanged."""
    if not argv or not isinstance(argv[0], str):
        return None
    name = os.path.basename(argv[0]).lower()
    if name not in ("bash", "bash.exe"):
        return None
    flags = set(argv[1:])
    if not flags <= _ALLOWED_FLAGS:
        return None
    env = {LOGIN_ENV: "1"} if flags & _LOGIN_FLAGS else {}
    return Plan([argv[0], "--init-file", str(script), "-i"], env)


@dataclass(frozen=True)
class Start:
    cwd: str


@dataclass(frozen=True)
class End:
    exit_code: int
    command: str


Marker = Start | End


def _decode(text: str) -> str | None:
    try:
        return base64.b64decode(text, validate=True).decode("utf-8", errors="replace")
    except (binascii.Error, ValueError):
        return None


def parse_marker(body: str) -> Marker | None:
    """One marker's body, after the prefix: `start;<b64>` or `end;<exit>;<b64>`."""
    parts = body.split(";")
    if len(parts) == 2 and parts[0] == "start":
        cwd = _decode(parts[1])
        return None if cwd is None else Start(cwd)
    if len(parts) == 3 and parts[0] == "end":
        try:
            exit_code = int(parts[1])
        except ValueError:
            return None
        command = _decode(parts[2])
        return None if command is None else End(exit_code, command)
    return None


class MarkerParser:
    """Finds markers in a terminal's output, which arrives in chunks of any size."""

    def __init__(self) -> None:
        self._pending = ""

    def feed(self, chunk: str) -> list[Marker]:
        text = self._pending + chunk
        self._pending = ""
        markers: list[Marker] = []
        pos = 0
        while True:
            start = text.find(PREFIX, pos)
            if start == -1:
                self._pending = _partial_prefix(text, pos)
                return markers
            end = text.find(END, start + len(PREFIX))
            if end == -1:
                if len(text) - start <= MAX_MARKER:
                    self._pending = text[start:]
                return markers
            marker = parse_marker(text[start + len(PREFIX) : end])
            if marker is not None:
                markers.append(marker)
            pos = end + 1


def _partial_prefix(text: str, pos: int) -> str:
    """The end of `text` that could be the start of a marker split across chunks."""
    for size in range(min(len(PREFIX) - 1, len(text) - pos), 0, -1):
        if text.endswith(PREFIX[:size]):
            return text[-size:]
    return ""


@dataclass(frozen=True)
class Command:
    """A command that ran: in `cwd` (absolute, as the shell saw it), with its exit code."""

    cwd: str
    command: str
    exit_code: int


class CommandTracker:
    """Pairs each command's start with its end. An end with no start (a prompt) is no command."""

    def __init__(self) -> None:
        self._cwd: str | None = None

    def apply(self, marker: Marker) -> Command | None:
        if isinstance(marker, Start):
            self._cwd = marker.cwd
            return None
        cwd, self._cwd = self._cwd, None
        return None if cwd is None else Command(cwd, marker.command, marker.exit_code)


OnCommand = Callable[[Any, Command], None]


class CommandReader:
    """A passive terminado client: reads the terminal's output, never writes to it."""

    # terminado sizes a terminal to its smallest client; this one has no size.
    size = (None, None)

    def __init__(
        self, terminal: Any, on_command: OnCommand, on_died: Callable[[], None] = lambda: None
    ) -> None:
        self._terminal = terminal
        self._on_command = on_command
        self._on_died = on_died
        self._parser = MarkerParser()
        self._tracker = CommandTracker()

    def on_pty_read(self, text: str) -> None:
        for marker in self._parser.feed(text):
            command = self._tracker.apply(marker)
            if command is not None:
                self._on_command(self._terminal, command)

    def on_pty_died(self) -> None:
        self._on_died()


INTEGRATED_ATTR = "provjup_shell_integration"


def install(manager: Any, on_command: OnCommand, script: Path = SCRIPT) -> Callable[[], None]:
    """Integrates the terminals `manager` starts from now on. Returns the way to undo it."""
    original = manager.new_terminal
    readers: list[tuple[Any, CommandReader]] = []

    def new_terminal(**kwargs: Any) -> Any:
        plan = integration_plan(kwargs.get("shell_command", manager.shell_command), script)
        if plan is None:
            return original(**kwargs)
        extra_env = {**(kwargs.get("extra_env") or {}), **plan.env}
        terminal = original(**{**kwargs, "shell_command": plan.argv, "extra_env": extra_env})

        def died() -> None:
            if (terminal, reader) in readers:
                readers.remove((terminal, reader))

        reader = CommandReader(terminal, on_command, died)
        terminal.clients.append(reader)
        setattr(terminal, INTEGRATED_ATTR, True)
        readers.append((terminal, reader))
        return terminal

    manager.new_terminal = new_terminal

    def uninstall() -> None:
        manager.new_terminal = original
        for terminal, reader in readers:
            if reader in terminal.clients:
                terminal.clients.remove(reader)
        readers.clear()

    return uninstall
