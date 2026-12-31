/**
 * JupyterLab terminal activity, to terminal.open.
 *
 * Ported from VS Code's `wiring/terminal-wiring.ts`:
 * - each terminal opened while recording gets a stable id (`term-0`, `term-1`, ...);
 * - it is recorded only by the assignment that owns its working folder, the innermost root, as
 *   VS Code's ownership filter does; a terminal outside every assignment, or whose folder is
 *   unknown, is not recorded;
 * - terminals already open when recording starts are not recorded, as VS Code only hears of
 *   terminals as they open.
 *
 * JupyterLab's terminal list gives only names, so each new terminal's shell and working folder
 * come from the server (`GET /provjup/terminals`). There is no `terminal.command`: see
 * `events/terminal-payloads.ts`.
 */

import { terminalOpenPayload } from '../events/terminal-payloads';
import type { FetchResult, TerminalFact } from '../io/server-client';
import type { RecordingSession } from '../session/recording-session';
import { resolveOwnerRoot } from '../session/session-router';
import type { Disposable, SignalLike } from './jupyter-documents';

/** The part of JupyterLab's terminal manager (`serviceManager.terminals`) this uses. */
export interface TerminalManagerLike {
  readonly runningChanged: SignalLike<unknown>;
  running(): IterableIterator<{ readonly name: string }>;
}

export interface TerminalWiringDeps {
  terminals: TerminalManagerLike;
  facts: () => Promise<FetchResult<TerminalFact[]>>;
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

  const onRunningChanged = (): void => {
    const now = runningNames();
    const opened = [...now].filter((name) => !known.has(name));
    // A closed terminal's name can be reused; forget it so a new one under that name counts.
    for (const name of known) if (!now.has(name)) ids.delete(name);
    known = now;
    if (opened.length === 0) return;
    for (const name of opened) ids.set(name, `term-${counter++}`);
    void deps.facts().then((result) => {
      if (disposed) return;
      if (!result.ok) {
        deps.onProblem?.(result.message);
        return;
      }
      for (const fact of result.value) {
        const terminalId = ids.get(fact.name);
        if (terminalId === undefined || !opened.includes(fact.name) || fact.cwd === null) continue;
        const sessions = deps.sessions();
        const root = resolveOwnerRoot(
          fact.cwd,
          sessions.map((s) => s.root),
        );
        const owner = sessions.find((s) => s.root === root);
        owner?.host.emit('terminal.open', terminalOpenPayload(terminalId, fact.shell));
      }
    });
  };

  deps.terminals.runningChanged.connect(onRunningChanged);
  return {
    dispose(): void {
      disposed = true;
      deps.terminals.runningChanged.disconnect(onRunningChanged);
    },
  };
}
