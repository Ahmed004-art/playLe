-- Phase 14.6 (ADR-036): in-game quick chat. Additive only: one new table and
-- its indexes; no existing table is altered.

-- CreateTable
CREATE TABLE "match_chat_messages" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "messageKey" TEXT NOT NULL,
    "clientMessageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_chat_messages_pkey" PRIMARY KEY ("id"),
    -- Added by hand (defence in depth; the API checks the catalog first): a
    -- message is only ever a catalog id, never free text.
    CONSTRAINT "match_chat_messages_key_format" CHECK ("messageKey" ~ '^[a-z][a-z0-9_]{0,31}$'),
    CONSTRAINT "match_chat_messages_client_id_length" CHECK (char_length("clientMessageId") BETWEEN 1 AND 64)
);

-- CreateIndex
CREATE UNIQUE INDEX "match_chat_messages_matchId_senderId_clientMessageId_key" ON "match_chat_messages"("matchId", "senderId", "clientMessageId");

-- CreateIndex
CREATE INDEX "match_chat_messages_matchId_createdAt_idx" ON "match_chat_messages"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "match_chat_messages_matchId_senderId_createdAt_idx" ON "match_chat_messages"("matchId", "senderId", "createdAt");

-- AddForeignKey
ALTER TABLE "match_chat_messages" ADD CONSTRAINT "match_chat_messages_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_chat_messages" ADD CONSTRAINT "match_chat_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
