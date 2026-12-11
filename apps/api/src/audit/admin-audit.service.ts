import { Injectable } from '@nestjs/common';
import type { AdminAuditAction, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AdminAuditMeta {
  adminId?: string;
  detail?: string;
  ipAddress?: string;
  userAgent?: string;
  /**
   * Phase 14.2 (ADR-032): what the action was taken on. `REPORT` (a player
   * report id) since Phase 14.5 (ADR-035). `USER` also for account deletion
   * (ADR-038).
   */
  targetType?: 'USER' | 'GAME' | 'REPORT';
  targetId?: string;
}

/**
 * Append-only audit trail for admin-session and account-security events
 * (login/logout/refresh, CSRF rejections, MFA changes, password resets)
 * — see `AdminAuditLog` in schema.prisma. Fire-and-forget by design: a
 * logging failure must never block or fail the security action it is
 * recording.
 */
@Injectable()
export class AdminAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    action: AdminAuditAction,
    meta: AdminAuditMeta = {},
  ): Promise<void> {
    await this.recordWith(this.prisma, action, meta);
  }

  /**
   * The same entry, written through `client` - pass a transaction client to
   * make the audit entry part of the action it records, so the two commit or
   * roll back together (Phase 14.2 moderation actions, ADR-032).
   */
  async recordWith(
    client: Pick<Prisma.TransactionClient, 'adminAuditLog'>,
    action: AdminAuditAction,
    meta: AdminAuditMeta = {},
  ): Promise<void> {
    await client.adminAuditLog.create({
      data: {
        action,
        adminId: meta.adminId,
        detail: meta.detail,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        targetType: meta.targetType,
        targetId: meta.targetId,
      },
    });
  }
}
