import { randomBytes } from 'node:crypto';
import { constantTimeEqual } from './secureCompare.js';

export const SESSION_COOKIE_NAME = 'wt_session';

export interface AuthSession {
  token: string;
  csrfToken: string;
  expiresAt: number;
}

interface StoredSession {
  csrfToken: string;
  expiresAt: number;
}

function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (header === undefined) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (name.length === 0) {
      continue;
    }
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      cookies.set(name, rawValue);
    }
  }
  return cookies;
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearedSessionCookie(secure: boolean): string {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export class AuthService {
  private readonly secret: string;
  private readonly ttlMs: number;
  private readonly sessions = new Map<string, StoredSession>();
  private readonly revokeListeners = new Set<(token: string) => void>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(secret: string, ttlMs: number) {
    this.secret = secret;
    this.ttlMs = ttlMs;
    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, 10 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  login(secret: string): AuthSession | null {
    if (!constantTimeEqual(secret, this.secret)) {
      return null;
    }

    // Single-operator policy: a successful login replaces the browser session and
    // invalidates every older session/capability.
    for (const existingToken of [...this.sessions.keys()]) {
      this.revoke(existingToken);
    }

    const token = randomToken(32);
    const csrfToken = randomToken(24);
    const expiresAt = Date.now() + this.ttlMs;
    this.sessions.set(token, { csrfToken, expiresAt });
    return { token, csrfToken, expiresAt };
  }

  get(token: string | undefined): AuthSession | null {
    if (token === undefined) {
      return null;
    }
    const stored = this.sessions.get(token);
    if (stored === undefined) {
      return null;
    }
    if (stored.expiresAt <= Date.now()) {
      this.revoke(token);
      return null;
    }
    return { token, csrfToken: stored.csrfToken, expiresAt: stored.expiresAt };
  }

  verifyCsrf(session: AuthSession, token: string | undefined): boolean {
    return token !== undefined && constantTimeEqual(token, session.csrfToken);
  }

  logout(token: string | undefined): void {
    if (token !== undefined) {
      this.revoke(token);
    }
  }

  subscribeRevoked(listener: (token: string) => void): () => void {
    this.revokeListeners.add(listener);
    return () => {
      this.revokeListeners.delete(listener);
    };
  }

  cleanup(): void {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.revoke(token);
      }
    }
  }

  dispose(): void {
    clearInterval(this.cleanupTimer);
    this.sessions.clear();
    this.revokeListeners.clear();
  }

  private revoke(token: string): void {
    if (!this.sessions.delete(token)) {
      return;
    }
    for (const listener of this.revokeListeners) {
      listener(token);
    }
  }
}

interface LoginAttempt {
  count: number;
  resetAt: number;
}

export class LoginLimiter {
  private readonly attempts = new Map<string, LoginAttempt>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit = 10, windowMs = 10 * 60 * 1000, private readonly maxKeys = 4096) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  isBlocked(key: string): boolean {
    const now = performance.now();
    for (const [address, entry] of this.attempts) {
      if (entry.resetAt > now) {
        break;
      }
      this.attempts.delete(address);
    }
    const attempt = this.attempts.get(key);
    if (attempt === undefined) {
      return this.attempts.size >= this.maxKeys;
    }
    if (attempt.resetAt <= now) {
      this.attempts.delete(key);
      return false;
    }
    return attempt.count >= this.limit;
  }

  recordFailure(key: string): void {
    const now = performance.now();
    const attempt = this.attempts.get(key);
    if (attempt === undefined || attempt.resetAt <= now) {
      if (attempt === undefined && this.attempts.size >= this.maxKeys) {
        return;
      }
      this.attempts.delete(key);
      this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    attempt.count += 1;
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}
