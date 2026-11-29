'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, listReports } from '@/lib/api-client';
import {
  REPORT_REASON_LABELS,
  REPORT_STATUSES,
  type AdminReport,
  type ReportParty,
} from '@/lib/report-types';

function partyName(p: ReportParty): string {
  return p.displayName ? `${p.displayName} (@${p.username})` : `@${p.username}`;
}

function ReportsContent() {
  const [status, setStatus] = useState<string>('OPEN');
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      setLoading(true);
      setError(null);
      try {
        const page = await listReports({ status: status === 'ALL' ? undefined : status, cursor });
        setReports((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (e) {
        setError(e instanceof ApiRequestError ? e.message : 'Failed to load reports');
      } finally {
        setLoading(false);
      }
    },
    [status],
  );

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

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.5 — Player reports</span>
        <Link href="/">Back to dashboard</Link>
      </div>

      <div className="wideCard">
        <h1>Player reports</h1>
        <p className="statusLine">
          Reports never act on a player by themselves. A decision only records a status and your
          audited reason; suspend a player separately in user management if that is warranted.
        </p>

        <div className="inlineForm" style={{ margin: '16px 0' }}>
          <label htmlFor="report-status">Status:</label>
          <select id="report-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {['ALL', ...REPORT_STATUSES].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {error && <p className="statusDown">{error}</p>}
        {loading && reports.length === 0 && <p className="statusLine">Loading…</p>}
        {!loading && !error && reports.length === 0 && (
          <p className="statusLine">No reports in this status.</p>
        )}

        {reports.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Submitted</th>
                <th>Reported player</th>
                <th>Reason</th>
                <th>Reporter</th>
                <th>Match</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.createdAt).toLocaleString()}</td>
                  <td>
                    <Link href={`/users/${encodeURIComponent(r.reportedUser.id)}`}>
                      {partyName(r.reportedUser)}
                    </Link>
                  </td>
                  <td>{REPORT_REASON_LABELS[r.reason] ?? r.reason}</td>
                  <td>{partyName(r.reporter)}</td>
                  <td>{r.match ? r.match.gameId : r.matchId ? 'Removed' : '—'}</td>
                  <td>{r.status}</td>
                  <td>
                    <Link href={`/reports/${encodeURIComponent(r.id)}`}>View →</Link>
                  </td>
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

export default function ReportsPage() {
  return (
    <AuthGuard>
      <ReportsContent />
    </AuthGuard>
  );
}
