import { rm } from 'node:fs/promises';
import serializePkg from '@xterm/addon-serialize';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApplication } from '../server/application.js';
import { collectPaneIds, collectSplitIds } from '../shared/layout.js';
import { stateResponseSchema } from '../shared/protocol.js';
import {
  apiRequest,
  connectController,
  login,
  startTestApplication,
  WsTestClient,
  type AuthCredentials,
  type TestApplication,
} from './helpers.js';

function requireValue<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

async function readState(baseUrl: string, credentials: AuthCredentials) {
  const response = await apiRequest(baseUrl, credentials, '/api/state');
  expect(response.status).toBe(200);
  const json: unknown = await response.json();
  return stateResponseSchema.parse(json);
}

describe('authentication and HTTP hardening', () => {
  let test: TestApplication;
  let credentials: AuthCredentials;
  let controller: WsTestClient;

  beforeAll(async () => {
    test = await startTestApplication();
    credentials = await login(test.baseUrl);
    const connected = await connectController(test.baseUrl, credentials);
    controller = connected.client;
    credentials.controllerToken = connected.token;
  });

  afterAll(async () => {
    await controller.close();
    await test.close();
  });

  it('redirects the UI to a login page when unauthenticated', async () => {
    const root = await fetch(`${test.baseUrl}/`, { redirect: 'manual' });
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/login');

    const loginPage = await fetch(`${test.baseUrl}/login`);
    expect(loginPage.status).toBe(200);
    const html = await loginPage.text();
    expect(html).toContain('Operator secret');
    expect(loginPage.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('rejects unauthenticated API access', async () => {
    const response = await fetch(`${test.baseUrl}/api/state`);
    expect(response.status).toBe(401);
    expect(response.headers.has('set-cookie')).toBe(false);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ error: 'Authentication required' });
  });

  it('rejects an incorrect secret', async () => {
    const response = await fetch(`${test.baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: test.baseUrl, cookie: credentials.cookie },
      body: JSON.stringify({ secret: 'wrong-secret' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('accepts the operator secret and exposes the CSRF token to the session', async () => {
    const response = await apiRequest(test.baseUrl, credentials, '/api/session');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ authenticated: true, csrfToken: credentials.csrfToken });
  });

  it('rejects missing CSRF tokens and cross-origin mutations', async () => {
    const missingCsrf = await apiRequest(test.baseUrl, credentials, '/api/workspaces', {
      method: 'POST',
      body: {},
      csrf: false,
    });
    expect(missingCsrf.status).toBe(403);

    const crossOrigin = await fetch(`${test.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        cookie: credentials.cookie,
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-csrf-token': credentials.csrfToken,
        'x-controller-token': credentials.controllerToken ?? '',
      },
      body: JSON.stringify({}),
    });
    expect(crossOrigin.status).toBe(403);
  });

  it('rejects mutations from a non-controlling tab', async () => {
    const withoutController: AuthCredentials = {
      cookie: credentials.cookie,
      csrfToken: credentials.csrfToken,
    };
    const response = await apiRequest(test.baseUrl, withoutController, '/api/workspaces', {
      method: 'POST',
      body: {},
    });
    expect(response.status).toBe(403);
    const body: unknown = await response.json();
    expect(body).toMatchObject({ error: 'This tab is not the controlling connection' });
  });

  it('rejects oversized and malformed JSON bodies', async () => {
    const oversized = await fetch(`${test.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        cookie: credentials.cookie,
        origin: test.baseUrl,
        'content-type': 'application/json',
        'x-csrf-token': credentials.csrfToken,
        'x-controller-token': credentials.controllerToken ?? '',
      },
      body: JSON.stringify({ name: 'x'.repeat(70_000) }),
    });
    expect(oversized.status).toBe(413);

    const malformed = await fetch(`${test.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        cookie: credentials.cookie,
        origin: test.baseUrl,
        'content-type': 'application/json',
        'x-csrf-token': credentials.csrfToken,
        'x-controller-token': credentials.controllerToken ?? '',
      },
      body: '{',
    });
    expect(malformed.status).toBe(400);
  });

  it('reports health and serves security headers', async () => {
    const response = await fetch(`${test.baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('reports an absent session without changing cookies', async () => {
    const response = await fetch(`${test.baseUrl}/api/session`);
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(await response.json()).toEqual({ authenticated: false });
  });

  it('returns a retry delay after the login failure allowance is exhausted', async () => {
    const isolated = await startTestApplication();
    try {
      const attempt = () => fetch(`${isolated.baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: isolated.baseUrl },
        body: JSON.stringify({ secret: 'wrong-secret' }),
      });
      for (let count = 0; count < 10; count += 1) {
        expect((await attempt()).status).toBe(401);
      }
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('retry-after')).toBe('600');
    } finally {
      await isolated.close();
    }
  });
});

