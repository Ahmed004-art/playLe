-- Seed data: Ice Hockey, implemented at src/games/ice-hockey/ (see
-- docs/decisions/ADR-028-ice-hockey-game-module.md). No schema change: the
-- state lives in the existing opaque `Match.state` column.
--
-- Seeded DISABLED (owner decision): hidden from players until the owner
-- enables it (`UPDATE "games" SET "enabled" = true WHERE "id" =
-- 'ice_hockey'`); real-money use stays behind the separate real-money flags.
-- 30-second turn clock; a player who does not choose in time forfeits.
INSERT INTO "games" ("id", "displayName", "description", "minPlayers", "maxPlayers", "enabled", "version", "iconKey", "turnTimeoutSeconds", "createdAt", "updatedAt")
VALUES ('ice_hockey', 'Ice Hockey', 'Attack and defend in turn — shoot into one of five lanes or position your goalie to cover two. Three periods, then overtime.', 2, 2, false, 1, 'ice_hockey', 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
