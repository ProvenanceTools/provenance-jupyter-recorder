/**
 * JupyterLab terminal activity, to terminal.open and terminal.command.
 *
 * Ported from VS Code's `wiring/terminal-wiring.ts`:
 * - each terminal gets a stable id (`term-0`, `term-1`, ...) when it opens or when its first
 *   command is reported, whichever comes first;
 * - it is recorded only by the assignment that owns its folder, the innermost root, as VS Code's
 *   ownership filter does; a terminal outside every assignment, or whose folder is unknown, is
 *   not recorded;
 * - terminal.open is recorded for terminals opened while recording, as VS Code only hears of
 *   terminals as they open; terminal.command is recorded for any terminal, including one open
 *   before recording started, as VS Code's shell-execution events are;
 * - a command belongs to the folder it ran in, so a terminal follows the shell's `cd`, as VS
 *   Code prefers shell integration's cwd.
 *
 * JupyterLab's terminal list gives only names, so each new terminal's shell, working folder and
 * shell integration come from the server (`GET /provjup/terminals`). Commands come from the
 * server's shell integration (`provjup/terminals/`) on Jupyter Server's event stream, only for
 * folders the browser asked it to watch.
 */

import { terminalCommandPayload, terminalOpenPayload } from '../events/terminal-payloads';
import type { FetchResult, TerminalFact } from '../io/server-client';
import type { RecordingSession } from '../session/recording-session';
import { resolveOwnerRoot } from '../session/session-router';
import type { Disposable, SignalLike } from './jupyter-documents';

/** The part of JupyterLab's terminal manager (`serviceManager.terminals`) this uses. */
export interface TerminalManagerLike {
  readonly runningChanged: SignalLike<unknown>;
  running(): IterableIterator<{ readonly name: string }>;
}

/** The schema of the server's terminal-command events (`provjup/api/terminal_commands.py`). */
export const TERMINAL_COMMAND_SCHEMA_ID =
  'https://github.com/ProvenanceTools/provenance-jupyter-recorder/events/terminal-command/v1';

/** One command reported by the server. `cwd` is relative to the server root. */
export interface ReportedCommand {
  readonly terminal: string;
  readonly cwd: string;
  readonly command: string;
  readonly exitCode: number;
}

/** The command an event-stream message carries, or `null` for any other message. */
export function parseReportedCommand(message: unknown): ReportedCommand | null {
  if (typeof message !== 'object' || message === null) return null;
  const { schema_id, terminal, cwd, command, exit_code } = message as Record<string, unknown>;
  if (schema_id !== TERMINAL_COMMAND_SCHEMA_ID) return null;
  if (typeof terminal !== 'string' || typeof cwd !== 'string' || typeof command !== 'string') {
    return null;
  }
  if (typeof exit_code !== 'number' || !Number.isInteger(exit_code)) return null;
  return { terminal, cwd, command, exitCode: exit_code };
}

export interface TerminalWiringDeps {
  terminals: TerminalManagerLike;
  facts: () => Promise<FetchResult<TerminalFact[]>>;
  /** Jupyter Server's event stream (`serviceManager.events.stream`), for terminal commands. */
  stream?: SignalLike<unknown>;
  sessions: () => readonly Pick<RecordingSession, 'root' | 'host'>[];
  /** Told when the server could not say which terminals are open. Default: nothing. */
  onProblem?: (message: string) => void;
}

export function connectTerminals(deps: TerminalWiringDeps): Disposable {
  const runningNames = (): Set<string> => new Set([...deps.terminals.running()].map((t) => t.name));
  let known = runningNames();
  const ids = new Map<string, string>();
  let counter = 0;
  let disposed = false;
  const idFor = (name: string): string => {
    let id = ids.get(name);
    if (id === undefined) {
      id = `term-${counter++}`;
      ids.set(name, id);
    }
    return id;
  };
  const ownerOf = (cwd: string): Pick<RecordingSession, 'root' | 'host'> | undefined => {
    const sessions = deps.sessions();
    const root = resolveOwnerRoot(
      cwd,
      sessions.map((s) => s.root),
    );
    return sessions.find((s) => s.root === root);
  };

  const onRunningChanged = (): void => {
    const now = runningNames();
    const opened = [...now].filter((name) => !known.has(name));
    // A closed terminal's name can be reused; forget it so a new one under that name counts.
    for (const name of known) if (!now.has(name)) ids.delete(name);
    known = now;
    if (opened.length === 0) return;
    for (const name of opened) idFor(name);
    void deps.facts().then((result) => {
      if (disposed) return;
      if (!result.ok) {
        deps.onProblem?.(result.message);
        return;
      }
      for (const fact of result.value) {
        const terminalId = ids.get(fact.name);
        if (terminalId === undefined || !opened.includes(fact.name) || fact.cwd === null) continue;
        ownerOf(fact.cwd)?.host.emit(
          'terminal.open',
          terminalOpenPayload(terminalId, fact.shell, fact.shell_integration === true),
        );
      }
    });
  };

  const onMessage = (_: unknown, message: unknown): void => {
    const reported = parseReportedCommand(message);
    if (reported === null || disposed) return;
    const owner = ownerOf(reported.cwd);
    if (owner === undefined) return;
    owner.host.emit(
      'terminal.command',
      terminalCommandPayload(idFor(reported.terminal), reported.command, reported.exitCode),
    );
  };

  deps.terminals.runningChanged.connect(onRunningChanged);
  deps.stream?.connect(onMessage);
  return {
    dispose(): void {
      disposed = true;
      deps.terminals.runningChanged.disconnect(onRunningChanged);
      deps.stream?.disconnect(onMessage);
    },
  };
}
