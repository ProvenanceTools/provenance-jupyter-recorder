/** Tests for src/recorder/activation/recorder-state.ts. */

import { describe, expect, it } from 'vitest';
import { statusText } from '../../../src/recorder/activation/recorder-state';

describe('statusText', () => {
  it('says recording, as VS Code does, and names the assignments', () => {
    const { text, tooltip } = statusText({
      roots: ['data100/hw1', ''],
      refused: [],
      degraded: false,
    });
    expect(text).toBe('Provenance: recording');
    expect(tooltip).toContain('data100/hw1');
    expect(tooltip).toContain('(root)');
  });

  it('says not recording when collaboration refused a document, and lists it', () => {
    const { text, tooltip } = statusText({
      roots: ['hw1'],
      refused: ['hw1/homework.ipynb'],
      degraded: false,
    });
    expect(text).toBe('Provenance: not recording (collaboration on)');
    expect(tooltip).toContain('hw1/homework.ipynb');
    expect(tooltip).toContain('Turn collaboration off');
  });

  it('puts degraded first, since nothing is being saved', () => {
    const { text, tooltip } = statusText({
      roots: ['hw1'],
      refused: ['hw1/homework.ipynb'],
      degraded: true,
    });
    expect(text).toBe('Provenance: recording, not saving');
    expect(tooltip).toContain('reload the page');
  });
});
