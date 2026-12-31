/**
 * Connects the paste signals to the recording sessions.
 *
 * - `pasteRoutedEmit` sits between the document wirings and the session host: every
 *   `doc.change` goes through the session's correlator, which decides whether it is recorded as
 *   a `paste`, or as a `doc.change` with its `source`. One place, so notebooks and text files
 *   are treated alike, and each paste is exactly one event.
 * - `pasteCorrelatorFinder` finds the session a browser `paste` event belongs to: the one
 *   recording the open document whose widget contains the event's target. A paste anywhere
 *   else (a terminal, the file browser, a document outside every assignment) is ignored, so it
 *   never counts against a session (as in VS Code's `isForThisSession`).
 */

import type { DocChangePayload, PastePayload } from '../../core/index';
import type { PasteCorrelator } from '../events/paste-correlator';
import type { RecordingSession } from '../session/recording-session';
import type { SessionHost } from '../session/session-host';
import { routePath } from '../session/session-router';
import type { TrackerLike } from './jupyter-documents';

export function pasteRoutedEmit(
  emit: SessionHost['emit'],
  correlator: Pick<PasteCorrelator, 'docChanged'>,
): SessionHost['emit'] {
  return ((kind, data) => {
    if (kind !== 'doc.change') return emit(kind, data);
    const change = data as DocChangePayload;
    const decision = correlator.docChanged(change.deltas);
    if (decision.kind === 'paste') {
      const paste: PastePayload = { path: change.path, range: decision.range, ...decision.fields };
      return emit('paste', paste);
    }
    return emit('doc.change', { ...change, source: decision.source });
  }) as SessionHost['emit'];
}

/** A document widget: its DOM node and the path it shows. */
export interface PasteWidgetLike {
  readonly node: { contains(other: unknown): boolean };
  readonly context: { readonly path: string };
}

export function pasteCorrelatorFinder(
  trackers: readonly TrackerLike<PasteWidgetLike>[],
  sessions: () => readonly RecordingSession[],
): (eventTarget: unknown) => PasteCorrelator | null {
  return (eventTarget) => {
    let path: string | null = null;
    for (const tracker of trackers) {
      tracker.forEach((widget) => {
        if (path === null && widget.node.contains(eventTarget)) path = widget.context.path;
      });
    }
    if (path === null) return null;
    const route = routePath(path, sessions());
    return route === null ? null : route.session.paste;
  };
}
