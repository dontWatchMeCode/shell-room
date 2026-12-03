import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { AuthService, LoginLimiter } from './auth.js';
import type { AppConfig } from './config.js';
import { ConnectionHub } from './hub.js';
import { ControllerAuthority } from './controllerAuthority.js';
import {
  getSession,
  hostAllowed,
  originAllowed,
  createHttpHandler,
} from './http.js';
import { SessionManager } from './sessions.js';
import { TerminalService } from './service.js';
import { StateStore } from './store.js';

export interface TerminalApplication {
  readonly httpServer: Server;
  readonly service: TerminalService;
  readonly config: AppConfig;
  start(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function terminalEnvironment(config: AppConfig): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  delete environment['TERMINAL_SECRET'];
  environment['TERM'] = 'xterm-256color';
  environment['COLORTERM'] = 'truecolor';
  environment['SHELL'] = config.shell;
  return environment;
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  const body = `${message}\n`;
  socket.write(
    `HTTP/1.1 ${status} ${
        status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 503 ? 'Service Unavailable' : 'Bad Request'
      }\r\n` +
      'Connection: close\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      '\r\n' +
      body,
  );
  socket.destroy();
}

export async function createApplication(config: AppConfig): Promise<TerminalApplication> {
  const loaded = await StateStore.load(config.stateDir, {
    maxWorkspaces: config.maxWorkspaces,
    maxPanesPerWorkspace: config.maxPanesPerWorkspace,
  });
  const auth = new AuthService(config.secret, config.sessionTtlMs);
  const limiter = new LoginLimiter();
  const sessions = new SessionManager({
    shell: config.shell,
    cwd: config.cwd,
    environment: terminalEnvironment(config),
    scrollback: config.scrollback,
    maxSessions: config.maxSessions,
  });
  const service = new TerminalService(loaded.store, sessions, config);
  const authority = new ControllerAuthority();
  const hub = new ConnectionHub(service, auth, authority);
  service.setHooks({
    onPaneClosed: (paneId) => {
      hub.handlePaneClosed(paneId);
    },
    onPaneRestarted: (paneId) => {
      hub.handlePaneRestarted(paneId);
    },
  });

  if (loaded.fresh) {
    service.startFreshSessions();
  }

  const httpHandler = createHttpHandler({ config, auth, limiter, service, authority });
  const httpServer = createServer((req, res) => {
    httpHandler(req, res).catch((error: unknown) => {
      console.error('HTTP handler failure:', error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal server error');
      } else {
        res.destroy();
      }
    });
  });

  const wsServer = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 128 * 1024,
    clientTracking: false,
  });

  wsServer.on('error', (error) => {
    console.error('WebSocket server error:', error);
  });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {
      socket.destroy();
    });
    try {
      if (service.isClosing()) {
        rejectUpgrade(socket, 503, 'Server is shutting down');
        return;
      }
      if (!hostAllowed(req, config)) {
        rejectUpgrade(socket, 400, 'Invalid Host header');
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (pathname !== '/ws') {
        rejectUpgrade(socket, 400, 'Unknown WebSocket endpoint');
        return;
      }
      if (!originAllowed(req, config, true)) {
        rejectUpgrade(socket, 403, 'Invalid Origin header');
        return;
      }
      const session = getSession(req, auth);
      if (session === null) {
        rejectUpgrade(socket, 401, 'Authentication required');
        return;
      }
      wsServer.handleUpgrade(req, socket, head, (ws) => {
        hub.addConnection(ws, session.token);
      });
    } catch (error) {
      console.error('WebSocket upgrade failure:', error);
      socket.destroy();
    }
  });

  let closePromise: Promise<void> | null = null;

  const application: TerminalApplication = {
    httpServer,
    service,
    config,
    async start() {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          httpServer.off('listening', onListening);
          reject(error);
        };
        const onListening = (): void => {
          httpServer.off('error', onError);
          resolve();
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        httpServer.listen({ host: config.host, port: config.port });
      });

      const address = httpServer.address();
      if (address === null || typeof address === 'string') {
        throw new Error('Server did not bind to a TCP address');
      }

      if (!isLoopback(config.host)) {
        console.warn(
          `Listening on ${config.host}:${address.port}. This exposes shell access beyond loopback; use HTTPS and a trusted network.`,
        );
      }

      return { host: config.host, port: address.port };
    },
    close() {
      if (closePromise !== null) {
        return closePromise;
      }
      closePromise = (async () => {
        service.beginShutdown();
        hub.dispose();
        service.setHooks({});
        const httpClosed = new Promise<void>((resolve) => {
          httpServer.close(() => {
            resolve();
          });
          httpServer.closeAllConnections();
        });
        await sessions.shutdown();
        await httpClosed;
        await new Promise<void>((resolve) => {
          wsServer.close(() => {
            resolve();
          });
        });
        authority.clearCurrent();
        auth.dispose();
      })();
      return closePromise;
    },
  };


  return application;
}
