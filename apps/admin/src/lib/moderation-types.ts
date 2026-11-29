/** Mirrors the API's Phase 14.2 moderation DTOs (ADR-032). */

export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
export type UserRole = 'USER' | 'ADMIN' | 'SYSTEM';

export interface AdminUserSummary {
  id: string;
  username: string;
  displayName: string | null;
  email: string;
  phoneNumber: string | null;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AdminAuditLogEntry {
  id: string;
  action: string;
  adminId: string | null;
  adminUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AdminUserDetail extends AdminUserSummary {
  avatarKey: string | null;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  wallet: {
    currency: string;
    availableBalanceMinor: string;
    heldBalanceMinor: string;
  } | null;
  matchesPlayed: number;
  openMatches: { id: string; gameId: string; status: string }[];
  canSuspend: boolean;
  protectedReason: string | null;
  suspension: { at: string; byAdminId: string | null; reason: string | null } | null;
  moderationHistory: AdminAuditLogEntry[];
}

export interface AdminGame {
  id: string;
  displayName: string;
  enabled: boolean;
  minPlayers: number;
  maxPlayers: number;
  implemented: boolean;
  openMatches: number;
}

export interface AuditLogFilters {
  action?: string;
  adminId?: string;
  targetType?: string;
  targetId?: string;
  from?: string;
  to?: string;
  cursor?: string;
}

/** Every `AdminAuditAction`, for the viewer's action filter. */
export const AUDIT_ACTIONS = [
  'USER_SUSPENDED',
  'USER_REINSTATED',
  'GAME_ENABLED',
  'GAME_DISABLED',
  'REPORT_REVIEWED',
  'REPORT_DISMISSED',
  'REPORT_ACTIONED',
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGOUT',
  'SESSION_REFRESH',
  'CSRF_REJECTED',
  'MFA_ENROLLED',
  'MFA_DISABLED',
  'MFA_CHALLENGE_FAILED',
  'PASSWORD_RESET_REQUESTED',
  'PASSWORD_RESET_COMPLETED',
  'WITHDRAWAL_FINALIZE_REFUSED',
] as const;

/** The same minimum the API enforces for every moderation reason. */
export const MIN_REASON_LENGTH = 10;
