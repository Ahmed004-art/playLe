'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, fetchUserDetail, reinstateUser, suspendUser } from '@/lib/api-client';
import { formatMinorAmount } from '@/lib/money-format';
import { MIN_REASON_LENGTH, type AdminUserDetail } from '@/lib/moderation-types';

function UserDetailContent() {
  const params = useParams<{ id: string }>();
  const userId = params.id;
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setUser(await fetchUserDetail(userId));
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Failed to load user');
    }
  }, [userId]);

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

  async function act(kind: 'suspend' | 'reinstate') {
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON_LENGTH) {
      setActionError(`Reason must be at least ${MIN_REASON_LENGTH} characters.`);
      return;
    }
    const verb = kind === 'suspend' ? 'Suspend' : 'Reinstate';
    if (!window.confirm(`${verb} ${user?.username}? This is recorded in the audit log.`)) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const updated =
        kind === 'suspend'
          ? await suspendUser(userId, trimmed)
          : await reinstateUser(userId, trimmed);
      setUser(updated);
      setReason('');
    } catch (e) {
      setActionError(e instanceof ApiRequestError ? e.message : `${verb} failed`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.2 — User</span>
        <Link href="/users">Back to users</Link>
      </div>

      {error && <p className="statusDown">{error}</p>}
      {!user && !error && <p className="statusLine">Loading…</p>}

      {user && (
        <>
          <div className="wideCard">
            <h1>{user.displayName ?? user.username}</h1>
            <p className="statusLine">
              @{user.username} · {user.role} · <strong>{user.status}</strong>
            </p>
            <table className="table">
              <tbody>
                <tr>
                  <th>User id</th>
                  <td>{user.id}</td>
                </tr>
                <tr>
                  <th>Email</th>
                  <td>
                    {user.email} {user.emailVerifiedAt ? '(verified)' : '(not verified)'}
                  </td>
                </tr>
                <tr>
                  <th>Phone</th>
                  <td>{user.phoneNumber ?? '—'}</td>
                </tr>
                <tr>
                  <th>Joined / last login</th>
                  <td>
                    {new Date(user.createdAt).toLocaleString()} /{' '}
                    {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : '—'}
                  </td>
                </tr>
                <tr>
                  <th>Wallet (read-only)</th>
                  <td>
                    {user.wallet
                      ? `${formatMinorAmount(user.wallet.availableBalanceMinor, user.wallet.currency)} available, ${formatMinorAmount(user.wallet.heldBalanceMinor, user.wallet.currency)} held`
                      : 'No wallet'}
                  </td>
                </tr>
                <tr>
                  <th>Matches played</th>
                  <td>{user.matchesPlayed}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="wideCard">
            <h2>Moderation</h2>
            {user.suspension && (
              <p className="statusDown">
                Suspended {new Date(user.suspension.at).toLocaleString()}: {user.suspension.reason}
              </p>
            )}
            {user.openMatches.length > 0 && (
              <div className="statusLine">
                <p>
                  <strong>Open matches:</strong> suspension does not end these. A suspended player
                  cannot move, so a match in play ends by the normal turn timeout, and a staked
                  match still waiting for stakes expires with the usual refunds.
                </p>
                <ul>
                  {user.openMatches.map((m) => (
                    <li key={m.id}>
                      <Link href={`/matches/${encodeURIComponent(m.id)}`}>{m.gameId}</Link> —{' '}
                      {m.status}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {user.protectedReason && <p className="statusLine">{user.protectedReason}.</p>}

            {(user.canSuspend || user.status === 'SUSPENDED') && (
              <>
                <label htmlFor="moderation-reason">
                  Reason (at least {MIN_REASON_LENGTH} characters, recorded in the audit log):
                </label>
                <textarea
                  id="moderation-reason"
                  value={reason}
                  maxLength={500}
                  rows={3}
                  style={{ width: '100%', marginTop: 8 }}
                  onChange={(e) => setReason(e.target.value)}
                />
                {user.canSuspend && (
                  <button disabled={busy} onClick={() => act('suspend')}>
                    Suspend user
                  </button>
                )}
                {user.status === 'SUSPENDED' && (
                  <button disabled={busy} onClick={() => act('reinstate')}>
                    Reinstate user
                  </button>
                )}
              </>
            )}
            {actionError && <p className="statusDown">{actionError}</p>}
            <p className="statusLine">
              Suspension never changes balances, financial records or finished match results.
            </p>
          </div>

          <div className="wideCard">
            <h2>Moderation history</h2>
            {user.moderationHistory.length === 0 ? (
              <p className="statusLine">No moderation actions.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Action</th>
                    <th>Admin</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {user.moderationHistory.map((h) => (
                    <tr key={h.id}>
                      <td>{new Date(h.createdAt).toLocaleString()}</td>
                      <td>{h.action}</td>
                      <td>{h.adminUsername ?? h.adminId ?? '—'}</td>
                      <td>{h.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function UserDetailPage() {
  return (
    <AuthGuard>
      <UserDetailContent />
    </AuthGuard>
  );
}
