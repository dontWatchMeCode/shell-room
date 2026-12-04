import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collectPaneIds,
  countLeaves,
  findAdjacentPane,
  findLeaf,
} from '../shared/layout.js';
import type { StateResponse, Workspace } from '../shared/protocol.js';
import { ApiClient, UnauthorizedError } from './api.js';
import { ConnectionManager, type ConnectionState } from './connection.js';
import { SerialQueue } from './serialQueue.js';
import { getShortcuts, matchShortcut, WORKSPACE_SHORTCUTS } from './shortcuts.js';
import { LoginScreen } from './components/LoginScreen.js';
import { ConfirmDialog, Modal } from './components/Modal.js';
import { PaneTree } from './components/PaneTree.js';
import { Sidebar } from './components/Sidebar.js';
import { TerminalPane } from './components/TerminalPane.js';
import { TopBar } from './components/TopBar.js';

type AuthState = 'checking' | 'signed-in' | 'signed-out';

type DialogState =
  | { kind: 'close-pane'; workspaceId: string; paneId: string; label: string }
  | { kind: 'delete-workspace'; workspace: Workspace }
  | null;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed';
}

function updateWorkspace(
  state: StateResponse,
  workspaceId: string,
  update: (workspace: Workspace) => Workspace,
): StateResponse {
  return {
    ...state,
    workspaces: state.workspaces.map((workspace) =>
      workspace.id === workspaceId ? update(workspace) : workspace,
    ),
  };
}

function withFocus(state: StateResponse, workspaceId: string, paneId: string): StateResponse {
  return updateWorkspace(state, workspaceId, (workspace) =>
    workspace.focusedPaneId === paneId ? workspace : { ...workspace, focusedPaneId: paneId },
  );
}