describe('workspace lifecycle', () => {
  let test: TestApplication;
  let credentials: AuthCredentials;
  let controller: WsTestClient;

  beforeAll(async () => {
    test = await startTestApplication();
    credentials = await login(test.baseUrl);
    const connected = await connectController(test.baseUrl, credentials);
    controller = connected.client;
    credentials.controllerToken = connected.token;
  });

  afterAll(async () => {
    await controller.close();
    await test.close();
  });

  it('starts with one running pane', async () => {
    const state = await readState(test.baseUrl, credentials);
    expect(state.workspaces).toHaveLength(1);
    const workspace = requireValue(state.workspaces[0], 'missing workspace');
    const paneId = requireValue(collectPaneIds(workspace.layout)[0], 'missing pane');
    expect(state.paneStates[paneId]?.status).toBe('running');
  });

  it('creates, renames, activates, and deletes workspaces', async () => {
    const created = await apiRequest(test.baseUrl, credentials, '/api/workspaces', {
      method: 'POST',
      body: { name: 'Second workspace' },
    });
    expect(created.status).toBe(200);
    const createdState = stateResponseSchema.parse((await created.json()) as unknown);
    expect(createdState.workspaces).toHaveLength(2);
    const second = requireValue(
      createdState.workspaces.find((workspace) => workspace.name === 'Second workspace'),
      'new workspace missing',
    );
    expect(createdState.activeWorkspaceId).toBe(second.id);

    const renamed = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${second.id}`, {
      method: 'PATCH',
      body: { name: 'Renamed' },
    });
    expect(renamed.status).toBe(200);
    const renamedState = stateResponseSchema.parse((await renamed.json()) as unknown);
    expect(renamedState.workspaces.find((workspace) => workspace.id === second.id)?.name).toBe('Renamed');

    const first = requireValue(renamedState.workspaces[0], 'first workspace missing');
    const activated = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${first.id}/activate`, {
      method: 'POST',
    });
    expect(activated.status).toBe(200);
    const activeState = stateResponseSchema.parse((await activated.json()) as unknown);
    expect(activeState.activeWorkspaceId).toBe(first.id);

    const deleted = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${second.id}`, {
      method: 'DELETE',
    });
    expect(deleted.status).toBe(200);
    const deletedState = stateResponseSchema.parse((await deleted.json()) as unknown);
    expect(deletedState.workspaces).toHaveLength(1);

    const lastDelete = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${first.id}`, {
      method: 'DELETE',
    });
    expect(lastDelete.status).toBe(409);
  });

  it('splits, persists ratios and focus, swaps pane positions, and closes panes', async () => {
    const state = await readState(test.baseUrl, credentials);
    const workspace = requireValue(state.workspaces[0], 'missing workspace');
    const paneId = requireValue(collectPaneIds(workspace.layout)[0], 'missing pane');

    const split = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${workspace.id}/split`, {
      method: 'POST',
      body: { paneId, axis: 'row' },
    });
    expect(split.status).toBe(200);
    const splitState = stateResponseSchema.parse((await split.json()) as unknown);
    const splitWorkspace = requireValue(
      splitState.workspaces.find((candidate) => candidate.id === workspace.id),
      'workspace missing after split',
    );
    expect(collectPaneIds(splitWorkspace.layout)).toHaveLength(2);
    const newPaneId = requireValue(collectPaneIds(splitWorkspace.layout)[1], 'new pane missing');
    expect(splitState.paneStates[paneId]?.status).toBe('running');
    expect(splitState.paneStates[newPaneId]?.status).toBe('running');

    const splitId = requireValue(collectSplitIds(splitWorkspace.layout)[0], 'split id missing');
    const ratioResponse = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/ratio`,
      { method: 'PUT', body: { splitId, ratio: 0.7 } },
    );
    expect(ratioResponse.status).toBe(200);
    const ratioState = stateResponseSchema.parse((await ratioResponse.json()) as unknown);
    const updated = requireValue(
      ratioState.workspaces.find((candidate) => candidate.id === workspace.id),
      'workspace missing after ratio update',
    );
    expect(updated.layout.type === 'split' ? updated.layout.ratio : null).toBe(0.7);

    const swap = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${workspace.id}/swap`, {
      method: 'POST',
      body: { sourcePaneId: paneId, targetPaneId: newPaneId },
    });
    expect(swap.status).toBe(200);
    const swapped = stateResponseSchema.parse(await swap.json());
    const swappedWorkspace = requireValue(swapped.workspaces[0], 'workspace missing after swap');
    expect(collectPaneIds(swappedWorkspace.layout)).toEqual([newPaneId, paneId]);
    expect(collectSplitIds(swappedWorkspace.layout)).toEqual([splitId]);
    expect(swappedWorkspace.layout.type === 'split' ? swappedWorkspace.layout.ratio : null).toBe(0.7);
    expect(swappedWorkspace.focusedPaneId).toBe(updated.focusedPaneId);
    expect(swapped.paneStates).toEqual(ratioState.paneStates);

    const invalidSwap = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${workspace.id}/swap`, {
      method: 'POST',
      body: { sourcePaneId: paneId, targetPaneId: 'p_000000000099' },
    });
    expect(invalidSwap.status).toBe(404);
    expect(await readState(test.baseUrl, credentials)).toEqual(swapped);

    const rejectedRatio = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/ratio`,
      { method: 'PUT', body: { splitId: 's_000000000099', ratio: 0.7 } },
    );
    expect(rejectedRatio.status).toBe(404);

    const focusResponse = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${workspace.id}/focus`, {
      method: 'POST',
      body: { paneId: newPaneId },
    });
    expect(focusResponse.status).toBe(200);
    const focusedState = stateResponseSchema.parse((await focusResponse.json()) as unknown);
    const focused = requireValue(
      focusedState.workspaces.find((candidate) => candidate.id === workspace.id),
      'workspace missing after focus',
    );
    expect(focused.focusedPaneId).toBe(newPaneId);

    const runningRestart = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/panes/${newPaneId}/restart`,
      { method: 'POST' },
    );
    expect(runningRestart.status).toBe(409);

    const closeResponse = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/panes/${newPaneId}/close`,
      { method: 'POST', body: { focusedPaneId: newPaneId } },
    );
    expect(closeResponse.status).toBe(200);
    const closedState = stateResponseSchema.parse((await closeResponse.json()) as unknown);
    const closedWorkspace = requireValue(
      closedState.workspaces.find((candidate) => candidate.id === workspace.id),
      'workspace missing after close',
    );
    expect(collectPaneIds(closedWorkspace.layout)).toEqual([paneId]);
    expect(closedState.paneStates[newPaneId]).toBeUndefined();

    const lastPane = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/panes/${paneId}/close`,
      { method: 'POST', body: {} },
    );
    expect(lastPane.status).toBe(409);
  });
});

describe('terminal sessions, reconnect, and takeover', () => {
  let test: TestApplication;
  let credentials: AuthCredentials;
  let client: WsTestClient | null = null;

  beforeAll(async () => {
    test = await startTestApplication();
    credentials = await login(test.baseUrl);
  });

  afterAll(async () => {
    if (client !== null) {
      await client.close();
    }
    await test.close();
  });

  it('attaches, handles input, resize, Unicode, Ctrl-C, and reconnect snapshots', async () => {
    const state = await readState(test.baseUrl, credentials);
    const workspace = requireValue(state.workspaces[0], 'missing workspace');
    const paneId = requireValue(collectPaneIds(workspace.layout)[0], 'missing pane');

    const initialController = await connectController(test.baseUrl, credentials);
    client = initialController.client;
    credentials.controllerToken = initialController.token;
    client.send({ type: 'attach', paneId });
    const snapshot = await client.next((message) => message.type === 'snapshot' && message.paneId === paneId);
    expect(snapshot.type === 'snapshot' ? snapshot.state.status : null).toBe('running');

    const serializer = vi.spyOn(serializePkg.SerializeAddon.prototype, 'serialize')
      .mockImplementation(() => { throw new Error('test serializer unavailable'); });
    try {
      client.send({ type: 'attach', paneId });
      const failure = await client.next((message) => message.type === 'error');
      expect(failure).toMatchObject({ code: 'snapshot-unavailable', paneId });
      client.send({ type: 'input', paneId, data: 'exit\r' });
    } finally {
      serializer.mockRestore();
    }
    client.send({ type: 'attach', paneId });
    const recovered = await client.next((message) => message.type === 'snapshot' && message.paneId === paneId);
    expect(recovered).toMatchObject({ state: { status: 'running' } });

    client.send({ type: 'resize', paneId, cols: 100, rows: 30 });
    client.send({ type: 'input', paneId, data: "printf 'marker-one\\n'\r" });
    await client.waitForOutput(paneId, 'marker-one');

    client.send({ type: 'input', paneId, data: "printf 'héllo ✓\\n'\r" });
    await client.waitForOutput(paneId, 'héllo ✓');

    client.send({ type: 'input', paneId, data: 'sleep 30\r' });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
    client.send({ type: 'input', paneId, data: '\u0003' });
    client.send({ type: 'input', paneId, data: "printf 'after-ctrl-c\\n'\r" });
    await client.waitForOutput(paneId, 'after-ctrl-c');

    client.send({ type: 'input', paneId, data: 'sleep 30 & echo JOB:$!\r' });
    const jobOutput = await client.waitForOutputMatch(paneId, /JOB:(\d+)/);
    const jobMatch = /JOB:(\d+)/.exec(jobOutput);
    const jobPid = Number(jobMatch?.[1]);
    expect(Number.isInteger(jobPid) && jobPid > 0).toBe(true);

    await client.close();
    const reconnectedController = await connectController(test.baseUrl, credentials);
    client = reconnectedController.client;
    credentials.controllerToken = reconnectedController.token;
    client.send({ type: 'attach', paneId });
    const reconnected = await client.next(
      (message) => message.type === 'snapshot' && message.paneId === paneId,
    );
    expect(reconnected.type === 'snapshot' ? reconnected.data : '').toContain('marker-one');
    expect(reconnected.type === 'snapshot' ? reconnected.cols : null).toBe(100);
    expect(reconnected.type === 'snapshot' ? reconnected.rows : null).toBe(30);
    expect(() => {
      process.kill(jobPid, 0);
    }).not.toThrow();
    client.send({ type: 'input', paneId, data: `kill ${String(jobPid)}\r` });

    client.send({ type: 'input', paneId, data: 'exit\r' });
    const exit = await client.next((message) => message.type === 'exit' && message.paneId === paneId);
    expect(exit.type === 'exit' ? exit.state.status : null).toBe('exited');

    const restart = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspace.id}/panes/${paneId}/restart`,
      { method: 'POST' },
    );
    expect(restart.status).toBe(200);
    const restartedSnapshot = await client.next(
      (message) => message.type === 'snapshot' && message.paneId === paneId,
    );
    expect(restartedSnapshot.type === 'snapshot' ? restartedSnapshot.state.status : null).toBe('running');
    client.send({ type: 'input', paneId, data: "printf 'after-restart\\n'\r" });
    await client.waitForOutput(paneId, 'after-restart');
  });

  it('rejects malformed messages and enforces takeover', async () => {
    if (client === null) {
      throw new Error('missing first client');
    }
    client.socket.send('not-json');
    const error = await client.next((message) => message.type === 'error');
    expect(error.type === 'error' ? error.code : null).toBe('invalid-message');

    const beforeTakeover = await readState(test.baseUrl, credentials);
    const workspaceBefore = requireValue(beforeTakeover.workspaces[0], 'missing workspace');
    const targetPane = requireValue(collectPaneIds(workspaceBefore.layout)[0], 'missing pane');
    const splitResponse = await apiRequest(
      test.baseUrl,
      credentials,
      `/api/workspaces/${workspaceBefore.id}/split`,
      { method: 'POST', body: { paneId: targetPane, axis: 'row' } },
    );
    expect(splitResponse.status).toBe(200);
    const splitState = stateResponseSchema.parse((await splitResponse.json()) as unknown);
    const splitWorkspace = requireValue(
      splitState.workspaces.find((candidate) => candidate.id === workspaceBefore.id),
      'workspace missing after split',
    );
    const addedPane = requireValue(collectPaneIds(splitWorkspace.layout)[1], 'new pane missing');
    expect(collectPaneIds(splitWorkspace.layout)).toHaveLength(2);

    const staleToken = credentials.controllerToken;
    const second = await WsTestClient.connect(test.baseUrl, credentials);
    try {
      await second.next((message) => message.type === 'takeover-required');
      const firstClosed = client.waitForClose();
      second.send({ type: 'takeover' });
      const takeoverMessage = await second.next((message) => message.type === 'controller');
      expect(takeoverMessage.type === 'controller' ? takeoverMessage.token.length > 0 : false).toBe(true);
      expect(await firstClosed).toBe(4001);
      client = second;
      const newToken = takeoverMessage.type === 'controller' ? takeoverMessage.token : '';
      credentials.controllerToken = newToken;
      const staleCredentials: AuthCredentials = {
        cookie: credentials.cookie,
        csrfToken: credentials.csrfToken,
        ...(staleToken === undefined ? {} : { controllerToken: staleToken }),
      };
      const staleMutation = await apiRequest(test.baseUrl, staleCredentials, '/api/workspaces', {
        method: 'POST',
        body: {},
      });
      expect(staleMutation.status).toBe(403);

      const state = await readState(test.baseUrl, credentials);
      const workspace = requireValue(state.workspaces[0], 'missing workspace');
      expect(collectPaneIds(workspace.layout)).toHaveLength(2);
      const closeResponse = await apiRequest(
        test.baseUrl,
        credentials,
        `/api/workspaces/${workspace.id}/panes/${addedPane}/close`,
        { method: 'POST', body: {} },
      );
      expect(closeResponse.status).toBe(200);
      const closedState = stateResponseSchema.parse((await closeResponse.json()) as unknown);
      const closedWorkspace = requireValue(
        closedState.workspaces.find((candidate) => candidate.id === workspace.id),
        'workspace missing after close',
      );
      expect(collectPaneIds(closedWorkspace.layout)).toHaveLength(1);
      const paneId = requireValue(collectPaneIds(closedWorkspace.layout)[0], 'missing pane');
      second.send({ type: 'attach', paneId });
      const snapshot = await second.next(
        (message) => message.type === 'snapshot' && message.paneId === paneId,
      );
      expect(snapshot.type === 'snapshot' ? snapshot.state.status : null).toBe('running');
    } finally {
      if (client !== second) {
        await second.close();
      }
    }
  });

});

