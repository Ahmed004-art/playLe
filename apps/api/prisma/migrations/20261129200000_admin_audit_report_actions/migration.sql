-- AlterEnum
-- Phase 14.5 (ADR-035). Additive only: three new audit actions for admin
-- decisions on player reports. Kept apart from the table so each migration
-- stays trivially safe (as in Phase 14.2).
ALTER TYPE "AdminAuditAction" ADD VALUE 'REPORT_REVIEWED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'REPORT_DISMISSED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'REPORT_ACTIONED';
