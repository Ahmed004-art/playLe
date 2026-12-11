# CLAUDE.md — PlayLe Development Instructions

This file is the permanent development instruction file for Claude Code (or
any engineer/agent) working on this repository. Read it before implementing
any phase.

## Project Identity

**PlayLe** — a Sierra Leone-first social gaming platform. Users create
accounts, connect with other players, find opponents via direct challenge or
matchmaking, and compete in real-money-staked matches (2, 3, or 4 players).
Stakes form a prize pool; PlayLe takes a 10% platform fee; the winner
receives the remaining 90%. Initial currency is the Sierra Leonean Leone
(SLE), with deposits/withdrawals via Sierra Leone mobile-money providers.
Withdrawals initially require administrator approval. Android ships first;
the architecture keeps iOS buildable from day one. The platform is designed
to expand beyond Sierra Leone, beyond four players, and beyond
PlayLe-native games (e.g. organizing competitions around external games).

## Product Principles

- Social + gaming
- Real-money competitive matches
- Sierra Leone first
- Modern, premium UX
- Android first, iOS-ready
- Expandable beyond Sierra Leone
- Expandable beyond four players
- Expandable to external games

## Engineering Principles

- **Server authoritative** — the server is the sole authority over game
  state and financial state; clients send actions and render pushed state
  (see [ADR-008](docs/decisions/ADR-008-server-authoritative.md)).
- **Security first** — validate everything at system boundaries, never
  trust client input for anything financial or game-outcome-related.
- **Financial operations must be auditable** — immutable ledger, never a
  bare mutable balance (see
  [ADR-009](docs/decisions/ADR-009-financial-ledger.md)).
- **Database transactions for financial operations** — every financial
  write is atomic and idempotent.
- **Modular architecture** — a modular monolith with clear module
  boundaries, not microservices (see
  [ADR-001](docs/decisions/ADR-001-backend.md),
  [ADR-007](docs/decisions/ADR-007-monorepo.md)).
- **Test before claiming completion** — never report a feature as working
  without having actually run the relevant tests/build.
- **Avoid premature microservices.**
- **Avoid unnecessary dependencies.**
- **Do not implement future phases prematurely.**

## Development Rules

Claude Code (or any contributor) must:

1. Read the relevant documentation (`docs/architecture`, `docs/decisions`)
   before implementing a phase.
2. Inspect existing code before modifying it.
3. Follow the current phase specification — do not add functionality from
   a later phase "while you're in there."
4. Run appropriate tests after changes.
5. Run builds/type checks/static analysis after changes.
6. Report failures honestly. Never claim something passed without having
   run it. If something cannot be verified in this environment, say
   `NOT VERIFIED` and explain why.
7. Avoid unrelated refactoring.
8. Avoid silently changing architecture — if a major undocumented decision
   is required, stop and report it instead of deciding unilaterally.
9. Update documentation (`docs/`, relevant ADRs) when architecture changes.
10. Stop when the current phase's definition of done is met rather than
    automatically starting the next phase.

## Phase Discipline

The project is developed **sequentially, phase by phase**. Each phase has
an explicit specification and an explicit "do not build yet" list. Do not
implement a future phase's functionality early, even if it looks small or
convenient. The active phase must always be explicitly identified (see
`README.md`, "Current Phase").

**Current phase: Phase 14 — Completing the Application.** Phase 14 is
delivered as small milestones, each approved by the owner before work begins
and merged through its own reviewed PR. Complete:

