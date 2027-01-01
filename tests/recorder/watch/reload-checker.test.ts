/**
 * Tests for src/recorder/watch/reload-checker.ts: the Revert path of Task 6.4.
 */

import { describe, expect, it } from 'vitest';
import {
  replacesAllCells,
  replacesAllText,
  trackReverts,
} from '../../../src/recorder/watch/reload-checker';

describe('trackReverts', () => {
  it('says a revert is running from its call until it settles', async () => {
    let finish: () => void = () => undefined;
    const context = { revert: () => new Promise<void>((resolve) => (finish = resolve)) };
    const tracker = trackReverts(context);
    expect(tracker.reverting).toBe(false);
    const running = context.revert();
    expect(tracker.reverting).toBe(true);
    finish();
    await running;
    expect(tracker.reverting).toBe(false);
  });

  it('stops saying so when the revert fails', async () => {
    const context = { revert: () => Promise.reject(new Error('read failed')) };
    const tracker = trackReverts(context);
    await expect(context.revert()).rejects.toThrow('read failed');
    expect(tracker.reverting).toBe(false);
  });

  it('remembers a revert since the current save started, and forgets it at the next save', async () => {
    const context = { revert: () => Promise.resolve() };
    const tracker = trackReverts(context);
    tracker.saveStarted();
    expect(tracker.revertedDuringSave()).toBe(false);
    await context.revert();
    expect(tracker.revertedDuringSave()).toBe(true);
    tracker.saveStarted();
    expect(tracker.revertedDuringSave()).toBe(false);
  });

  it('calls the context’s own revert, on the context', async () => {
    const calls: unknown[] = [];
    const context = {
      revert(this: unknown): Promise<void> {
        calls.push(this);
        return Promise.resolve();
      },
    };
    trackReverts(context);
    await context.revert();
    expect(calls).toEqual([context]);
  });

  it('puts the own revert back on dispose, unless something else replaced it since', () => {
    const own = (): Promise<void> => Promise.resolve();
    const context: { revert?: () => Promise<void> } = { revert: own };
    trackReverts(context).dispose();
    expect(context.revert).toBe(own);

    const other = (): Promise<void> => Promise.resolve();
    const tracker = trackReverts(context);
    context.revert = other;
    tracker.dispose();
    expect(context.revert).toBe(other);
  });

  it('does nothing for a context with no revert', () => {
    const context: { revert?: () => Promise<void> } = {};
    const tracker = trackReverts(context);
    expect(tracker.reverting).toBe(false);
    tracker.dispose();
    expect(context.revert).toBeUndefined();
  });
});

describe('replacesAllText', () => {
  it.each([
    ['delete all, then insert', 5, [{ insert: 'new' }, { delete: 5 }], true],
    ['insert into an empty text', 0, [{ insert: 'new' }], true],
    ['an unreadable delta', 5, null, true],
    ['an edit keeping some text', 5, [{ retain: 2 }, { delete: 3 }, { insert: 'x' }], false],
    ['deleting only part', 5, [{ delete: 3 }, { insert: 'x' }], false],
  ] as const)('%s: %s', (_label, length, ops, expected) => {
    expect(replacesAllText(length, ops)).toBe(expected);
  });
});

describe('replacesAllCells', () => {
  const a = {};
  const b = {};
  it('is true when no previous cell remains', () => {
    expect(replacesAllCells(new Set([a, b]), [{}, {}])).toBe(true);
  });
  it('is false when one remains, or there were none', () => {
    expect(replacesAllCells(new Set([a, b]), [a, {}])).toBe(false);
    expect(replacesAllCells(new Set(), [{}])).toBe(false);
  });
});
