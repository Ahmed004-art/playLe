-- Phase 14.2 (ADR-032): what an admin action targeted, for filtering the
-- audit log. Two nullable columns with no default, so existing rows are
-- unchanged and nothing is rewritten; plus two indexes.
ALTER TABLE "admin_audit_logs" ADD COLUMN "targetType" TEXT,
ADD COLUMN "targetId" TEXT;

CREATE INDEX "admin_audit_logs_targetType_targetId_idx" ON "admin_audit_logs"("targetType", "targetId");

CREATE INDEX "admin_audit_logs_createdAt_idx" ON "admin_audit_logs"("createdAt");