- 14.1 player identity (PR #35, ADR-031);
- 14.2 admin user management and moderation base (PR #36, ADR-032);
- 14.3 notification centre and 14.3.1 transactional notification
  reliability (PRs #37 and #38, ADR-033);
- 14.4 betting history (PR #39, ADR-034);
- 14.5 player reporting (PR #40, merge commit `02f87fa`, ADR-035);
- 14.6 in-game quick chat (PR #42, merge commit `13e3bf2`, ADR-036);
- 14.7 social connections completion, in two PRs (ADR-037):
  - PR A, relationship API and concurrency-test reliability (PR #44,
    merge commit `b892d92`);
  - PR B, mobile social connections (PR #46, merge commit `764cdb0`).

**No later Phase 14 milestone has been approved or started**, and none may
begin without the owner's explicit approval.

Usernames stay case-sensitive. The case-insensitive question (G3) is a
separate investigation that needs its own approval. No Phase 14 milestone
changes wallet, ledger, stake, payout, settlement or fee logic. Disabled
games stay disabled, and real-money gaming and Monime Live stay off unless
the owner authorizes them. Deferred review findings and open items are
tracked in `docs/development/OUTSTANDING_WORK.md` (items 38-49 cover
Phase 14).

Phase 13 (integration and reliability, see
[PHASE_13_PLAN.md](docs/development/PHASE_13_PLAN.md)) and the Penalty
Shootout, Ice Hockey, Find the Marble and Ludo game milestones are complete;
those games are seeded **disabled** (OUTSTANDING_WORK items 34-37).

Phase 12 (Social Foundation, complete) added player blocking, public
profiles, friend requests, a friends list with presence, challenging friends
and a match-history screen, with no wallet, ledger, settlement, eligibility,
payment-provider or real-money change — see
[ADR-026](docs/decisions/ADR-026-social-foundation.md) and
[PHASE_12_PLAN.md](docs/development/PHASE_12_PLAN.md).

Phase 11 (complete) builds **no new game** and changes no wallet,
ledger, settlement, eligibility, payment-provider or real-money-flag
behavior: it fixes verified narrow-screen/large-text defects in the
shared match widgets (with tests), records a disposition for the
`npm audit` findings, and adds the Phase 8/9/10/11 reports — see
[PHASE_11_REPORT.md](docs/development/PHASE_11_REPORT.md).

Phase 10 (Dice, [ADR-025](docs/decisions/ADR-025-dice-game-module.md)) is
complete and merged: PR #1, merge commit
`d051115271ed795e6588fdd0de9498097406e536`. Dice is a new `GameModule`
with no platform change, seeded **disabled**; implementing it is not
authorization to launch it — least of all for real money, since it is a
pure game of chance whose legal and payment-provider position is an open
owner decision (see `docs/development/OUTSTANDING_WORK.md` item 20). Dice
outcomes are server-generated and are **not** "provably fair" (no
commit-reveal). Phase 10 has been verified in CI and in a Chrome preview
only — **not** on an Android device (item 22). The phase before it was
Phase 9 — Match Lifecycle Integrity, Matchmaking Correctness & Game
Result Semantics.
See `docs/development/WORKFLOW.md` for the phase pipeline,
[ADR-019](docs/decisions/ADR-019-production-payments.md) for the real
Monime payment/payout/webhook/reconciliation architecture,
[ADR-020](docs/decisions/ADR-020-account-security.md) for admin session
cookies, CSRF, password reset, verification, and MFA,
[ADR-021](docs/decisions/ADR-021-eligibility-and-responsible-gaming.md)
for the centralized real-money eligibility and responsible-gaming
foundation, [ADR-022](docs/decisions/ADR-022-checkers-game-module.md)
for the Checkers rules engine and the shared mobile game design system,
[ADR-023](docs/decisions/ADR-023-rolling-window-responsible-gaming.md)
for the Phase 8 rolling-window spending/loss-limit semantics, and
[ADR-024](docs/decisions/ADR-024-match-lifecycle-integrity.md) for
Phase 9's duplicate-match prevention, server-authoritative turn timers,
resign/draw-offer commands, and terminal-outcome semantics. See
`docs/development/OUTSTANDING_WORK.md` for the durable, cross-phase
register of everything still open (Monime webhook signature
verification, business eligibility, the Phase 8 deposit-limit
concurrency limitation, and more — nothing here is closed just because
a later phase shipped).

Phase 1 (foundation), Phase 2 (identity/authentication), Phase 3
(wallet/ledger/financial foundation), Phase 4 (game platform/
matchmaking/real-time), Phase 5 (match stakes, settlement, disputes,
reconciliation), Phase 6 (production Monime integration, admin/mobile
account security, eligibility/responsible-gaming foundations), Phase 7
(repository audit, shared mobile game design system, Checkers), and
Phase 8 (server-enforced rolling-window responsible-gaming limits) are
complete. Phase 9 closed five previously-tracked outstanding-work items
(13-17): a real, server-authoritative turn/move timer
(`Game.turnTimeoutSeconds`/`Match.turnDeadlineAt`, enforced by
`MatchTimeoutService.processTurnTimeout` under the same row lock
`MatchesService.submitCommand` already uses, so a move racing a timeout
can never both win); matchmaking's `WAITING`-blind duplicate-match check
fixed via a new `MatchesService.createMatchGuarded` (sorted Postgres
advisory transaction locks closing the race between matchmaking and
challenge-accept sharing a user, with explicit stale-queue recovery
when Redis and Postgres disagree); resign and draw-offer commands
(`MatchCommand.type` now accepts `RESIGN`/`DRAW_OFFER`/`DRAW_ACCEPT`/
`DRAW_REJECT` alongside `MOVE`, all through the same locked transaction
as a move); and richer terminal-outcome semantics via three new
`MatchTerminationReason` values (`RESIGNATION`/`TURN_TIMEOUT`/
`DRAW_AGREED`) rather than any change to the binary `GameResult`
interface or `SettlementService`. See ADR-024 and the Phase 9 report
for exact test counts, verification results, and the CI run URL. This
phase did not implement another game, change the 10% settlement-fee
calculation, alter the immutable-ledger model, or enable real-money
gaming/production payments.

## Repository Structure

See [docs/architecture/PROJECT_STRUCTURE.md](docs/architecture/PROJECT_STRUCTURE.md)
for the full layout and the reasoning behind it.

```
playle/
  apps/
    mobile/   Flutter app (Android first, iOS-ready)
    api/      NestJS backend (modular monolith)
    admin/    Next.js admin dashboard
  packages/
    shared/   TS contracts/utilities shared between api and admin only
    config/   Shared TS tooling config (tsconfig base, prettier)
  infrastructure/
    docker/   Local dev infrastructure (PostgreSQL, Redis)
  docs/
    architecture/   System design docs
    api/            API contract docs
    database/       Database/Prisma docs
    decisions/       ADRs
    development/    Setup & workflow docs
  scripts/
  .github/workflows/  CI
```

## Technology Stack

| Layer | Technology |
|---|---|
| Mobile | Flutter + Dart (null safety) |
| Backend | Node.js + TypeScript + NestJS (modular monolith) |
| Database | PostgreSQL |
| ORM | Prisma |
| Real-time | WebSockets (Socket.IO via `@nestjs/websockets`) |
| Cache / ephemeral state | Redis |
| Admin | Next.js + TypeScript |
| API docs | OpenAPI / Swagger |
| VCS | Git + GitHub |
| CI | GitHub Actions |

Rationale for each choice is recorded in `docs/decisions/ADR-001` through
`ADR-010`.

## Cross-Language Architecture Note

Flutter/Dart cannot directly consume TypeScript packages. `packages/shared`
is for contracts/utilities shared **between the TypeScript applications
only** (`apps/api` ↔ `apps/admin`). Cross-platform API contracts for the
mobile app flow through OpenAPI (Swagger) and Dart models — hand-written in
early phases, potentially generated later. Do not attempt to share
TypeScript code directly with Flutter, and do not over-engineer code
generation before it's needed.

## Financial Rule (read before touching anything money-related)

For an N-player match where every player stakes the same amount:

```
prize pool = sum of all stakes
platform fee = 10% of prize pool
winner payout = 90% of prize pool
```

Example (2 players, Le100 each): prize pool = Le200, fee = Le20, winner
receives Le180. The same 10% fee model applies to 3- and 4-player matches.

**Never implement financial operations as a simple mutable balance
calculation.** Every financial operation must go through an auditable,
append-only ledger inside an atomic database transaction. See
`docs/decisions/ADR-009-financial-ledger.md` for the full model,
[ADR-012](docs/decisions/ADR-012-financial-architecture.md) for its
Phase 3 implementation (`LedgerService.applyEntry`), and
[ADR-016](docs/decisions/ADR-016-match-financial-architecture.md)/
[ADR-017](docs/decisions/ADR-017-deterministic-settlement.md) for the
Phase 5 implementation (`SettlementService.settle`, which is what now
actually produces `PRIZE`/`PLATFORM_FEE` ledger entries — fee rounding is
`floor(pool * 10 / 100)` in `BigInt`). Real-money gaming is gated by
`REAL_MONEY_GAMING_ENABLED` (default `false`), a separate real-money
minimum age distinct from the general account age gate, and — as of
Phase 6 — a second independent `ELIGIBILITY_POLICY_CONFIGURED` flag, all
checked through the single centralized `EligibilityService` (see
[ADR-021](docs/decisions/ADR-021-eligibility-and-responsible-gaming.md)).
Phase 6's `PaymentReconciliationService` (`src/payments/`) is a
deliberately separate concern from Phase 5's `SettlementService`/
`ReconciliationService` (`src/settlement/`) — the former only ever
checks provider/ledger drift on deposits and withdrawals, the latter
only ever checks match-stake/settlement consistency; neither touches
the other's records (see
[ADR-019](docs/decisions/ADR-019-production-payments.md)).

## Commands

See `docs/development/SETUP.md` for full setup instructions and
`docs/development/WORKFLOW.md` for the day-to-day workflow. Quick reference:

```bash
npm install                 # install all TS workspace dependencies
npm run docker:up           # start PostgreSQL + Redis for local dev
npm run dev:api             # run the NestJS API in watch mode
npm run dev:admin           # run the Next.js admin app
npm run build                # build api + admin
npm run test                 # test api + admin
npm run lint                 # lint api + admin
npm run typecheck            # typecheck api + admin
npm run format                # format with Prettier
npm run db:generate          # generate Prisma client
npm run db:migrate           # run Prisma migrations (dev)
```

Flutter (from `apps/mobile`):

```bash
flutter pub get
flutter analyze
flutter test
flutter build apk --debug
```

## What NOT to Build Yet (current: Phase 14, milestones 14.1-14.7 complete)

No later Phase 14 milestone is approved, so nothing new is built until the
owner approves and specifies one. Everything below stays out of scope until
then; `docs/development/OUTSTANDING_WORK.md` is the full, durable register of
what remains open.

- **Payments and launch:**
  - no live Monime use: webhook verification against a real delivery,
    business-model eligibility and the paid-amount and payout fields are
    unconfirmed (items 1, 3, 5, 27, 29);
  - no new payment provider and no speculative Monime change;
  - no enabling of production real-money gaming or Monime Live;
  - no paid infrastructure, hosting, domains or launch setup without the
    owner (item 33);
  - no real email or SMS delivery (item 6).
- **Games:**
  - no enabling of a disabled game (Dice, Penalty Shootout, Ice Hockey, Find
    the Marble, Ludo), and no real-money use of one, without the owner's
    decision (items 20 and 34-37);
  - no Stickman/G-Switch-style game, and no competitions around external
    games;
  - no provably-fair/commit-reveal protocol.
  - A future game is a new `GameModule` implementation (see
    ADR-015/ADR-022/ADR-025); a game with more than two players or hidden
    information may need platform work first (see "Notes for the next game
    phase" in `PHASE_11_REPORT.md`).
- **Social and communication:**
  - no following/followers;
  - no partial username or display-name search;
  - no private profiles or new privacy settings;
  - no case-insensitive username change (G3 needs separate approval);
  - no friend-request cancellation realtime events;
  - no push, email or SMS social notifications;
  - quick chat stays catalog-only: no free text, voice, images, files or
    private messages (ADR-036).
- **Accounts and administration:**
  - account closure is by anonymization only (ADR-038); no data export;
  - no self-exclusion lift path (item 8);
  - no general admin operations system beyond the narrow per-phase slices.
- **Financial and responsible-gaming rules:**
  - no unapproved change to wallet, ledger, stake, payout, settlement or fee
    logic, or to the established responsible-gaming rules. (Rolling-window
    spend/loss-limit enforcement was implemented in Phase 8 - ADR-023 and
    `docs/development/PHASE_8_REPORT.md`.)
- **Engineering:**
  - no unapproved major dependency upgrade (e.g. Prisma 7) taken merely to
    clear an audit finding (item 23).
- **Verification:**
  - physical-device verification is the owner's checklist
    (`docs/development/GAME_DEVICE_ACCEPTANCE.md`), not something an
    implementation phase claims.

See `README.md` roadmap for the full list.

## Stop Conditions

Stop and report rather than deciding unilaterally when you encounter:

- A major architectural decision not covered by an existing ADR.
- A conflict between this file and the current phase specification.
- A requirement to implement functionality explicitly listed as
  out-of-scope for the current phase.

Small implementation decisions (e.g. a specific library version, a file
naming convention) may be made without stopping.
