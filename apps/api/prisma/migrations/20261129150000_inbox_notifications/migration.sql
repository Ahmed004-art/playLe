-- Phase 14.3 (ADR-033): the in-app notification inbox. Additive only: a new
-- enum, a new table and its indexes; no existing table is altered.

-- CreateEnum
CREATE TYPE "InboxNotificationKind" AS ENUM ('FRIEND_REQUEST_RECEIVED', 'FRIEND_REQUEST_ACCEPTED', 'CHALLENGE_RECEIVED', 'CHALLENGE_ACCEPTED', 'MATCH_FOUND', 'MATCH_RESULT');

-- CreateTable
CREATE TABLE "inbox_notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "InboxNotificationKind" NOT NULL,
    "actorUserId" TEXT,
    "matchId" TEXT,
    "challengeId" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "dedupeKey" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbox_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inbox_notifications_userId_createdAt_idx" ON "inbox_notifications"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "inbox_notifications_userId_readAt_idx" ON "inbox_notifications"("userId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "inbox_notifications_userId_dedupeKey_key" ON "inbox_notifications"("userId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "inbox_notifications" ADD CONSTRAINT "inbox_notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

