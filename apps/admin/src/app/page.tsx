'use client';

import Link from 'next/link';
import { HealthStatus } from '@/components/HealthStatus';
import { AuthGuard } from '@/components/AuthGuard';
import { useAuth } from '@/lib/auth-context';

function DashboardContent() {
  const { user, logout } = useAuth();

  return (
    <div className="page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="badge">Phase 3 — Wallet, Ledger &amp; Financial Foundation</span>
        <button onClick={() => logout()}>Log out</button>
      </div>
      <div className="card">
        <h1>PlayLe Admin</h1>
        <p className="statusLine">Signed in as {user?.username} (ADMIN).</p>
        <p className="statusLine">Social and dispute management are implemented in later phases.</p>
        <p style={{ marginTop: 16 }}>
          <Link href="/withdrawals">Withdrawals →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/wallets">Wallet lookup →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/matches">Matches →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/disputes">Disputes →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/reconciliation">Reconciliation →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/payments">Payment problems →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/responsible-gaming">Responsible Gaming →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/users">Users →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/games">Games →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/audit-log">Audit log →</Link>
        </p>
        <p style={{ marginTop: 8 }}>
          <Link href="/reports">Player reports →</Link>
        </p>
      </div>
      <div className="card">
        <h2>API Connectivity</h2>
        <HealthStatus />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <AuthGuard>
      <DashboardContent />
    </AuthGuard>
  );
}
