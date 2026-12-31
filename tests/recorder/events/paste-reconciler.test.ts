import { describe, expect, it } from 'vitest';
import type { PasteAnomalyPayload } from '../../../src/core/index';
import { startPasteReconciler } from '../../../src/recorder/events/paste-reconciler';

function setup() {
  const counts = { intercepted: 0, largeInsert: 0 };
  const emitted: PasteAnomalyPayload[] = [];
  let tick: (() => void) | null = null;
  let cleared = false;
  const reconciler = startPasteReconciler({
    timers: {
      setInterval: (fn) => ((tick = fn), 7),
      clearInterval: (handle) => (cleared = handle === 7),
    },
    emit: (data) => emitted.push(data),
    getInterceptedCount: () => counts.intercepted,
    getLargeInsertCount: () => counts.largeInsert,
  });
  return { counts, emitted, tick: () => tick!(), reconciler, cleared: () => cleared };
}

describe('startPasteReconciler', () => {
  it('records the counts since the last check when they differ by more than one', () => {
    const { counts, emitted, tick } = setup();
    counts.largeInsert = 3;
    tick();
    counts.intercepted = 1;
    counts.largeInsert = 4;
    tick();
    expect(emitted).toEqual([
      { intercepted_count: 0, large_insert_count: 3 },
      // One of each since the last check: no anomaly.
    ]);
  });

  it('tolerates a difference of one', () => {
    const { counts, emitted, tick } = setup();
    counts.intercepted = 1;
    tick();
    expect(emitted).toEqual([]);
  });

  it('stops its timer on dispose', () => {
    const { reconciler, cleared } = setup();
    reconciler.dispose();
    expect(cleared()).toBe(true);
  });
});