export default function App() {
  const api = useMemo(() => new ApiClient(), []);
  const stateEpoch = useRef(0);
  const mutationQueue = useMemo(() => new SerialQueue(), []);
  const confirmInFlight = useRef(false);
  const logoutAttempt = useRef<{ revoked: boolean } | null>(null);
  const [auth, setAuth] = useState<AuthState>('checking');
  const [state, setState] = useState<StateResponse | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [pendingMutations, setPendingMutations] = useState(0);
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [zoomedPaneId, setZoomedPaneId] = useState<string | null>(null);
  const [layoutSyncNonce, setLayoutSyncNonce] = useState(0);
  const [takeoverDismissed, setTakeoverDismissed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia('(min-width: 761px)').matches);

  const handleUnauthorized = useCallback((): void => {
    stateEpoch.current += 1;
    api.setControllerToken(null);
    setAuth('signed-out');
    setState(null);
    setDialog(null);
    setZoomedPaneId(null);
    setAppError(null);
    setPendingMutations(0);
    setRunningAction(null);
    logoutAttempt.current = null;
    setLoggingOut(false);
  }, [api]);

  const checkAuthentication = useCallback(async (): Promise<boolean> => {
    try {
      await api.session();
      return api.isAuthenticated();
    } catch {
      return true;
    }
  }, [api]);

  const refreshOnControl = useCallback(async (): Promise<void> => {
    try {
      await api.session();
      if (!api.isAuthenticated()) {
        setLoginError('Session expired or signed out');
        handleUnauthorized();
        throw new UnauthorizedError('Session expired or replaced');
      }
      const next = await api.getState();
      setState(next);
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        setLoginError('Session expired or signed out');
        handleUnauthorized();
      }
      throw error;
    }
  }, [api, handleUnauthorized]);

  const onSessionInvalidated = useCallback((): void => {
    if (logoutAttempt.current !== null) {
      logoutAttempt.current.revoked = true;
      return;
    }
    setLoginError('Session expired or signed out');
    handleUnauthorized();
  }, [handleUnauthorized]);

  const connection = useMemo(
    () =>
      auth === 'signed-in'
        ? new ConnectionManager({
            onControlGained: refreshOnControl,
            onSessionInvalidated,
            checkAuthentication,
          })
        : null,
    [auth, checkAuthentication, onSessionInvalidated, refreshOnControl],
  );
  const [connectionState, setConnectionState] = useState<ConnectionState>({
    status: 'connecting',
    error: null,
    controllerToken: null,
  });

  useEffect(() => {
    if (connection === null) {
      return;
    }
    const unsubscribe = connection.subscribeState(setConnectionState);
    connection.connect();
    return () => {
      unsubscribe();
      connection.destroy();
    };
  }, [connection]);

  useEffect(() => {
    api.setControllerToken(connectionState.controllerToken);
  }, [api, connectionState.controllerToken]);

  const isControlled = useCallback((): boolean => {
    const connectionStateNow = connection?.getState();
    return connectionStateNow?.status === 'connected' && connectionStateNow.controllerToken !== null;
  }, [connection]);

  useEffect(() => {
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    const bootstrap = async (): Promise<void> => {
      try {
        await api.session();
        if (isAborted()) {
          return;
        }
        if (!api.isAuthenticated()) {
          setAuth('signed-out');
          return;
        }
        const next = await api.getState();
        if (isAborted()) {
          return;
        }
        setState(next);
        setAuth('signed-in');
      } catch (error) {
        if (isAborted()) {
          return;
        }
        setLoginError(errorMessage(error));
        setAuth('signed-out');
      }
    };
    void bootstrap();
    return () => {
      controller.abort();
    };
  }, [api]);

  const handleLogin = async (secret: string): Promise<void> => {
    setLoginBusy(true);
    setLoginError(null);
    setAppError(null);
    stateEpoch.current += 1;
    try {
      await api.login(secret);
      const next = await api.getState();
      setState(next);
      setPendingMutations(0);
      setRunningAction(null);
      setTakeoverDismissed(false);
      setLoggingOut(false);
      setAuth('signed-in');
    } catch (error) {
      setLoginError(errorMessage(error));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleApiError = useCallback(
    (error: unknown): void => {
      if (error instanceof UnauthorizedError) {
        handleUnauthorized();
        return;
      }
      setAppError(errorMessage(error));
    },
    [handleUnauthorized],
  );

  const applyMutation = useCallback(
    async (action: () => Promise<StateResponse>, label: string): Promise<StateResponse | null> => {
      if (!isControlled()) {
        setAppError('Waiting for the terminal controller connection');
        return null;
      }
      const epoch = stateEpoch.current;
      setPendingMutations((count) => count + 1);
      setAppError(null);
      try {
        const next = await mutationQueue.run(async () => {
          if (epoch !== stateEpoch.current || !isControlled()) {
            return null;
          }
          setRunningAction(label);
          return action();
        });
        if (next === null) {
          return null;
        }
        if (epoch === stateEpoch.current) {
          setState(next);
        }
        return next;
      } catch (error) {
        if (epoch === stateEpoch.current) {
          handleApiError(error);
        }
        return null;
      } finally {
        setPendingMutations((count) => Math.max(0, count - 1));
        if (epoch === stateEpoch.current) {
          setRunningAction(null);
        }
      }
    },
    [handleApiError, isControlled, mutationQueue],
  );

  const handleLogout = async (): Promise<void> => {
    if (logoutAttempt.current !== null) {
      return;
    }
    const attempt = { revoked: false };
    logoutAttempt.current = attempt;
    setLoggingOut(true);
    stateEpoch.current += 1;
    setAppError(null);
    try {
      await api.session();
      if (!api.isAuthenticated()) {
        handleUnauthorized();
        return;
      }
      await api.logout();
      setAuth('signed-out');
      setState(null);
      setDialog(null);
      setZoomedPaneId(null);
      setTakeoverDismissed(false);
      setLoginError(null);
      setAppError(null);
      setPendingMutations(0);
      setRunningAction(null);
      setSidebarOpen(window.matchMedia('(min-width: 761px)').matches);
      api.setControllerToken(null);
    } catch (error) {
      if (attempt.revoked || error instanceof UnauthorizedError) {
        handleUnauthorized();
      } else {
        setAppError(errorMessage(error));
      }
    } finally {
      logoutAttempt.current = null;
      setLoggingOut(false);
    }
  };

  const mutationsEnabled =
    connectionState.status === 'connected' && connectionState.controllerToken !== null;
  const activeWorkspace = useMemo(
    () => state?.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId),
    [state],
  );

  const paneLabels = useMemo(() => {
    if (activeWorkspace === undefined) {
      return {};
    }
    const labels: Record<string, string> = {};
    collectPaneIds(activeWorkspace.layout).forEach((paneId, index) => {
      labels[paneId] = `Pane ${String(index + 1)}`;
    });
    return labels;
  }, [activeWorkspace]);

  const paneCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const workspace of state?.workspaces ?? []) {
      counts[workspace.id] = countLeaves(workspace.layout);
    }
    return counts;
  }, [state]);

  const canClosePane =
    activeWorkspace !== undefined && collectPaneIds(activeWorkspace.layout).length > 1;

  const validZoomedPaneId =
    activeWorkspace !== undefined &&
    zoomedPaneId !== null &&
    findLeaf(activeWorkspace.layout, zoomedPaneId) !== null
      ? zoomedPaneId
      : null;

  const focusPane = useCallback(
    (workspaceId: string, paneId: string): void => {
      const workspace = state?.workspaces.find((candidate) => candidate.id === workspaceId);
      if (workspace === undefined || workspace.focusedPaneId === paneId) {
        return;
      }
      setState((current) => (current === null ? current : withFocus(current, workspaceId, paneId)));
      if (isControlled()) {
        void applyMutation(() => api.focusPane(workspaceId, paneId), 'focus');
      }
    },
    [api, applyMutation, isControlled, state],
  );

  const splitPane = useCallback(
    (workspaceId: string, paneId: string, axis: 'row' | 'column'): void => {
      setZoomedPaneId(null);
      void applyMutation(() => api.splitPane(workspaceId, paneId, axis), 'split');
    },
    [api, applyMutation],
  );

  const restartPane = useCallback(
    (workspaceId: string, paneId: string): void => {
      void applyMutation(() => api.restartPane(workspaceId, paneId), 'restart');
    },
    [api, applyMutation],
  );

  const requestClosePane = useCallback(
    (paneId: string): void => {
      if (activeWorkspace === undefined || !canClosePane) {
        return;
      }
      setDialog({
        kind: 'close-pane',
        workspaceId: activeWorkspace.id,
        paneId,
        label: paneLabels[paneId] ?? 'this pane',
      });
    },
    [activeWorkspace, canClosePane, paneLabels],
  );

  const closeExitedPane = useCallback(
    (workspaceId: string, paneId: string): void => {
      if (!isControlled()) {
        return;
      }
      setDialog((current) =>
        current?.kind === 'close-pane' && current.paneId === paneId ? null : current,
      );
      void applyMutation(
        () => api.closePane(workspaceId, paneId, { onlyIfExited: true }),
        'close',
      );
    },
    [api, applyMutation, isControlled],
  );

  const toggleZoom = useCallback(
    (paneId: string): void => {
      setZoomedPaneId((current) => (current === paneId ? null : paneId));
      if (activeWorkspace !== undefined) {
        focusPane(activeWorkspace.id, paneId);
      }
    },
    [activeWorkspace, focusPane],
  );

  const createWorkspace = useCallback((): void => {
    void applyMutation(() => api.createWorkspace(), 'create');
  }, [api, applyMutation]);

  const activateWorkspace = (workspaceId: string): void => {
    if (state?.activeWorkspaceId === workspaceId) {
      return;
    }
    setZoomedPaneId(null);
    void applyMutation(() => api.activateWorkspace(workspaceId), 'activate');
    if (!window.matchMedia('(min-width: 761px)').matches) {
      setSidebarOpen(false);
    }
  };

  const renameWorkspace = (workspaceId: string, name: string): void => {
    void applyMutation(() => api.renameWorkspace(workspaceId, name), 'rename');
  };

  const updateRatio = useCallback(
    (workspaceId: string, splitId: string, ratio: number): void => {
      if (!isControlled()) {
        return;
      }
      void applyMutation(() => api.setSplitRatio(workspaceId, splitId, ratio), 'resize').then(
        (result) => {
          if (result === null) {
            setLayoutSyncNonce((nonce) => nonce + 1);
            void refreshOnControl().catch(() => undefined);
          }
        },
      ).catch(() => undefined);
    },
    [api, applyMutation, isControlled, refreshOnControl],
  );

  const confirmDialog = async (): Promise<void> => {
    if (dialog === null || confirmInFlight.current || !mutationsEnabled) {
      return;
    }
    confirmInFlight.current = true;
    try {
      if (dialog.kind === 'close-pane') {
        const next = await applyMutation(
          () => api.closePane(dialog.workspaceId, dialog.paneId),
          'close',
        );
        if (next !== null) {
          setDialog(null);
        }
        return;
      }
      const next = await applyMutation(() => api.deleteWorkspace(dialog.workspace.id), 'delete');
      if (next !== null) {
        setDialog(null);
      }
    } finally {
      confirmInFlight.current = false;
    }
  };

  useEffect(() => {
    if (auth !== 'signed-in' || activeWorkspace === undefined) {
      return;
    }

    const handler = (event: KeyboardEvent): void => {
      if (event.repeat || document.querySelector('dialog[open]') !== null) {
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('[data-shortcut-ignore]') !== null) {
        return;
      }
      const action = matchShortcut(event, getShortcuts());
      if (action === null || action === 'search' || action === 'copy' || action === 'paste') {
        return;
      }
      const workspaceId = activeWorkspace.id;
      const focusAdjacent = (direction: 'left' | 'down' | 'up' | 'right'): void => {
        setZoomedPaneId(null);
        const next = findAdjacentPane(activeWorkspace.layout, activeWorkspace.focusedPaneId, direction);
        if (next !== null) {
          focusPane(workspaceId, next);
        }
      };
      switch (action) {
        case 'splitRight':
          if (mutationsEnabled) {
            splitPane(workspaceId, activeWorkspace.focusedPaneId, 'row');
          }
          break;
        case 'splitDown':
          if (mutationsEnabled) {
            splitPane(workspaceId, activeWorkspace.focusedPaneId, 'column');
          }
          break;
        case 'closePane':
          if (mutationsEnabled) {
            requestClosePane(activeWorkspace.focusedPaneId);
          }
          break;
        case 'toggleZoom':
          if (mutationsEnabled) {
            toggleZoom(activeWorkspace.focusedPaneId);
          }
          break;
        case 'focusLeft':
          focusAdjacent('left');
          break;
        case 'focusDown':
          focusAdjacent('down');
          break;
        case 'focusUp':
          focusAdjacent('up');
          break;
        case 'focusRight':
          focusAdjacent('right');
          break;
        case 'newWorkspace':
          if (mutationsEnabled) {
            createWorkspace();
          }
          break;
        case 'workspace1':
        case 'workspace2':
        case 'workspace3':
        case 'workspace4':
        case 'workspace5':
        case 'workspace6':
        case 'workspace7':
        case 'workspace8':
        case 'workspace9': {
          const workspace = state?.workspaces[WORKSPACE_SHORTCUTS.indexOf(action)];
          if (workspace !== undefined && workspace.id !== workspaceId && mutationsEnabled) {
            setZoomedPaneId(null);
            void applyMutation(() => api.activateWorkspace(workspace.id), 'activate');
          }
        }
      }

      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener('keydown', handler, true);
    return () => {
      window.removeEventListener('keydown', handler, true);
    };
  }, [
    activeWorkspace,
    api,
    applyMutation,
    auth,
    createWorkspace,
    focusPane,
    mutationsEnabled,
    requestClosePane,
    splitPane,
    state,
    toggleZoom,
  ]);

  if (auth === 'checking') {
    return (
      <div className="boot-screen" role="status">
        Connecting to the terminal server…
      </div>
    );
  }

  if (auth === 'signed-out' || state === null) {
    return <LoginScreen busy={loginBusy} error={loginError ?? appError} onLogin={handleLogin} />;
  }

  const visibleError = appError ?? connectionState.error;
  const showTakeover = connectionState.status === 'waiting' && !takeoverDismissed;
  const zoomedPaneLabel = validZoomedPaneId === null ? null : paneLabels[validZoomedPaneId] ?? 'Pane';

  return (
    <div className="app-shell" aria-busy={pendingMutations > 0}>
      <TopBar
        sidebarOpen={sidebarOpen}
        workspaceName={activeWorkspace?.name ?? 'No workspace'}
        paneCount={activeWorkspace === undefined ? 0 : countLeaves(activeWorkspace.layout)}
        connection={connectionState}
        busyAction={runningAction}
        loggingOut={loggingOut}
        onToggleSidebar={() => {
          setSidebarOpen((open) => !open);
        }}
        onTakeOver={() => {
          setTakeoverDismissed(true);
          connection?.takeOver();
        }}
        onReconnect={() => {
          connection?.reconnectNow();
        }}
        onLogout={() => {
          void handleLogout();
        }}
      />
      {visibleError !== null ? (
        <div className="app-banner" role="alert">
          <span>{visibleError}</span>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              setAppError(null);
              connection?.clearError();
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      <div className="app-body">
        <Sidebar
          open={sidebarOpen}
          workspaces={state.workspaces}
          activeWorkspaceId={state.activeWorkspaceId}
          paneCounts={paneCounts}
          disabled={!mutationsEnabled}
          onCreate={createWorkspace}
          onSelect={activateWorkspace}
          onRename={renameWorkspace}
          onDelete={(workspace) => {
            setDialog({ kind: 'delete-workspace', workspace });
          }}
        />
        {sidebarOpen ? (
          <button
            type="button"
            className="sidebar-backdrop"
            aria-label="Close workspaces"
            onClick={() => {
              setSidebarOpen(false);
            }}
          />
        ) : null}
        {activeWorkspace === undefined || connection === null ? (
          <main className="workspace workspace-empty">
            <p>No workspace available.</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={createWorkspace}
              disabled={!mutationsEnabled}
            >
              Create workspace
            </button>
          </main>
        ) : (
          <main className="workspace" aria-label={`${activeWorkspace.name} workspace`}>
            {validZoomedPaneId !== null ? (
              <TerminalPane
                key={validZoomedPaneId}
                paneId={validZoomedPaneId}
                label={zoomedPaneLabel ?? 'Pane'}
                focused={activeWorkspace.focusedPaneId === validZoomedPaneId}
                zoomed
                canClose={canClosePane}
                mutationsDisabled={!mutationsEnabled}
                connection={connection}
                onFocus={() => {
                  focusPane(activeWorkspace.id, validZoomedPaneId);
                }}
                onSplit={(axis) => {
                  splitPane(activeWorkspace.id, validZoomedPaneId, axis);
                }}
                onToggleZoom={() => {
                  toggleZoom(validZoomedPaneId);
                }}
                onRequestClose={() => {
                  requestClosePane(validZoomedPaneId);
                }}
                onRestart={() => {
                  restartPane(activeWorkspace.id, validZoomedPaneId);
                }}
                onExited={() => {
                  closeExitedPane(activeWorkspace.id, validZoomedPaneId);
                }}
              />
            ) : (
              <PaneTree
                key={activeWorkspace.layout.type === 'leaf' ? activeWorkspace.layout.paneId : activeWorkspace.layout.id}
                node={activeWorkspace.layout}
                focusedPaneId={activeWorkspace.focusedPaneId}
                canClose={canClosePane}
                mutationsDisabled={!mutationsEnabled}
                syncNonce={layoutSyncNonce}
                connection={connection}
                paneLabels={paneLabels}
                onSwap={(sourcePaneId, targetPaneId) => {
                  void applyMutation(() => api.swapPanes(activeWorkspace.id, sourcePaneId, targetPaneId), 'swap');
                }}
                onFocus={(paneId) => {
                  focusPane(activeWorkspace.id, paneId);
                }}
                onSplit={(paneId, axis) => {
                  splitPane(activeWorkspace.id, paneId, axis);
                }}
                onToggleZoom={toggleZoom}
                onRequestClose={requestClosePane}
                onRestart={(paneId) => {
                  restartPane(activeWorkspace.id, paneId);
                }}
                onExited={(paneId) => {
                  closeExitedPane(activeWorkspace.id, paneId);
                }}
                onRatioChange={(splitId, ratio) => {
                  updateRatio(activeWorkspace.id, splitId, ratio);
                }}
              />
            )}
          </main>
        )}
      </div>

      <ConfirmDialog
        open={dialog?.kind === 'close-pane'}
        title="Close pane?"
        message={
          dialog?.kind === 'close-pane'
            ? `Close ${dialog.label}? Its shell and child processes will be terminated.`
            : ''
        }
        confirmLabel="Close pane"
        focusConfirm
        busy={!mutationsEnabled || pendingMutations > 0}
        danger
        onConfirm={() => {
          void confirmDialog();
        }}
        onCancel={() => {
          setDialog(null);
        }}
      />

      <ConfirmDialog
        open={dialog?.kind === 'delete-workspace'}
        title="Delete workspace?"
        message={
          dialog?.kind === 'delete-workspace'
            ? `Delete “${dialog.workspace.name}”? All its panes and shell processes will be terminated.`
            : ''
        }
        confirmLabel="Delete workspace"
        busy={!mutationsEnabled || pendingMutations > 0}
        danger
        onConfirm={() => {
          void confirmDialog();
        }}
        onCancel={() => {
          setDialog(null);
        }}
      />

      <Modal
        open={showTakeover}
        title="Another tab is in control"
        onClose={() => {
          setTakeoverDismissed(true);
        }}
        className="modal-takeover"
      >
        <p className="modal-copy">
          This terminal allows one controlling browser connection at a time. Taking over will disconnect the
          other tab, whose shells will keep running.
        </p>
        <div className="modal-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTakeoverDismissed(true);
            }}
          >
            Stay here
          </button>
          <button
            type="button"
            className="btn btn-primary"
            autoFocus
            onClick={() => {
              setTakeoverDismissed(true);
              connection?.takeOver();
            }}
          >
            Take over
          </button>
        </div>
      </Modal>
    </div>
  );
}
