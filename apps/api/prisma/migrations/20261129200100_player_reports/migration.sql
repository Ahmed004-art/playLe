-- Phase 14.5 (ADR-035): player reports. Additive only: two new enums, a new
-- table and its indexes; no existing table is altered.

-- CreateEnum
CREATE TYPE "PlayerReportReason" AS ENUM ('CHEATING', 'HARASSMENT', 'OFFENSIVE_NAME_OR_AVATAR', 'UNSPORTSMANLIKE', 'SCAM_OR_SPAM', 'OTHER');

-- CreateEnum
CREATE TYPE "PlayerReportStatus" AS ENUM ('OPEN', 'REVIEWED', 'DISMISSED', 'ACTIONED');

-- CreateTable
CREATE TABLE "player_reports" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reportedUserId" TEXT NOT NULL,
    "matchId" TEXT,
    "contextKey" TEXT NOT NULL,
    "reason" "PlayerReportReason" NOT NULL,
    "description" TEXT,
    "status" "PlayerReportStatus" NOT NULL DEFAULT 'OPEN',
    "decisionReason" TEXT,
    "decidedByAdminId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "player_reports_pkey" PRIMARY KEY ("id"),
    -- Added by hand (defence in depth; the API enforces both first).
    CONSTRAINT "player_reports_not_self" CHECK ("reporterId" <> "reportedUserId"),
    CONSTRAINT "player_reports_description_length" CHECK ("description" IS NULL OR char_length("description") <= 500)
);

-- CreateIndex
CREATE INDEX "player_reports_status_createdAt_idx" ON "player_reports"("status", "createdAt");

-- CreateIndex
CREATE INDEX "player_reports_reportedUserId_createdAt_idx" ON "player_reports"("reportedUserId", "createdAt");

-- CreateIndex
CREATE INDEX "player_reports_reporterId_createdAt_idx" ON "player_reports"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "player_reports_matchId_idx" ON "player_reports"("matchId");

-- Added by hand: at most one OPEN report per reporter, reported player and
-- context ("profile" or "match:<id>"). Concurrent duplicates hit this index
-- (P2002) instead of creating two rows. Prisma cannot express a partial
-- index, so it is not in schema.prisma.
CREATE UNIQUE INDEX "player_reports_open_once" ON "player_reports"("reporterId", "reportedUserId", "contextKey") WHERE "status" = 'OPEN';

-- AddForeignKey
ALTER TABLE "player_reports" ADD CONSTRAINT "player_reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_reports" ADD CONSTRAINT "player_reports_reportedUserId_fkey" FOREIGN KEY ("reportedUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_reports" ADD CONSTRAINT "player_reports_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_reports" ADD CONSTRAINT "player_reports_decidedByAdminId_fkey" FOREIGN KEY ("decidedByAdminId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
