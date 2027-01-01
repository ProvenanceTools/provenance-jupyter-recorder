/**
 * The "Provenance: recording" status item.
 *
 * Ported from VS Code's `activation/status-bar.ts`: a status item, on the left, that the
 * student cannot dismiss, so they always know recording is on. Its text comes from
 * `recorder-state.ts`. It has no click action: enrollment, which gives VS Code's item one, is
 * task 8.4.
 *
 * Built from code with JupyterLab's own status-bar text style, so it needs no stylesheet.
 */

// Type only: Lumino touches `document` when it loads, so the caller passes the widget in.
import type { Widget } from '@lumino/widgets';
import { statusText, type RecorderState } from './recorder-state';

/** The part of JupyterLab's `IStatusBar` this uses. */
export interface StatusBarLike {
  registerStatusItem(
    id: string,
    item: { item: Widget; align?: 'left' | 'right' | 'middle'; rank?: number },
  ): { dispose(): void };
}

export interface StatusItem {
  /** Re-render for a new state. Cheap; call on every change. */
  update(state: RecorderState): void;
  dispose(): void;
}

export const STATUS_ITEM_ID = 'provjup:status';

export function mountStatusItem(
  statusBar: StatusBarLike,
  initial: RecorderState,
  createWidget: () => Widget,
): StatusItem {
  const widget = createWidget();
  widget.addClass('jp-StatusBar-TextItem');
  widget.addClass('provjup-StatusItem');
  const render = (state: RecorderState): void => {
    const { text, tooltip } = statusText(state);
    widget.node.textContent = text;
    widget.node.title = tooltip;
  };
  render(initial);
  // A low rank keeps it at the left edge, as VS Code's priority 100 does there; in JupyterLab,
  // higher ranks sit closer to the middle.
  const registration = statusBar.registerStatusItem(STATUS_ITEM_ID, {
    item: widget,
    align: 'left',
    rank: 0,
  });
  return {
    update: render,
    dispose(): void {
      registration.dispose();
      widget.dispose();
    },
  };
}
