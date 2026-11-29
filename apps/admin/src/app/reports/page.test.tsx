import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import ReportsPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const REPORT = {
  id: 'report-1',
  reason: 'CHEATING',
  description: 'Moves were impossibly fast.',
  status: 'OPEN',
  createdAt: new Date('2026-11-29T10:00:00Z').toISOString(),
  reporter: { id: 'user-r', username: 'reporter1', displayName: null, status: 'ACTIVE' },
  reportedUser: { id: 'user-x', username: 'cheater9', displayName: 'Bad Actor', status: 'ACTIVE' },
  match: { id: 'match-1', gameId: 'checkers', status: 'COMPLETED', createdAt: '' },
  matchId: 'match-1',
  decisionReason: null,
  decidedByAdminId: null,
  decidedByUsername: null,
  decidedAt: null,
};

function renderPage() {
  render(
    <AuthProvider>
      <ReportsPage />
    </AuthProvider>,
  );
}

describe('ReportsPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists open reports with reported player, reason, reporter and match', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/reports': { items: [REPORT], nextCursor: null },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByText('Bad Actor (@cheater9)')).toBeInTheDocument();
    expect(screen.getByText('Cheating')).toBeInTheDocument();
    expect(screen.getByText('@reporter1')).toBeInTheDocument();
    expect(screen.getByText('checkers')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View →' })).toHaveAttribute(
      'href',
      '/reports/report-1',
    );
    // The queue opens on OPEN reports.
    expect(callsTo(fetchMock, '/admin/reports')[0][0]).toContain('status=OPEN');
  });

  it('refetches when the status filter changes, and ALL sends no status', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/reports': { items: [], nextCursor: null },
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByText('No reports in this status.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status:'), { target: { value: 'ALL' } });
    await waitFor(() => expect(callsTo(fetchMock, '/admin/reports')).toHaveLength(2));
    expect(callsTo(fetchMock, '/admin/reports')[1][0]).not.toContain('status=');
  });

  it('shows the API error', async () => {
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
    expect(await screen.findByText('Forbidden resource')).toBeInTheDocument();
  });
});
