/**
 * Global recording state shown to the student, as status-item text.
 *
 * VS Code shows "Provenance: recording" (`activation/status-bar.ts`). JupyterLab adds two
 * states (decided for 7.7, 2026-12-02), most urgent first:
 *
 * - degraded: the log cannot be saved, so only essential events are kept (`failure/`);
 * - not recording: a document was refused because real-time collaboration is on (5.4);
 * - recording: every verified assignment is being recorded.
 *
 * The item is shown only while at least one assignment is recorded, as in VS Code.
 */

export interface RecorderState {
  /** Assignment roots being recorded, relative to the server root; `''` is the root. */
  roots: readonly string[];
  /** Documents not recorded because real-time collaboration is on. */
  refused: readonly string[];
  /** True once any session cannot save its log. */
  degraded: boolean;
}

export interface StatusText {
  text: string;
  tooltip: string;
}

const list = (items: readonly string[]): string =>
  items.map((item) => `  ${item || '(root)'}`).join('\n');

export function statusText(state: RecorderState): StatusText {
  if (state.degraded) {
    return {
      text: 'Provenance: recording, not saving',
      tooltip:
        'Provenance cannot save its log, so only essential events are kept.\n' +
        'Free disk space, then reload the page.',
    };
  }
  if (state.refused.length > 0) {
    return {
      text: 'Provenance: not recording (collaboration on)',
      tooltip:
        'Real-time collaboration is on, so these files are not recorded:\n' +
        `${list(state.refused)}\nTurn collaboration off to record them.`,
    };
  }
  return {
    text: 'Provenance: recording',
    tooltip: `Provenance is recording your work in:\n${list(state.roots)}`,
  };
}
