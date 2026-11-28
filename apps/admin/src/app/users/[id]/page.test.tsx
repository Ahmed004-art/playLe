import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import UserDetailPage from './page';

const USER_ID = '11111111-1111-4111-8111-111111111111';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useParams: () => ({ id: '11111111-1111-4111-8111-111111111111' }),
}));

const DETAIL = {
  id: USER_ID,
  username: 'ama_k',
  displayName: 'Ama Kamara',
  email: 'ama@example.com',
  phoneNumber: null,
  role: 'USER',
  status: 'ACTIVE',
  createdAt: new Date().toISOString(),
  lastLoginAt: null,
  avatarKey: null,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
  wallet: { currency: 'SLE', availableBalanceMinor: '25000', heldBalanceMinor: '1000' },
  matchesPlayed: 3,
  openMatches: [{ id: 'match-9', gameId: 'tic_tac_toe', status: 'ACTIVE' }],
  canSuspend: true,
  protectedReason: null,
  suspension: null,
  moderationHistory: [],
};

const REASON = 'Repeated abuse reported in ticket 512';

function renderPage() {
  render(
    <AuthProvider>
      <UserDetailPage />
    </AuthProvider>,
  );
}

describe('UserDetailPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = 'admin_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/';
  });

  it('shows the user, read-only balances and open matches', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({ '/admin/session/me': ADMIN_USER, [`/admin/users/${USER_ID}`]: DETAIL }),
    );
    renderPage();

    expect(await screen.findByText('Ama Kamara')).toBeInTheDocument();
    expect(screen.getByText(/Le 250.00 available, Le 10.00 held/)).toBeInTheDocument();
    expect(screen.getByText(/suspension does not end these/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'tic_tac_toe' })).toHaveAttribute(
      'href',
      '/matches/match-9',
    );
    expect(screen.getByText('Suspend user')).toBeInTheDocument();
    expect(screen.queryByText('Reinstate user')).not.toBeInTheDocument();
  });

  it('will not suspend without a reason of at least 10 characters', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      [`/admin/users/${USER_ID}`]: DETAIL,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: 'too short' } });
    fireEvent.click(screen.getByText('Suspend user'));

    expect(await screen.findByText('Reason must be at least 10 characters.')).toBeInTheDocument();
    expect(callsTo(fetchMock, '/suspend')).toHaveLength(0);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('suspends after confirmation, sending the reason with the CSRF header', async () => {
    document.cookie = 'admin_csrf_token=csrf-abc; path=/';
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      [`/admin/users/${USER_ID}/suspend`]: {
        ...DETAIL,
        status: 'SUSPENDED',
        canSuspend: false,
        suspension: { at: new Date().toISOString(), byAdminId: 'admin-1', reason: REASON },
      },
      [`/admin/users/${USER_ID}`]: DETAIL,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: `  ${REASON} ` } });
    fireEvent.click(screen.getByText('Suspend user'));

    expect(await screen.findByText('Reinstate user')).toBeInTheDocument();
    const [, init] = callsTo(fetchMock, '/suspend')[0];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ reason: REASON });
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-abc');
  });

  it('sends nothing when the confirmation is declined', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      [`/admin/users/${USER_ID}`]: DETAIL,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: REASON } });
    fireEvent.click(screen.getByText('Suspend user'));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(callsTo(fetchMock, '/suspend')).toHaveLength(0);
  });

  it('offers no suspension for a protected account, and says why', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({
        '/admin/session/me': ADMIN_USER,
        [`/admin/users/${USER_ID}`]: {
          ...DETAIL,
          role: 'ADMIN',
          canSuspend: false,
          protectedReason: 'Admin accounts cannot be suspended here',
        },
      }),
    );
    renderPage();
    expect(await screen.findByText('Admin accounts cannot be suspended here.')).toBeInTheDocument();
    expect(screen.queryByText('Suspend user')).not.toBeInTheDocument();
  });

  it('reinstates a suspended user and shows the history', async () => {
    const suspended = {
      ...DETAIL,
      status: 'SUSPENDED',
      canSuspend: false,
      suspension: { at: new Date().toISOString(), byAdminId: 'admin-1', reason: REASON },
      moderationHistory: [
        {
          id: 'log-1',
          action: 'USER_SUSPENDED',
          adminId: 'admin-1',
          adminUsername: 'theadmin',
          targetType: 'USER',
          targetId: USER_ID,
          detail: REASON,
          ipAddress: null,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      [`/admin/users/${USER_ID}/reinstate`]: { ...DETAIL, moderationHistory: [] },
      [`/admin/users/${USER_ID}`]: suspended,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    expect(await screen.findByText(/^Suspended .*Repeated abuse/)).toBeInTheDocument();
    expect(screen.getByText('USER_SUSPENDED')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reason/), {
      target: { value: 'Appeal upheld after review' },
    });
    fireEvent.click(screen.getByText('Reinstate user'));
    expect(await screen.findByText('Suspend user')).toBeInTheDocument();
    expect(callsTo(fetchMock, '/reinstate')).toHaveLength(1);
  });

  it('shows a refusal from the server', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/admin/session/me')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ADMIN_USER });
      }
      if (url.includes('/suspend') && init?.method === 'POST') {
        return Promise.resolve({
          ok: false,
          status: 409,
          json: async () => ({ message: 'This user is already suspended' }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => DETAIL });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: REASON } });
    fireEvent.click(screen.getByText('Suspend user'));
    expect(await screen.findByText('This user is already suspended')).toBeInTheDocument();
  });
});
