import type { ClientMessage, ExitMessage, OutputMessage, ServerMessage, SnapshotMessage } from '../shared/protocol.js';
import { serverMessageSchema } from '../shared/protocol.js';

export type ConnectionStatus = 'connecting' | 'syncing' | 'connected' | 'waiting' | 'taken-over' | 'offline';

export interface ConnectionState {
  status: ConnectionStatus;
  error: string | null;
  controllerToken: string | null;
}

export interface PaneHandlers {
  onSnapshot: (message: SnapshotMessage) => void;
  onOutput: (message: OutputMessage) => void;
  onExit: (message: ExitMessage) => void;
  onClosed: (paneId: string) => void;
  onAttachError: (message: string) => void;
}

export interface ConnectionManagerOptions {
  onControlGained?: () => Promise<void>;
  onSessionInvalidated?: () => void;
  checkAuthentication?: () => Promise<boolean>;
}

const MAX_ATTACH_RETRIES = 3;

export class ConnectionManager {
  private readonly options: ConnectionManagerOptions;
  private socket: WebSocket | null = null;
  private state: ConnectionState = { status: 'connecting', error: null, controllerToken: null };
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly paneHandlers = new Map<string, PaneHandlers>();
  private readonly attachRetries = new Map<string, number>();
  private readonly attachRetryTimers = new Map<string, number>();
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private authProbeId = 0;
  private manualClose = false;
  private started = false;
  private destroyed = false;

  constructor(options: ConnectionManagerOptions = {}) {
    this.options = options;
  }

  getState(): ConnectionState {
    return this.state;
  }

  subscribeState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  connect(): void {
    if (this.started || this.destroyed) {
      return;
    }
    this.started = true;
    this.open();
  }

  subscribePane(paneId: string, handlers: PaneHandlers): () => void {
    this.paneHandlers.set(paneId, handlers);
    this.attachRetries.delete(paneId);
    if (this.state.status === 'connected') {
      this.send({ type: 'attach', paneId });
    }
    return () => {
      const current = this.paneHandlers.get(paneId);
      if (current !== handlers) {
        return;
      }
      this.paneHandlers.delete(paneId);
      this.clearAttachRetry(paneId);
      if (this.state.status === 'connected') {
        this.send({ type: 'detach', paneId });
      }
    };
  }

  sendInput(paneId: string, data: string): void {
    const maximumChunk = 8192;
    let index = 0;
    while (index < data.length) {
      let end = Math.min(data.length, index + maximumChunk);
      const finalCodeUnit = data.charCodeAt(end - 1);
      if (finalCodeUnit >= 0xd800 && finalCodeUnit <= 0xdbff && end < data.length) {
        end += 1;
      }
      this.send({ type: 'input', paneId, data: data.slice(index, end) });
      index = end;
    }
  }

  sendResize(paneId: string, cols: number, rows: number): void {
    this.send({ type: 'resize', paneId, cols, rows });
  }

  retryPane(paneId: string): void {
    if (this.paneHandlers.has(paneId)) {
      this.clearAttachRetry(paneId);
      this.send({ type: 'attach', paneId });
    }
  }

  takeOver(): void {
    this.sendRaw({ type: 'takeover' });
  }

  reconnectNow(): void {
    if (this.destroyed) {
      return;
    }
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    const socket = this.socket;
    this.socket = null;
    if (socket !== null) {
      socket.close();
    }
    this.setStatus('connecting');
    this.open();
  }

