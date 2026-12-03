import { randomBytes } from 'node:crypto';
import { chmod, copyFile, mkdir, open, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { LayoutNode } from '../shared/layout.js';
import { collectPaneIds, findLeaf, layoutMatchesPaneSet } from '../shared/layout.js';
import type { PersistedState, Workspace } from '../shared/protocol.js';
import { persistedStateSchema } from '../shared/protocol.js';

export interface LoadedState {
  store: StateStore;
  fresh: boolean;
}

export function newId(prefix: 'p' | 's' | 'w'): string {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export function createWorkspace(name: string): Workspace {
  const paneId = newId('p');
  return {
    id: newId('w'),
    name,
    layout: { type: 'leaf', paneId },
    focusedPaneId: paneId,
  };
}

export function createDefaultState(): PersistedState {
  const workspace = createWorkspace('Workspace 1');
  return {
    version: 1,
    workspaceSeq: 1,
    activeWorkspaceId: workspace.id,
    workspaces: [workspace],
  };
}

function validatePersistedState(state: PersistedState, maxWorkspaces: number, maxPanes: number): boolean {
  if (state.workspaces.length > maxWorkspaces) {
    return false;
  }
  if (!state.workspaces.some((workspace) => workspace.id === state.activeWorkspaceId)) {
    return false;
  }
  const workspaceIds = new Set<string>();
  const paneIds = new Set<string>();

  for (const workspace of state.workspaces) {
    if (workspaceIds.has(workspace.id)) {
      return false;
    }
    workspaceIds.add(workspace.id);

    const leaves = collectPaneIds(workspace.layout);
    if (!layoutMatchesPaneSet(workspace.layout, leaves)) {
      return false;
    }
    if (leaves.length > maxPanes) {
      return false;
    }
    if (findLeaf(workspace.layout, workspace.focusedPaneId) === null) {
      return false;
    }
    for (const paneId of leaves) {
      if (paneIds.has(paneId)) {
        return false;
      }
      paneIds.add(paneId);
    }
  }

  return true;
}

export class StateStore {
  readonly statePath: string;
  readonly directory: string;
  state: PersistedState;
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(directory: string, statePath: string, state: PersistedState) {
    this.directory = directory;
    this.statePath = statePath;
    this.state = state;
  }

  static async load(
    stateDir: string,
    options: { maxWorkspaces: number; maxPanesPerWorkspace: number },
  ): Promise<LoadedState> {
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    try {
      await chmod(stateDir, 0o700);
    } catch {
      // Best effort; the directory may be owned by a supervisor.
    }

    const statePath = path.join(stateDir, 'state.json');
    let raw: string;
    try {
      raw = await readFile(statePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
      const state = createDefaultState();
      const store = new StateStore(stateDir, statePath, state);
      await store.save();
      return { store, fresh: true };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      parsedJson = undefined;
    }

    const parsed = persistedStateSchema.safeParse(parsedJson);
    if (parsed.success && validatePersistedState(parsed.data, options.maxWorkspaces, options.maxPanesPerWorkspace)) {
      return { store: new StateStore(stateDir, statePath, parsed.data), fresh: false };
    }

    const backupPath = path.join(stateDir, `state.corrupt-${Date.now()}.json`);
    try {
      await copyFile(statePath, backupPath);
    } catch (error) {
      throw new Error(
        `Invalid state file and backup failed; refusing to overwrite ${statePath}: ${
          error instanceof Error ? error.message : 'unknown backup error'
        }`,
      );
    }
    console.error(`Invalid state file; backed up to ${backupPath} and started with a fresh layout`);
    const state = createDefaultState();
    const store = new StateStore(stateDir, statePath, state);
    await store.save();
    return { store, fresh: true };
  }

  save(): Promise<void> {
    const serialized = `${JSON.stringify(this.state, null, 2)}\n`;
    const next = this.writeChain.then(() => this.writeAtomic(serialized));
    this.writeChain = next.catch(() => undefined);
    return next;
  }

  private async writeAtomic(serialized: string): Promise<void> {
    const temporaryPath = `${this.statePath}.tmp-${randomBytes(6).toString('hex')}`;
    const handle = await open(temporaryPath, 'w', 0o600);
    try {
      await handle.writeFile(serialized, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporaryPath, this.statePath);
    try {
      const directoryHandle = await open(this.directory, 'r');
      try {
        await directoryHandle.sync();
      } finally {
        await directoryHandle.close();
      }
    } catch {
      // Some filesystems do not support directory fsync.
    }
  }
}

export function paneIdsForWorkspace(workspace: Workspace): string[] {
  return collectPaneIds(workspace.layout);
}

export function findWorkspace(state: PersistedState, workspaceId: string): Workspace | undefined {
  return state.workspaces.find((workspace) => workspace.id === workspaceId);
}

export function hasPane(state: PersistedState, paneId: string): boolean {
  return state.workspaces.some((workspace) => findLeaf(workspace.layout, paneId) !== null);
}

export function layoutContainsPane(layout: LayoutNode, paneId: string): boolean {
  return findLeaf(layout, paneId) !== null;
}
