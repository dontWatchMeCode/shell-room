import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '../shared/protocol.js';
import { SessionManager } from '../server/sessions.js';

const paneId = 'p_000000000001';

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  throw new Error('Timed out waiting for condition');
}

async function makeManager(): Promise<{ manager: SessionManager; directory: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'web-terminal-cleanup-'));
  const shellPath = path.join(directory, 'shell.sh');
  await writeFile(
    shellPath,
    '#!/bin/sh\nexport HISTFILE=/dev/null\nexport HISTSIZE=0\nexec /bin/bash --noprofile --norc -i\n',
    { mode: 0o755 },
  );
  await chmod(shellPath, 0o755);
  const manager = new SessionManager({
    shell: shellPath,
    cwd: directory,
    environment: { ...process.env, HISTFILE: '/dev/null' },
    scrollback: 200,
    maxSessions: 4,
  });
  return { manager, directory };
}

const stubbornChild =
  `set +m; sh -c 'trap "" HUP; sleep 30' & echo STARTED:$!\r`;

async function startStubbornChild(manager: SessionManager): Promise<{ childPid: number; session: ReturnType<SessionManager['start']> }> {
  const session = manager.start(paneId, { cols: 80, rows: 24 });
  let output = '';
  session.attach('cleanup-test', (message: ServerMessage) => {
    if ((message.type === 'snapshot' || message.type === 'output') && message.paneId === paneId) {
      output += message.data;
    }
  });
  session.write(stubbornChild);
  let childPid = 0;
  await waitFor(() => {
    const match = /STARTED:(\d+)/.exec(output);
    if (match?.[1] === undefined) {
      return false;
    }
    childPid = Number(match[1]);
    return Number.isInteger(childPid) && childPid > 0;
  });
  return { childPid, session };
}

const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    await cleanup.pop()?.();
  }
});

describe('process group cleanup', () => {
  it('does not signal a retained pane after its shell and group are gone', async () => {
    const { manager, directory } = await makeManager();
    cleanup.push(async () => {
      await manager.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const session = manager.start(paneId);
    session.write('exit\r');
    await waitFor(() => session.state().status === 'exited');

    const kill = vi.spyOn(process, 'kill');
    try {
      manager.close(paneId);
      await session.whenTerminated();
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it('cleans up a HUP-ignoring descendant on shell exit while retaining the pane', async () => {
    const { manager, directory } = await makeManager();
    cleanup.push(async () => {
      await manager.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const { childPid, session } = await startStubbornChild(manager);
    expect(processAlive(childPid)).toBe(true);

    session.write('exit\r');
    await waitFor(() => session.state().status === 'exited');
    await waitFor(() => !processAlive(childPid));
    expect(manager.state(paneId).status).toBe('exited');
    manager.close(paneId);
    await session.whenTerminated();
  });

  it('still cleans a session closed immediately before shutdown', async () => {
    const { manager, directory } = await makeManager();
    cleanup.push(async () => {
      await manager.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const { childPid } = await startStubbornChild(manager);

    manager.close(paneId);
    await manager.shutdown();
    expect(processAlive(childPid)).toBe(false);
  });

  it('awaits escalation during manager shutdown', async () => {
    const { manager, directory } = await makeManager();
    cleanup.push(async () => {
      await manager.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const { childPid } = await startStubbornChild(manager);
    expect(processAlive(childPid)).toBe(true);

    await manager.shutdown();
    expect(processAlive(childPid)).toBe(false);
  });
});
