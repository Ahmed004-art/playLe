# ADR-030: Ludo, player-count matchmaking and multi-player elimination

## Status
Accepted (2026-11-28). Rules and platform changes approved by the owner; game
seeded disabled.

## Context
Ludo is PlayLe's seventh game and the first for more than two players. The
platform had four two-player assumptions:

| Area | Before | Problem for 3-4 players |
|---|---|---|
| Matchmaking | Popped `minPlayers` users from one queue per game and stake | A 2-4 player game would always form 2-player matches |
| Direct challenges | One opponent | Cannot invite several players |
| Resign / timeout / disconnect | End the whole match for "the opponent" (`findFirst` other player) | In a 4-player match the win would go to an arbitrary player |
| Settlement | Pool = N x stake, fee = 10%, winner takes the rest; draw or abandonment refunds all | None: already N-player |

Stake confirmation already waits for every player (`MatchStakesService`).

## Decision

### 1. Player-count matchmaking
`POST /matchmaking/join` takes an optional `playerCount` (2-4, default the
game's `minPlayers`), validated against the game's `minPlayers..maxPlayers`.
For a game with more than one possible count, the queue key gains a
`:players:{n}` suffix and the atomic Lua pop takes exactly `n` users. A game
with a single count keeps its existing queue key, so every existing game is
unchanged.

### 2. Optional elimination in the game contract
`GameModule` gains two optional hooks, `activePlayerIds(state)` and
`eliminatePlayer(state, userId)`. For a game implementing both, resignation
(`MatchesService`), turn timeout and a qualifying disconnect
(`MatchTimeoutService`) go through one helper, `eliminatePlayerLocked`
(`matches/match-elimination.ts`), under the existing match row lock:

- the player is eliminated and play continues; a new player on turn gets a
  fresh clock;
- when one player is left, the match ends with that player as winner, the
  termination reason of the final event, and (for a disconnect) status
  `ABANDONED`, exactly as in a two-player game;
- an already-eliminated player's resignation is rejected, and their later
  disconnect is ignored;
- if a disconnecting player leaves no other active player connected, the match
  is abandoned with no winner and settlement refunds every player, including
  those eliminated earlier (owner decision).

Games without the hooks keep their previous code paths, unchanged. In a
two-player Ludo match the hooks produce exactly the existing match-loss
behaviour.

### 3. Challenges stay one-to-one
A direct challenge forms a two-player match; 3- and 4-player matches come from
matchmaking only. Multi-player invitations are not built.

### 4. Settlement unchanged
Only first place is paid: the winner receives the pool minus the unchanged 10%
fee (`floor(pool * 10 / 100)`), every other player's held stake, eliminated or
not, is consumed. E.g. 4 x Le100: pool Le400, fee Le40, winner Le360. Ludo has
no draw (`supportsDraws: false`); the only refund is the all-disconnected
abandonment above, through the existing refund path.

### Ludo rules (owner decisions)
- 2, 3 or 4 players; four tokens each. Two players sit on opposite seats
  (0 and 2); three or four on seats 0-3, clockwise.
- The server rolls (`LUDO_RNG`, `crypto.randomInt`, as Dice's RNG) and picks
  the first player at random when the match is created.
- A turn: `{ "action": "roll" }`, then, if more than one distinct move is
  possible, `{ "action": "move", "token": 0-3 }`. A single possible move
  (tokens on the same square, or all in the yard, count as one) is played
  automatically; with none, the turn passes.
- Only a 6 brings a token out, onto its start square. Each token travels the
  52-square track (progress 0-50), its own 5-square home column (51-55) and
  home (56); an exact roll is needed to get home.
- Landing on a single opponent token on a non-safe square captures it. Eight
  safe squares: the four start squares and four stars (absolute squares 0, 8,
  13, 21, 26, 34, 39, 47). Own tokens may share a square; no blockades. Where
  two or more opponent tokens share the square, none is captured - the
  approved rule captures "a single opponent token".
- A 6, a capture or a token reaching home earns one more roll. A third 6 in a
  row is cancelled and ends the turn. A 6 with no legal move still earns the
  roll.
- The first player with all four tokens home wins.
- 30-second clock per roll or move. Resignation allowed; no draw offers.
- Seeded disabled.

## Consequences
- An eliminated player stays a `MatchPlayer` of an `ACTIVE` match, so they
  cannot start another match until it ends (their stake is still in play). See
  OUTSTANDING_WORK item 37.
- Dice outcomes come from a CSPRNG on the server and are not independently
  verifiable by players (as ADR-025).
- Mobile: the lobby shows a player-count choice for a game with more than one
  count; `LudoScreen` draws the board, every player's colour, tokens home and
  elimination, the die, and recent events.
