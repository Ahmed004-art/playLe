-- Seed data: Penalty Shootout, implemented at src/games/penalty-shootout/
-- (see docs/decisions/ADR-027-penalty-shootout-game-module.md). No schema
-- change: the state lives in the existing opaque `Match.state` column.
--
-- Seeded DISABLED (owner decision): hidden from players until the owner
-- enables it (`UPDATE "games" SET "enabled" = true WHERE "id" =
-- 'penalty_shootout'`); real-money use stays behind the separate
-- real-money flags. 30-second turn clock: each choice is a single tap, like
-- Dice. A player who does not choose in time forfeits (owner decision).
INSERT INTO "games" ("id", "displayName", "description", "minPlayers", "maxPlayers", "enabled", "version", "iconKey", "turnTimeoutSeconds", "createdAt", "updatedAt")
VALUES ('penalty_shootout', 'Penalty Shootout', 'Take turns as kicker and goalkeeper — five kicks each, then sudden death. Guess where the shot goes to save it.', 2, 2, false, 1, 'penalty_shootout', 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
