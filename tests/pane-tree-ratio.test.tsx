// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LayoutNode } from '../shared/layout.js';

const setLayout = vi.hoisted(() => vi.fn<(layout: Record<string, number>) => void>());
const groupMounts = vi.hoisted(() => ({ count: 0 }));

vi.mock('../src/components/TerminalPane.js', () => ({
  TerminalPane: ({ paneId }: { paneId: string }) => <div data-testid={`pane-${paneId}`} />,
}));

vi.mock('react-resizable-panels', async () => {
  const React = await import('react');
  return {
    Group: ({ children }: { children?: ReactNode }) => {
      React.useEffect(() => {
        groupMounts.count += 1;
      }, []);
      return <div>{children}</div>;
    },
    Panel: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
  onRatioChange: vi.fn(),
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
      zoomedPaneId={null}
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
      p_000000000002: 70,
      p_000000000003: 30,
    });
    expect(groupMounts.count).toBe(2);

    rerender(renderTree(layout(0.7), connection, 0));
    await vi.advanceTimersByTimeAsync(32);
    expect(setLayout).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('pane-p_000000000003')).toBeTruthy();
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
      p_000000000002: 70,
      p_000000000003: 30,
    });

    setLayout.mockClear();
    rerender(renderTree(layout(0.7), connection, 1));
    expect(setLayout).toHaveBeenCalledWith({
      p_000000000002: 70,
      p_000000000003: 30,
    });
    connection.destroy();
  });
});
