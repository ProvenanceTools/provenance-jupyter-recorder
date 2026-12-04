import { describe, expect, it } from 'vitest';
import {
  connectPasteIntercept,
  type PasteEventLike,
  type PasteEventTargetLike,
} from '../../../src/recorder/wiring/paste-intercept';

class FakeDocument implements PasteEventTargetLike {
  readonly listeners = new Set<(event: PasteEventLike) => void>();
  capture: boolean[] = [];
  addEventListener(_: 'paste', listener: (event: PasteEventLike) => void, capture: true): void {
    this.listeners.add(listener);
    this.capture.push(capture);
  }
  removeEventListener(_: 'paste', listener: (event: PasteEventLike) => void): void {
    this.listeners.delete(listener);
  }
  paste(target: unknown, text: string | null): void {
    const clipboardData =
      text === null ? null : { getData: (f: string) => (f === 'text/plain' ? text : '') };
    for (const l of this.listeners) l({ target, clipboardData });
  }
}

describe('connectPasteIntercept', () => {
  it('passes the clipboard text to the session recording the target, in the capture phase', () => {
    const doc = new FakeDocument();
    const seen: (string | null)[] = [];
    connectPasteIntercept({
      target: doc,
      correlatorFor: (t) => (t === 'cell' ? { pasteEventFired: (x) => seen.push(x) } : null),
    });
    doc.paste('cell', 'x = 1');
    doc.paste('terminal', 'ls');
    doc.paste('cell', null);
    expect(seen).toEqual(['x = 1', null]);
    expect(doc.capture).toEqual([true]);
  });

  it('stops listening on dispose', () => {
    const doc = new FakeDocument();
    connectPasteIntercept({ target: doc, correlatorFor: () => null }).dispose();
    expect(doc.listeners.size).toBe(0);
  });
});
