import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import ReportDetailPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useParams: () => ({ id: 'report-1' }),
}));

const REASON = 'Reviewed the match; no evidence of cheating';

const OPEN = {
  id: 'report-1',
  reason: 'CHEATING',
  description: 'Moves were\nimpossibly fast.',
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
  reportsAgainstPlayer: { open: 2, total: 3 },
};

const DISMISSED = {
  ...OPEN,
  status: 'DISMISSED',
  decisionReason: REASON,
  decidedByAdminId: 'admin-1',
  decidedByUsername: 'theadmin',
  decidedAt: new Date().toISOString(),
  reportsAgainstPlayer: { open: 1, total: 3 },
};

function renderPage() {
  render(
    <AuthProvider>
      <ReportDetailPage />
    </AuthProvider>,
  );
}

describe('ReportDetailPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = 'admin_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/';
  });

  it('shows the reporter, reported player, match, description, date and counts', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({ '/admin/session/me': ADMIN_USER, '/admin/reports/report-1': OPEN }),
    );
    renderPage();

    expect(await screen.findByText('Cheating')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Bad Actor (@cheater9)' })).toHaveAttribute(
      'href',
      '/users/user-x',
    );
    expect(screen.getByRole('link', { name: '@reporter1' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'checkers — COMPLETED' })).toHaveAttribute(
      'href',
      '/matches/match-1',
    );
    expect(screen.getByText(/impossibly fast/)).toBeInTheDocument();
    expect(screen.getByText('2 open, 3 in total')).toBeInTheDocument();
    for (const label of ['Mark reviewed', 'Dismiss', 'Mark actioned']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('will not decide without a reason of at least 10 characters', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/reports/report-1': OPEN,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: 'too short' } });
    fireEvent.click(screen.getByText('Dismiss'));

    expect(await screen.findByText('Reason must be at least 10 characters.')).toBeInTheDocument();
    expect(callsTo(fetchMock, '/decision')).toHaveLength(0);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('decides after confirmation, sending decision and reason with the CSRF header', async () => {
    document.cookie = 'admin_csrf_token=csrf-abc; path=/';
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/reports/report-1/decision': DISMISSED,
      '/admin/reports/report-1': OPEN,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: `  ${REASON} ` } });
    fireEvent.click(screen.getByText('Dismiss'));

    // The decision table's cell, not the textarea (whose text mirrors what
    // was typed until the decided view replaces it).
    expect(await screen.findByText(REASON, { selector: 'td' })).toBeInTheDocument();
    expect(screen.queryByText('Dismiss')).not.toBeInTheDocument();
    expect(screen.getByText('theadmin')).toBeInTheDocument();
    const [, init] = callsTo(fetchMock, '/decision')[0];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ decision: 'DISMISSED', reason: REASON });
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-abc');
  });

  it('sends nothing when the confirmation is declined', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/reports/report-1': OPEN,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: REASON } });
    fireEvent.click(screen.getByText('Mark actioned'));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(callsTo(fetchMock, '/decision')).toHaveLength(0);
  });

  it('a decided report shows the decision and offers no actions', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({ '/admin/session/me': ADMIN_USER, '/admin/reports/report-1': DISMISSED }),
    );
    renderPage();

    expect(await screen.findByText(REASON)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Reason/)).not.toBeInTheDocument();
    expect(screen.queryByText('Mark reviewed')).not.toBeInTheDocument();
  });
});
