"""Tests for provjup/terminals/shell_integration.py and its bash script."""

from __future__ import annotations

import base64
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from provjup.terminals.shell_integration import (
    INTEGRATED_ATTR,
    LOGIN_ENV,
    MAX_MARKER,
    PREFIX,
    SCRIPT,
    Command,
    CommandReader,
    CommandTracker,
    End,
    MarkerParser,
    Start,
    install,
    integration_plan,
    parse_marker,
)


def _b64(text: str) -> str:
    return base64.b64encode(text.encode()).decode()


def _start(cwd: str) -> str:
    return f"{PREFIX}start;{_b64(cwd)}\x07"


def _end(exit_code: int, command: str) -> str:
    return f"{PREFIX}end;{exit_code};{_b64(command)}\x07"


# --- which terminals are integrated ---------------------------------------------------------


@pytest.mark.parametrize(
    ("argv", "login"),
    [(["bash"], False), (["/bin/bash", "-l"], True), (["/usr/bin/bash", "--login", "-i"], True)],
)
def test_integrates_bash_as_jupyterlab_starts_it(argv: list[str], login: bool) -> None:
    plan = integration_plan(argv, Path("/x/provjup.bash"))
    assert plan is not None
    assert plan.argv == [argv[0], "--init-file", str(Path("/x/provjup.bash")), "-i"]
    assert plan.env == ({LOGIN_ENV: "1"} if login else {})


@pytest.mark.parametrize(
    "argv",
    [[], ["/bin/zsh", "-l"], ["sh", "-l"], ["fish"], ["bash", "-c", "make"], ["bash", "--norc"]],
)
def test_starts_any_other_shell_unchanged(argv: list[str]) -> None:
    assert integration_plan(argv) is None


# --- markers ----------------------------------------------------------------------------------


def test_parses_start_and_end_markers() -> None:
    assert parse_marker(f"start;{_b64('/home/jovyan/hw1')}") == Start("/home/jovyan/hw1")
    assert parse_marker(f"end;1;{_b64('python hw.py')}") == End(1, "python hw.py")
    assert parse_marker("end;0;") == End(0, "")


@pytest.mark.parametrize("body", ["start", "end;x;", "end;0;not base64!", "other;1", "start;a;b"])
def test_ignores_malformed_markers(body: str) -> None:
    assert parse_marker(body) is None


def test_finds_markers_among_the_terminal_output() -> None:
    parser = MarkerParser()
    out = f"$ ls\r\n{_start('/hw1')}a.py\r\n{_end(0, 'ls')}\x1b]0;title\x07$ "
    assert parser.feed(out) == [Start("/hw1"), End(0, "ls")]


def test_finds_a_marker_split_at_every_point() -> None:
    out = f"x{_start('/hw1')}y{_end(2, 'make; echo ;')}z"
    for cut in range(1, len(out)):
        parser = MarkerParser()
        assert parser.feed(out[:cut]) + parser.feed(out[cut:]) == [
            Start("/hw1"),
            End(2, "make; echo ;"),
        ], cut


def test_drops_a_marker_too_long_to_buffer() -> None:
    parser = MarkerParser()
    assert parser.feed(PREFIX + "end;0;" + "A" * MAX_MARKER) == []
    assert parser.feed("\x07" + _end(0, "ls")) == [End(0, "ls")]


# --- commands ---------------------------------------------------------------------------------


def test_pairs_each_start_with_its_end_and_ignores_bare_prompts() -> None:
    tracker = CommandTracker()
    assert tracker.apply(End(0, "")) is None  # the first prompt
    assert tracker.apply(Start("/hw1")) is None
    assert tracker.apply(End(1, "false")) == Command("/hw1", "false", 1)
    assert tracker.apply(End(1, "")) is None  # an empty line


def test_the_reader_reports_commands_and_has_no_size() -> None:
    seen: list[tuple[Any, Command]] = []
    terminal = object()
    reader = CommandReader(terminal, lambda t, c: seen.append((t, c)))
    assert reader.size == (None, None)
    reader.on_pty_read(_start("/hw1") + "out")
    reader.on_pty_read(_end(0, "python hw.py"))
    assert seen == [(terminal, Command("/hw1", "python hw.py", 0))]


