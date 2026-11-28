# ADR-029: Find the Marble game module

## Status
Accepted (2026-11-28). Rules approved by the owner; game seeded disabled.

## Context
Find the Marble is PlayLe's sixth game: a two-player shell game. One player
hides a marble under a cup and the other guesses, so the hidden cup must never
reach the seeker before the guess resolves the round. ADR-027's per-viewer
state view and ADR-028's shared alternating-attempts scoring already cover
this, so no platform change is needed.

## Decision

### Model
Each round is two turns on the existing one-player-at-a-time pipeline. The
hider hides the marble first (`{ "hide": n }`); then the seeker guesses
(`{ "guess": n }`), and the guess resolves the round. `viewStateFor` shows the
pending cup only to that hider. The turn timer, timeout sweep, resignation,
disconnect abandonment, matchmaking, challenges and settlement are all
unchanged.

### Rules (owner decisions, approved exactly as proposed)
- Three cups. One guess per round. A find scores the seeker 1 point; a miss
  scores nothing.
- `playerOrder[0]` (the challenger, or the first player matched) seeks first;
  roles swap every round.
- Twelve regulation rounds, six seeking rounds each. The match ends as soon as
  one side cannot be caught with the rounds it has left.
- Level after twelve: sudden-death pairs, at most five. A pair decides the
  match only when one player finds the marble and the other does not. Still
  level after five pairs is a draw (stakes refunded, no fee).
- 30-second turn clock for hiding and for guessing; running out of time loses
  the match (`TURN_TIMEOUT`).
- Resignation allowed; draws cannot be offered or agreed
  (`supportsDraws: false`).
- No cup-shuffling animation: the hider's choice is the only hiding.
- Seeded disabled (`enabled = false`); enabling it, and any real-money use, is
  a separate owner decision.

Defaults applied and stated in the proposal: the hider chooses first, and both
choices are shown to both players once a round is resolved.

### Scoring
`alternatingAttemptsOutcome` (`games/shared/alternating-attempts.ts`) with
`regulationEach: 6` and `maxExtraPairs: 5`, unchanged.

### State
`FindTheMarbleState` holds `rounds` (resolved, with both cups), `pendingCup`
(the one secret), `points`, `winnerUserId` and `isDraw`. The view replaces
`pendingCup` with `hiderHasChosen`, adds the current `seekerUserId`/
`hiderUserId`, `roundNumber` and `inSuddenDeath`, and includes `pendingCup`
only for that hider.

## Consequences
- As with the other hidden-choice games, the full state, including a pending
  cup, is in the database, admin views and stored `MatchCommand` payloads,
  readable only by admins. The seeker learns when the marble has been hidden,
  never where. A forfeit or resignation mid-round does not reveal it.
- Mobile: `FindTheMarbleScreen` renders the server view; only the hider's
  own app ever marks the cup with the marble.
