/**
 * Tests for src/recorder/activation/status-bar.ts.
 *
 * The tests run without a DOM, so the widget is a fake with the parts the module uses. The
 * real widget is checked in a real JupyterLab.
 */

import type { Widget } from '@lumino/widgets';
import { describe, expect, it } from 'vitest';
import {
  STATUS_ITEM_ID,
  mountStatusItem,
  type StatusBarLike,
} from '../../../src/recorder/activation/status-bar';

class FakeWidget {
  readonly node = { textContent: '', title: '' };
  readonly classes: string[] = [];
  disposed = false;
  addClass(name: string): void {
    this.classes.push(name);
  }
  dispose(): void {
    this.disposed = true;
  }
}

function fakeStatusBar() {
  const registered: {
    id: string;
    align: string | undefined;
    rank: number | undefined;
    disposed: boolean;
  }[] = [];
  const statusBar: StatusBarLike = {
    registerStatusItem(id, item) {
      const entry = { id, align: item.align, rank: item.rank, disposed: false };
      registered.push(entry);
      return { dispose: () => (entry.disposed = true) };
    },
  };
  return { statusBar, registered };
}

describe('mountStatusItem', () => {
  it('shows the recording state on the left, styled as JupyterLab status text', () => {
    const { statusBar, registered } = fakeStatusBar();
    const widget = new FakeWidget();
    mountStatusItem(
      statusBar,
      { roots: ['hw1'], refused: [], degraded: false },
      () => widget as unknown as Widget,
    );

    expect(registered).toEqual([{ id: STATUS_ITEM_ID, align: 'left', rank: 0, disposed: false }]);
    expect(widget.node.textContent).toBe('Provenance: recording');
    expect(widget.node.title).toContain('hw1');
    expect(widget.classes).toContain('jp-StatusBar-TextItem');
  });

  it('re-renders on update', () => {
    const { statusBar } = fakeStatusBar();
    const widget = new FakeWidget();
    const item = mountStatusItem(
      statusBar,
      { roots: ['hw1'], refused: [], degraded: false },
      () => widget as unknown as Widget,
    );
    item.update({ roots: ['hw1'], refused: ['hw1/a.ipynb'], degraded: false });
    expect(widget.node.textContent).toBe('Provenance: not recording (collaboration on)');
  });

  it('removes the item and its widget on dispose', () => {
    const { statusBar, registered } = fakeStatusBar();
    const widget = new FakeWidget();
    const item = mountStatusItem(
      statusBar,
      { roots: ['hw1'], refused: [], degraded: false },
      () => widget as unknown as Widget,
    );
    item.dispose();
    expect(registered[0]!.disposed).toBe(true);
    expect(widget.disposed).toBe(true);
  });
});
