import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import type { RawData } from 'ws';
import type { ServerMessage } from '../shared/protocol.js';
import { clientMessageSchema } from '../shared/protocol.js';
import type { AuthService } from './auth.js';
import type { ControllerAuthority } from './controllerAuthority.js';
import type { TerminalService } from './service.js';

const MAX_BUFFERED_BYTES = 1_000_000;
const MAX_INVALID_MESSAGES = 10;

function rawDataToString(raw: RawData): string {
  if (Buffer.isBuffer(raw)) {
    return raw.toString('utf8');
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(raw).toString('utf8');
  }
  return Buffer.concat(raw).toString('utf8');
}

interface Connection {
  id: string;
  authToken: string;
  controllerToken: string | null;
  socket: WebSocket;
  alive: boolean;
  attached: Set<string>;
  invalidMessages: number;
}

export class ConnectionHub {
  private readonly service: TerminalService;
  private readonly auth: AuthService;
  private readonly authority: ControllerAuthority;
  private readonly authSubscription: () => void;
  private readonly connections = new Set<Connection>();
  private readonly waiting: Connection[] = [];
  private controller: Connection | null = null;
  private heartbeatTimer: NodeJS.Timeout;
  private disposed = false;

  constructor(service: TerminalService, auth: AuthService, authority: ControllerAuthority) {
    this.service = service;
    this.auth = auth;
    this.authority = authority;
    this.authSubscription = auth.subscribeRevoked((token) => {
      this.revokeSession(token);
    });
    this.heartbeatTimer = setInterval(() => {
      this.heartbeat();
    }, 30_000);
    this.heartbeatTimer.unref();
  }

  addConnection(socket: WebSocket, authToken: string): void {
    if (this.disposed || this.auth.get(authToken) === null) {
      this.closeSocket(socket, 4003, 'Session is no longer valid');
      return;
    }
    const connection: Connection = {
      id: randomUUID(),
      authToken,
      controllerToken: null,
      socket,
      alive: true,
      attached: new Set(),
      invalidMessages: 0,
    };
    this.connections.add(connection);

    socket.on('pong', () => {
      connection.alive = true;
    });
    socket.on('message', (data) => {
      this.handleMessage(connection, data);
    });
    socket.on('close', () => {
      this.handleClose(connection);
    });
    socket.on('error', () => {
      // Close events drive cleanup; avoid logging socket details.
    });

    if (this.controller === null) {
      this.promote(connection);
    } else {
      this.waiting.push(connection);
      this.send(connection, { type: 'takeover-required' });
    }
  }

  handlePaneClosed(paneId: string): void {
    const controller = this.controller;
    if (controller?.attached.delete(paneId) === true) {
      this.send(controller, { type: 'session-closed', paneId });
    }
  }

  handlePaneRestarted(paneId: string): void {
    const controller = this.controller;
    if (controller?.attached.has(paneId) === true) {
      this.attachPane(controller, paneId);
    }
  }

  revokeSession(authToken: string): void {
    for (let index = this.waiting.length - 1; index >= 0; index -= 1) {
      const waiting = this.waiting[index];
      if (waiting?.authToken === authToken) {
        this.waiting.splice(index, 1);
      }
    }
    for (const connection of this.connections) {
      if (connection.authToken !== authToken) {
        continue;
      }
      if (connection.controllerToken !== null) {
        this.authority.clear(connection.controllerToken);
        connection.controllerToken = null;
      }
      this.closeSocket(connection.socket, 4003, 'Session expired or signed out');
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    clearInterval(this.heartbeatTimer);
    this.authSubscription();
    this.authority.clearCurrent();
    for (const connection of this.connections) {
      try {
        connection.socket.close(1001, 'Server shutting down');
      } catch {
        connection.socket.terminate();
      }
    }
    this.connections.clear();
    this.waiting.length = 0;
    this.controller = null;
  }

  private heartbeat(): void {
    for (const connection of this.connections) {
      if (this.auth.get(connection.authToken) === null) {
        this.closeSocket(connection.socket, 4003, 'Session expired');
        continue;
      }
      if (!connection.alive) {
        connection.socket.terminate();
        continue;
      }
      connection.alive = false;
      try {
        connection.socket.ping();
      } catch {
        connection.socket.terminate();
      }
    }
  }

  private handleMessage(connection: Connection, raw: RawData): void {
    if (this.disposed) {
      return;
    }
    if (this.auth.get(connection.authToken) === null) {
      this.closeSocket(connection.socket, 4003, 'Session expired or signed out');
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawDataToString(raw));
    } catch {
      this.invalid(connection, 'Invalid JSON');
      return;
    }

    const parsed = clientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.invalid(connection, 'Invalid message');
      return;
    }
    connection.invalidMessages = 0;

