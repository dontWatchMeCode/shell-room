import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { z } from 'zod';
import type { AppConfig } from './config.js';
import { type AuthSession, clearedSessionCookie, parseCookies, SESSION_COOKIE_NAME, sessionCookie } from './auth.js';
import type { AuthService } from './auth.js';
import type { ControllerAuthority } from './controllerAuthority.js';
import { FAVICON_SVG } from './favicon.js';
import { HttpError } from './errors.js';
import { renderLoginPage } from './loginPage.js';
import type { TerminalService } from './service.js';
import { resolveStaticPath, serveStaticFile } from './static.js';
import { THEME_BOOT_SCRIPT } from '../shared/themes.js';
import {
  closePaneRequestSchema,
  createWorkspaceRequestSchema,
  errorResponseSchema,
  focusPaneRequestSchema,
  loginRequestSchema,
  loginResponseSchema,
  paneIdSchema,
  renameWorkspaceRequestSchema,
  sessionInfoSchema,
  setRatioRequestSchema,
  splitPaneRequestSchema,
  swapPanesRequestSchema,
  workspaceIdSchema,
} from '../shared/protocol.js';

const MAX_JSON_BYTES = 64 * 1024;

export interface HttpContext {
  config: AppConfig;
  auth: AuthService;
  limiter: {
    isBlocked(key: string): boolean;
    recordFailure(key: string): void;
    reset(key: string): void;
  };
  service: TerminalService;
  authority: ControllerAuthority;
}

export interface SessionContext {
  session: AuthSession;
  token: string;
}

function applySecurityHeaders(res: ServerResponse, config: AppConfig, csp: string): void {
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (config.cookieSecure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function buildConnectSources(config: AppConfig): string[] {
  const sources = new Set<string>(["'self'"]);
  for (const origin of config.allowedOrigins) {
    try {
      const url = new URL(origin);
      sources.add(`${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`);
    } catch {
      // Ignore malformed origins; configuration parsing already validates them.
    }
  }
  return [...sources];
}

const THEME_BOOT_SCRIPT_HASH = `'sha256-${createHash('sha256').update(THEME_BOOT_SCRIPT).digest('base64')}'`;

export function appContentSecurityPolicy(config: AppConfig): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${THEME_BOOT_SCRIPT_HASH}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${buildConnectSources(config).join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

function loginContentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function sendText(res: ServerResponse, status: number, value: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(value));
  res.setHeader('Cache-Control', 'no-store');
  res.end(value);
}

function redirect(res: ServerResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

export function hostAllowed(req: IncomingMessage, config: AppConfig): boolean {
  const host = req.headers.host;
  return typeof host === 'string' && config.allowedHosts.has(host);
}

export function originAllowed(req: IncomingMessage, config: AppConfig, required: boolean): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) {
    return !required;
  }
  return typeof origin === 'string' && config.allowedOrigins.has(origin);
}

function isMutating(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD';
}

export function getSession(req: IncomingMessage, auth: AuthService): SessionContext | null {
  const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE_NAME);
  const session = auth.get(token);
  if (session === null) {
    return null;
  }
  return { session, token: session.token };
}

function requireCsrf(req: IncomingMessage, context: HttpContext, session: AuthSession): void {
  const header = req.headers['x-csrf-token'];
  if (typeof header !== 'string' || !context.auth.verifyCsrf(session, header)) {
    throw new HttpError(403, 'Invalid CSRF token', 'csrf-failed');
  }
}

async function readJson<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || contentType.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Content-Type must be application/json', 'unsupported-media-type');
  }

  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const contentLength = Number(contentLengthHeader);
    if (!Number.isFinite(contentLength) || contentLength > MAX_JSON_BYTES) {
      throw new HttpError(413, 'Request body is too large', 'payload-too-large');
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<unknown>) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : chunk instanceof Uint8Array
        ? Buffer.from(chunk)
        : Buffer.from(String(chunk));
    total += buffer.length;
    if (total > MAX_JSON_BYTES) {
      throw new HttpError(413, 'Request body is too large', 'payload-too-large');
    }
    chunks.push(buffer);
  }

  if (total === 0) {
    throw new HttpError(400, 'Request body is required', 'invalid-body');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON body', 'invalid-json');
  }

  const parsed = schema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid request', 'invalid-request');
  }
  return parsed.data;
}

function decodePathId(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function workspaceIdFrom(value: string): string {
  const decoded = decodePathId(value);
  const parsed = workspaceIdSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
  }
  return parsed.data;
}

function paneIdFrom(value: string): string {
  const decoded = decodePathId(value);
  const parsed = paneIdSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new HttpError(404, 'Pane not found', 'pane-not-found');
  }
  return parsed.data;
}

