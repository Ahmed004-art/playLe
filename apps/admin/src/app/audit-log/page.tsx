'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, listAuditLog } from '@/lib/api-client';
import {
  AUDIT_ACTIONS,
  type AdminAuditLogEntry,
  type AuditLogFilters,
} from '@/lib/moderation-types';

/** `<input type="datetime-local">` value -> ISO string (local time), or undefined. */
function toIso(local: string): string | undefined {
  if (!local) return undefined;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function AuditLogContent() {
  const [action, setAction] = useState('');
  const [adminId, setAdminId] = useState('');
  const [targetType, setTargetType] = useState('');
  const [targetId, setTargetId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [entries, setEntries] = useState<AdminAuditLogEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function filters(cursor?: string): AuditLogFilters {
    return {
      action: action || undefined,
      adminId: adminId.trim() || undefined,
      targetType: targetType || undefined,
      targetId: targetId.trim() || undefined,
      from: toIso(from),
      to: toIso(to),
      cursor,
    };
  }

  async function load(cursor?: string) {
    setLoading(true);
    setError(null);
    try {
      const page = await listAuditLog(filters(cursor));
      setEntries((prev) => (cursor && prev ? [...prev, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Failed to load the audit log');
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void load();
  }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.2 — Audit log</span>
        <Link href="/">Back to dashboard</Link>
      </div>

      <div className="wideCard">
        <h1>Audit log</h1>
        <p className="statusLine">Admin actions and security events, newest first. Read-only.</p>

        <form
          className="inlineForm"
          style={{ margin: '16px 0', flexWrap: 'wrap' }}
          onSubmit={onSubmit}
        >
          <label htmlFor="audit-action">Action:</label>
          <select id="audit-action" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">Any</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <label htmlFor="audit-admin">Admin id:</label>
          <input id="audit-admin" value={adminId} onChange={(e) => setAdminId(e.target.value)} />
          <label htmlFor="audit-target-type">Target:</label>
          <select
            id="audit-target-type"
            value={targetType}
            onChange={(e) => setTargetType(e.target.value)}
          >
            <option value="">Any</option>
            <option value="USER">User</option>
            <option value="GAME">Game</option>
            <option value="REPORT">Report</option>
          </select>
          <label htmlFor="audit-target-id">Target id:</label>
          <input
            id="audit-target-id"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          />
          <label htmlFor="audit-from">From:</label>
          <input
            id="audit-from"
            type="datetime-local"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <label htmlFor="audit-to">To:</label>
          <input
            id="audit-to"
            type="datetime-local"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <button type="submit" disabled={loading}>
            Show
          </button>
        </form>

        {error && <p className="statusDown">{error}</p>}
        {loading && <p className="statusLine">Loading…</p>}
        {entries && entries.length === 0 && !loading && (
          <p className="statusLine">No entries match.</p>
        )}

        {entries && entries.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Admin</th>
                <th>Target</th>
                <th>Detail</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.createdAt).toLocaleString()}</td>
                  <td>{e.action}</td>
                  <td>{e.adminUsername ?? e.adminId ?? '—'}</td>
                  <td>
                    {e.targetType === 'USER' && e.targetId ? (
                      <Link href={`/users/${encodeURIComponent(e.targetId)}`}>
                        User {e.targetId}
                      </Link>
                    ) : e.targetType === 'REPORT' && e.targetId ? (
                      <Link href={`/reports/${encodeURIComponent(e.targetId)}`}>
                        Report {e.targetId}
                      </Link>
                    ) : e.targetType ? (
                      `${e.targetType} ${e.targetId ?? ''}`
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{e.detail ?? '—'}</td>
                  <td>{e.ipAddress ?? '—'}</td>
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

export default function AuditLogPage() {
  return (
    <AuthGuard>
      <AuditLogContent />
    </AuthGuard>
  );
}
