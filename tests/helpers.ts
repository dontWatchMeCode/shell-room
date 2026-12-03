import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { RawData } from 'ws';
import type { AppConfig } from '../server/config.js';
import { createApplication, type TerminalApplication } from '../server/application.js';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';
import { serverMessageSchema } from '../shared/protocol.js';

export const TEST_SECRET = 'test-operator-secret-2026-11-13';

export async function getFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
  if (address === null || typeof address === 'string') {
    throw new Error('Failed to allocate test port');
  }
  return address.port;
}

export interface TestApplication {
  app: TerminalApplication;
  baseUrl: string;
  port: number;
  directory: string;
  close(): Promise<void>;
}

export async function startTestApplication(
  options: { sessionTtlMs?: number } = {},
): Promise<TestApplication> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'web-terminal-test-'));
  const stateDir = path.join(directory, 'state');
  const shellPath = path.join(directory, 'shell.sh');
  await writeFile(
    shellPath,
    '#!/bin/sh\nexport HISTFILE=/dev/null\nexport HISTSIZE=0\nexec /bin/bash --noprofile --norc -i\n',
    { mode: 0o755 },
  );
  await chmod(shellPath, 0o755);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const config: AppConfig = {
    host: '127.0.0.1',
    port,
    secret: TEST_SECRET,
    stateDir,
    staticDir: path.join(directory, 'dist'),
    shell: shellPath,
    cwd: directory,
    cookieSecure: false,
    sessionTtlMs: options.sessionTtlMs ?? 60 * 60 * 1000,
    maxSessions: 20,
    maxWorkspaces: 10,
    maxPanesPerWorkspace: 8,
    scrollback: 500,
    allowedOrigins: new Set([baseUrl, 'http://127.0.0.1:5173']),
    allowedHosts: new Set([`127.0.0.1:${port}`, `localhost:${port}`]),
    devMode: true,
  };

  const app = await createApplication(config);
  await app.start();

  return {
    app,
    baseUrl,
    port,
    directory,
    async close() {
      await app.close();
      const { rm } = await import('node:fs/promises');
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export interface AuthCredentials {
  cookie: string;
  csrfToken: string;
  controllerToken?: string;
}

export async function login(baseUrl: string): Promise<AuthCredentials> {
  const response = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: baseUrl,
    },
    body: JSON.stringify({ secret: TEST_SECRET }),
  });
  if (!response.ok) {
    throw new Error(`Login failed: ${String(response.status)} ${await response.text()}`);
  }
  const setCookie = response.headers.get('set-cookie');
  if (setCookie === null) {
    throw new Error('Login did not set a cookie');
  }
  const cookie = setCookie.split(';')[0];
  if (cookie === undefined) {
    throw new Error('Login cookie was empty');
  }
  const json: unknown = await response.json();
  const csrfToken =
    typeof json === 'object' && json !== null && 'csrfToken' in json && typeof json.csrfToken === 'string'
      ? json.csrfToken
      : null;
  if (csrfToken === null) {
    throw new Error('Login did not return a CSRF token');
  }
  return { cookie, csrfToken };
}

export async function apiRequest(
  baseUrl: string,
  credentials: AuthCredentials,
  path: string,
  options: { method?: string; body?: unknown; csrf?: boolean } = {},
): Promise<Response> {
  const headers = new Headers({
    origin: baseUrl,
    cookie: credentials.cookie,
  });
  if (options.csrf !== false) {
    headers.set('x-csrf-token', credentials.csrfToken);
  }
  if (credentials.controllerToken !== undefined) {
    headers.set('x-controller-token', credentials.controllerToken);
  }
  const method = options.method ?? 'GET';
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function wsDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  return Buffer.concat(data).toString('utf8');
}

export async function connectController(
  baseUrl: string,
  credentials: AuthCredentials,
): Promise<{ client: WsTestClient; token: string }> {
  const client = await WsTestClient.connect(baseUrl, credentials);
  const message = await client.next((candidate) => candidate.type === 'controller');
  if (message.type !== 'controller') {
    await client.close();
    throw new Error('Controller message missing');
  }
  return { client, token: message.token };
}

