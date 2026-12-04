import type { AppConfig } from './config.js';
import { HttpError } from './errors.js';
import type { SessionManager, TerminalSession } from './sessions.js';
import {
  createWorkspace,
  findWorkspace,
  hasPane,
  newId,
  paneIdsForWorkspace,
} from './store.js';
import type { StateStore } from './store.js';
import {
  collectPaneIds,
  collectSplitIds,
  findLeaf,
  firstPaneId,
  layoutDepth,
  MAX_LAYOUT_DEPTH,
  removeLeaf,
  setSplitRatio,
  splitLeaf,
  swapLeaves,
} from '../shared/layout.js';
import type {
  ClosePaneRequest,
  PaneSessionState,
  PersistedState,
  StateResponse,
  Workspace,
} from '../shared/protocol.js';

export interface ServiceHooks {
  onPaneClosed?: (paneId: string) => void;
  onPaneRestarted?: (paneId: string) => void;
}

export class TerminalService {
  private readonly store: StateStore;
  private readonly sessions: SessionManager;
  private readonly config: AppConfig;
  private closing = false;
  private readonly hooks: {
    onPaneClosed: ((paneId: string) => void) | undefined;
    onPaneRestarted: ((paneId: string) => void) | undefined;
  } = { onPaneClosed: undefined, onPaneRestarted: undefined };

  constructor(store: StateStore, sessions: SessionManager, config: AppConfig) {
    this.store = store;
    this.sessions = sessions;
    this.config = config;
  }

  beginShutdown(): void {
    this.closing = true;
  }

  isClosing(): boolean {
    return this.closing;
  }

  setHooks(hooks: ServiceHooks): void {
    this.hooks.onPaneClosed = hooks.onPaneClosed;
    this.hooks.onPaneRestarted = hooks.onPaneRestarted;
  }

  state(): PersistedState {
    return this.store.state;
  }

  response(): StateResponse {
    const state = this.store.state;
    const paneStates: Record<string, PaneSessionState> = {};
    for (const workspace of state.workspaces) {
      for (const paneId of collectPaneIds(workspace.layout)) {
        paneStates[paneId] = this.sessions.state(paneId);
      }
    }
    return {
      workspaces: state.workspaces,
      activeWorkspaceId: state.activeWorkspaceId,
      paneStates,
    };
  }

  hasPane(paneId: string): boolean {
    return hasPane(this.store.state, paneId);
  }

  sessionForPane(paneId: string): TerminalSession | undefined {
    return this.sessions.get(paneId);
  }

  openPaneSession(paneId: string): TerminalSession | undefined {
    const existing = this.sessionForPane(paneId);
    if (existing !== undefined || this.closing || this.sessions.count() >= this.config.maxSessions) {
      return existing;
    }
    try {
      return this.sessions.start(paneId);
    } catch (error) {
      console.error(`Failed to start shell for ${paneId}:`, error);
      return undefined;
    }
  }

  startFreshSessions(): void {
    for (const workspace of this.store.state.workspaces) {
      for (const paneId of collectPaneIds(workspace.layout)) {
        this.openPaneSession(paneId);
      }
    }
  }

  async createWorkspace(name?: string): Promise<StateResponse> {
    this.assertAccepting();
    const state = this.store.state;
    if (state.workspaces.length >= this.config.maxWorkspaces) {
      throw new HttpError(409, 'Workspace limit reached', 'workspace-limit');
    }

    this.assertSessionCapacity();
    const sequence = state.workspaceSeq + 1;
    const workspace = createWorkspace(name ?? `Workspace ${sequence}`);
    const paneId = firstPaneId(workspace.layout);

    try {
      this.sessions.start(paneId);
    } catch (error) {
      console.error('Failed to start shell for new workspace:', error);
      throw new HttpError(500, 'Failed to start shell', 'spawn-failed');
    }

    const previousActiveWorkspaceId = state.activeWorkspaceId;
    state.workspaceSeq = sequence;
    state.workspaces.push(workspace);
    state.activeWorkspaceId = workspace.id;

    try {
      await this.store.save();
    } catch (error) {
      state.workspaces = state.workspaces.filter((candidate) => candidate.id !== workspace.id);
      state.workspaceSeq = sequence - 1;
      state.activeWorkspaceId = previousActiveWorkspaceId;
      this.sessions.close(paneId);
      console.error('Failed to save state:', error);
      throw new HttpError(500, 'Failed to save workspace', 'state-save-failed');
    }

    return this.response();
  }

