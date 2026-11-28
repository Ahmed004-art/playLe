import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/lib/auth-context';
import { ADMIN_USER, callsTo, mockFetch } from '@/test/moderation-fixtures';
import GamesPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

const GAMES = [
  {
    id: 'tic_tac_toe',
    displayName: 'Tic-Tac-Toe',
    enabled: true,
    minPlayers: 2,
    maxPlayers: 2,
    implemented: true,
    openMatches: 3,
  },
  {
    id: 'ludo',
    displayName: 'Ludo',
    enabled: false,
    minPlayers: 2,
    maxPlayers: 4,
    implemented: true,
    openMatches: 0,
  },
  {
    id: 'stickman',
    displayName: 'Stickman',
    enabled: false,
    minPlayers: 2,
    maxPlayers: 2,
    implemented: false,
    openMatches: 0,
  },
];

function renderPage() {
  render(
    <AuthProvider>
      <GamesPage />
    </AuthProvider>,
  );
}

describe('GamesPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists every game with status, players and open matches', async () => {
    vi.stubGlobal('fetch', mockFetch({ '/admin/session/me': ADMIN_USER, '/admin/games': GAMES }));
    renderPage();

    expect(await screen.findByText('Tic-Tac-Toe')).toBeInTheDocument();
    expect(screen.getByText('2–4')).toBeInTheDocument();
    expect(screen.getByText('Disable')).toBeInTheDocument();
    expect(screen.getByText('Enable')).toBeInTheDocument();
    // A game the server does not implement cannot be enabled.
    expect(screen.getByText('Not implemented on this server')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Enable|Disable/ })).toHaveLength(2);
  });

  it('disables a game with the reason given, then reloads', async () => {
    const fetchMock = mockFetch({
      '/admin/session/me': ADMIN_USER,
      '/admin/games/tic_tac_toe/disable': { ...GAMES[0], enabled: false },
      '/admin/games': GAMES,
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'prompt',
      vi.fn(() => 'Maintenance window for a rules fix'),
    );
    renderPage();

    fireEvent.click(await screen.findByText('Disable'));
    await waitFor(() => expect(callsTo(fetchMock, '/disable')).toHaveLength(1));
    const [, init] = callsTo(fetchMock, '/disable')[0];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      reason: 'Maintenance window for a rules fix',
    });
    await waitFor(() => expect(callsTo(fetchMock, '/admin/games').length).toBeGreaterThan(2));
  });

  it('does nothing without a long-enough reason, or when cancelled', async () => {
    const fetchMock = mockFetch({ '/admin/session/me': ADMIN_USER, '/admin/games': GAMES });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal(
      'prompt',
      vi.fn(() => 'short'),
    );
    renderPage();

    fireEvent.click(await screen.findByText('Enable'));
    expect(window.alert).toHaveBeenCalledWith('Reason must be at least 10 characters.');

    vi.stubGlobal(
      'prompt',
      vi.fn(() => null),
    );
    fireEvent.click(screen.getByText('Enable'));
    expect(callsTo(fetchMock, '/enable')).toHaveLength(0);
  });
});
