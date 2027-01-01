/**
 * The `cell.execute` and `cell.outputs_clear` payloads (Task 10, monorepo request 6).
 *
 * A run is recorded when it ends, with a digest of each output and never the output itself.
 * The digest is log-core's (`cellOutputDigests`), computed here once per run, never on the
 * keystroke path. `source_sha256` hashes the source the kernel was given, as UTF-8: the same
 * text the `ipynb-source-v1` view puts under the cell's header.
 *
 * Status follows log-core's definition: `aborted` covers a run that was interrupted, whose
 * kernel restarted, or that never finished. JupyterLab reports an interrupt as a failed run
 * whose kernel error is `KeyboardInterrupt`, and a run the kernel skipped (after an earlier
 * cell failed, in "run all") as a failed run with no error name. Both are `aborted`.
 */

import { cellOutputDigests, sha256Hex } from '../../core/index';
import type {
  CellExecutePayload,
  CellOutputProblem,
  CellOutputsClearPayload,
  Result,
} from '../../core/index';

/** How a run ended, as JupyterLab reports it. */
export type RunEnd =
  /** `NotebookActions.executed` fired. `errorName` is the kernel error's `ename`, if any. */
  | { readonly kind: 'executed'; readonly success: boolean; readonly errorName?: string }
  /** No `executed` will come: the kernel restarted, or the run was replaced or dropped. */
  | { readonly kind: 'abandoned' };

/** The error name an interrupted IPython run reports. */
export const INTERRUPT_ERROR_NAME = 'KeyboardInterrupt';

type RunStatus = { status: 'ok' } | { status: 'error'; error_name: string } | { status: 'aborted' };

export function runStatus(end: RunEnd): RunStatus {
  if (end.kind === 'abandoned') return { status: 'aborted' };
  if (end.success) return { status: 'ok' };
  const name = end.errorName;
  if (name === undefined || name === '' || name === INTERRUPT_ERROR_NAME) {
    return { status: 'aborted' };
  }
  return { status: 'error', error_name: name };
}

export interface FinishedRun {
  /** The notebook, relative to the assignment root. */
  readonly path: string;
  readonly cellId: string;
  /** The cell's source when the run was scheduled. */
  readonly source: string;
  /** When the run was scheduled, on the clock of the envelope's `t`. */
  readonly startedT: number;
  readonly end: RunEnd;
  readonly executionCount: number | null;
  /** The cell's outputs in nbformat JSON, in order, as they are when the run ends. */
  readonly outputs: readonly unknown[];
}

/** Fails only if an output is not an nbformat output; JupyterLab's models never give one. */
export function cellExecutePayload(
  run: FinishedRun,
): Result<CellExecutePayload, CellOutputProblem> {
  const digests = cellOutputDigests(run.outputs);
  if (!digests.ok) return digests;
  return {
    ok: true,
    value: {
      path: run.path,
      cell_id: run.cellId,
      source_sha256: sha256Hex(run.source),
      execution_count: run.executionCount,
      started_t: run.startedT,
      ...runStatus(run.end),
      outputs: digests.value.outputs,
      output_count: digests.value.output_count,
    },
  };
}

/** Outputs cleared without a run, in the order cleared. A cell cleared twice is listed once. */
export function cellOutputsClearPayload(
  path: string,
  cellIds: readonly string[],
): CellOutputsClearPayload {
  return { path, cell_ids: [...new Set(cellIds)] };
}