export class WsTestClient {
  readonly socket: WebSocket;
  private readonly messages: ServerMessage[] = [];
  private readonly waiters: {
    predicate: (message: ServerMessage) => boolean;
    resolve: (message: ServerMessage) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];
  private closedError: Error | null = null;
  private closeCode: number | null = null;
  private readonly closeWaiters: ((code: number) => void)[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(wsDataToString(data));
      } catch {
        return;
      }
      const parsed = serverMessageSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }
      this.messages.push(parsed.data);
      this.flush();
    });
    socket.on('error', (error) => {
      this.closedError = error;
      this.flush();
    });
    socket.on('close', (code) => {
      this.closeCode = code;
      for (const waiter of this.closeWaiters.splice(0)) {
        waiter(code);
      }
      this.closedError ??= new Error(`WebSocket closed (${code})`);
      this.flush();
    });
  }

  static async connect(baseUrl: string, credentials: AuthCredentials): Promise<WsTestClient> {
    const url = new URL(baseUrl);
    const socket = new WebSocket(`ws://${url.host}/ws`, {
      headers: {
        cookie: credentials.cookie,
        origin: baseUrl,
      },
    });
    const client = new WsTestClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => {
        resolve();
      });
      socket.once('error', (error) => {
        reject(error);
      });
    });
    return client;
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  next(predicate: (message: ServerMessage) => boolean, timeoutMs = 8000): Promise<ServerMessage> {
    const existingIndex = this.messages.findIndex(predicate);
    if (existingIndex >= 0) {
      const [message] = this.messages.splice(existingIndex, 1);
      if (message !== undefined) {
        return Promise.resolve(message);
      }
    }
    if (this.closedError !== null) {
      return Promise.reject(this.closedError);
    }
    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer);
        if (index >= 0) {
          this.waiters.splice(index, 1);
        }
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  async waitForOutput(paneId: string, marker: string, timeoutMs = 8000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let output = '';
    while (Date.now() < deadline) {
      const message = await this.next(
        (candidate) =>
          (candidate.type === 'output' || candidate.type === 'snapshot') && candidate.paneId === paneId,
        Math.max(100, deadline - Date.now()),
      );
      if (message.type === 'output' || message.type === 'snapshot') {
        output += message.data;
      }
      if (output.includes(marker)) {
        return output;
      }
    }
    throw new Error(`Timed out waiting for output marker: ${marker}`);
  }

  async waitForOutputMatch(paneId: string, pattern: RegExp, timeoutMs = 8000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let output = '';
    while (Date.now() < deadline) {
      const message = await this.next(
        (candidate) =>
          (candidate.type === 'output' || candidate.type === 'snapshot') && candidate.paneId === paneId,
        Math.max(100, deadline - Date.now()),
      );
      if (message.type === 'output' || message.type === 'snapshot') {
        output += message.data;
      }
      if (pattern.test(output)) {
        return output;
      }
    }
    throw new Error(`Timed out waiting for output pattern: ${pattern.source}`);
  }

  waitForClose(timeoutMs = 8000): Promise<number> {
    if (this.closeCode !== null) {
      return Promise.resolve(this.closeCode);
    }
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WebSocket close'));
      }, timeoutMs);
      this.closeWaiters.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  async close(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
      await new Promise<void>((resolve) => {
        this.socket.once('close', () => {
          resolve();
        });
        this.socket.close();
      });
    }
  }

  private flush(): void {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index];
      if (waiter === undefined) {
        continue;
      }
      const messageIndex = this.messages.findIndex(waiter.predicate);
      if (messageIndex >= 0) {
        const [message] = this.messages.splice(messageIndex, 1);
        this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        if (message !== undefined) {
          waiter.resolve(message);
        }
        continue;
      }
      if (this.closedError !== null) {
        this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.reject(this.closedError);
      }
    }
  }
}
