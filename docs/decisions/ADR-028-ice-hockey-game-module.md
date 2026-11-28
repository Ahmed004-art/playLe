# ADR-028: Ice Hockey game module

## Status
Accepted (2026-11-28). Rules approved by the owner; game seeded disabled.

## Context
Ice Hockey is PlayLe's fifth game. The owner asked for it to play like Glow
Hockey in spirit, with alternating attacking and defending roles and private
choices. Real-time physics is not something the server-authoritative,
turn-based command pipeline (ADR-008, ADR-015) supports, so the owner chose a
turn-based attack/defend duel instead. It reuses the per-viewer state view that
ADR-027 added for Penalty Shootout, and needs no platform change.

## Decision

### Model: a turn-based attack/defend duel
Each attack is two turns on the existing one-player-at-a-time pipeline. The
defender positions the goalie first, secretly; then the attacker shoots, and
the shot resolves the attack. `viewStateFor` shows the pending goalie position
only to that defender. The turn timer, timeout sweep, resignation, disconnect
abandonment, matchmaking, challenges and settlement are all unchanged.

### Rules (owner decisions)
- Two players; `playerOrder[0]` attacks first; attackers alternate every
  attack.
- The goal has five lanes, 1 to 5. The attacker's move is `{ "lane": n }`.
- The goalie has four positions, 1 to 4; position `n` covers lanes `n` and
  `n + 1`. The defender's move is `{ "goalie": n }`.
- A goal unless the goalie covers the shot's lane. A random shot therefore
  scores 3 times in 5. Deterministic: no randomness.
- Three periods of four attacks (six attacks each). The match ends as soon as
  one side cannot be caught with the attacks it has left.
- Level after three periods: overtime pairs, decided after a complete pair, at
  most three pairs; still level is a draw (stakes refunded, no fee).
- A player who does not choose in time forfeits (`TURN_TIMEOUT`). 30-second
  turn clock.
- Draws cannot be offered or agreed (`supportsDraws: false`); resignation is
  allowed.
- Seeded disabled (`enabled = false`); enabling it, and any real-money use, is
  a separate owner decision.

Defaults chosen here and not separately decided: the attacker order above, the
defender choosing first, and showing both choices to both players once an
attack is resolved.

### Shared scoring
Penalty Shootout and Ice Hockey score the same way: alternating attempts, a
fixed number each, an early finish when one side cannot be caught, then
extra pairs decided after a full pair. That logic is now
`games/shared/alternating-attempts.ts`, used by both. Penalty Shootout's
behaviour is unchanged and its tests pass unmodified.

### State
`IceHockeyState` holds `attacks` (resolved, with both choices and the period),
`pendingGoalie` (the one secret), `goals`, `winnerUserId`, `isDraw`. The view
replaces `pendingGoalie` with `defenderHasChosen`, adds the current
`attackerUserId`/`defenderUserId`, `period` (4 means overtime) and
`inOvertime`, and includes `pendingGoalie` only for that defender.

## Consequences
- As with Penalty Shootout, the full state, including a pending goalie
  position, is in the database, admin views and stored `MatchCommand`
  payloads, readable only by admins. The timing of the defender's choice is
  visible to the attacker; its content is not.
- Mobile: `IceHockeyScreen` renders the server view: lanes for the attacker,
  goalie positions for the defender, the score, period, and every attack.
- This is not real-time hockey. A real-time version would need a different
  match engine and a new ADR.