describe('server restart behavior', () => {
  it('starts fresh shells when restored panes first attach, but does not relaunch exited shells', async () => {
    const test = await startTestApplication();
    const firstConfig = test.app.config;
    const firstState = await readState(test.baseUrl, await login(test.baseUrl));
    const workspace = requireValue(firstState.workspaces[0], 'missing workspace');
    const paneId = requireValue(collectPaneIds(workspace.layout)[0], 'missing pane');
    await test.app.close();

    const second = await createApplication(firstConfig);
    let controller: WsTestClient | null = null;
    try {
      await second.start();
      const credentials = await login(test.baseUrl);
      const connected = await connectController(test.baseUrl, credentials);
      controller = connected.client;
      credentials.controllerToken = connected.token;
      const restored = await readState(test.baseUrl, credentials);
      expect(restored.paneStates[paneId]?.status).toBe('stopped');
      expect(restored.workspaces).toHaveLength(1);

      controller.send({ type: 'attach', paneId });
      expect(await controller.next((message) => message.type === 'snapshot'))
        .toMatchObject({ paneId, state: { status: 'running' } });
      controller.send({ type: 'input', paneId, data: 'exit\r' });
      await controller.next((message) => message.type === 'exit');
      controller.send({ type: 'detach', paneId });
      controller.send({ type: 'attach', paneId });
      expect(await controller.next((message) => message.type === 'snapshot'))
        .toMatchObject({ paneId, state: { status: 'exited' } });
    } finally {
      if (controller !== null) {
        await controller.close();
      }
      await second.close();
      await rm(test.directory, { recursive: true, force: true });
    }
  });
});