    const message = parsed.data;
    if (message.type === 'takeover') {
      this.promote(connection);
      return;
    }

    if (this.controller !== connection) {
      return;
    }

    switch (message.type) {
      case 'attach':
        this.attachPane(connection, message.paneId);
        break;
      case 'detach':
        this.detachPane(connection, message.paneId);
        break;
      case 'input': {
        const session = this.service.sessionForPane(message.paneId);
        if (session?.isAttachedTo(connection.id)) {
          session.write(message.data);
        }
        break;
      }
      case 'resize': {
        const session = this.service.sessionForPane(message.paneId);
        session?.resize(message.cols, message.rows);
        break;
      }
    }
  }

  private attachPane(connection: Connection, paneId: string): void {
    if (!this.service.hasPane(paneId)) {
      this.send(connection, { type: 'session-closed', paneId });
      return;
    }

    connection.attached.add(paneId);
    const session = this.service.openPaneSession(paneId);
    if (session === undefined) {
      this.send(connection, {
        type: 'snapshot',
        paneId,
        data: '',
        cols: 80,
        rows: 24,
        state: { status: 'stopped', exitCode: null, signal: null },
      });
      return;
    }

    session.attach(connection.id, (message) => {
      this.send(connection, message);
    });
  }

  private detachPane(connection: Connection, paneId: string): void {
    connection.attached.delete(paneId);
    this.service.sessionForPane(paneId)?.detach(connection.id);
  }

  private promote(connection: Connection): void {
    if (this.disposed || this.controller === connection) {
      return;
    }

    if (this.auth.get(connection.authToken) === null) {
      const invalidIndex = this.waiting.indexOf(connection);
      if (invalidIndex >= 0) {
        this.waiting.splice(invalidIndex, 1);
      }
      this.closeSocket(connection.socket, 4003, 'Session is no longer valid');
      const next = this.waiting[0];
      if (next !== undefined) {
        this.promote(next);
      } else if (this.controller === null) {
        this.authority.clearCurrent();
      }
      return;
    }

    const previous = this.controller;
    if (previous !== null && previous !== connection) {
      this.authority.clear(previous.controllerToken);
      previous.controllerToken = null;
      this.detachAll(previous);
      this.closeSocket(previous.socket, 4001, 'Controlled by another connection');
    }

    const waitingIndex = this.waiting.indexOf(connection);
    if (waitingIndex >= 0) {
      this.waiting.splice(waitingIndex, 1);
    }
    this.controller = connection;
    connection.controllerToken = this.authority.issue(connection.authToken);
    this.send(connection, { type: 'controller', token: connection.controllerToken });
  }

  private handleClose(connection: Connection): void {
    this.connections.delete(connection);
    this.detachAll(connection);

    const waitingIndex = this.waiting.indexOf(connection);
    if (waitingIndex >= 0) {
      this.waiting.splice(waitingIndex, 1);
    }

    if (this.controller === connection) {
      this.authority.clear(connection.controllerToken);
      connection.controllerToken = null;
      this.controller = null;
      const next = this.waiting[0];
      if (next !== undefined) {
        this.promote(next);
      }
    }
  }

  private detachAll(connection: Connection): void {
    for (const paneId of connection.attached) {
      this.service.sessionForPane(paneId)?.detach(connection.id);
    }
    connection.attached.clear();
  }

  private invalid(connection: Connection, message: string): void {
    connection.invalidMessages += 1;
    if (connection.invalidMessages >= MAX_INVALID_MESSAGES) {
      try {
        connection.socket.close(1008, 'Too many invalid messages');
      } catch {
        connection.socket.terminate();
      }
      return;
    }
    this.send(connection, { type: 'error', code: 'invalid-message', message });
  }

  private closeSocket(socket: WebSocket, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
    }
  }

  private send(connection: Connection | null, message: ServerMessage): void {
    if (connection?.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    if (connection.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      try {
        connection.socket.close(1013, 'Client is too slow');
      } catch {
        connection.socket.terminate();
      }
      return;
    }
    try {
      connection.socket.send(JSON.stringify(message));
    } catch {
      try {
        connection.socket.terminate();
      } catch {
        // Ignore.
      }
    }
  }
}
