-- Seed data: Ludo, implemented at src/games/ludo/ (see
-- docs/decisions/ADR-030-ludo-and-multiplayer-elimination.md). No schema
-- change: the state lives in the existing opaque `Match.state` column, and
-- matchmaking takes the player count (2-4) per queue.
--
-- Seeded DISABLED (owner decision): hidden from players until the owner
-- enables it (`UPDATE "games" SET "enabled" = true WHERE "id" = 'ludo'`);
-- real-money use stays behind the separate real-money flags. 30-second clock
-- per roll or move.
INSERT INTO "games" ("id", "displayName", "description", "minPlayers", "maxPlayers", "enabled", "version", "iconKey", "turnTimeoutSeconds", "createdAt", "updatedAt")
VALUES ('ludo', 'Ludo', 'Race all four tokens home for 2, 3 or 4 players. Roll a 6 to start, capture to send rivals back.', 2, 4, false, 1, 'ludo', 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
