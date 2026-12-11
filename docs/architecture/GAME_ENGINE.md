# Game Engine Architecture

**Implemented as of Phase 4; proven against a second, materially
different game as of Phase 7; lifecycle integrity (turn timers, resign/
draw-offer, duplicate-match prevention, terminal-outcome semantics)
added as of Phase 9.** This document originally described the intended
architecture before any game logic existed (Phase 1); the conceptual
model below held up and is now the real, running implementation,
refined into a concrete contract — see
[ADR-015](../decisions/ADR-015-game-module-architecture.md) for the exact
interface, [ADR-014](../decisions/ADR-014-realtime-command-transport.md)
for how a player's move actually reaches the server, and
[ADR-024](../decisions/ADR-024-match-lifecycle-integrity.md) for the
Phase 9 lifecycle work. Tic-Tac-Toe (Phase 4) and Checkers (Phase 7, see
[ADR-022](../decisions/ADR-022-checkers-game-module.md)) are both
implemented end-to-end through the exact same contract, with zero
changes to `GameRegistry`, `MatchesService`, matchmaking, challenges, or
settlement between the two — confirming the contract genuinely
generalizes rather than happening to fit the first game it was designed
alongside.

## Conceptual Model

```
Game Definition
      |
Game Rules
      |
Game Session
      |
Authoritative State
      |
Player Action
      |
Validation
      |
State Update
      |
Game Event
      |
Clients
```

