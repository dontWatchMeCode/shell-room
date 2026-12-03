// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectionManager } from '../src/connection.js';

interface FakeEvent {
  data?: string;
  code?: number;
}

type Listener = (event: FakeEvent) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    let listeners = this.listeners.get(type);
    if (listeners === undefined) {
      listeners = new Set<Listener>();
      this.listeners.set(type, listeners);
    }
    listeners.add(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close', { code });
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open', {});
  }

  receive(message: unknown): void {
    this.emit('message', { data: JSON.stringify(message) });
  }

  private emit(type: string, event: FakeEvent): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

describe('controller takeover', () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends a takeover request while waiting, then attaches after controller promotion', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const manager = new ConnectionManager();
    const statuses: string[] = [];
    const unsubscribe = manager.subscribeState((state) => {
      statuses.push(state.status);
    });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    expect(socket).toBeDefined();
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.open();
    socket.receive({ type: 'takeover-required' });
    expect(manager.getState().status).toBe('waiting');

    const paneId = 'p_000000000001';
    const onAttachError = vi.fn();
    const unsubscribePane = manager.subscribePane(paneId, {
      onSnapshot: vi.fn(),
      onOutput: vi.fn(),
      onExit: vi.fn(),
      onClosed: vi.fn(),
      onAttachError,
    });
    expect(socket.sent).not.toContain(JSON.stringify({ type: 'attach', paneId }));

    manager.takeOver();
    expect(socket.sent).toContain(JSON.stringify({ type: 'takeover' }));

    socket.receive({ type: 'controller', token: 'controller-token-000001' });
    expect(manager.getState().status).toBe('syncing');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
    expect(manager.getState().status).toBe('connected');
    expect(manager.getState().controllerToken).toBe('controller-token-000001');
    expect(socket.sent).toContain(JSON.stringify({ type: 'attach', paneId }));

    socket.receive({ type: 'error', code: 'snapshot-unavailable', message: 'No snapshot', paneId });
    expect(onAttachError).toHaveBeenCalledWith('No snapshot');
    expect(manager.getState().error).toBeNull();
    manager.retryPane(paneId);
    expect(socket.sent.filter((payload) => payload === JSON.stringify({ type: 'attach', paneId }))).toHaveLength(2);

    manager.sendInput(paneId, 'pwd\r');
    expect(socket.sent).toContain(JSON.stringify({ type: 'input', paneId, data: 'pwd\r' }));
    unsubscribePane();
    expect(statuses).toContain('waiting');
    expect(statuses).toContain('syncing');
    expect(statuses).toContain('connected');

    unsubscribe();
    manager.destroy();
  });

  it('refreshes workspace state before attaching panes on control gain', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    let releaseRefresh: (() => void) | undefined;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const onControlGained = vi.fn(() => refreshGate);
    const manager = new ConnectionManager({ onControlGained });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.open();
    const paneId = 'p_000000000001';
    manager.subscribePane(paneId, {
      onSnapshot: vi.fn(),
      onOutput: vi.fn(),
      onExit: vi.fn(),
      onClosed: vi.fn(),
      onAttachError: vi.fn(),
    });
    socket.receive({ type: 'controller', token: 'controller-token-000002' });
    expect(onControlGained).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('syncing');
    expect(socket.sent).not.toContain(JSON.stringify({ type: 'attach', paneId }));
    releaseRefresh?.();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
    expect(manager.getState().status).toBe('connected');
    expect(socket.sent).toContain(JSON.stringify({ type: 'attach', paneId }));
    manager.destroy();
  });

  it('stops reconnecting and reports session invalidation on 4003', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const invalidated = vi.fn();
    const manager = new ConnectionManager({ onSessionInvalidated: invalidated });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.open();
    socket.close(4003);
    expect(invalidated).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('offline');
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    manager.destroy();
  });

  it('signs out instead of reconnecting when a failed upgrade probes an invalid session', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const invalidated = vi.fn();
    const checkAuthentication = vi.fn(() => Promise.resolve(false));
    const manager = new ConnectionManager({ checkAuthentication, onSessionInvalidated: invalidated });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAuthentication).toHaveBeenCalledTimes(1);
    expect(invalidated).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('offline');
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    manager.destroy();
  });

  it('keeps retrying when the auth probe cannot reach the server', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const checkAuthentication = vi.fn(() => Promise.reject(new Error('offline')));
    const manager = new ConnectionManager({ checkAuthentication });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.close(1006);
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.getState().status).toBe('offline');
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    manager.destroy();
  });

  it('refreshes cookies/CSRF through the auth probe when a socket opens', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const checkAuthentication = vi.fn(() => Promise.resolve(true));
    const manager = new ConnectionManager({ checkAuthentication });
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.open();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(checkAuthentication).toHaveBeenCalledTimes(1);
    manager.destroy();
  });

  it('retries a failed attachment instead of staying permanently detached', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const manager = new ConnectionManager();
    manager.connect();
    const socket = FakeWebSocket.instances[0];
    if (socket === undefined) {
      throw new Error('missing fake socket');
    }
    socket.open();
    const paneId = 'p_000000000001';
    manager.subscribePane(paneId, {
      onSnapshot: vi.fn(),
      onOutput: vi.fn(),
      onExit: vi.fn(),
      onClosed: vi.fn(),
      onAttachError: vi.fn(),
    });
    socket.receive({ type: 'controller', token: 'controller-token-000003' });
    await vi.advanceTimersByTimeAsync(0);
    const attachMessage = JSON.stringify({ type: 'attach', paneId });
    const attachCountBefore = socket.sent.filter((message) => message === attachMessage).length;
    socket.receive({
      type: 'error',
      code: 'attach-buffer-overflow',
      message: 'Terminal snapshot backlog exceeded the limit',
      paneId,
    });
    await vi.advanceTimersByTimeAsync(300);
    const attachCountAfter = socket.sent.filter((message) => message === attachMessage).length;
    expect(attachCountAfter).toBeGreaterThan(attachCountBefore);
    manager.destroy();
  });
});
