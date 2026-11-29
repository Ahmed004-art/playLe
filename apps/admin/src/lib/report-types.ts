/**
 * Mirrors the API's Phase 14.5 player-report DTOs (ADR-035). A decision only
 * records a status and an audited reason: it never suspends anyone, moves
 * money or changes a match. Any action against the player is taken
 * separately (e.g. suspension in user management).
 */
export type ReportStatus = 'OPEN' | 'REVIEWED' | 'DISMISSED' | 'ACTIONED';
export type ReportDecision = 'REVIEWED' | 'DISMISSED' | 'ACTIONED';

export const REPORT_STATUSES: ReportStatus[] = ['OPEN', 'REVIEWED', 'DISMISSED', 'ACTIONED'];
export const REPORT_DECISIONS: ReportDecision[] = ['REVIEWED', 'DISMISSED', 'ACTIONED'];

export const REPORT_REASON_LABELS: Record<string, string> = {
  CHEATING: 'Cheating',
  HARASSMENT: 'Harassment or abuse',
  OFFENSIVE_NAME_OR_AVATAR: 'Offensive name or avatar',
  UNSPORTSMANLIKE: 'Unsportsmanlike conduct',
  SCAM_OR_SPAM: 'Scam or spam',
  OTHER: 'Other',
};

export interface ReportParty {
  id: string;
  username: string;
  displayName: string | null;
  status: string;
}

export interface AdminReport {
  id: string;
  reason: string;
  description: string | null;
  status: ReportStatus;
  createdAt: string;
  reporter: ReportParty;
  reportedUser: ReportParty;
  match: { id: string; gameId: string; status: string; createdAt: string } | null;
  matchId: string | null;
  decisionReason: string | null;
  decidedByAdminId: string | null;
  decidedByUsername: string | null;
  decidedAt: string | null;
}

export interface AdminReportDetail extends AdminReport {
  reportsAgainstPlayer: { open: number; total: number };
}

export interface ReportFilters {
  status?: string;
  reason?: string;
  reportedUserId?: string;
  reporterId?: string;
  cursor?: string;
}
