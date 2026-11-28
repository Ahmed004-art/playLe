'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, listAdminGames, setGameEnabled } from '@/lib/api-client';
import { MIN_REASON_LENGTH, type AdminGame } from '@/lib/moderation-types';

function GamesContent() {
  const [games, setGames] = useState<AdminGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGames(await listAdminGames());
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Failed to load games');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!cancelled) await load();
    }
    run();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function toggle(game: AdminGame) {
    const enabling = !game.enabled;
    const reason = window.prompt(
      `Reason to ${enabling ? 'enable' : 'disable'} ${game.displayName} (at least ${MIN_REASON_LENGTH} characters, recorded in the audit log):`,
    );
    if (reason === null) return;
    if (reason.trim().length < MIN_REASON_LENGTH) {
      window.alert(`Reason must be at least ${MIN_REASON_LENGTH} characters.`);
      return;
    }
    setBusyId(game.id);
    try {
      await setGameEnabled(game.id, enabling, reason.trim());
      await load();
    } catch (e) {
      window.alert(e instanceof ApiRequestError ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.2 — Games</span>
        <Link href="/">Back to dashboard</Link>
      </div>

      <div className="wideCard">
        <h1>Game availability</h1>
        <p className="statusLine">
          A disabled game is hidden from the catalog and cannot start new matches (matchmaking and
          challenges). Matches already in play finish normally. Real-money play stays behind its own
          separate settings.
        </p>

        {loading && <p className="statusLine">Loading…</p>}
        {error && <p className="statusDown">{error}</p>}

        {!loading && !error && (
          <table className="table">
            <thead>
              <tr>
                <th>Game</th>
                <th>Players</th>
                <th>Status</th>
                <th>Open matches</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {games.map((g) => (
                <tr key={g.id}>
                  <td title={g.id}>{g.displayName}</td>
                  <td>
                    {g.minPlayers === g.maxPlayers
                      ? g.minPlayers
                      : `${g.minPlayers}–${g.maxPlayers}`}
                  </td>
                  <td>{g.enabled ? 'Enabled' : 'Disabled'}</td>
                  <td>{g.openMatches}</td>
                  <td>
                    {!g.implemented && !g.enabled ? (
                      <span className="statusLine">Not implemented on this server</span>
                    ) : (
                      <button
                        className="actionButton"
                        disabled={busyId === g.id}
                        onClick={() => toggle(g)}
                      >
                        {g.enabled ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function GamesPage() {
  return (
    <AuthGuard>
      <GamesContent />
    </AuthGuard>
  );
}
