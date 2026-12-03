import { accessSync, constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const environmentSchema = z.object({
  TERMINAL_SECRET: z
    .string()
    .min(24, 'TERMINAL_SECRET must be at least 24 characters')
    .max(512, 'TERMINAL_SECRET must be at most 512 characters'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  STATE_DIR: z.string().min(1).optional(),
  SHELL: z.string().min(1).optional(),
  TERMINAL_CWD: z.string().min(1).optional(),
  ALLOWED_ORIGINS: z.string().optional(),
  ALLOWED_HOSTS: z.string().optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  MAX_SESSIONS: z.coerce.number().int().min(1).max(64).default(40),
  MAX_WORKSPACES: z.coerce.number().int().min(1).max(50).default(20),
  MAX_PANES_PER_WORKSPACE: z.coerce.number().int().min(1).max(24).default(12),
  SCROLLBACK: z.coerce.number().int().min(100).max(10_000).default(2000),
  STATIC_DIR: z.string().min(1).optional(),
  DEV_MODE: z.enum(['true', 'false']).default('false'),
});

export interface AppConfig {
  host: string;
  port: number;
  secret: string;
  stateDir: string;
  staticDir: string;
  shell: string;
  cwd: string;
  cookieSecure: boolean;
  sessionTtlMs: number;
  maxSessions: number;
  maxWorkspaces: number;
  maxPanesPerWorkspace: number;
  scrollback: number;
  allowedOrigins: Set<string>;
  allowedHosts: Set<string>;
  devMode: boolean;
}

function splitList(value: string | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid origin: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Origin must use http or https: ${value}`);
  }
  if (url.origin !== value.replace(/\/$/, '')) {
    throw new Error(`Origin must not include a path: ${value}`);
  }
  return url.origin;
}

function addOrigin(target: Set<string>, value: string): void {
  target.add(parseOrigin(value));
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = environmentSchema.safeParse(environment);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new Error(firstIssue?.message ?? 'Invalid environment configuration');
  }
  const env = parsed.data;

  if (process.getuid?.() === 0) {
    throw new Error('Refusing to run as root. Start the server as an unprivileged user.');
  }

  const shell = env.SHELL ?? os.userInfo().shell ?? '/bin/bash';
  try {
    accessSync(shell, constants.X_OK);
  } catch {
    throw new Error(`Shell is not executable: ${shell}`);
  }

  const cwd = env.TERMINAL_CWD ?? os.homedir();
  try {
    accessSync(cwd, constants.R_OK | constants.X_OK);
  } catch {
    throw new Error(`Working directory is not accessible: ${cwd}`);
  }

  const stateDir =
    env.STATE_DIR ??
    path.join(process.env['XDG_STATE_HOME'] ?? path.join(os.homedir(), '.local', 'state'), 'web-terminal');

  const devMode = env.DEV_MODE === 'true';
  const allowedOrigins = new Set<string>();
  const configuredOrigins = splitList(env.ALLOWED_ORIGINS);
  if (configuredOrigins.length > 0) {
    for (const origin of configuredOrigins) {
      addOrigin(allowedOrigins, origin);
    }
  } else {
    addOrigin(allowedOrigins, `http://127.0.0.1:${env.PORT}`);
    addOrigin(allowedOrigins, `http://localhost:${env.PORT}`);
    addOrigin(allowedOrigins, `http://[::1]:${env.PORT}`);
    if (devMode) {
      addOrigin(allowedOrigins, `http://127.0.0.1:5173`);
      addOrigin(allowedOrigins, `http://localhost:5173`);
    }
  }

  const allowedHosts = new Set<string>();
  const configuredHosts = splitList(env.ALLOWED_HOSTS);
  if (configuredHosts.length > 0) {
    for (const host of configuredHosts) {
      allowedHosts.add(host);
    }
  } else {
    allowedHosts.add(`127.0.0.1:${env.PORT}`);
    allowedHosts.add(`localhost:${env.PORT}`);
    allowedHosts.add(`[::1]:${env.PORT}`);
    if (env.HOST !== '127.0.0.1' && env.HOST !== 'localhost' && env.HOST !== '::1' && env.HOST !== '0.0.0.0' && env.HOST !== '::') {
      allowedHosts.add(`${env.HOST}:${env.PORT}`);
    }
  }

  return {
    host: env.HOST,
    port: env.PORT,
    secret: env.TERMINAL_SECRET,
    stateDir,
    staticDir: env.STATIC_DIR ?? path.resolve(process.cwd(), 'dist'),
    shell,
    cwd,
    cookieSecure: env.COOKIE_SECURE === 'true',
    sessionTtlMs: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
    maxSessions: env.MAX_SESSIONS,
    maxWorkspaces: env.MAX_WORKSPACES,
    maxPanesPerWorkspace: env.MAX_PANES_PER_WORKSPACE,
    scrollback: env.SCROLLBACK,
    allowedOrigins,
    allowedHosts,
    devMode,
  };
}
