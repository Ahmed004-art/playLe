'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AuthGuard } from '@/components/AuthGuard';
import { ApiRequestError, decideReport, fetchReport } from '@/lib/api-client';
import { MIN_REASON_LENGTH } from '@/lib/moderation-types';
import {
  REPORT_DECISIONS,
  REPORT_REASON_LABELS,
  type AdminReportDetail,
  type ReportDecision,
  type ReportParty,
} from '@/lib/report-types';

const DECISION_LABELS: Record<ReportDecision, string> = {
  REVIEWED: 'Mark reviewed',
  DISMISSED: 'Dismiss',
  ACTIONED: 'Mark actioned',
};

function Party({ party }: { party: ReportParty }) {
  return (
    <>
      <Link href={`/users/${encodeURIComponent(party.id)}`}>
        {party.displayName ? `${party.displayName} (@${party.username})` : `@${party.username}`}
      </Link>{' '}
      · {party.status}
    </>
  );
}

function ReportDetailContent() {
  const params = useParams<{ id: string }>();
  const reportId = params.id;
  const [report, setReport] = useState<AdminReportDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setReport(await fetchReport(reportId));
    } catch (e) {
      setError(e instanceof ApiRequestError ? e.message : 'Failed to load report');
    }
  }, [reportId]);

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

  async function decide(decision: ReportDecision) {
    const trimmed = reason.trim();
    if (trimmed.length < MIN_REASON_LENGTH) {
      setActionError(`Reason must be at least ${MIN_REASON_LENGTH} characters.`);
      return;
    }
    if (!window.confirm(`${DECISION_LABELS[decision]}? This is recorded in the audit log.`)) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      setReport(await decideReport(reportId, decision, trimmed));
      setReason('');
    } catch (e) {
      setActionError(e instanceof ApiRequestError ? e.message : 'Decision failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 14.5 — Report</span>
        <Link href="/reports">Back to reports</Link>
      </div>

      {error && <p className="statusDown">{error}</p>}
      {!report && !error && <p className="statusLine">Loading…</p>}

      {report && (
        <>
          <div className="wideCard">
            <h1>{REPORT_REASON_LABELS[report.reason] ?? report.reason}</h1>
            <p className="statusLine">
              Status: <strong>{report.status}</strong>
            </p>
            <table className="table">
              <tbody>
                <tr>
                  <th>Reported player</th>
                  <td>
                    <Party party={report.reportedUser} />
                  </td>
                </tr>
                <tr>
                  <th>Reporter</th>
                  <td>
                    <Party party={report.reporter} />
                  </td>
                </tr>
                <tr>
                  <th>Match</th>
                  <td>
                    {report.match ? (
                      <Link href={`/matches/${encodeURIComponent(report.match.id)}`}>
                        {report.match.gameId} — {report.match.status}
                      </Link>
                    ) : report.matchId ? (
                      `${report.matchId} (no longer available)`
                    ) : (
                      'Not about a match (profile report)'
                    )}
                  </td>
                </tr>
                <tr>
                  <th>Description</th>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{report.description ?? '—'}</td>
                </tr>
                <tr>
                  <th>Submitted</th>
                  <td>{new Date(report.createdAt).toLocaleString()}</td>
                </tr>
                <tr>
                  <th>Reports about this player</th>
                  <td>
                    {report.reportsAgainstPlayer.open} open, {report.reportsAgainstPlayer.total} in
                    total
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="wideCard">
            <h2>Decision</h2>
            {report.status === 'OPEN' ? (
              <>
                <label htmlFor="report-reason">
                  Reason (at least {MIN_REASON_LENGTH} characters, recorded in the audit log):
                </label>
                <textarea
                  id="report-reason"
                  value={reason}
                  maxLength={500}
                  rows={3}
                  style={{ width: '100%', marginTop: 8 }}
                  onChange={(e) => setReason(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  {REPORT_DECISIONS.map((d) => (
                    <button key={d} disabled={busy} onClick={() => decide(d)}>
                      {DECISION_LABELS[d]}
                    </button>
                  ))}
                </div>
                {actionError && <p className="statusDown">{actionError}</p>}
                <p className="statusLine">
                  A decision changes nothing else: it never suspends the player, moves money or
                  alters a match. To act against the player, use{' '}
                  <Link href={`/users/${encodeURIComponent(report.reportedUser.id)}`}>
                    user management
                  </Link>
                  , then mark this report actioned.
                </p>
              </>
            ) : (
              <table className="table">
                <tbody>
                  <tr>
                    <th>Decision</th>
                    <td>{report.status}</td>
                  </tr>
                  <tr>
                    <th>Reason</th>
                    <td>{report.decisionReason ?? '—'}</td>
                  </tr>
                  <tr>
                    <th>By</th>
                    <td>{report.decidedByUsername ?? report.decidedByAdminId ?? '—'}</td>
                  </tr>
                  <tr>
                    <th>When</th>
                    <td>{report.decidedAt ? new Date(report.decidedAt).toLocaleString() : '—'}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function ReportDetailPage() {
  return (
    <AuthGuard>
      <ReportDetailContent />
    </AuthGuard>
  );
}
