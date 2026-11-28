import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import UsersPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'ama_k',
  displayName: 'Ama Kamara',
  email: 'ama@example.com',
  phoneNumber: null,
  role: 'USER',
  status: 'ACTIVE',
  createdAt: new Date().toISOString(),
  lastLoginAt: null,
};

function renderPage() {
  render(
    <AuthProvider>
      <UsersPage />
    </AuthProvider>,
  );
}

describe('UsersPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('searches with the query and status, and links each user to their page', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/users': { items: [USER], nextCursor: null },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(await screen.findByLabelText('Search:'), { target: { value: ' ama ' } });
    fireEvent.change(screen.getByLabelText('Status:'), { target: { value: 'SUSPENDED' } });
    fireEvent.click(screen.getByText('Search'));

    const link = await screen.findByRole('link', { name: 'ama_k' });
    expect(link).toHaveAttribute('href', `/users/${USER.id}`);
    expect(screen.getByText('Ama Kamara')).toBeInTheDocument();
    const [url] = callsTo(fetchMock, '/admin/users')[0];
    expect(url).toContain('q=ama');
    expect(url).toContain('status=SUSPENDED');
  });

  it('asks for at least 2 characters before searching', async () => {
    const fetchMock = mockFetch({ '/admin/session/me': ADMIN_USER });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(await screen.findByLabelText('Search:'), { target: { value: 'a' } });
    fireEvent.click(screen.getByText('Search'));

    expect(await screen.findByText(/at least 2 characters/)).toBeInTheDocument();
    expect(callsTo(fetchMock, '/admin/users')).toHaveLength(0);
  });

  it('shows the server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url.includes('/admin/session/me')
            ? { ok: true, status: 200, json: async () => ADMIN_USER }
            : { ok: false, status: 403, json: async () => ({ message: 'Forbidden resource' }) },
        ),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByText('Search'));
    await waitFor(() => expect(screen.getByText('Forbidden resource')).toBeInTheDocument());
  });
});
