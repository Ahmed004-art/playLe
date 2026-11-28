import { vi } from 'vitest';

/** Shared fixtures for the Phase 14.2 admin page tests. */
export const ADMIN_USER = {
  id: 'admin-1',
  email: 'admin@example.com',
  phoneNumber: null,
  username: 'theadmin',
  displayName: null,
  avatarUrl: null,
  role: 'ADMIN' as const,
  status: 'ACTIVE' as const,
  createdAt: new Date().toISOString(),
};

type Route = unknown | ((url: string, init?: RequestInit) => unknown);

/**
 * A `fetch` stub answering by URL substring - the first route whose key is
 * contained in the URL wins, so list more specific paths first.
 */
export function mockFetch(routes: Record<string, Route>) {
  return vi.fn((url: string, init?: RequestInit) => {
    for (const [path, body] of Object.entries(routes)) {
      if (url.includes(path)) {
        const value = typeof body === 'function' ? body(url, init) : body;
        return Promise.resolve({ ok: true, status: 200, json: async () => value });
      }
    }
    return Promise.resolve({
      ok: false,
      status: 404,
      json: async () => ({ message: 'not found' }),
    });
  });
}

export const callsTo = (fetchMock: ReturnType<typeof mockFetch>, fragment: string) =>
  fetchMock.mock.calls.filter((call) => call[0].includes(fragment));
