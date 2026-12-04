// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SPLIT_RATIO, MIN_SPLIT_RATIO, swapLeaves, type LayoutNode } from '../shared/layout.js';

const setLayout = vi.hoisted(() => vi.fn<(layout: Record<string, number>) => void>());
const groupMounts = vi.hoisted(() => ({ count: 0 }));

vi.mock('../src/components/TerminalPane.js', () => ({
  TerminalPane: ({ paneId }: { paneId: string }) => <div data-testid={`pane-${paneId}`} />,
}));

vi.mock('react-resizable-panels', async () => {
  const React = await import('react');
  return {
    Group: ({ children, defaultLayout }: { children?: ReactNode; defaultLayout: Record<string, number> }) => {
      React.useEffect(() => {
        groupMounts.count += 1;
      }, []);
      return <div data-default-layout={JSON.stringify(defaultLayout)}>{children}</div>;
    },
    Panel: ({ children, minSize }: { children?: ReactNode; minSize: string }) => (
      <div data-panel-min-size={minSize}>{children}</div>
    ),
    Separator: () => <div />,
    useGroupRef: () => ({ current: { setLayout } }),
  };
});

import { PaneTree } from '../src/components/PaneTree.js';
import { ConnectionManager } from '../src/connection.js';

const actions = {
  onFocus: vi.fn(),
  onSplit: vi.fn(),
  onToggleZoom: vi.fn(),
  onRequestClose: vi.fn(),
  onRestart: vi.fn(),
  onExited: vi.fn(),
  onRatioChange: vi.fn(),
  onSwap: vi.fn(),
};

function layout(nestedRatio: number): LayoutNode {
  return {
    type: 'split',
    id: 's_000000000001',
    axis: 'row',
    ratio: 0.5,
    children: [
      { type: 'leaf', paneId: 'p_000000000001' },
      {
        type: 'split',
        id: 's_000000000002',
        axis: 'column',
        ratio: nestedRatio,
        children: [
          { type: 'leaf', paneId: 'p_000000000002' },
          { type: 'leaf', paneId: 'p_000000000003' },
        ],
      },
    ],
  };
}

const paneLabels = {
  p_000000000001: 'Pane 1',
  p_000000000002: 'Pane 2',
  p_000000000003: 'Pane 3',
};

function renderTree(
  node: LayoutNode,
  connection: ConnectionManager,
  syncNonce: number,
) {
  return (
    <PaneTree
      node={node}
      focusedPaneId="p_000000000001"
      canClose
      mutationsDisabled={false}
      syncNonce={syncNonce}
      connection={connection}
      paneLabels={paneLabels}
      {...actions}
    />
  );
}

describe('pane tree ratio synchronization', () => {
  afterEach(() => {
    cleanup();
    setLayout.mockReset();
    groupMounts.count = 0;
    vi.useRealTimers();
  });

  it.each([MIN_SPLIT_RATIO, MAX_SPLIT_RATIO])('uses panel constraints that allow ratio %s', (ratio) => {
    const { container } = render(renderTree(layout(ratio), new ConnectionManager(), 0));
    const nestedGroup = container.querySelectorAll('[data-default-layout]')[1];
    expect(nestedGroup?.getAttribute('data-default-layout')).toBe(JSON.stringify({
      's_000000000002-first': ratio * 100,
      's_000000000002-second': 100 - ratio * 100,
    }));
    expect(Array.from(nestedGroup?.children ?? [])
      .map((panel) => panel.getAttribute('data-panel-min-size'))
      .filter((size) => size !== null)).toEqual(['8%', '8%']);
  });

  it('skips initial layout writes and waits for group readiness before committing a ratio', async () => {
    vi.useFakeTimers();
    const connection = new ConnectionManager();
    const { rerender } = render(renderTree(layout(0.5), connection, 0));
    await vi.advanceTimersByTimeAsync(20);
    expect(setLayout).not.toHaveBeenCalled();
    expect(groupMounts.count).toBe(2);

    setLayout
      .mockImplementationOnce(() => {
        throw new Error('layout not registered');
      })
      .mockImplementationOnce(() => {
        throw new Error('layout not registered');
      })
      .mockImplementation(() => undefined);

    rerender(renderTree(layout(0.7), connection, 0));
    await vi.advanceTimersByTimeAsync(32);
    expect(setLayout).toHaveBeenCalledTimes(3);
    expect(setLayout).toHaveBeenLastCalledWith({
      's_000000000002-first': 70,
      's_000000000002-second': 30,
    });
    expect(groupMounts.count).toBe(2);

    rerender(renderTree(layout(0.7), connection, 0));
    await vi.advanceTimersByTimeAsync(32);
    expect(setLayout).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('pane-p_000000000003')).toBeTruthy();
    connection.destroy();
  });

  it('keeps the existing panel positions and ratios when panes swap', () => {
    const connection = new ConnectionManager();
    const node = layout(0.7);
    const { container, rerender } = render(renderTree(node, connection, 0));
    const groups = Array.from(container.querySelectorAll('[data-default-layout]'));
    const ratios = groups.map((group) => group.getAttribute('data-default-layout'));
    const swapped = swapLeaves(node, 'p_000000000001', 'p_000000000003');
    if (swapped === null) {
      throw new Error('Expected the panes to swap');
    }
    rerender(renderTree(swapped, connection, 0));

    expect(Array.from(container.querySelectorAll('[data-default-layout]'))).toEqual(groups);
    expect(groups.map((group) => group.getAttribute('data-default-layout'))).toEqual(ratios);
    expect(screen.getAllByTestId(/^pane-/).map((pane) => pane.dataset['testid'])).toEqual([
      'pane-p_000000000003',
      'pane-p_000000000002',
      'pane-p_000000000001',
    ]);
    expect(setLayout).not.toHaveBeenCalled();
    connection.destroy();
  });

  it('remounts the group if readiness never succeeds instead of silently skipping the ratio', async () => {
    vi.useFakeTimers();
    const connection = new ConnectionManager();
    const { rerender } = render(renderTree(layout(0.5), connection, 0));
    await vi.advanceTimersByTimeAsync(20);
    setLayout.mockImplementation(() => {
      throw new Error('layout never registered');
    });

    rerender(renderTree(layout(0.7), connection, 0));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1700);
    });
    expect(groupMounts.count).toBe(3);
    connection.destroy();
  });

  it('reapplies the authoritative ratio when recovery nonce changes', () => {
    const connection = new ConnectionManager();
    const { rerender } = render(renderTree(layout(0.5), connection, 0));
    setLayout.mockImplementation(() => undefined);

    rerender(renderTree(layout(0.7), connection, 0));
    expect(setLayout).toHaveBeenLastCalledWith({
      's_000000000002-first': 70,
      's_000000000002-second': 30,
    });

    setLayout.mockClear();
    rerender(renderTree(layout(0.7), connection, 1));
    expect(setLayout).toHaveBeenCalledWith({
      's_000000000002-first': 70,
      's_000000000002-second': 30,
    });
    connection.destroy();
  });
});
