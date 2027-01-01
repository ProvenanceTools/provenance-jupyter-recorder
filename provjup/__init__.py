"""Jupyter entry points for provjup.

`_jupyter_labextension_paths` tells JupyterLab where the prebuilt frontend lives, and
`_jupyter_server_extension_points` registers the server extension. The server extension
moves bytes only; see `provjup/api/routes.py` for its routes.
"""

from __future__ import annotations

from typing import Any

__all__ = ["__version__"]

__version__ = "0.0.0"


def _jupyter_labextension_paths() -> list[dict[str, str]]:
    return [{"src": "labextension", "dest": "provjup"}]


def _jupyter_server_extension_points() -> list[dict[str, str]]:
    return [{"module": "provjup"}]


def _load_jupyter_server_extension(server_app: Any) -> None:
    from pathlib import Path

    from jupyter_core.paths import jupyter_path

    from .api.routes import setup_handlers
    from .api.terminal_commands import COMMAND_SCHEMA, COMMAND_SCHEMA_ID, TerminalCommands
    from .api.watch import SCHEMA, SCHEMA_ID, WatchService
    from .extension.installed import InstalledHash, installed_dir
    from .extension.inventory import (
        LabExtension,
        ServerExtension,
        lab_extensions,
        server_extensions,
    )

    def inventory() -> tuple[list[LabExtension], list[ServerExtension]]:
        # The same directories JupyterLab loads labextensions from, by default.
        lab = lab_extensions(Path(p) for p in jupyter_path("labextensions"))
        return lab, server_extensions(server_app.extension_manager.extensions)

    server_app.event_logger.register_event_schema(SCHEMA)
    watch = WatchService(
        Path(server_app.root_dir),
        lambda data: server_app.event_logger.emit(schema_id=SCHEMA_ID, data=data),
    )
    server_app.web_app.settings["provjup_watch"] = watch
    _integrate_terminals(server_app, watch, TerminalCommands, COMMAND_SCHEMA, COMMAND_SCHEMA_ID)
    installed = InstalledHash(lambda: installed_dir(Path(p) for p in jupyter_path("labextensions")))
    setup_handlers(server_app.web_app, server_app.root_dir, inventory, watch, installed)
    server_app.log.info("provjup: server extension loaded")


def _integrate_terminals(
    server_app: Any, watch: Any, commands: Any, schema: dict[str, Any], schema_id: str
) -> None:
    """Shell integration for the terminals started from now on (Task 8.1), if terminals exist."""
    from pathlib import Path

    from .terminals.shell_integration import install

    # Loaded before provjup: extensions load in name order, jupyter_server_terminals first.
    manager = server_app.web_app.settings.get("terminal_manager")
    if manager is None or not hasattr(manager, "new_terminal"):
        server_app.log.info("provjup: no terminals, so no shell integration")
        return
    server_app.event_logger.register_event_schema(schema)
    reporter = commands(
        Path(server_app.root_dir),
        watch.covers,
        lambda data: server_app.event_logger.emit(schema_id=schema_id, data=data),
    )
    server_app.web_app.settings["provjup_unintegrate"] = install(manager, reporter.report)


def _unload_jupyter_server_extension(server_app: Any) -> None:
    unintegrate = server_app.web_app.settings.pop("provjup_unintegrate", None)
    if unintegrate is not None:
        unintegrate()
    watch = server_app.web_app.settings.pop("provjup_watch", None)
    if watch is not None:
        watch.stop()