async function serveIndex(req: IncomingMessage, res: ServerResponse, config: AppConfig): Promise<void> {
  const indexPath = resolveStaticPath(config.staticDir, '/index.html');
  if (indexPath === null) {
    sendText(res, 500, 'Invalid static directory');
    return;
  }
  const served = await serveStaticFile(req, res, indexPath, 'no-store');
  if (!served) {
    sendText(res, 503, 'UI is not built. Run "npm run build" and restart the server.');
  }
}

async function serveAppAsset(req: IncomingMessage, res: ServerResponse, pathname: string, config: AppConfig): Promise<void> {
  const filePath = resolveStaticPath(config.staticDir, pathname);
  if (filePath === null) {
    sendText(res, 404, 'Not found');
    return;
  }
  res.setHeader('Vary', 'Cookie');
  const served = await serveStaticFile(req, res, filePath, 'private, max-age=31536000, immutable');
  if (!served) {
    sendText(res, 404, 'Not found');
  }
}

function handleLoginPage(res: ServerResponse): void {
  const nonce = randomBytes(16).toString('base64');
  res.setHeader('Content-Security-Policy', loginContentSecurityPolicy(nonce));
  res.setHeader('Cache-Control', 'no-store');
  const page = renderLoginPage(nonce);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(page));
  res.end(page);
}

