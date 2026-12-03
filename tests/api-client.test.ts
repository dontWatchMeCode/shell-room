import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../src/api.js';

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ApiClient authentication refresh', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the CSRF token returned by the latest session check for later mutations', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ authenticated: true, csrfToken: 'new-csrf-token-0001' }))
      .mockResolvedValueOnce(jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);

    const api = new ApiClient();
    api.setControllerToken('controller-token-0001');
    await api.session();
    await expect(api.createWorkspace()).rejects.toThrow('Invalid server response');

    const mutationCall = fetchMock.mock.calls[1];
    if (mutationCall === undefined) {
      throw new Error('mutation request missing');
    }
    const headers = new Headers(mutationCall[1]?.headers);
    expect(headers.get('x-csrf-token')).toBe('new-csrf-token-0001');
    expect(headers.get('x-controller-token')).toBe('controller-token-0001');
  });
});