  clearError(): void {
    if (this.state.error !== null) {
      this.setState({ ...this.state, error: null });
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.manualClose = true;
    this.clearReconnectTimer();
    for (const timer of this.attachRetryTimers.values()) {
      window.clearTimeout(timer);
    }
    this.attachRetryTimers.clear();
    this.attachRetries.clear();
    const socket = this.socket;
    this.socket = null;
    if (socket !== null) {
      socket.close();
    }
    this.paneHandlers.clear();
    this.stateListeners.clear();
  }

  private open(): void {
    if (this.destroyed) {
      return;
    }
    this.authProbeId += 1;
    this.manualClose = false;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    this.socket = socket;

    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') {
        return;
      }
      this.handleMessage(socket, event.data);
    });
    socket.addEventListener('open', () => {
      void this.refreshAuthentication(socket);
    });
    socket.addEventListener('close', (event) => {
      this.handleClose(socket, event.code);
    });
    socket.addEventListener('error', () => {
      // The close event drives reconnection.
    });
  }

  private handleMessage(socket: WebSocket, raw: string): void {
    if (this.socket !== socket) {
      return;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = serverMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return;
    }
    const message: ServerMessage = parsed.data;

    switch (message.type) {
      case 'controller':
        void this.beginControlled(socket, message.token);
        break;
      case 'takeover-required':
        this.setState({ status: 'waiting', error: null, controllerToken: null });
        void this.refreshAuthentication(socket);
        break;
      case 'snapshot':
        this.clearAttachRetry(message.paneId);
        this.paneHandlers.get(message.paneId)?.onSnapshot(message);
        break;
      case 'output':
        this.paneHandlers.get(message.paneId)?.onOutput(message);
        break;
      case 'exit':
        this.paneHandlers.get(message.paneId)?.onExit(message);
        break;
      case 'session-closed':
        this.paneHandlers.get(message.paneId)?.onClosed(message.paneId);
        break;
      case 'error':
        if (message.code === 'attach-buffer-overflow' && message.paneId !== undefined) {
          this.scheduleAttachRetry(message.paneId);
          break;
        }
        if (message.code === 'snapshot-unavailable' && message.paneId !== undefined) {
          this.clearAttachRetry(message.paneId);
          this.paneHandlers.get(message.paneId)?.onAttachError(message.message);
          break;
        }
        this.setState({ ...this.state, error: message.message });
        break;
    }
  }

  private async beginControlled(socket: WebSocket, token: string): Promise<void> {
    this.reconnectAttempt = 0;
    this.setState({ status: 'syncing', error: null, controllerToken: token });

    try {
      await this.options.onControlGained?.();
    } catch (error) {
      if (this.destroyed || this.socket !== socket) {
        return;
      }
      const message = error instanceof Error ? error.message : 'Failed to refresh workspace state';
      this.socket = null;
      try {
        socket.close(1011, 'State refresh failed');
      } catch {
        socket.close();
      }
      this.setState({ status: 'offline', error: message, controllerToken: null });
      this.scheduleReconnect();
      return;
    }

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });

    if (this.destroyed || this.socket !== socket || this.state.controllerToken !== token) {
      return;
    }
    this.setState({ status: 'connected', error: null, controllerToken: token });
    for (const paneId of this.paneHandlers.keys()) {
      this.send({ type: 'attach', paneId });
    }
  }

  private handleClose(socket: WebSocket, code: number): void {
    if (this.socket !== socket) {
      return;
    }
    this.socket = null;
    if (this.destroyed || this.manualClose) {
      return;
    }
    if (code === 4001) {
      this.setState({ status: 'taken-over', error: null, controllerToken: null });
      return;
    }
    if (code === 4003) {
      this.setState({
        status: 'offline',
        error: 'Session expired or signed out',
        controllerToken: null,
      });
      this.options.onSessionInvalidated?.();
      return;
    }
    if (this.state.status === 'waiting') {
      this.setState({ status: 'waiting', error: null, controllerToken: null });
    } else {
      this.setState({ status: 'offline', error: null, controllerToken: null });
    }
    void this.probeAuthenticationAndReconnect();
  }

  private async refreshAuthentication(socket: WebSocket): Promise<void> {
    if (this.socket !== socket) {
      return;
    }
    let authenticated = true;
    try {
      authenticated = (await this.options.checkAuthentication?.()) ?? true;
    } catch {
      authenticated = true;
    }
    if (this.destroyed || this.socket !== socket) {
      return;
    }
    if (!authenticated) {
      socket.close(4003, 'Session is no longer valid');
    }
  }

  private async probeAuthenticationAndReconnect(): Promise<void> {
    const probeId = ++this.authProbeId;
    let authenticated = true;
    try {
      authenticated = (await this.options.checkAuthentication?.()) ?? true;
    } catch {
      authenticated = true;
    }
    if (this.destroyed || probeId !== this.authProbeId || this.socket !== null) {
      return;
    }
    if (!authenticated) {
      this.setState({
        status: 'offline',
        error: 'Session expired or signed out',
        controllerToken: null,
      });
      this.options.onSessionInvalidated?.();
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleAttachRetry(paneId: string): void {
    if (!this.paneHandlers.has(paneId)) {
      return;
    }
    const previousTimer = this.attachRetryTimers.get(paneId);
    if (previousTimer !== undefined) {
      window.clearTimeout(previousTimer);
    }
    const attempts = (this.attachRetries.get(paneId) ?? 0) + 1;
    this.attachRetries.set(paneId, attempts);
    if (attempts > MAX_ATTACH_RETRIES) {
      this.clearAttachRetry(paneId);
      this.setState({ ...this.state, error: 'Terminal attachment failed; reconnecting' });
      this.socket?.close(1013, 'Terminal attachment failed');
      return;
    }
    const timer = window.setTimeout(
      () => {
        this.attachRetryTimers.delete(paneId);
        if (this.state.status === 'connected' && this.paneHandlers.has(paneId)) {
          this.send({ type: 'attach', paneId });
        }
      },
      250 * attempts,
    );
    this.attachRetryTimers.set(paneId, timer);
  }

  private clearAttachRetry(paneId: string): void {
    const timer = this.attachRetryTimers.get(paneId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.attachRetryTimers.delete(paneId);
    }
    this.attachRetries.delete(paneId);
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) {
      return;
    }
    const delay = Math.min(5000, 500 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: ConnectionStatus): void {
    this.setState({ status, error: null, controllerToken: null });
  }

  private setState(state: ConnectionState): void {
    this.state = state;
    for (const listener of this.stateListeners) {
      listener(state);
    }
  }

  private send(message: ClientMessage): void {
    if (this.state.status !== 'connected' || this.state.controllerToken === null) {
      return;
    }
    this.sendRaw(message);
  }

  private sendRaw(message: ClientMessage): void {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) {
      return;
    }
    socket.send(JSON.stringify(message));
  }
}