export function createHttpHandler(context: HttpContext) {
  const appCsp = appContentSecurityPolicy(context.config);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applySecurityHeaders(res, context.config, appCsp);

    try {
      if (context.service.isClosing()) {
        sendJson(res, 503, errorResponseSchema.parse({ error: 'Server is shutting down' }));
        return;
      }
      if (!hostAllowed(req, context.config)) {
        throw new HttpError(400, 'Invalid Host header', 'invalid-host');
      }

      const method = req.method ?? 'GET';
      const mutating = isMutating(method);
      if (!originAllowed(req, context.config, mutating)) {
        throw new HttpError(403, 'Invalid Origin header', 'invalid-origin');
      }

      const requestUrl = new URL(req.url ?? '/', 'http://localhost');
      const pathname = requestUrl.pathname;

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/session') {
        const current = getSession(req, context.auth);
        if (current === null) {
          sendJson(res, 200, sessionInfoSchema.parse({ authenticated: false }));
          return;
        }
        sendJson(
          res,
          200,
          sessionInfoSchema.parse({ authenticated: true, csrfToken: current.session.csrfToken }),
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/login') {
        const key = req.socket.remoteAddress ?? 'unknown';
        const body = await readJson(req, loginRequestSchema);
        if (context.limiter.isBlocked(key)) {
          res.setHeader('Retry-After', '600');
          throw new HttpError(429, 'Too many login attempts. Try again later.', 'login-rate-limited');
        }
        const session = context.auth.login(body.secret);
        if (session === null) {
          context.limiter.recordFailure(key);
          throw new HttpError(401, 'Invalid secret', 'invalid-secret');
        }
        context.limiter.reset(key);
        res.setHeader(
          'Set-Cookie',
          sessionCookie(session.token, Math.floor(context.config.sessionTtlMs / 1000), context.config.cookieSecure),
        );
        sendJson(
          res,
          200,
          loginResponseSchema.parse({ csrfToken: session.csrfToken, expiresAt: session.expiresAt }),
        );
        return;
      }

      if (method === 'GET' && pathname === '/login') {
        const current = getSession(req, context.auth);
        if (current !== null) {
          redirect(res, '/');
          return;
        }
        handleLoginPage(res);
        return;
      }

      if (method === 'GET' && pathname === '/favicon.svg') {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.end(FAVICON_SVG);
        return;
      }

      const current = getSession(req, context.auth);
      if (current === null) {
        if (pathname.startsWith('/api/')) {
          throw new HttpError(401, 'Authentication required', 'unauthenticated');
        }
        if (pathname.startsWith('/assets/')) {
          sendText(res, 401, 'Authentication required');
          return;
        }
        redirect(res, '/login');
        return;
      }

      if (mutating) {
        requireCsrf(req, context, current.session);
      }

      if (method === 'POST' && pathname === '/api/logout') {
        context.auth.logout(current.token);
        res.setHeader('Set-Cookie', clearedSessionCookie(context.config.cookieSecure));
        sendJson(res, 200, { ok: true });
        return;
      }

      if (mutating && pathname.startsWith('/api/')) {
        const controllerToken = req.headers['x-controller-token'];
        if (typeof controllerToken !== 'string' || !context.authority.validate(controllerToken, current.token)) {
          throw new HttpError(403, 'This tab is not the controlling connection', 'not-controller');
        }
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, context.service.response());
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces') {
        const body = await readJson(req, createWorkspaceRequestSchema);
        sendJson(res, 200, await context.service.createWorkspace(body.name));
        return;
      }

      const workspaceMatch = /^\/api\/workspaces\/([^/]+)$/.exec(pathname);
      if (workspaceMatch !== null) {
        const rawId = workspaceMatch[1];
        if (rawId === undefined) {
          throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
        }
        const workspaceId = workspaceIdFrom(rawId);

        if (method === 'PATCH') {
          const body = await readJson(req, renameWorkspaceRequestSchema);
          sendJson(res, 200, await context.service.renameWorkspace(workspaceId, body.name));
          return;
        }
        if (method === 'DELETE') {
          sendJson(res, 200, await context.service.deleteWorkspace(workspaceId));
          return;
        }
        throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
      }

      const activateMatch = /^\/api\/workspaces\/([^/]+)\/activate$/.exec(pathname);
      if (activateMatch !== null) {
        const rawId = activateMatch[1];
        if (rawId === undefined) {
          throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
        }
        if (method !== 'POST') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        sendJson(res, 200, await context.service.activateWorkspace(workspaceIdFrom(rawId)));
        return;
      }

      const splitMatch = /^\/api\/workspaces\/([^/]+)\/split$/.exec(pathname);
      if (splitMatch !== null) {
        const rawId = splitMatch[1];
        if (rawId === undefined) {
          throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
        }
        if (method !== 'POST') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        const body = await readJson(req, splitPaneRequestSchema);
        sendJson(
          res,
          200,
          await context.service.splitPane(workspaceIdFrom(rawId), body.paneId, body.axis),
        );
        return;
      }

      const swapMatch = /^\/api\/workspaces\/([^/]+)\/swap$/.exec(pathname);
      const swapWorkspaceId = swapMatch?.[1];
      if (swapWorkspaceId !== undefined) {
        if (method !== 'POST') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        const body = await readJson(req, swapPanesRequestSchema);
        sendJson(
          res,
          200,
          await context.service.swapPanes(workspaceIdFrom(swapWorkspaceId), body.sourcePaneId, body.targetPaneId),
        );
        return;
      }

      const paneMatch = /^\/api\/workspaces\/([^/]+)\/panes\/([^/]+)\/(close|restart)$/.exec(pathname);
      if (paneMatch !== null) {
        const rawWorkspaceId = paneMatch[1];
        const rawPaneId = paneMatch[2];
        const action = paneMatch[3];
        if (rawWorkspaceId === undefined || rawPaneId === undefined || action === undefined) {
          throw new HttpError(404, 'Pane not found', 'pane-not-found');
        }
        if (method !== 'POST') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        const workspaceId = workspaceIdFrom(rawWorkspaceId);
        const paneId = paneIdFrom(rawPaneId);
        if (action === 'close') {
          const body = await readJson(req, closePaneRequestSchema);
          sendJson(
            res,
            200,
            await context.service.closePane(workspaceId, paneId, body),
          );
          return;
        }
        sendJson(res, 200, context.service.restartPane(workspaceId, paneId));
        return;
      }

      const focusMatch = /^\/api\/workspaces\/([^/]+)\/focus$/.exec(pathname);
      if (focusMatch !== null) {
        const rawId = focusMatch[1];
        if (rawId === undefined) {
          throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
        }
        if (method !== 'POST') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        const body = await readJson(req, focusPaneRequestSchema);
        sendJson(res, 200, await context.service.focusPane(workspaceIdFrom(rawId), body.paneId));
        return;
      }

      const ratioMatch = /^\/api\/workspaces\/([^/]+)\/ratio$/.exec(pathname);
      if (ratioMatch !== null) {
        const rawId = ratioMatch[1];
        if (rawId === undefined) {
          throw new HttpError(404, 'Workspace not found', 'workspace-not-found');
        }
        if (method !== 'PUT') {
          throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
        }
        const body = await readJson(req, setRatioRequestSchema);
        sendJson(
          res,
          200,
          await context.service.setRatio(workspaceIdFrom(rawId), body.splitId, body.ratio),
        );
        return;
      }

      if (pathname.startsWith('/api/')) {
        throw new HttpError(404, 'Not found', 'not-found');
      }

      if (method !== 'GET' && method !== 'HEAD') {
        throw new HttpError(405, 'Method not allowed', 'method-not-allowed');
      }

      if (pathname === '/') {
        await serveIndex(req, res, context.config);
        return;
      }

      if (pathname.startsWith('/assets/')) {
        await serveAppAsset(req, res, pathname, context.config);
        return;
      }

      if (path.extname(pathname) === '') {
        await serveIndex(req, res, context.config);
        return;
      }

      sendText(res, 404, 'Not found');
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }

      if (error instanceof HttpError) {
        const body = errorResponseSchema.parse({ error: error.message });
        sendJson(res, error.status, body);
        return;
      }

      console.error('Unhandled HTTP error:', error);
      sendJson(res, 500, errorResponseSchema.parse({ error: 'Internal server error' }));
    }
  };
}
