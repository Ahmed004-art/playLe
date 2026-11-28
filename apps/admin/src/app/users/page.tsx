'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, searchUsers } from '@/lib/api-client';
import type { AdminUserSummary } from '@/lib/moderation-types';

const STATUSES = ['', 'ACTIVE', 'SUSPENDED', 'DISABLED'] as const;

function UsersContent() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [users, setUsers] = useState<AdminUserSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    setError(null);
    try {
      const page = await searchUsers({ q: q.trim() || undefined, status, cursor });
      setUsers((prev) => (cursor && prev ? [...prev, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Failed to search users');
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (q.trim().length === 1) {
      setError('Enter at least 2 characters, or leave the search empty.');
      return;
    }
    void load();
  }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.2 — Users</span>
        <Link href="/">Back to dashboard</Link>
      </div>

      <div className="wideCard">
        <h1>Users</h1>
        <p className="statusLine">
          Search by username, display name, email, phone number or user id.
        </p>

        <form className="inlineForm" style={{ margin: '16px 0' }} onSubmit={onSubmit}>
          <label htmlFor="user-search">Search:</label>
          <input
            id="user-search"
            value={q}
            maxLength={100}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. ama, ama@example.com"
          />
          <label htmlFor="user-status">Status:</label>
          <select id="user-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s || 'Any'}
              </option>
            ))}
          </select>
          <button type="submit" disabled={loading}>
            Search
          </button>
        </form>

        {error && <p className="statusDown">{error}</p>}
        {loading && <p className="statusLine">Loading…</p>}
        {users && users.length === 0 && !loading && <p className="statusLine">No users match.</p>}

        {users && users.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Display name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link href={`/users/${encodeURIComponent(u.id)}`}>{u.username}</Link>
                  </td>
                  <td>{u.displayName ?? '—'}</td>
                  <td>{u.email}</td>
                  <td>{u.role}</td>
                  <td>{u.status}</td>
                  <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {nextCursor && !loading && (
          <button style={{ marginTop: 12 }} onClick={() => load(nextCursor)}>
            Load more
          </button>
        )}
      </div>
    </div>
  );
}

export default function UsersPage() {
  return (
    <AuthGuard>
      <UsersContent />
    </AuthGuard>
  );
}