class _Manager:
    """terminado's manager: `new_terminal` reads `shell_command` unless the kwargs give one."""

    def __init__(self, shell: list[str]) -> None:
        self.shell_command = shell
        self.calls: list[dict[str, Any]] = []

    def new_terminal(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return SimpleNamespace(clients=[])


def test_install_starts_bash_integrated_with_a_reader_and_undoes_it() -> None:
    manager = _Manager(["/bin/bash", "-l"])
    seen: list[Command] = []
    uninstall = install(manager, lambda _t, c: seen.append(c), Path("/x/provjup.bash"))
    terminal = manager.new_terminal(cwd="/hw1", extra_env={"A": "1"})
    assert manager.calls[-1] == {
        "cwd": "/hw1",
        "shell_command": ["/bin/bash", "--init-file", str(Path("/x/provjup.bash")), "-i"],
        "extra_env": {"A": "1", LOGIN_ENV: "1"},
    }
    assert getattr(terminal, INTEGRATED_ATTR) is True
    [reader] = terminal.clients
    reader.on_pty_read(_start("/hw1") + _end(0, "ls"))
    assert seen == [Command("/hw1", "ls", 0)]

    uninstall()
    assert terminal.clients == []
    assert manager.new_terminal(cwd="/") is not None
    assert manager.calls[-1] == {"cwd": "/"}


def test_install_leaves_other_shells_alone() -> None:
    manager = _Manager(["/bin/zsh"])
    install(manager, lambda _t, _c: None)
    terminal = manager.new_terminal(cwd="/hw1")
    assert manager.calls[-1] == {"cwd": "/hw1"}
    assert terminal.clients == [] and not hasattr(terminal, INTEGRATED_ATTR)


def test_a_closed_terminal_leaves_the_undo_list() -> None:
    manager = _Manager(["bash"])
    uninstall = install(manager, lambda _t, _c: None)
    terminal = manager.new_terminal()
    [reader] = terminal.clients
    reader.on_pty_died()
    uninstall()
    assert terminal.clients == [reader]  # gone already: not touched again


# --- the script, in a real bash ------------------------------------------------------------


@pytest.mark.skipif(
    sys.platform == "win32" or shutil.which("bash") is None or shutil.which("base64") is None,
    reason="needs a POSIX bash and base64",
)
@pytest.mark.parametrize("login", [False, True])
def test_the_script_marks_each_command_in_real_bash(tmp_path: Path, login: bool) -> None:
    home = tmp_path / "home"
    (home / "hw1").mkdir(parents=True)
    rc = 'PROMPT_COMMAND="echo own-prompt-command"; HISTCONTROL=ignorespace\n'
    (home / (".bash_profile" if login else ".bashrc")).write_text(rc)
    env = {"HOME": str(home), "PATH": os.environ["PATH"], "TERM": "dumb"}
    if login:
        env[LOGIN_ENV] = "1"
    stdin = "cd hw1\ntrue\nfalse\necho 'a;b'\n  hidden --token\n\nexit\n"
    done = subprocess.run(
        ["bash", "--init-file", str(SCRIPT), "-i"],
        input=stdin,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
        cwd=home,
        timeout=30,
    )
    # Prompts and PS0 go to stderr and PROMPT_COMMAND's output to stdout: one pipe, as a pty.
    tracker = CommandTracker()
    parser = MarkerParser()
    commands = []
    for marker in parser.feed(done.stdout):
        command = tracker.apply(marker)
        if command is not None:
            commands.append(command)
    real = os.path.realpath
    assert [(real(c.cwd), c.command, c.exit_code) for c in commands] == [
        (real(home), "cd hw1", 0),
        (real(home / "hw1"), "true", 0),
        (real(home / "hw1"), "false", 1),
        (real(home / "hw1"), "echo 'a;b'", 0),
        (real(home / "hw1"), "", 127),  # not in the history: unknown, not guessed
    ]
    assert "own-prompt-command" in done.stdout  # the student's own setup still runs


def test_the_script_has_unix_line_endings() -> None:
    # bash reads a `\r` as part of each line; `.gitattributes` keeps the script LF everywhere.
    assert b"\r" not in SCRIPT.read_bytes()
