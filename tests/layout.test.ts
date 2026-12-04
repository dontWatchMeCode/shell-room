import { describe, expect, it } from 'vitest';
import {
  collectPaneIds,
  collectPaneRects,
  collectSplitIds,
  findAdjacentPane,
  findLeaf,
  firstPaneId,
  layoutDepth,
  layoutMatchesPaneSet,
  removeLeaf,
  setSplitRatio,
  splitLeaf,
  swapLeaves,
} from '../shared/layout.js';
import type { LayoutNode } from '../shared/layout.js';
import { layoutNodeSchema } from '../shared/protocol.js';

const leaf = (paneId: string): LayoutNode => ({ type: 'leaf', paneId });

function sampleLayout(): LayoutNode {
  return {
    type: 'split',
    id: 's_000000000001',
    axis: 'row',
    ratio: 0.5,
    children: [
      leaf('p_000000000001'),
      {
        type: 'split',
        id: 's_000000000002',
        axis: 'column',
        ratio: 0.5,
        children: [leaf('p_000000000002'), leaf('p_000000000003')],
      },
    ],
  };
}

describe('layout tree operations', () => {
  it('splits the target leaf and leaves other panes untouched', () => {
    const root = sampleLayout();
    const next = splitLeaf(root, 'p_000000000002', 'p_000000000004', 's_000000000003', 'row');
    expect(next).not.toBeNull();
    expect(next && collectPaneIds(next)).toEqual([
      'p_000000000001',
      'p_000000000002',
      'p_000000000004',
      'p_000000000003',
    ]);
    expect(next && findLeaf(next, 'p_000000000004')).toEqual({
      type: 'leaf',
      paneId: 'p_000000000004',
    });
  });

  it('returns null when splitting an unknown pane', () => {
    expect(splitLeaf(sampleLayout(), 'p_999999999999', 'p_000000000004', 's_000000000003', 'column')).toBeNull();
  });

  it('swaps nested panes without moving splits or changing their sizes', () => {
    const root = setSplitRatio(sampleLayout(), 's_000000000002', 0.7);
    const first = 'p_000000000001';
    const second = 'p_000000000003';
    const other = 'p_000000000002';
    const next = swapLeaves(root, first, second);
    if (next === null) {
      throw new Error('Expected the panes to swap');
    }

    expect(collectPaneIds(next)).toEqual([second, other, first]);
    expect(collectPaneIds(root)).toEqual([first, other, second]);
    expect(collectSplitIds(next)).toEqual(collectSplitIds(root));
    const originalRects = collectPaneRects(root);
    const swappedRects = collectPaneRects(next);
    expect(swappedRects.get(first)).toEqual(originalRects.get(second));
    expect(swappedRects.get(second)).toEqual(originalRects.get(first));
    expect(swappedRects.get(other)).toEqual(originalRects.get(other));
    expect(findLeaf(next, other)).toBe(findLeaf(root, other));
  });

  it('leaves a pane in place on a self-swap and rejects missing panes', () => {
    const root = sampleLayout();
    const pane = 'p_000000000001';
    expect(swapLeaves(root, pane, pane)).toBe(root);
    expect(swapLeaves(root, pane, 'p_999999999999')).toBeNull();
  });

  it('collapses a split when a child is removed', () => {
    const root = sampleLayout();
    const next = removeLeaf(root, 'p_000000000003');
    expect(next).toEqual({
      type: 'split',
      id: 's_000000000001',
      axis: 'row',
      ratio: 0.5,
      children: [leaf('p_000000000001'), leaf('p_000000000002')],
    });
  });

  it('removes the last leaf to null and leaves unknown panes unchanged', () => {
    expect(removeLeaf(leaf('p_000000000001'), 'p_000000000001')).toBeNull();
    expect(removeLeaf(leaf('p_000000000001'), 'p_000000000002')).toEqual(leaf('p_000000000001'));
  });

  it('updates one split ratio without changing the rest of the tree', () => {
    const updated = setSplitRatio(sampleLayout(), 's_000000000002', 0.8);
    expect(updated.type).toBe('split');
    if (updated.type === 'split') {
      expect(updated.ratio).toBe(0.5);
      expect(updated.children[1].type === 'split' ? updated.children[1].ratio : null).toBe(0.8);
    }
  });

  it('finds the first pane and reports depth', () => {
    expect(firstPaneId(sampleLayout())).toBe('p_000000000001');
    expect(layoutDepth(sampleLayout())).toBe(3);
  });

  it('finds spatially adjacent panes', () => {
    const root = sampleLayout();
    expect(findAdjacentPane(root, 'p_000000000002', 'left')).toBe('p_000000000001');
    expect(findAdjacentPane(root, 'p_000000000002', 'down')).toBe('p_000000000003');
    expect(findAdjacentPane(root, 'p_000000000003', 'up')).toBe('p_000000000002');
    expect(findAdjacentPane(root, 'p_000000000002', 'right')).toBeNull();
    expect(findAdjacentPane(root, 'p_000000000001', 'left')).toBeNull();
  });

  it('computes normalized pane rectangles', () => {
    const rects = collectPaneRects(sampleLayout());
    expect(rects.get('p_000000000001')).toEqual({ x: 0, y: 0, width: 0.5, height: 1 });
    expect(rects.get('p_000000000002')).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
    expect(rects.get('p_000000000003')).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
  });

  it('validates pane sets and rejects duplicate ids', () => {
    const root = sampleLayout();
    expect(layoutMatchesPaneSet(root, ['p_000000000001', 'p_000000000002', 'p_000000000003'])).toBe(true);
    expect(layoutMatchesPaneSet(root, ['p_000000000001', 'p_000000000002'])).toBe(false);
    expect(
      layoutMatchesPaneSet(
        {
          type: 'split',
          id: 's_000000000001',
          axis: 'row',
          ratio: 0.5,
          children: [leaf('p_000000000001'), leaf('p_000000000001')],
        },
        ['p_000000000001'],
      ),
    ).toBe(false);
  });

  it('rejects layouts nested beyond the depth limit', () => {
    let root: LayoutNode = leaf('p_000000000001');
    for (let index = 0; index < 16; index += 1) {
      root = {
        type: 'split',
        id: `s_${String(index).padStart(12, '0')}`,
        axis: 'row',
        ratio: 0.5,
        children: [root, leaf(`p_${String(index + 2).padStart(12, '0')}`)],
      };
    }
    expect(layoutNodeSchema.safeParse(root).success).toBe(false);
    expect(layoutMatchesPaneSet(root, collectPaneIds(root))).toBe(false);
  });
});

describe('layout schema', () => {
  it('accepts a valid layout and rejects unknown properties', () => {
    const root = sampleLayout();
    expect(layoutNodeSchema.parse(root)).toEqual(root);
    expect(
      layoutNodeSchema.safeParse({
        ...root,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it('rejects ratios outside the allowed range', () => {
    expect(
      layoutNodeSchema.safeParse({
        type: 'split',
        id: 's_000000000001',
        axis: 'row',
        ratio: 0.01,
        children: [leaf('p_000000000001'), leaf('p_000000000002')],
      }).success,
    ).toBe(false);
  });
});
