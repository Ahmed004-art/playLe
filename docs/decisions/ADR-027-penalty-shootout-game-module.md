# ADR-027: Penalty Shootout, and hidden information in the game platform

## Status
Accepted (2026-11-28). Rules approved by the owner; game seeded disabled.

## Context
Penalty Shootout is PlayLe's fourth game and the first with hidden
information: the goalkeeper's choice must not reach the kicker before the kick
is resolved. Until now the platform returned the full `Match.state` to both
players (`GET /matches`, `GET /matches/:id`) and pushed it to the whole match
room (`match:state`), which is safe only for perfect-information games.

## Decision

### Platform: an optional per-viewer view of the state
`GameModule.viewStateFor?(state, viewerUserId | null)` returns what that player
(or, with `null`, the match room) may see. `GameRegistry.viewState` is the one
place it is applied, and every player-facing exit uses it: both match
endpoints, the `match:state` push after a command, and the push when a staked
match activates. Games without hidden information do not implement it and are
unchanged. Admin match views keep the full state. Command responses never
included the move payload, so they need no change.

### Turns: no new mechanism
Each kick is two turns on the existing one-player-at-a-time pipeline: the
goalkeeper chooses first, then the kicker, and the kicker's move resolves the
kick. Because the goalkeeper's choice is hidden, choosing second gives the
kicker no information. The turn timer, the timeout sweep (under the match row
lock), resignation, disconnect abandonment, matchmaking, challenges and
settlement are all unchanged.

### Rules (owner decisions)
- Two players; `playerOrder[0]` (the challenger, or the first player matched)
  kicks first; roles swap every kick.
- Move, for either role: `{ "direction": "LEFT" | "CENTER" | "RIGHT" }`.
- A goal unless the goalkeeper chose the shot's direction. Deterministic: no
  randomness.
- Five kicks each. The match ends as soon as one side cannot be caught with
  the kicks it has left.
- Level after five each: sudden-death pairs, decided after a complete pair, at
  most five pairs; still level is a draw (stakes refunded, no fee).
- A player who does not choose in time forfeits (`TURN_TIMEOUT`), as in the
  other games. 30-second turn clock.
- Draws cannot be offered or agreed (`supportsDraws: false`, as Dice);
  resignation is allowed.
- Seeded disabled (`enabled = false`), like Dice; enabling it, and any
  real-money use, is a separate owner decision.

Defaults chosen here and not separately decided: kicker order above, the
goalkeeper choosing first, and showing both choices to both players once a kick
is resolved.

### State
`PenaltyShootoutState` holds `kicks` (resolved, with both choices),
`pendingDive` (the one secret), `goals`, `winnerUserId`, `isDraw`. The view
replaces `pendingDive` with `keeperHasChosen`, adds the current
`kickerUserId`/`keeperUserId`, and includes `pendingDive` only for that
goalkeeper.

## Consequences
- A future hidden-information game implements `viewStateFor`; no platform
  change.
- The full state, including a pending choice, is in the database, admin views
  and the stored `MatchCommand` payloads. Only admins can read those.
- The timing of a goalkeeper's choice is visible (the kicker is told a choice
  was made); its content is not.
- Mobile: `PenaltyShootoutScreen` renders the server view; the app never sees
  the goalkeeper's choice unless it is that goalkeeper.
