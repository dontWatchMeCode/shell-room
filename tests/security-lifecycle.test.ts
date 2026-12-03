import { describe, expect, it } from 'vitest';
import {
  apiRequest,
  connectController,
  login,
  startTestApplication,
  WsTestClient,
} from './helpers.js';

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('session and controller lifecycle', () => {
  it('revokes open controller and waiting sockets on logout', async () => {
    const test = await startTestApplication();
    try {
      const credentials = await login(test.baseUrl);
      const connected = await connectController(test.baseUrl, credentials);
      credentials.controllerToken = connected.token;
      const waiting = await WsTestClient.connect(test.baseUrl, credentials);
      await waiting.next((message) => message.type === 'takeover-required');
      const controllerClosed = connected.client.waitForClose();
      const waitingClosed = waiting.waitForClose();

      const response = await apiRequest(test.baseUrl, credentials, '/api/logout', { method: 'POST' });
      expect(response.status).toBe(200);
      expect(await controllerClosed).toBe(4003);
      expect(await waitingClosed).toBe(4003);
      await expect(WsTestClient.connect(test.baseUrl, credentials)).rejects.toThrow();
    } finally {
      await test.close();
    }
  });

  it('closes sockets and blocks takeover after session expiry', async () => {
    const test = await startTestApplication({ sessionTtlMs: 500 });
    try {
      const credentials = await login(test.baseUrl);
      const connected = await connectController(test.baseUrl, credentials);
      credentials.controllerToken = connected.token;
      await delay(600);

      const closed = connected.client.waitForClose();
      connected.client.send({ type: 'takeover' });
      expect(await closed).toBe(4003);
      await expect(WsTestClient.connect(test.baseUrl, credentials)).rejects.toThrow();
    } finally {
      await test.close();
    }
  });

  it('revokes the old controller session when a new valid login replaces the operator session', async () => {
    const test = await startTestApplication();
    let newController: WsTestClient | null = null;
    try {
      const oldCredentials = await login(test.baseUrl);
      const oldController = await connectController(test.baseUrl, oldCredentials);
      oldCredentials.controllerToken = oldController.token;
      const oldClosed = oldController.client.waitForClose();

      const newCredentials = await login(test.baseUrl);
      expect(await oldClosed).toBe(4003);

      const oldSession = await apiRequest(test.baseUrl, oldCredentials, '/api/state');
      expect(oldSession.status).toBe(401);

      const staleCredentials = {
        cookie: newCredentials.cookie,
        csrfToken: newCredentials.csrfToken,
        controllerToken: oldController.token,
      };
      const staleMutation = await apiRequest(test.baseUrl, staleCredentials, '/api/workspaces', {
        method: 'POST',
        body: { name: 'Stale capability' },
      });
      expect(staleMutation.status).toBe(403);

      const connected = await connectController(test.baseUrl, newCredentials);
      newController = connected.client;
      newCredentials.controllerToken = connected.token;
      const valid = await apiRequest(test.baseUrl, newCredentials, '/api/workspaces', {
        method: 'POST',
        body: { name: 'New controller session' },
      });
      expect(valid.status).toBe(200);
    } finally {
      if (newController !== null) {
        await newController.close();
      }
      await test.close();
    }
  });

  it('rejects mutations once shutdown begins', async () => {
    const test = await startTestApplication();
    try {
      const credentials = await login(test.baseUrl);
      const connected = await connectController(test.baseUrl, credentials);
      credentials.controllerToken = connected.token;
      const workspaceCount = test.app.service.state().workspaces.length;

      test.app.service.beginShutdown();
      const response = await apiRequest(test.baseUrl, credentials, '/api/workspaces', {
        method: 'POST',
        body: {},
      });
      expect(response.status).toBe(503);
      expect(test.app.service.state().workspaces.length).toBe(workspaceCount);
      await expect(WsTestClient.connect(test.baseUrl, credentials)).rejects.toThrow();
      await connected.client.close();
    } finally {
      await test.close();
    }
  });
});
