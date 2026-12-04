/**
 * Paste-count reconciliation: emits `paste.anomaly` when edits and paste events disagree.
 *
 * Ported from the VS Code recorder's `events/paste-reconciler.ts`, which imports `vscode` only
 * for its `Disposable` type and so cannot be imported. Same rule and payload: every interval,
 * the paste events seen and the paste-shaped edits since the last check are compared, and a
 * difference beyond the tolerance is recorded. The timers are injected, so it has a dispose
 * path and tests need no real clock.
 */

import type { PasteAnomalyPayload } from '../../core/index';
import type { Timers } from '../io/session-writer';

export interface ReconcilerDeps {
  timers: Timers;
  /** Between checks. Default: 5000 ms, as in VS Code. */
  intervalMs?: number;
  /** Differences up to this are not anomalies. Default: 1, as in VS Code. */
  toleranceWindow?: number;
  emit: (data: PasteAnomalyPayload) => void;
  getInterceptedCount: () => number;
  getLargeInsertCount: () => number;
}

export function startPasteReconciler(deps: ReconcilerDeps): { dispose(): void } {
  const { timers, intervalMs = 5_000, toleranceWindow = 1, emit } = deps;
  let lastIntercepted = deps.getInterceptedCount();
  let lastLargeInsert = deps.getLargeInsertCount();

  const handle = timers.setInterval(() => {
    const intercepted = deps.getInterceptedCount();
    const largeInsert = deps.getLargeInsertCount();
    const deltaIntercepted = intercepted - lastIntercepted;
    const deltaLargeInsert = largeInsert - lastLargeInsert;
    lastIntercepted = intercepted;
    lastLargeInsert = largeInsert;
    if (Math.abs(deltaIntercepted - deltaLargeInsert) > toleranceWindow) {
      emit({ intercepted_count: deltaIntercepted, large_insert_count: deltaLargeInsert });
    }
  }, intervalMs);

  return {
    dispose(): void {
      timers.clearInterval(handle);
    },
  };
}