  async renameWorkspace(workspaceId: string, name: string): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    const previousName = workspace.name;
    workspace.name = name;
    await this.persistOrThrow(() => {
      workspace.name = previousName;
    });
    return this.response();
  }

  async deleteWorkspace(workspaceId: string): Promise<StateResponse> {
    this.assertAccepting();
    const state = this.store.state;
    const workspace = this.requireWorkspace(workspaceId);
    if (state.workspaces.length <= 1) {
      throw new HttpError(409, 'Cannot delete the last workspace', 'last-workspace');
    }

    const paneIds = paneIdsForWorkspace(workspace);
    const previousWorkspaces = state.workspaces;
    const previousActiveWorkspaceId = state.activeWorkspaceId;
    const remaining = state.workspaces.filter((candidate) => candidate.id !== workspaceId);
    state.workspaces = remaining;
    if (state.activeWorkspaceId === workspaceId) {
      const next = remaining[0];
      if (next === undefined) {
        throw new HttpError(500, 'No workspace remains', 'no-workspace');
      }
      state.activeWorkspaceId = next.id;
    }
    await this.persistOrThrow(() => {
      state.workspaces = previousWorkspaces;
      state.activeWorkspaceId = previousActiveWorkspaceId;
    });

    for (const paneId of paneIds) {
      this.sessions.close(paneId);
      this.hooks.onPaneClosed?.(paneId);
    }
    return this.response();
  }

  async activateWorkspace(workspaceId: string): Promise<StateResponse> {
    this.assertAccepting();
    const state = this.store.state;
    const workspace = this.requireWorkspace(workspaceId);
    const previousActiveWorkspaceId = state.activeWorkspaceId;
    state.activeWorkspaceId = workspace.id;
    await this.persistOrThrow(() => {
      state.activeWorkspaceId = previousActiveWorkspaceId;
    });
    return this.response();
  }

  async splitPane(workspaceId: string, paneId: string, axis: 'row' | 'column'): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    if (findLeaf(workspace.layout, paneId) === null) {
      throw new HttpError(404, 'Pane not found', 'pane-not-found');
    }
    const paneIds = collectPaneIds(workspace.layout);
    if (paneIds.length >= this.config.maxPanesPerWorkspace) {
      throw new HttpError(409, 'Pane limit reached for this workspace', 'pane-limit');
    }
    this.assertSessionCapacity();

    const newPaneId = newId('p');
    const splitId = newId('s');
    const nextLayout = splitLeaf(workspace.layout, paneId, newPaneId, splitId, axis);
    if (nextLayout === null) {
      throw new HttpError(400, 'Unable to split pane', 'split-failed');
    }
    if (layoutDepth(nextLayout) > MAX_LAYOUT_DEPTH) {
      throw new HttpError(409, 'Pane nesting limit reached', 'nesting-limit');
    }

    try {
      this.sessions.start(newPaneId);
    } catch (error) {
      console.error('Failed to start shell for split pane:', error);
      throw new HttpError(500, 'Failed to start shell', 'spawn-failed');
    }

    const previousLayout = workspace.layout;
    const previousFocus = workspace.focusedPaneId;
    workspace.layout = nextLayout;
    workspace.focusedPaneId = newPaneId;

    try {
      await this.store.save();
    } catch (error) {
      workspace.layout = previousLayout;
      workspace.focusedPaneId = previousFocus;
      this.sessions.close(newPaneId);
      console.error('Failed to save state:', error);
      throw new HttpError(500, 'Failed to save split layout', 'state-save-failed');
    }

    return this.response();
  }

  async closePane(
    workspaceId: string,
    paneId: string,
    { focusedPaneId: requestedFocus, onlyIfExited }: ClosePaneRequest,
  ): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = findWorkspace(this.store.state, workspaceId);
    if (onlyIfExited && (
      workspace === undefined || workspace.layout.type === 'leaf' ||
      findLeaf(workspace.layout, paneId) === null || this.sessions.get(paneId)?.status !== 'exited'
    )) {
      return this.response();
    }
    if (workspace === undefined) {
      throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
    }
    const paneIds = collectPaneIds(workspace.layout);
    if (!paneIds.includes(paneId)) {
      throw new HttpError(404, 'Pane not found', 'pane-not-found');
    }
    if (paneIds.length <= 1) {
      throw new HttpError(409, 'Cannot close the last pane', 'last-pane');
    }
    if (requestedFocus !== undefined && findLeaf(workspace.layout, requestedFocus) === null) {
      throw new HttpError(400, 'Focused pane is not in this workspace', 'invalid-focus');
    }

    const nextLayout = removeLeaf(workspace.layout, paneId);
    if (nextLayout === null) {
      throw new HttpError(409, 'Cannot close the last pane', 'last-pane');
    }

    const previousLayout = workspace.layout;
    const previousFocus = workspace.focusedPaneId;
    workspace.layout = nextLayout;
    if (workspace.focusedPaneId === paneId) {
      workspace.focusedPaneId = firstPaneId(nextLayout);
    } else if (requestedFocus !== undefined && requestedFocus !== paneId) {
      workspace.focusedPaneId = requestedFocus;
    }
    await this.persistOrThrow(() => {
      workspace.layout = previousLayout;
      workspace.focusedPaneId = previousFocus;
    });

    this.sessions.close(paneId);
    this.hooks.onPaneClosed?.(paneId);
    return this.response();
  }

  restartPane(workspaceId: string, paneId: string): StateResponse {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    if (findLeaf(workspace.layout, paneId) === null) {
      throw new HttpError(404, 'Pane not found', 'pane-not-found');
    }
    const existing = this.sessions.get(paneId);
    if (existing?.status === 'running') {
      throw new HttpError(409, 'Pane is already running', 'pane-running');
    }
    if (existing === undefined) {
      this.assertSessionCapacity();
    }

    try {
      this.sessions.restart(paneId);
    } catch (error) {
      console.error('Failed to restart shell:', error);
      throw new HttpError(500, 'Failed to restart shell', 'spawn-failed');
    }

    this.hooks.onPaneRestarted?.(paneId);
    return this.response();
  }

  async focusPane(workspaceId: string, paneId: string): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    if (findLeaf(workspace.layout, paneId) === null) {
      throw new HttpError(404, 'Pane not found', 'pane-not-found');
    }
    if (workspace.focusedPaneId !== paneId) {
      const previousFocus = workspace.focusedPaneId;
      workspace.focusedPaneId = paneId;
      await this.persistOrThrow(() => {
        workspace.focusedPaneId = previousFocus;
      });
    }
    return this.response();
  }

  async swapPanes(workspaceId: string, sourcePaneId: string, targetPaneId: string): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    const previousLayout = workspace.layout;
    const nextLayout = swapLeaves(previousLayout, sourcePaneId, targetPaneId);
    if (nextLayout === null) {
      throw new HttpError(404, 'Pane not found in this workspace', 'pane-not-found');
    }
    if (nextLayout !== previousLayout) {
      workspace.layout = nextLayout;
      await this.persistOrThrow(() => {
        workspace.layout = previousLayout;
      });
    }
    return this.response();
  }

  async setRatio(workspaceId: string, splitId: string, ratio: number): Promise<StateResponse> {
    this.assertAccepting();
    const workspace = this.requireWorkspace(workspaceId);
    if (!collectSplitIds(workspace.layout).includes(splitId)) {
      throw new HttpError(404, 'Split not found', 'split-not-found');
    }
    const previousLayout = workspace.layout;
    workspace.layout = setSplitRatio(workspace.layout, splitId, ratio);
    await this.persistOrThrow(() => {
      workspace.layout = previousLayout;
    });
    return this.response();
  }

  private assertAccepting(): void {
    if (this.closing) {
      throw new HttpError(503, 'Server is shutting down', 'server-shutting-down');
    }
  }

  private assertSessionCapacity(): void {
    if (this.sessions.count() >= this.config.maxSessions) {
      throw new HttpError(409, 'Session limit reached', 'session-limit');
    }
  }

  private requireWorkspace(workspaceId: string): Workspace {
    const workspace = findWorkspace(this.store.state, workspaceId);
    if (workspace === undefined) {
      throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
    }
    return workspace;
  }

  private async persistOrThrow(rollback?: () => void): Promise<void> {
    try {
      await this.store.save();
    } catch (error) {
      rollback?.();
      console.error('Failed to save state:', error);
      throw new HttpError(500, 'Failed to save state', 'state-save-failed');
    }
  }
}