- **Game Definition** — static metadata about a game: its name, supported
  player counts (2-4 in Phase 1's scope, architecture allows more later),
  and which rule set implementation it uses.
- **Game Rules** — the pure logic that knows how to validate a move and
  compute the next state for one specific game (e.g. Checkers rules vs.
  Ludo rules). Each game implements a common rules interface so the
  session/session-management layer never needs game-specific branching.
- **Game Session** — a live instance of a match between N players, created
  once matchmaking/challenge produces a set of staked players (staking is
  a future phase). Owns the authoritative state for that match.
- **Authoritative State** — the single source of truth for "what is true
  right now" in a match. Lives server-side only.
- **Player Action** — an intent sent by a client (e.g. "move piece from A
  to B"), never trusted as fact.
- **Validation** — the server checks the action against the current
  authoritative state and the game's rules before accepting it.
- **State Update** — on a valid action, the server computes and persists
  the new authoritative state.
- **Game Event** — the server emits the resulting state (or a diff) to all
  connected participants over the WebSocket gateway (see ADR-006).
- **Clients** — render whatever the server sends. Clients do not compute
  outcomes themselves.

## Why a Common Rules Interface

Every game (the seven implemented today: Tic-Tac-Toe, Checkers, Dice,
Penalty Shootout, Ice Hockey, Find the Marble and Ludo; a G-Switch-style
game and future games later) implements the same contract — the real,
implemented `GameModule<TState, TMove>` interface
(`apps/api/src/games/contracts/game-module.interface.ts`):

```ts
interface GameModule<TState = unknown, TMove = unknown> {
  readonly gameId: string;
  readonly version: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly supportsResignation: boolean; // Phase 9 — ADR-024
  readonly supportsDraws: boolean;       // Phase 9 — ADR-024
  createInitialState(playerUserIds: string[]): TState;
  currentTurnUserId(state: TState): string | null;
  validateMove(state: TState, userId: string, move: unknown): MoveValidationResult;
  applyMove(state: TState, userId: string, move: TMove): TState;
  isFinished(state: TState): boolean;
  getResult(state: TState): GameResult | null; // winner(s)/draw, for prize-pool settlement
  serializeState(state: TState): Prisma.JsonValue;
  deserializeState(json: Prisma.JsonValue): TState;
}
```

`GameResult` itself stays intentionally binary
(`{ winnerUserId, isDraw }`) — Phase 9 needed to represent resignation/
timeout/agreed-draw at the platform level, and did so by extending the
*existing* `Match.terminationReason` column instead (see ADR-024): the
board-level result and the platform-level "how did it end" are a
deliberate separation of concerns, not an oversight.

A `GameRegistry` (DI multi-provider token `GAME_MODULES`) collects every
bound module into a `Map<gameId, GameModule>`. `MatchesService` is the
game-agnostic driver: it looks up the right module by `Match.gameId` and
runs every match through the same lifecycle (create -> accept a command ->
validate -> apply -> check completion) without ever branching on which
game it is. Adding a new game means implementing this interface,
registering it in `GamesModule`'s `GAME_MODULES` factory array, and
adding one seed migration inserting its `Game` row — never modifying
`MatchesService`, `GameRegistry`, matchmaking, challenges, realtime, or
settlement. See `apps/api/src/games/tic-tac-toe/tic-tac-toe.module-impl.ts`
for the simpler reference (a single move per turn, derived turn
alternation) and `apps/api/src/games/checkers/checkers.module-impl.ts`
for a materially harder one (explicit turn/continuation state, mandatory
capture, a multi-step turn spanning several accepted commands) — see
ADR-022 for why Checkers needed `TState` fields Tic-Tac-Toe never did,
and confirmation that the interface itself still didn't need to change.

## Server Authority

Per [ADR-008](../decisions/ADR-008-server-authoritative.md), every action
is validated server-side and every resulting state change is computed
server-side. A client is never trusted to report its own outcome, score,
or a match result. This is non-negotiable given real-money staking.
Concretely: a move is submitted over REST
(`POST /matches/:id/commands`), validated and applied inside a
row-locked, atomic transaction (`MatchesService.submitCommand`), and the
resulting state is pushed to both clients over WebSocket — a client
never computes or asserts the outcome itself (see
[ADR-014](../decisions/ADR-014-realtime-command-transport.md)).

## Relationship to the Financial System

When a match completes, its result (`getResult()` / `Match.winnerUserId`/
`resultIsDraw`) is what drives settlement, as of Phase 5: `MatchesService`
calls `SettlementService.settle(matchId)`, which derives the winner(s)
and the prize-pool math entirely from this already-decided result — see
`CLAUDE.md`, "Financial Rule",
[ADR-009](../decisions/ADR-009-financial-ledger.md), and
[ADR-016](../decisions/ADR-016-match-financial-architecture.md)/
[ADR-017](../decisions/ADR-017-deterministic-settlement.md) for the full
settlement pipeline. **The game engine itself still never touches money
directly** — `GameModule`/`GameRegistry`/`MatchesService`'s core
lifecycle has no knowledge of stakes at all; `MatchStake`/`Settlement`
are a separate layer that merely reacts to a match reaching a terminal
state. A free-play match (no stake) settles to nothing, by construction
(see ADR-016, "two coordinated state machines").

## Games

1. **Tic-Tac-Toe** — implemented (Phase 4), the reference game proving the
   `GameModule` contract end-to-end.
2. **Dice** — implemented (Phase 10), seeded disabled; see
   [ADR-025](../decisions/ADR-025-dice-game-module.md). The first game
   whose moves depend on randomness: it draws rolls from an injectable,
   server-side CSPRNG inside `applyMove` (never client-supplied, never
   stored ahead of time). That is a conventional secure RNG, not a
   commit-reveal protocol — outcomes are not independently verifiable
   by players, so Dice is not "provably fair".
3. **Checkers** — implemented (Phase 7); see
   [ADR-022](../decisions/ADR-022-checkers-game-module.md).
4. **Penalty Shootout** — implemented, seeded disabled; see
   [ADR-027](../decisions/ADR-027-penalty-shootout-game-module.md).
5. **Ice Hockey** — implemented, seeded disabled; see
   [ADR-028](../decisions/ADR-028-ice-hockey-game-module.md).
6. Stickman / G-Switch-style game — not built, and not scheduled.
7. **Ludo** — implemented (2-4 players), seeded disabled; see
   [ADR-030](../decisions/ADR-030-ludo-and-multiplayer-elimination.md).
8. **Find the Marble** — implemented, seeded disabled; see
   [ADR-029](../decisions/ADR-029-find-the-marble-game-module.md).

Every implemented game uses the same `GameModule` contract. Tic-Tac-Toe and
Checkers are enabled; enabling any disabled game, and any real-money use, is
the owner's decision (`docs/development/OUTSTANDING_WORK.md` items 20 and
34-37).

## External Games (Future, Separate Concern)

See `docs/architecture/OVERVIEW.md` and Section 27 of the Phase 1
specification. PlayLe will eventually potentially organize competitions
around games that run outside PlayLe entirely (e.g. Free Fire): PlayLe
would organize players, record competition, and manage eligible
stakes/results where legally and technically appropriate, verified through
an approved mechanism. This is architecturally distinct from the
`GameRules` interface above (no in-process authoritative state to
simulate) and must not be designed as if every external game exposes a
usable API — result verification mechanisms will likely vary per game and
require dedicated design work in their own phase.
