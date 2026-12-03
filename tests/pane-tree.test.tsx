// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutNode } from '../shared/layout.js';

vi.mock('../src/components/TerminalPane.js', () => ({
  TerminalPane: ({ paneId, label }: { paneId: string; label: string }) => (
    <div data-testid={`pane-${paneId}`}>{label}</div>
  ),
}));

import { PaneTree } from '../src/components/PaneTree.js';
import { ConnectionManager } from '../src/connection.js';

class ResizeObserverMock {
  observe(): void {
    // Layout observers are not needed for structural rendering.
  }

  unobserve(): void {
    // Layout observers are not needed for structural rendering.
  }

  disconnect(): void {
    // Layout observers are not needed for structural rendering.
  }
}

const actions = {
  onFocus: vi.fn(),
  onSplit: vi.fn(),
  onToggleZoom: vi.fn(),
  onRequestClose: vi.fn(),
  onRestart: vi.fn(),
  onRatioChange: vi.fn(),
};

const initialLayout: LayoutNode = {
  type: 'split',
  id: 's_000000000001',
  axis: 'row',
  ratio: 0.5,
  children: [
    { type: 'leaf', paneId: 'p_000000000001' },
    { type: 'leaf', paneId: 'p_000000000002' },
  ],
};

const nestedLayout: LayoutNode = {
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
      ratio: 0.5,
      children: [
        { type: 'leaf', paneId: 'p_000000000002' },
        { type: 'leaf', paneId: 'p_000000000003' },
      ],
    },
  ],
};

const paneLabels = {
  p_000000000001: 'Pane 1',
  p_000000000002: 'Pane 2',
  p_000000000003: 'Pane 3',
};

describe('pane tree structural updates', () => {
  beforeEach(() => {
    globalThis.ResizeObserver = ResizeObserverMock;
  });

  it('renders a nested split without unmounting the application tree', () => {
    const connection = new ConnectionManager();
    const { rerender } = render(
      <PaneTree
        node={initialLayout}
        focusedPaneId="p_000000000002"
        zoomedPaneId={null}
        canClose
        mutationsDisabled={false}
        syncNonce={0}
        connection={connection}
        paneLabels={paneLabels}
        {...actions}
      />,
    );

    expect(screen.getByTestId('pane-p_000000000001')).toBeTruthy();
    expect(screen.getByTestId('pane-p_000000000002')).toBeTruthy();

    rerender(
      <PaneTree
        node={nestedLayout}
        focusedPaneId="p_000000000003"
        zoomedPaneId={null}
        canClose
        mutationsDisabled={false}
        syncNonce={0}
        connection={connection}
        paneLabels={paneLabels}
        {...actions}
      />,
    );

    expect(screen.getByTestId('pane-p_000000000001')).toBeTruthy();
    expect(screen.getByTestId('pane-p_000000000002')).toBeTruthy();
    expect(screen.getByTestId('pane-p_000000000003')).toBeTruthy();
    connection.destroy();
  });
});