it('conditionally closes exited panes and keeps running and last panes', async () => {
  const test = await startTestApplication();
  let controller: WsTestClient | undefined;
  try {
    const credentials = await login(test.baseUrl);
    const connected = await connectController(test.baseUrl, credentials);
    controller = connected.client;
    credentials.controllerToken = connected.token;
    const state = await readState(test.baseUrl, credentials);
    const workspace = requireValue(state.workspaces[0], 'missing workspace');
    const paneId = requireValue(collectPaneIds(workspace.layout)[0], 'missing pane');
    const split = await apiRequest(test.baseUrl, credentials, `/api/workspaces/${workspace.id}/split`, {
      method: 'POST', body: { paneId, axis: 'row' },
    });
    expect(split.status).toBe(200);
    const splitState = stateResponseSchema.parse(await split.json());
    const newPaneId = requireValue(splitState.workspaces[0]?.focusedPaneId, 'missing split pane');
    expect(newPaneId).not.toBe(paneId);
    const autoClose = async (target: string) => {
      const response = await apiRequest(
        test.baseUrl, credentials, `/api/workspaces/${workspace.id}/panes/${target}/close`,
        { method: 'POST', body: { onlyIfExited: true } },
      );
      expect(response.status).toBe(200);
      return stateResponseSchema.parse(await response.json());
    };

    expect((await autoClose(newPaneId)).paneStates[newPaneId]?.status).toBe('running');
    for (const target of [newPaneId, paneId]) {
      controller.send({ type: 'attach', paneId: target });
      await controller.next((message) => message.type === 'snapshot' && message.paneId === target);
      controller.send({ type: 'input', paneId: target, data: 'exit 130\r' });
      expect(await controller.next((message) => message.type === 'exit' && message.paneId === target))
        .toMatchObject({ state: { exitCode: 130 } });
    }
    expect((await autoClose(newPaneId)).paneStates[newPaneId]).toBeUndefined();
    expect((await autoClose(newPaneId)).paneStates[newPaneId]).toBeUndefined();
    expect((await autoClose(paneId)).paneStates[paneId]?.status).toBe('exited');
  } finally {
    await controller?.close();
    await test.close();
  }
});
