import headless from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';
import { spawn } from 'node-pty';
import type { IPty } from 'node-pty';
import type { PaneSessionState, ServerMessage } from '../shared/protocol.js';
import { boundedSnapshot, outputChunks } from './terminalOutput.js';

const { Terminal: HeadlessTerminal } = headless;
const { SerializeAddon } = serializePkg;

const HIGH_WATER_BYTES = 512 * 1024;
const LOW_WATER_BYTES = 128 * 1024;
const HARD_LIMIT_BYTES = 8 * 1024 * 1024;
const ATTACH_HARD_LIMIT_BYTES = 4 * 1024 * 1024;

interface SessionSink {
  id: string;
  send(message: ServerMessage): void;
}

export interface SessionStartOptions {
  cols: number;
  rows: number;
}

interface SessionManagerOptions {
  shell: string;
  cwd: string;
  environment: NodeJS.ProcessEnv;
  scrollback: number;
  maxSessions: number;
}

type QueueItem = { kind: 'data'; data: string } | { kind: 'barrier' };

export class TerminalSession {
  readonly paneId: string;
  readonly pid: number;
  private readonly pty: IPty;
  private readonly terminal: InstanceType<typeof HeadlessTerminal>;
  private readonly serializeAddon: InstanceType<typeof SerializeAddon>;
  private readonly dataSubscription: { dispose(): void };
  private readonly exitSubscription: { dispose(): void };
  private readonly scrollback: number;

  private sink: SessionSink | null = null;
  private attachBuffer: string[] | null = null;
  private attachBytes = 0;
  private queue: QueueItem[] = [];
  private queuedBytes = 0;
  private parsingBytes = 0;
  private parsing = false;
  private paused = false;
  private disposed = false;
  private terminating = false;
  private groupRetired = false;
  private forceTimer: NodeJS.Timeout | null = null;
  private disposeTimer: NodeJS.Timeout | null = null;
  private resolveTerminated: (() => void) | null = null;
  private readonly terminated = new Promise<void>((resolve) => {
    this.resolveTerminated = resolve;
  });
  private exitSent = false;

  cols: number;
  rows: number;
  status: 'running' | 'exited' = 'running';
  exitCode: number | null = null;
  signal: number | null = null;

  constructor(paneId: string, options: SessionStartOptions, managerOptions: SessionManagerOptions) {
    this.paneId = paneId;
    this.cols = options.cols;
    this.rows = options.rows;
    this.scrollback = managerOptions.scrollback;

    this.terminal = new HeadlessTerminal({
      cols: options.cols,
      rows: options.rows,
      scrollback: managerOptions.scrollback,
      allowProposedApi: true,
    });
    this.serializeAddon = new SerializeAddon();
    this.terminal.loadAddon(this.serializeAddon);

    this.pty = spawn(managerOptions.shell, [], {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: managerOptions.cwd,
      env: managerOptions.environment,
    });
    this.pid = this.pty.pid;

    this.dataSubscription = this.pty.onData((data) => {
      this.receiveOutput(data);
    });
    this.exitSubscription = this.pty.onExit(({ exitCode, signal }) => {
      this.status = 'exited';
      this.exitCode = exitCode;
      this.signal = signal ?? null;
      if (this.groupExists()) {
        this.scheduleForceKill();
      } else if (this.terminating) {
        this.dispose();
      }
      this.maybeNotifyExit();
    });
  }

  state(): PaneSessionState {
    return {
      status: this.status,
      exitCode: this.exitCode,
      signal: this.signal,
    };
  }

  attach(id: string, send: (message: ServerMessage) => void): void {
    if (this.disposed) {
      return;
    }
    this.removeQueuedBarrier();
    this.flushAttachBufferToQueue();
    this.sink = { id, send };
    this.attachBuffer = [];
    this.attachBytes = 0;
    this.queue.push({ kind: 'barrier' });
    this.updateFlowControl();
    this.drain();
  }

  detach(id: string): void {
    if (this.sink?.id !== id) {
      return;
    }
    this.sink = null;
    this.removeQueuedBarrier();
    this.flushAttachBufferToQueue();
    this.updateFlowControl();
    this.drain();
  }

  write(data: string): void {
    if (this.status !== 'running' || this.disposed) {
      return;
    }
    try {
      this.pty.write(data);
    } catch {
      // The process may have exited between the status check and the write.
    }
  }

  isAttachedTo(id: string): boolean {
    return this.sink?.id === id && this.attachBuffer === null;
  }

