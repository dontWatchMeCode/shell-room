// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stateRef: { value: null as Record<string, unknown> | null },
  session: vi.fn(() => Promise.resolve()),
  getState: vi.fn(),
  setSplitRatio: vi.fn(),
  logout: vi.fn(),
  closePane: vi.fn(),
  deleteWorkspace: vi.fn(),
  onSessionInvalidated: (): void => undefined,
}));

vi.mock('../src/api.js', () => ({
  ApiClient: class {
    session = mocks.session;
    getState = mocks.getState;
    setSplitRatio = mocks.setSplitRatio;
    logout = mocks.logout;
    closePane = mocks.closePane;
    deleteWorkspace = mocks.deleteWorkspace;
    isAuthenticated = (): boolean => true;
    setControllerToken = (): void => undefined;
  },
  UnauthorizedError: class extends Error {},
}));

vi.mock('../src/connection.js', () => ({
  ConnectionManager: class {
    private readonly state = { status: 'connected', error: null, controllerToken: 'controller-token' };

    constructor(options: { onSessionInvalidated: () => void }) {
      mocks.onSessionInvalidated = options.onSessionInvalidated;
    }

    getState() {
      return this.state;
    }

    subscribeState(listener: (state: typeof this.state) => void): () => void {
      listener(this.state);
      return () => undefined;
    }

    connect(): void {
      // Already represented as connected.
    }

    destroy(): void {
      // No resources in the fake.
    }

    takeOver(): void {
      // No resources in the fake.
    }

    reconnectNow(): void {
      // No resources in the fake.
    }

    clearError(): void {
      // No resources in the fake.
    }
  },
}));

vi.mock('../src/components/PaneTree.js', () => ({
  PaneTree: ({
    node,
    syncNonce,
    onRatioChange,
    onExited,
  }: {
    node: { type: string; ratio?: number };
    syncNonce: number;
    onRatioChange: (splitId: string, ratio: number) => void;
    onExited: (paneId: string) => void;
  }) => (
    <div>
      <div data-testid="ratio">{String(node.type === 'split' ? node.ratio : 'leaf')}</div>
      <div data-testid="nonce">{String(syncNonce)}</div>
      <button
        type="button"
        data-testid="ratio-change"
        onClick={() => {
          onRatioChange('s_000000000001', 0.7);
        }}
      />
      <button
        type="button"
        data-testid="pane-exited"
        onClick={() => {
          onExited('p_000000000002');
        }}
      />
    </div>
  ),
}));

vi.mock('../src/components/TerminalPane.js', () => ({ TerminalPane: () => null }));
vi.mock('../src/components/LoginScreen.js', () => ({ LoginScreen: () => <div data-testid="signed-out" /> }));
vi.mock('../src/components/Sidebar.js', () => ({ Sidebar: () => null }));
vi.mock('../src/components/TopBar.js', () => ({
  TopBar: ({ onLogout }: { onLogout: () => void }) => <button onClick={onLogout}>Log out</button>,
}));
vi.mock('../src/components/Modal.js', () => ({ ConfirmDialog: () => null, Modal: () => null }));

import App from '../src/App.js';

const initialState = {
  workspaces: [
    {
      id: 'w_000000000001',
      name: 'Workspace',
      layout: {
        type: 'split',
        id: 's_000000000001',
        axis: 'row',
        ratio: 0.5,
        children: [
          { type: 'leaf', paneId: 'p_000000000001' },
          { type: 'leaf', paneId: 'p_000000000002' },
        ],
      },
      focusedPaneId: 'p_000000000001',
    },
  ],
  activeWorkspaceId: 'w_000000000001',
  paneStates: {},
};

describe('app recovery', () => {
  beforeEach(() => {
    mocks.stateRef.value = structuredClone(initialState);
    mocks.session.mockClear();
    mocks.getState.mockReset();
    mocks.getState.mockImplementation(() => Promise.resolve(mocks.stateRef.value));
    mocks.setSplitRatio.mockReset();
    mocks.setSplitRatio.mockRejectedValue(new Error('ratio save failed'));
    mocks.closePane.mockReset();
    mocks.closePane.mockImplementation(() => Promise.resolve(mocks.stateRef.value));
    mocks.deleteWorkspace.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('signals an authoritative ratio reapply after a failed ratio mutation', async () => {
    render(<App />);
    expect((await screen.findByTestId('ratio')).textContent).toBe('0.5');
    expect(screen.getByTestId('nonce').textContent).toBe('0');

    fireEvent.click(screen.getByTestId('ratio-change'));
    await waitFor(() => {
      expect(screen.getByTestId('nonce').textContent).toBe('1');
    });
    expect(screen.getByTestId('ratio').textContent).toBe('0.5');
    expect(mocks.setSplitRatio).toHaveBeenCalledWith('w_000000000001', 's_000000000001', 0.7);
    expect(mocks.getState).toHaveBeenCalled();
  });

  it('signs out if the socket confirms revocation but the logout response is lost', async () => {
    mocks.logout.mockImplementationOnce(() => {
      mocks.onSessionInvalidated();
      return Promise.reject(new Error('response lost'));
    });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByTestId('signed-out')).toBeTruthy();
  });

  it('closes a pane whose shell exited without asking', async () => {
    render(<App />);
    fireEvent.click(await screen.findByTestId('pane-exited'));
    await waitFor(() => {
      expect(mocks.closePane).toHaveBeenCalledWith('w_000000000001', 'p_000000000002', { onlyIfExited: true });
    });
    expect(mocks.deleteWorkspace).not.toHaveBeenCalled();
  });

  it('uses conditional pane close rather than deleting a workspace with one exited pane', async () => {
    mocks.stateRef.value = {
      ...initialState,
      workspaces: [
        {
          id: 'w_000000000001',
          name: 'Workspace',
          layout: { type: 'leaf', paneId: 'p_000000000002' },
          focusedPaneId: 'p_000000000002',
        },
        {
          id: 'w_000000000002',
          name: 'Other workspace',
          layout: { type: 'leaf', paneId: 'p_000000000003' },
          focusedPaneId: 'p_000000000003',
        },
      ],
    };
    render(<App />);
    fireEvent.click(await screen.findByTestId('pane-exited'));
    await waitFor(() => {
      expect(mocks.closePane).toHaveBeenCalledWith('w_000000000001', 'p_000000000002', { onlyIfExited: true });
    });
    expect(mocks.deleteWorkspace).not.toHaveBeenCalled();
  });
});
