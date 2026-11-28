import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import AuditLogPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const ENTRY = {
  id: 'log-1',
  action: 'USER_SUSPENDED',
  adminId: 'admin-1',
  adminUsername: 'theadmin',
  targetType: 'USER',
  targetId: 'user-9',
  detail: 'Repeated abuse reported in ticket 512',
  ipAddress: '10.0.0.1',
  createdAt: new Date().toISOString(),
};

function renderPage() {
  render(
    <AuthProvider>
      <AuditLogPage />
    </AuthProvider>,
  );
}

describe('AuditLogPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the chosen filters and lists the entries', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/audit-logs': { items: [ENTRY], nextCursor: null },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(await screen.findByLabelText('Action:'), {
      target: { value: 'USER_SUSPENDED' },
    });
    fireEvent.change(screen.getByLabelText('Target:'), { target: { value: 'USER' } });
    fireEvent.change(screen.getByLabelText('Target id:'), { target: { value: ' user-9 ' } });
    fireEvent.change(screen.getByLabelText('From:'), { target: { value: '2026-11-01T00:00' } });
    fireEvent.click(screen.getByText('Show'));

    expect(await screen.findByText('Repeated abuse reported in ticket 512')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'User user-9' })).toHaveAttribute(
      'href',
      '/users/user-9',
    );
    const [url] = callsTo(fetchMock, '/admin/audit-logs')[0];
    expect(url).toContain('action=USER_SUSPENDED');
    expect(url).toContain('targetType=USER');
    expect(url).toContain('targetId=user-9');
    expect(url).toMatch(/from=2026-1[01]-/);
    expect(url).not.toContain('adminId=');
  });

  it('loads further pages by cursor', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      'cursor=log-1': {
        items: [{ ...ENTRY, id: 'log-2', detail: 'Second page entry' }],
        nextCursor: null,
      },
      '/admin/audit-logs': { items: [ENTRY], nextCursor: 'log-1' },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('Show'));
    fireEvent.click(await screen.findByText('Load more'));
    expect(await screen.findByText('Second page entry')).toBeInTheDocument();
    expect(screen.getByText('Repeated abuse reported in ticket 512')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Load more')).not.toBeInTheDocument());
  });

  it('shows a filter the server rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url.includes('/admin/session/me')
            ? { ok: true, status: 200, json: async () => ADMIN_USER }
            : {
                ok: false,
                status: 400,
                json: async () => ({ message: ['adminId must be a UUID'] }),
              },
        ),
      ),
    );
    renderPage();
    fireEvent.change(await screen.findByLabelText('Admin id:'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByText('Show'));
    expect(await screen.findByText('adminId must be a UUID')).toBeInTheDocument();
  });
});
