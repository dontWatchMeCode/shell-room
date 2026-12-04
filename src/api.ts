import type { z } from 'zod';
import type { ClosePaneRequest, StateResponse } from '../shared/protocol.js';
import {
  errorResponseSchema,
  loginResponseSchema,
  okResponseSchema,
  sessionInfoSchema,
  stateResponseSchema,
} from '../shared/protocol.js';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = 'Authentication required') {
    super(message, 401);
    this.name = 'UnauthorizedError';
  }
}

async function responseError(response: Response): Promise<ApiError> {
  let message = `Request failed (${String(response.status)})`;
  try {
    const json: unknown = await response.json();
    const parsed = errorResponseSchema.safeParse(json);
    if (parsed.success) {
      message = parsed.data.error;
    }
  } catch {
    // Keep the status-based message.
  }
  return new ApiError(message, response.status);
}

export class ApiClient {
  private csrfToken: string | null = null;
  private controllerToken: string | null = null;

  setControllerToken(token: string | null): void {
    this.controllerToken = token;
  }

  async session(): Promise<void> {
    const info = await this.request(sessionInfoSchema, '/api/session');
    this.csrfToken = info.authenticated ? info.csrfToken : null;
  }

  isAuthenticated(): boolean {
    return this.csrfToken !== null;
  }

  async login(secret: string): Promise<void> {
    const response = await fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw await responseError(response);
    }
    const parsed = loginResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new ApiError('Invalid login response', 500);
    }
    this.csrfToken = parsed.data.csrfToken;
  }

  async logout(): Promise<void> {
    await this.request(okResponseSchema, '/api/logout', { method: 'POST' });
    this.csrfToken = null;
  }

  async getState(): Promise<StateResponse> {
    return this.request(stateResponseSchema, '/api/state');
  }

  async createWorkspace(name?: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, '/api/workspaces', {
      method: 'POST',
      body: name === undefined ? {} : { name },
    });
  }

  async renameWorkspace(workspaceId: string, name: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body: { name },
    });
  }

  async deleteWorkspace(workspaceId: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}`, {
      method: 'DELETE',
    });
  }

  async activateWorkspace(workspaceId: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/activate`, {
      method: 'POST',
    });
  }

  async splitPane(workspaceId: string, paneId: string, axis: 'row' | 'column'): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/split`, {
      method: 'POST',
      body: { paneId, axis },
    });
  }

  async closePane(workspaceId: string, paneId: string, options: ClosePaneRequest = {}): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/panes/${paneId}/close`, {
      method: 'POST',
      body: options,
    });
  }

  async swapPanes(workspaceId: string, sourcePaneId: string, targetPaneId: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/swap`, {
      method: 'POST',
      body: { sourcePaneId, targetPaneId },
    });
  }

  async restartPane(workspaceId: string, paneId: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/panes/${paneId}/restart`, {
      method: 'POST',
    });
  }

  async focusPane(workspaceId: string, paneId: string): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/focus`, {
      method: 'POST',
      body: { paneId },
    });
  }

  async setSplitRatio(workspaceId: string, splitId: string, ratio: number): Promise<StateResponse> {
    return this.request(stateResponseSchema, `/api/workspaces/${workspaceId}/ratio`, {
      method: 'PUT',
      body: { splitId, ratio },
    });
  }

  private async request<T>(
    schema: z.ZodType<T>,
    path: string,
    options: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const method = options.method ?? 'GET';
    const headers = new Headers();
    if (method !== 'GET' && method !== 'HEAD') {
      if (this.csrfToken === null) {
        throw new UnauthorizedError();
      }
      headers.set('x-csrf-token', this.csrfToken);
      if (this.controllerToken !== null) {
        headers.set('x-controller-token', this.controllerToken);
      }
    }
    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(options.body);
    }

    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(30_000),
    });

    if (response.status === 401) {
      throw new UnauthorizedError(await responseError(response).then((error) => error.message));
    }
    if (!response.ok) {
      throw await responseError(response);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new ApiError('Invalid server response', response.status);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError('Invalid server response', response.status);
    }
    return parsed.data;
  }
}