  resize(cols: number, rows: number): void {
    if (this.disposed || (cols === this.cols && rows === this.rows)) {
      return;
    }
    this.cols = cols;
    this.rows = rows;
    this.terminal.resize(cols, rows);
    if (this.status === 'running') {
      try {
        this.pty.resize(cols, rows);
      } catch {
        // The process may have exited between the status check and the resize.
      }
    }
  }

  terminate(): void {
    if (this.disposed || this.terminating) {
      return;
    }
    this.terminating = true;
    this.sink = null;
    this.attachBuffer = null;
    this.attachBytes = 0;
    this.queue = [];
    this.queuedBytes = 0;
    this.parsingBytes = 0;
    if (!this.groupExists()) {
      this.dispose();
      return;
    }
    this.signalGroup('SIGHUP');
    this.scheduleForceKill();
  }

  forceKill(): void {
    if (this.disposed) {
      return;
    }
    this.retireProcessGroup();
    if (this.disposeTimer === null) {
      this.disposeTimer = setTimeout(() => {
        this.disposeTimer = null;
        this.dispose();
      }, 50);
      this.disposeTimer.unref();
    }
  }

  whenTerminated(): Promise<void> {
    return this.terminated;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.forceTimer !== null) {
      clearTimeout(this.forceTimer);
      this.forceTimer = null;
    }
    if (this.disposeTimer !== null) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    this.dataSubscription.dispose();
    this.exitSubscription.dispose();
    this.queue = [];
    this.queuedBytes = 0;
    this.parsingBytes = 0;
    this.attachBuffer = null;
    this.sink = null;
    this.terminal.dispose();
    this.resolveTerminated?.();
    this.resolveTerminated = null;
  }

  private scheduleForceKill(): void {
    if (this.forceTimer !== null || this.disposed) {
      return;
    }
    this.forceTimer = setTimeout(() => {
      this.forceTimer = null;
      if (this.terminating) {
        this.forceKill();
      } else {
        this.retireProcessGroup();
      }
    }, 750);
    this.forceTimer.unref();
  }

  private groupExists(): boolean {
    if (this.groupRetired) {
      return false;
    }
    try {
      process.kill(-this.pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        this.groupRetired = true;
        return false;
      }
      return true;
    }
  }

  private retireProcessGroup(): void {
    if (this.groupExists()) {
      this.signalGroup('SIGKILL');
      this.groupRetired = true;
    }
  }

  private receiveOutput(data: string): void {
    if (this.disposed || data.length === 0) {
      return;
    }
    if (this.attachBuffer !== null) {
      this.attachBuffer.push(data);
      this.attachBytes += data.length;
      if (this.attachBytes > ATTACH_HARD_LIMIT_BYTES) {
        this.failAttachment('attach-buffer-overflow', 'Terminal snapshot backlog exceeded the limit');
        return;
      }
      this.updateFlowControl();
      return;
    }

    this.queue.push({ kind: 'data', data });
    this.queuedBytes += data.length;
    this.updateFlowControl();
    this.drain();
  }

  private drain(): void {
    if (this.disposed || this.parsing) {
      return;
    }

    const item = this.queue.shift();
    if (item === undefined) {
      this.maybeNotifyExit();
      return;
    }

    if (item.kind === 'barrier') {
      this.finishAttachment();
      this.drain();
      return;
    }

    this.queuedBytes -= item.data.length;
    this.parsing = true;
    this.parsingBytes = item.data.length;
    let parsed = false;
    const onParsed = (): void => {
      if (parsed) {
        return;
      }
      parsed = true;
      this.parsing = false;
      this.parsingBytes = 0;
      if (this.sink !== null && this.attachBuffer === null) {
        for (const data of outputChunks(item.data)) {
          this.send({ type: 'output', paneId: this.paneId, data });
        }
      }
      this.updateFlowControl();
      this.drain();
    };
    try {
      this.terminal.write(item.data, onParsed);
    } catch {
      onParsed();
    }
  }

  private flushAttachBufferToQueue(): void {
    const buffered = this.attachBuffer;
    this.attachBuffer = null;
    this.attachBytes = 0;
    if (buffered !== null && buffered.length > 0) {
      const data = buffered.join('');
      this.queue.push({ kind: 'data', data });
      this.queuedBytes += data.length;
    }
  }

  private removeQueuedBarrier(): void {
    const index = this.queue.findIndex((item) => item.kind === 'barrier');
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
  }

  private finishAttachment(): void {
    const sink = this.sink;
    const buffered = this.attachBuffer;
    this.attachBuffer = null;
    this.attachBytes = 0;

    if (sink === null || buffered === null) {
      this.updateFlowControl();
      return;
    }

    let data: string | null;
    try {
      data = boundedSnapshot((scrollback) => this.serializeAddon.serialize({ scrollback }), this.scrollback);
    } catch {
      data = null;
    }
    if (data === null) {
      this.send({ type: 'error', code: 'snapshot-unavailable', message: 'Terminal snapshot unavailable at this size', paneId: this.paneId });
      this.sink = null;
    } else {
      this.send({
        type: 'snapshot',
        paneId: this.paneId,
        data,
        cols: this.cols,
        rows: this.rows,
        state: this.state(),
      });
    }

    if (this.status === 'exited') {
      this.exitSent = true;
    }

    if (buffered.length > 0) {
      const combined = buffered.join('');
      this.queue.unshift({ kind: 'data', data: combined });
      this.queuedBytes += combined.length;
      this.updateFlowControl();
    }
  }

  private maybeNotifyExit(): void {
    if (this.status !== 'exited' || this.parsing || this.queue.length > 0 || this.attachBuffer !== null) {
      return;
    }
    if (this.sink === null || this.exitSent) {
      return;
    }
    this.exitSent = true;
    this.send({ type: 'exit', paneId: this.paneId, state: this.state() });
  }

  private send(message: ServerMessage): void {
    const sink = this.sink;
    if (sink === null) {
      return;
    }
    try {
      sink.send(message);
    } catch {
      this.sink = null;
    }
  }

  private failAttachment(code: string, message: string): void {
    this.send({ type: 'error', code, message, paneId: this.paneId });
    this.sink = null;
    this.removeQueuedBarrier();
    this.flushAttachBufferToQueue();
    this.updateFlowControl();
    this.drain();
  }

  private updateFlowControl(): void {
    const total = this.queuedBytes + this.parsingBytes + this.attachBytes;
    if (!this.paused && total > HIGH_WATER_BYTES) {
      this.paused = true;
      try {
        this.pty.pause();
      } catch {
        // Ignore: the process may already have exited.
      }
    } else if (this.paused && total < LOW_WATER_BYTES) {
      this.paused = false;
      try {
        this.pty.resume();
      } catch {
        // Ignore: the process may already have exited.
      }
    }

    if (total > HARD_LIMIT_BYTES) {
      this.send({
        type: 'error',
        code: 'output-overflow',
        message: 'Terminal output exceeded the buffered limit; the shell was stopped.',
      });
      this.retireProcessGroup();
    }
  }

  private signalGroup(signal: NodeJS.Signals): void {
    if (this.groupRetired) {
      return;
    }
    try {
      process.kill(-this.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        this.groupRetired = true;
      }
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

export class SessionManager {
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly terminating = new Set<TerminalSession>();
  private readonly options: SessionManagerOptions;

  constructor(options: SessionManagerOptions) {
    this.options = options;
  }

  start(paneId: string, startOptions: SessionStartOptions = { cols: 80, rows: 24 }): TerminalSession {
    if (this.sessions.has(paneId)) {
      throw new Error(`Session already exists for ${paneId}`);
    }
    if (this.sessions.size >= this.options.maxSessions) {
      throw new Error('Session limit reached');
    }
    const session = new TerminalSession(paneId, startOptions, this.options);
    this.sessions.set(paneId, session);
    return session;
  }

  get(paneId: string): TerminalSession | undefined {
    return this.sessions.get(paneId);
  }

  state(paneId: string): PaneSessionState {
    const session = this.sessions.get(paneId);
    return session?.state() ?? { status: 'stopped', exitCode: null, signal: null };
  }

  close(paneId: string): void {
    const session = this.sessions.get(paneId);
    if (session === undefined) {
      return;
    }
    this.sessions.delete(paneId);
    this.trackTermination(session);
    session.terminate();
  }

  restart(paneId: string): TerminalSession {
    this.close(paneId);
    return this.start(paneId);
  }

  count(): number {
    return this.sessions.size;
  }

  async shutdown(): Promise<void> {
    const sessions = new Set([...this.sessions.values(), ...this.terminating]);
    for (const session of sessions) {
      this.trackTermination(session);
      session.terminate();
    }
    this.sessions.clear();
    if (sessions.size === 0) {
      return;
    }
    const terminated = Promise.all([...sessions].map((session) => session.whenTerminated()));
    await Promise.race([terminated, delay(2000)]);
    for (const session of sessions) {
      session.forceKill();
    }
    await Promise.race([terminated, delay(400)]);
    this.sessions.clear();
    this.terminating.clear();
  }

  private trackTermination(session: TerminalSession): void {
    if (this.terminating.has(session)) {
      return;
    }
    this.terminating.add(session);
    void session.whenTerminated().then(() => {
      this.terminating.delete(session);
    });
  }
}
