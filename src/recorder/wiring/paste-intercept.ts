/**
 * Paste signal 2: the browser's `paste` event, with the clipboard text (signal 3's input).
 *
 * CodeMirror 6 inserts a paste from the same `paste` event, so a listener in the capture phase
 * runs first and in the same call stack as the edit, the way the JetBrains recorder wraps
 * IntelliJ's paste handler. The listener only reads: it never cancels or changes the paste.
 * VS Code's equivalent is a separate command (`paste-command-intercept.ts`); a browser needs
 * none.
 */

import type { PasteCorrelator } from '../events/paste-correlator';
import type { Disposable } from './jupyter-documents';

export interface PasteEventLike {
  readonly target: unknown;
  readonly clipboardData: { getData(format: string): string } | null;
}

export interface PasteEventTargetLike {
  addEventListener(type: 'paste', listener: (event: PasteEventLike) => void, capture: true): void;
  removeEventListener(
    type: 'paste',
    listener: (event: PasteEventLike) => void,
    capture: true,
  ): void;
}

export interface PasteInterceptDeps {
  /** Where to listen: the page's `document`. */
  target: PasteEventTargetLike;
  /** The correlator of the session recording the document the paste lands in, if any. */
  correlatorFor: (eventTarget: unknown) => Pick<PasteCorrelator, 'pasteEventFired'> | null;
}

export function connectPasteIntercept(deps: PasteInterceptDeps): Disposable {
  const onPaste = (event: PasteEventLike): void => {
    const correlator = deps.correlatorFor(event.target);
    if (correlator === null) return;
    // No clipboard data (some synthetic events): the paste still counts, unconfirmed by text.
    const text = event.clipboardData?.getData('text/plain');
    correlator.pasteEventFired(text === undefined ? null : text);
  };
  deps.target.addEventListener('paste', onPaste, true);
  return {
    dispose(): void {
      deps.target.removeEventListener('paste', onPaste, true);
    },
  };
}
