import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StateStore } from '../server/store.js';

const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.useRealTimers();
  while (cleanup.length > 0) {
    await cleanup.pop()?.();
  }
});

describe('state corruption protection', () => {
  it('refuses to overwrite an invalid state file when the backup cannot be written', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'web-terminal-state-'));
    cleanup.push(async () => {
      await rm(directory, { recursive: true, force: true });
    });
    const statePath = path.join(directory, 'state.json');
    const invalidState = '{"version":1,"broken":true}\n';
    await writeFile(statePath, invalidState, 'utf8');

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T00:00:00.000Z'));
    await mkdir(path.join(directory, `state.corrupt-${String(Date.now())}.json`));

    await expect(
      StateStore.load(directory, { maxWorkspaces: 20, maxPanesPerWorkspace: 12 }),
    ).rejects.toThrow('backup failed');
    expect(await readFile(statePath, 'utf8')).toBe(invalidState);
  });
});
