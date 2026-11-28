-- Seed data: Find the Marble, implemented at src/games/find-the-marble/ (see
-- docs/decisions/ADR-029-find-the-marble-game-module.md). No schema change:
-- the state lives in the existing opaque `Match.state` column.
--
-- Seeded DISABLED (owner decision): hidden from players until the owner
-- enables it (`UPDATE "games" SET "enabled" = true WHERE "id" =
-- 'find_the_marble'`); real-money use stays behind the separate real-money
-- flags. 30-second turn clock; a player who does not choose in time forfeits.
INSERT INTO "games" ("id", "displayName", "description", "minPlayers", "maxPlayers", "enabled", "version", "iconKey", "turnTimeoutSeconds", "createdAt", "updatedAt")
VALUES ('find_the_marble', 'Find the Marble', 'Hide the marble under one of three cups, then find your opponent''s. Six rounds each, then sudden death.', 2, 2, false, 1, 'find_the_marble', 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
