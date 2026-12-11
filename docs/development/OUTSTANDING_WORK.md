# Outstanding Work Register

The durable, project-wide record of work that is known to remain
unfinished, deliberately deferred, or owner-dependent — across phases,
not just the current one. A phase's own report (e.g.
`PHASE_6_CHECKLIST.md`, the Phase 7 report) records what that phase
itself did; this file is where an item goes once it's no longer "this
phase's problem" but still isn't resolved. **Never delete an entry
because it stopped being someone's focus — close it only with evidence
it was actually fixed**, and record that evidence (a commit, a test, an
owner confirmation) inline.

Each entry: current status, evidence, dependencies, severity, and the
phase/owner responsible for resolving it.

## Payments / Monime (from Phase 6)

### 1. Webhook signature verification — implemented; Monime side unconfirmed
**Status**: Implemented and merged - PR #26 (`feat/monime-webhook-signature`),
merge commit `71ff1da`; CI on that merge commit (run 46062824765) passed
Backend, Admin and Mobile (ADR-019, "Webhook signatures are verified"). Built
from Monime's now-published scheme
(docs.monime.io "Webhooks > HMAC verification") and Monime's own
`monimesl/MonimeGateway_odoo`. Unit known-answer vector and signed-delivery
e2e tests pass. **Still open**: no real Monime Test delivery has been verified
yet (needs the Test webhook and `MONIME_WEBHOOK_SECRET` configured — MONIME_SETUP.md
action 3). ECDSA (`ES256`) webhooks are not supported. **Severity**: High until
one real Test delivery verifies. **Owner**: project owner (configuration),
then payments.

### 2. Webhooks stay fail-closed without a secret
**Status**: Enforced: with no `MONIME_WEBHOOK_SECRET`, or any signature that
does not verify, every delivery is answered 401 and nothing is stored.

### 3. Monime business-model eligibility — unconfirmed
**Status**: Blocked (external/legal). **Evidence**:
`docs/development/MONIME_SETUP.md` action 1. **Dependency**: owner
contacts Monime support/sales. **Severity**: High — if Monime's terms
don't permit a real-money competitive-gaming merchant, that's a
business blocker independent of any code. **Owner**: project owner,
pre-launch.

### 4. Real Space credentials / token permissions / production activation
**Status**: Not started (owner-dependent, by design). **Evidence**:
`MONIME_API_KEY`/`MONIME_SPACE_ID` unset in any real deployment;
`MONIME_LIVE_PAYMENTS_ENABLED` defaults `false`
(`apps/api/.env.example`). **Severity**: N/A until the owner decides to
go live. **Owner**: project owner.

### 5. Payout destination field names — confirmed from docs, not from a real payout
**Status**: Implemented against the current (`caph-2025-08-23`)
documented schema; **not yet confirmed** against one real test payout.
**Evidence**: `docs/development/MONIME_SETUP.md` action 5 — an older
spec version used different field names, so this is flagged for
reconfirmation specifically, not assumed stable forever. **Severity**:
Medium — wrong field names would surface immediately as a provider
`400`/`UNAVAILABLE`, never a silent misrouted payout (the provider
refuses any destination shape it doesn't recognize exactly). **Owner**:
project owner, before any real payout.

### 6. Real email/SMS delivery
**Status**: Not implemented. **Evidence**: `src/notifications/` has
only `FakeDeliveryAdapter`; no real provider credentials exist.
**Dependency**: owner supplies credentials for a real provider.
**Severity**: Low for correctness (the OTP/notification *logic* is fully
implemented and tested — see ADR-020), blocking only for anything that
needs a message to actually reach a real inbox/phone. **Owner**: project
owner.

## Responsible gaming / eligibility (from Phase 6)

### 7. Rolling-window spend tracking and loss-limit enforcement at settlement — closed in Phase 8
**Status**: Implemented and enforced. **Evidence**: ADR-023
"Server-Enforced Rolling-Window Spending & Loss Limits";
`EligibilityService.assertCanStake`/`assertCanDeposit` now run real
rolling-window checks (`STAKE_LIMIT`/`DEPOSIT_LIMIT`/`LOSS_LIMIT`), called
from inside `MatchStakesService.confirmStake`'s transaction (after the
existing wallet row lock — see ADR-023 "Enforcement point") and from
`DepositsService.create`. `ChallengesService.accept` also now checks the
*opponent's* eligibility, closing a real pre-existing gap found during
the Phase 8 audit (a self-excluded/over-limit opponent could previously
accept an incoming staked challenge unchecked). Covered by
`test/responsible-gaming-limits.e2e-spec.ts` (12 tests, real Postgres,
including a genuine double-`settle()` call proving no double-counting on
retry) and `eligibility.service.spec.ts` (16 unit tests); both passing
locally and verified green in CI (see the Phase 8 report for the commit
SHA and run URL). **Residual limitation, not closed by this item**: see
#18 below — the `DEPOSIT_LIMIT` rolling check has a documented,
accepted concurrency gap specific to async provider-webhook completion.
**Severity**: N/A (implemented, tested, verified). **Owner**: N/A.

### 8. Self-exclusion has no lift path — by design, preserved
**Status**: Intentional, permanent, verified unchanged. **Evidence**:
grep for any lift/unlift method across `src/eligibility/` and every
admin controller finds none (checked again during the Phase 7 audit —
unchanged from Phase 6); ADR-021 "Self-exclusion: permanent, with no
lift path anywhere". **Do not close this item by adding a lift path**
without a separately-approved, carefully designed compliance process —
see ADR-021's "Alternatives Considered". **Severity**: N/A (this is the
correct, verified state). **Owner**: N/A unless a compliance-officer
process is separately approved.

### 9. Two independent real-money activation flags — verified still independent
**Status**: Verified correct as of Phase 7's audit. **Evidence**:
`REAL_MONEY_GAMING_ENABLED` and `ELIGIBILITY_POLICY_CONFIGURED` both
default `false` in `apps/api/src/config/env.validation.ts`; both are
checked independently in `EligibilityService`
(`src/eligibility/eligibility.service.ts`); CI sets both `true` only to
exercise the engine against test wallets (see the comment in
`.github/workflows/ci.yml`). **Severity**: N/A (verified healthy).

### 10. Production activation requires a real security/financial/operational review
**Status**: Not started — out of scope for any implementation phase by
definition; this is a human review, not code. **Severity**: High before
any real launch. **Owner**: project owner.

## Verification / engineering (from Phase 6, re-verified in Phase 7)

### 11. Local e2e tests requiring Redis
**Status**: Verified still accurate. As of the Phase 7 audit: 15 backend
e2e spec files; `matchmaking.e2e-spec.ts` explicitly guards itself with
an "is Redis reachable" precondition and throws/skips its whole suite
locally when it isn't (this sandbox has no Redis installed — a
pre-existing, documented local-only limitation). CI's real Redis service
container exercises this suite for real on every push; a real GitHub
Actions run is always the authority on whether it actually passes, not
a local skip. **Severity**: N/A locally; verified passing in CI.

### 12. Two real pre-existing race conditions found during the Phase 7 audit — fixed
**Status**: Fixed in Phase 7, unrelated to Checkers itself.
1. `MatchTimeoutService.expireWaitingMatches`/`expireChallenges` ran a
   bulk `updateMany` keyed only on `id`, with no `status` guard —
   unlike every other conditional transition in the codebase. A
   match/challenge that transitioned in the narrow window between the
   sweep's read and write could be wrongly overwritten. Fixed by making
   each transition a per-row, status-conditioned `updateMany` (mirroring
   `abandonDisconnectedMatches`'s existing pattern), so a row that
   already moved on is left alone and the follow-up settlement/emit only
   fires for a row this tick actually transitioned.
2. `ChallengesService.accept` emitted `challenge:resolved` *inside* the
   transaction callback, before commit. Fixed by moving the emit to
   after the transaction resolves.

Both fixed and reverified against the existing `matches.e2e-spec.ts`/
`match-stakes.e2e-spec.ts`/`realtime.e2e-spec.ts` suites (47 tests, all
passing) before any Checkers-specific work began. See the Phase 7
report for commit details.

### 13. No turn/move timer — closed in Phase 9
**Status**: Implemented and enforced. **Evidence**: ADR-024
"Server-authoritative turn timers". `Game.turnTimeoutSeconds` (a
per-game catalog value, both seeded games set to 60s) drives
`Match.turnDeadlineAt`, refreshed on every accepted move (including each
step of a Checkers multi-jump continuation) and checked by
`MatchTimeoutService.expireTimedOutTurns`/`processTurnTimeout`, which
locks the same `Match` row `MatchesService.submitCommand` already locks
— so a move racing a timeout can never both win, and the mechanism is
multi-instance-safe and restart-safe by construction (the deadline is a
real column, not an in-memory timer). Covered by
`test/match-lifecycle.e2e-spec.ts` (expiry, race-with-a-real-move,
duplicate-processing idempotency, deadline refresh) and
`test/checkers.e2e-spec.ts` (multi-jump preserves/bounds the timer
correctly) — both passing locally against real Postgres; verified in
CI. **Severity**: N/A (implemented, tested, verified). **Owner**: N/A.

### 14. Matchmaking's "already in a match" check ignores `WAITING` — closed in Phase 9
**Status**: Implemented and enforced. **Evidence**: ADR-024
"Duplicate-match prevention". `MatchmakingService.join`'s advisory check
now includes `WAITING`/`READY`, not just `ACTIVE`; the authoritative
guard is a new `MatchesService.createMatchGuarded` (sorted Postgres
advisory transaction locks per involved user, then a conflict check,
then the match creation — all in one transaction), used by both
matchmaking's post-pop step and `ChallengesService.accept`, closing the
race between two concurrent match-forming attempts sharing a user
(previously possible across matchmaking and challenge-accept, or two
concurrent challenge-accepts). Covered by
`test/match-lifecycle.e2e-spec.ts` (concurrent challenge-accepts sharing
a user; the WAITING-blind case) and `test/matchmaking.e2e-spec.ts`
(real-Redis stale-queue-recovery test — a popped-but-conflicting user is
excluded, a popped-and-still-free user is safely re-queued, not
dropped). **Severity**: N/A (implemented, tested; the Redis-dependent
test is verified in CI only — see item 11). **Owner**: N/A.

### 15. `match-timeout.service.ts`'s own doc comment is stale — closed in Phase 9
**Status**: Fixed. **Evidence**: the class doc comment no longer claims
an expired `WAITING` match is "currently unreachable in practice" — it
now accurately states a staked match genuinely reaches and can expire
from `WAITING` (unchanged logic; this was always a real, tested path).
**Severity**: N/A. **Owner**: N/A.

## Game platform (from Phase 7, substantially addressed in Phase 9)

### 16. `GameResult` is binary (winner-or-draw, no reason) — substantially addressed in Phase 9
**Status**: The platform-level complaint (no way to represent
resignation/timeout/agreed-draw *anywhere* in the shared contract) is
closed. **Evidence**: ADR-024 "Terminal-outcome semantics: extend
`MatchTerminationReason`, not `GameResult`" — `MatchTerminationReason`
gained `RESIGNATION`/`TURN_TIMEOUT`/`DRAW_AGREED`, which combined with
the pre-existing `winnerUserId`/`resultIsDraw` now distinguishes every
outcome required (normal win, board draw, resignation, timeout,
disconnect forfeit, stake-commit cancellation, agreed draw) without
touching the `GameModule`-facing `GameResult` interface itself — a
deliberate choice, since `SettlementService` and both game modules
needed zero changes. **Remaining, narrower nuance, deliberately not
addressed**: Checkers' own internal distinction between "no legal move"
and "no remaining pieces" still lives only in its private state, not in
the shared contract — unchanged from Phase 7, genuinely optional future
work if a game ever needs to expose it beyond its own state.
**Severity**: Low (the narrow remainder). **Owner**: a future phase, if
a game actually needs it.

### 17. No resign or draw-offer command type — closed in Phase 9
**Status**: Implemented. **Evidence**: ADR-024 "Resign and draw offers".
`MatchCommand.type` now accepts `RESIGN`/`DRAW_OFFER`/`DRAW_ACCEPT`/
`DRAW_REJECT` alongside `MOVE` (no schema change was needed — `type` was
already a free-form column), all processed inside the exact same
row-locked transaction as a move. New `Match.pendingDrawOfferByUserId`/
`pendingDrawOfferExpiresAt` columns; new `GameModule.supportsResignation`/
`supportsDraws` capability flags (both true for Tic-Tac-Toe and
Checkers). Mobile UI: `MatchActionBar`/`DrawOfferBanner` (new shared
widgets under `core/match/widgets/`, reusing the Phase 7 design system),
wired into both `TicTacToeScreen` and `CheckersScreen`. Covered by 8 new
backend e2e tests (idempotent resign, non-participant rejection, late
resignation not overwriting a real result, draw offer/accept/reject,
self-accept rejection, duplicate-offer rejection, expiry, implicit
withdrawal via a move) and 8 new mobile widget tests — all passing.
**Severity**: N/A (implemented, tested, verified). **Owner**: N/A.

## Responsible gaming / eligibility (from Phase 8)

### 18. `DEPOSIT_LIMIT` rolling check has no wallet-lock-equivalent concurrency guarantee
**Status**: Accepted, documented limitation — not a bug, and not
something Phase 8 attempted to fully close. **Evidence**: ADR-023
"Deposit-limit rolling check: a documented, accepted concurrency
limitation". Deposit completion is driven by an asynchronous Monime
webhook, so — unlike a stake confirmation, which holds the user's wallet
row lock for the whole eligibility check — there is no request in flight
at the moment a deposit actually completes against which a lock could be
held. The check still correctly blocks *initiating* a new deposit once
the rolling sum of already-**completed** deposits would exceed the
limit; it just cannot guarantee two deposits racing through completion
at the same instant can never together exceed the limit by a small
margin. **Severity**: Low — bounded by the per-deposit maximum, and
real-money gaming/deposits stay disabled by default regardless (see #9).
**Owner**: a future phase, only if a stronger guarantee is ever required
(e.g. by re-checking the rolling sum again inside the webhook-completion
transaction itself and reversing/flagging an over-limit completion after
the fact).

### 19. Rolling-window length is a fixed platform parameter, not user-configurable — by design, preserved
**Status**: Intentional, verified as implemented. **Evidence**: ADR-023
"The rolling window is a fixed platform parameter, not user-configurable";
`RESPONSIBLE_GAMING_WINDOW_HOURS` lives in server config, not on
`ResponsibleGamingRestriction`, and has no corresponding user-facing
control. **Do not close this item by adding a per-user window** without
re-deriving why that would reopen the "shrink your own window to evade a
limit" bypass ADR-023 closes. **Severity**: N/A (correct, verified
state). **Owner**: N/A.

## Game platform / launch readiness (from Phase 10)

### 20. Dice real-money launch is not authorized — owner/legal decision
**Status**: Blocked (external/legal). **Evidence**: ADR-025
"Implementing versus launching"; the Dice seed migration
(`20261019120000_seed_dice_game`) inserts the catalog row with
`enabled = false`. Dice is a pure game of chance, unlike Tic-Tac-Toe and
Checkers. Whether real-money games of chance are lawful for PlayLe's
intended operation, and whether the payment provider's merchant terms
permit them, are unconfirmed — Phase 10 neither answers nor assumes
either (see also #3). **Dependency**: owner obtains legal and
payment-provider confirmation; separately decides when to enable the
`dice` catalog row (a deliberate catalog change — no tooling was added
for it in Phase 10). **Severity**: High before any enabling, especially
for real money; no impact while the game stays disabled. **Owner**:
project owner, pre-launch.

### 21. Dice outcomes are not independently verifiable — accepted limitation
**Status**: Accepted, documented. **Evidence**: ADR-025 "Fairness
limitations". Rolls come from a server-side CSPRNG
(`crypto.randomInt`); there is no commit-reveal or other verifiable-
randomness protocol, so players must trust PlayLe. Dice must never be
described as "provably fair" in the UI or in marketing. A commit-reveal
scheme would be a separate design (own ADR) and phase. **Severity**:
Medium for trust/regulatory perception; Low for correctness. **Owner**: a
future phase, only if verifiability becomes a requirement.

### 22. Dice mobile UI has not been visually verified on a real device
**Game & Device Acceptance (2026-11-28)**: automated coverage now spans every
game screen on 7 device configurations at three text sizes, and four layout
defects it found are fixed (see docs/development/GAME_DEVICE_ACCEPTANCE.md).
**Still open**: no physical-device or emulator run; the checklist in that
document is the owner's.
**Status**: Open. **Evidence**: Phase 10 had no Flutter/Android tooling or
device available; widget tests verify behavior (turn states, server-
authoritative dice and results, reduced motion, small-screen layout) but
not visual quality. **Remaining steps**: run the debug build on an
Android device or emulator at a few screen sizes and with reduced motion
on; check die-face legibility and pip correctness, the roll interaction
and tumble animation, contrast, touch-target size, and the
waiting/rejected/timeout/resignation/win/loss/draw states; adjust
`apps/mobile/lib/features/dice/` if needed. **Severity**: Medium (product
quality is a first-class acceptance criterion). **Owner**: project owner
or whoever has a device.
**Phase 11 update (still OPEN)**: Phase 10 was merged (PR #1, merge commit
`d051115`) and CI-verified. Phase 10/11 added evidence from a **Chrome
preview** (the real `DiceScreen`/`AppTheme` rendered headlessly at 320×640
and 390×844 from fixture states, Arial standing in for Roboto) and widget
tests — neither is an Android device check, so the remaining steps above
are unchanged. Not yet seen at all: the roll/tumble animation in motion,
reduced-motion behavior on a device, and large system font sizes on a
device.

## Repository hygiene (found during Phase 10 environment recovery)

### 23. `npm audit` reports 8 high-severity findings — remediation not yet done
**Status**: Open; deliberately not remediated in Phase 10. **Evidence**:
two chains, both through devDependencies: `eslint-config-next` →
`@next/eslint-plugin-next` → `fast-glob` → `micromatch` → `braces`
(stack-exhaustion DoS, GHSA-vfj7-8cjw-p6xm) in the admin app, and
`prisma` CLI → `@prisma/config` → `deepmerge-ts` (stack exhaustion,
GHSA-ggr8-5vv4-36mx) in the API. `npm audit`'s suggested "fixes" are a
downgrade (`eslint-config-next@14.2.35`) and a major upgrade
(`prisma@7.10.1`), so none was applied. **Severity**: Low-Medium (build/
CLI tooling processing no user input; exploitability untested). **Owner**:
a separate, controlled dependency-remediation task with CI.
**Phase 11 disposition (still OPEN, decision recommended — nothing was
changed)**: the audit was reproduced exactly (8 high, from two advisories).
- **GHSA-vfj7-8cjw-p6xm, `braces` ≤ 3.0.3 (5 findings: `braces`,
  `micromatch`, `fast-glob`, `@next/eslint-plugin-next`,
  `eslint-config-next`)**: the advisory lists **no patched version** and
  3.0.3 is the latest published, so no update or override can fix it.
  Exposure: glob patterns come from the ESLint plugin's static config while
  linting the repo's own files; nothing reaches it from a request. DoS-class
  (crash). **Recommendation**: accept; re-run `npm audit` on each dependency
  update and revisit when a patched release appears.
- **GHSA-ggr8-5vv4-36mx, `deepmerge-ts` < 8.0.0 (3 findings: `deepmerge-ts`,
  `@prisma/config`, `prisma`)**: patched in 8.0.0, but `@prisma/config`
  6.19.3 pins 7.1.5 exactly; only Prisma 7.x uses 8.x — a major upgrade not
  taken merely to clear an audit. A scoped `overrides` entry was tried in a
  scratch copy (scoped, global, and with `npm update`): npm 10.9.8 kept 7.1.5
  every time, and running npm on this lockfile rewrites 37 unrelated lines of
  metadata flags. Exposure: the repo has no `prisma.config`, so Prisma's
  config loader only merges its own defaults. **Recommendation**: accept
  until a dedicated Prisma 7 upgrade phase (with migration/e2e verification).
- Reasoning above is exposure analysis, not "it's only a dev dependency".
  Full detail: `PHASE_11_REPORT.md`, Stage 3.

### 24. No Phase 8 or Phase 9 report exists in `docs/development/`
**Status**: Open. **Evidence**: `CLAUDE.md` and `README.md` refer to "the
Phase 9 report" for exact test counts, verification results and the CI
run URL, but `docs/development/` only holds the Phase 6 and Phase 7
checklists. For Phase 9, a green CI run on commit
`085dfd3973582d2185405abf06c39f283ec9d926` was verified directly via the
GitHub API (run 38437718801: Admin, Backend and Mobile all succeeded).
**Severity**: Low (documentation gap). **Owner**: whoever next maintains
the phase documentation.
**Phase 11 update — CLOSED**: `PHASE_8_REPORT.md`, `PHASE_9_REPORT.md` and
`PHASE_10_REPORT.md` now exist (plus `PHASE_11_REPORT.md`), written only from
Git history and GitHub Actions data, each separating implemented / locally
tested / CI verified / visually inspected / device verified / outstanding.
Finding recorded there: Phase 8's first commit `1becc31` failed the Admin
job and was CI-verified green only on `08eafbc`. Where the repo's older
prose claimed local test passes, the reports say "claimed, not reproduced".

### 25. Shared match chrome may overflow on narrow screens — unverified on a device
**Game & Device Acceptance (2026-11-28)**: automated coverage now spans every
game screen on 7 device configurations at three text sizes, and four layout
defects it found are fixed (see docs/development/GAME_DEVICE_ACCEPTANCE.md).
**Still open**: no physical-device or emulator run; the checklist in that
document is the owner's.
**Status**: Open, pre-existing (not introduced by Phase 10). **Evidence**:
running the Dice widget tests at a 390 px phone viewport with Flutter's
test font (roughly twice as wide as a real font) produced `RenderFlex`
overflows in two *shared* widgets: `MatchStatusBar` (the "Opponent
disconnected" row, `core/match/widgets/match_status_bar.dart`) and
`MatchStakeStatusBar` (the entry/pool row). Checkers' tests avoid it only
because they run at the default 800 px width. Both widgets are fixed-size
rows with no flexible children, so they are the likeliest place for a real
overflow on a narrow phone, a large system font size, or a long countdown
string. Real-device impact is **not verified**; the test font exaggerates
it. Phase 10 worked around its own part (the Dice status-bar `leading` is
icon-only) and runs only those two tests at the default viewport.
**Severity**: Low-Medium (all games share these widgets). **Owner**: a
future UI-polish task: make both rows wrap or flex, then run every game
screen test at a phone-width viewport.
**Phase 11 update — fixed at the widget level; real-device check still OPEN
(see #22)**: `MatchStatusBar`, `MatchStakeStatusBar`, `DrawOfferBanner`,
`FinancialResultBanner` and the Dice roll rows now wrap or flex instead of
overflowing. Evidence: a new test matrix
(`apps/mobile/test/core/match/match_chrome_layout_test.dart`) at 320 and 390
px × 1.0/1.5/2.0× text scale covering the shared widgets and the Tic-Tac-Toe,
Checkers and Dice screens — 47 of its 60 cases failed before the fix and all
pass after; the two Dice tests moved to the wide viewport now run at phone
width again; a geometry test (verified to fail without its fix) guards the
status bar spanning the full width; a Chrome preview re-render of the
**Dice screen only** confirmed no visual regression at normal sizes (the
Checkers and Tic-Tac-Toe screens share these widgets but were covered by the
widget matrix only, not rendered). The test font is ~2× wider than a real
one, so this is a stricter bar than a device, but it is not a device check.

### 26. One-sided `PENDING` stake on a cancelled match was never retried by crash recovery
**Status**: The recovery gap is **FIXED and merged** — PR #3, merge commit
`7f71c75b974cc64065c3b8f7fad69f6662333ab8` on `main`; CI on that merge commit
(run [39267449267](https://github.com/Ahmed004-art/playLe/actions/runs/39267449267))
passed all three jobs, including the Backend "Unit + e2e tests" step. **The
entry stays OPEN for a residual**: the cause of the original intermittent CI
failure that led to this finding (below) was never established.
**E2E isolation (PR #4, merged)**: to remove the race class described under
H1 below, PR #4 (test-only; merge commit
`58830b229eafec86e80ad40168e654b60f544c8f`, head `6af1cf2`) made
`apps/api/vitest.config.e2e.ts` run e2e files one at a time
(`fileParallelism: false`) and set `MATCH_TIMEOUT_SWEEP_INTERVAL_MS` and
`NOTIFICATION_DISPATCH_SWEEP_INTERVAL_MS` to one hour via `test.env` (this
overrides the 2000 ms CI exports), so no background sweep can act on another
test's rows. No e2e test relied on a timer — each drives its transitions with
an explicit `sweep()`/`processTurnTimeout()`/`dispatcher.sweep()` — so no
existing test or assertion was changed. Added: `test/e2e-isolation.e2e-spec.ts`
(guards the override; no database) and `src/matches/match-timeout.timer.spec.ts`
(fake-timer unit spec that the service still schedules `sweep()`, survives a
rejecting sweep and stops on destroy). CI: PR run
[39470583275](https://github.com/Ahmed004-art/playLe/actions/runs/39470583275)
and the post-merge run on `main`
[39472049599](https://github.com/Ahmed004-art/playLe/actions/runs/39472049599)
passed Backend (including the Postgres/Redis e2e step), Admin and Mobile. **This
is not proof of cause or of a fix**: each is one green run of an intermittent
failure, the job logs are still not accessible, and the e2e suite no longer
exercises the real interval timer (only the unit spec does).
**How it was found**: while investigating an intermittent Backend e2e failure
on PR #2. That investigation was first recorded as its own entry on PR #2's
branch (open, cause unknown); it is merged into this one so the register has a
single item 26 — the failure's details are preserved under "The original CI
failure" below.
**The gap (confirmed by reading the code and by a unit test that failed
before the fix and passes after)**: a match can be cancelled while only
*some* players had held (stake-commit timeout). `MatchStakesService.
confirmStake` makes a stake `ACTIVE` only when every player has held, so such
a stake stays `PENDING`. `SettlementService.settle` marks a failed attempt
`SETTLING → FAILED` (and `SETTLING` is only ever set from `ACTIVE`), and
`MatchTimeoutService.recoverStuckSettlements` only selected `ACTIVE`/
`SETTLING`/`FAILED` stakes. `expireWaitingMatches` flips the match to
`CANCELLED` and calls `settle()` as two separate, non-atomic steps, and
swallows a `settle()` failure after logging it. So a crash or transient
failure between those two steps left the holders' funds stranded: still held,
stake `PENDING`, match `CANCELLED`, no automatic retry, and no manual settle
path (`settle()` is only called from the match-command path and the timeout
service). `ADR-018`'s diagram shows a `PENDING → FAILED → retried` edge that
the code never implemented.
**Reconciliation, corrected**: `ReconciliationService.runOnce()` *would*
report such a stake as `MISSING_SETTLEMENT` (any terminal match whose stake
has no settlement, regardless of stake status). But it is admin-triggered,
never scheduled, and read-only by design — **detection alone does not repair
it**. (`ORPHANED_HOLD` does not catch it: that check omits `PENDING`.)
**Fix** (`apps/api/src/matches/match-timeout.service.ts`,
`recoverStuckSettlements` only): additionally select a stake whose status is
`PENDING`, whose match is `CANCELLED`, and that has no settlement. Safe
because `settle()` is idempotent (it returns an existing settlement, and the
unique `Settlement.matchStakeId` resolves races); for a `CANCELLED` match it
refunds only players whose `heldAt` is set, and `heldAt` is written in the
same transaction as the `STAKE_HOLD` ledger entry, so a refund can never
exceed a real hold. A `PENDING` stake on a `COMPLETED`/`ABANDONED` match
(where `settle()` would treat every player as having staked) or on a live
match is deliberately **not** selected. No change to settlement math, the
ledger, wallets, eligibility, the schema or any flag.
**Tests**: `src/matches/match-timeout.recovery.spec.ts` (unit; runs locally):
7 cases pinning which stakes are retried and, as importantly, which are never
touched — 3 failed before the fix, all 7 pass after. An end-to-end test in
`test/match-stakes.e2e-spec.ts` (needs Postgres/Redis — **CI only**, not
run locally) creates a staked match, lets exactly one player hold, performs
the `WAITING → CANCELLED` transition without its `settle()` (the crash
window), runs the existing sweep, and asserts the refund exactly once, stake
`REFUNDED`, ledger/balance consistency, idempotence and a clean
reconciliation; a second e2e case asserts a one-sided stake on a still-
`WAITING` match is left untouched. Both e2e cases have since run in CI — on
PR #3's head (run [39263902816](https://github.com/Ahmed004-art/playLe/actions/runs/39263902816))
and on `main` (run 39267449267) — and the Backend "Unit + e2e tests" step
passed both times. Per-test lines are not visible (job logs need a GitHub
login), so their individual passes are inferred from the step passing and from
the absence of `.only`/`.skip` markers. That the e2e test *fails without the
fix* has never been shown by running it — only by the unit spec and by
reading the code.
**The original CI failure (cause still NOT established)**: on PR #2, run
[39258189645](https://github.com/Ahmed004-art/playLe/actions/runs/39258189645)
on `d510f26` — a documentation-only commit on top of `7a991a5`, whose run
[39256886098](https://github.com/Ahmed004-art/playLe/actions/runs/39256886098)
passed with identical code — the Backend job failed in
`apps/api/test/match-stakes.e2e-spec.ts:347` with `expected 99250n to be
100000n`. In "stake-commit timeout — cancels the match and refunds whichever
player already held", player x's available balance was still 750 short after
`matchTimeoutService.sweep()`, although line 345 had already seen the match
`CANCELLED`. Admin and Mobile passed, and the next run (39259457003, on
`d659caf`) passed. Its logs were never accessible. Two explanations fit the
code (from reading it, not from logs):
- **H1 — test race (pre-existing).** The e2e files run in parallel against one
  Postgres and each app instance runs its own timeout sweep every
  `MATCH_TIMEOUT_SWEEP_INTERVAL_MS` (2000 ms in CI). If another instance's
  sweep performs the `WAITING → CANCELLED` transition first, this test's own
  `sweep()` sees `count === 0`, skips settlement and returns, so the
  assertion can run before the other instance's `settle()` commits.
- **H2 — the recovery gap above.** The instance that cancelled the match hit a
  transient failure in `settle()` (logged as `Settlement failed for cancelled
  match …` and swallowed by `.catch`), stranding the one-sided `PENDING` stake.
**Nothing establishes that the failure was caused by the recovery gap** — it
may equally have been H1, or something else. The gap was found *while*
investigating it, and is real and fixed regardless. To settle H1 vs H2 (needs a
GitHub login — job logs are not public): open the Backend job log of run
39258189645 and search for `Settlement failed for`; present → H2 likely,
absent → H1 likely.
PR #3's recovery step closes both windows for this test on `main`: `sweep()`
ends with the recovery step, which selects a not-yet-refunded
`PENDING`/`CANCELLED` stake and calls `settle()` itself. This is now executed,
not only reasoned: PR #6 (below) added deterministic e2e cases that force
each one — a second sweep finding the match already cancelled while the first
is still inside `settle()` (H1; it reproduces the exact state the original
failure saw, `CANCELLED` with the holder 750 short), and a `settle()` that
fails once (H2) — and both passed on `main`'s code. Two `settle()` failures in
a row would still leave the stake for the *next* sweep. Other e2e tests
that call `processTurnTimeout` or `sweep()` and then assert immediately
(including the Phase 10 Dice e2e) shared the same race class; PR #4 (above)
addresses it for all of them through isolation rather than per-test edits.
**A second defect in the same scenario (found while tracing it; FIXED and
merged — PR #6)**: `MatchStakesService.confirmStake` checked `match.status ===
'WAITING'` *before*, and outside, its hold transaction. A confirm in flight
while the stake-commit timeout cancelled the match therefore committed its
`STAKE_HOLD` *after* `settle()` had refunded only the players already held and
marked the stake `REFUNDED` — that player's stake stayed in held balance with
no automatic retry (the stake is `REFUNDED` and has a settlement) and **no
reconciliation anomaly** (`ORPHANED_HOLD` skips `REFUNDED` stakes; the wallet
still matches its ledger). Separately, activation's `WAITING → ACTIVE` match
update was unconditional, so a match cancelled after the last hold could be
revived as `ACTIVE`. **This is not the cause of the original failure** — in
that test the second player never confirms. Fix (`match-stakes.service.ts`):
the hold transaction now takes `SELECT status FROM matches … FOR UPDATE` after
the wallet lock and requires `WAITING` (otherwise 422 and the hold rolls
back); the timeout's `WAITING → CANCELLED` update needs the same row, so it
either committed first or waits for the hold, and the refund that follows
sees it. Activation now updates the match conditionally on `WAITING`, before
the stake. Lock order is wallet → match; no transaction takes a match lock
then a wallet lock. No change to settlement, ledger, fees, schema, eligibility
or flags. **Tests**: `src/match-stakes/match-stakes.service.spec.ts` (unit, 4
cases — all 4 failed before the fix, pass after) and three gated e2e cases in
`test/match-stakes.e2e-spec.ts` ("stake-commit timeout racing other work").
**CI evidence**: on the test-only commit `501abd1`, run
[39478518591](https://github.com/Ahmed004-art/playLe/actions/runs/39478518591)
failed with exactly one annotated failure — the late-confirm case,
`match-stakes.e2e-spec.ts:686`, `expected 200 to be 422` (the late hold was
accepted) — while the H1/H2 cases passed. With the fix (`cf8d002`), PR run
[39500086077](https://github.com/Ahmed004-art/playLe/actions/runs/39500086077)
and the post-merge run on `main` (merge commit
`f818e6924f38fa1b0bd632778c18ef8e2b8ab226`, run
[39502831808](https://github.com/Ahmed004-art/playLe/actions/runs/39502831808))
passed Backend (incl. Postgres/Redis e2e), Admin and Mobile. Each is one run;
per-test lines are not visible without a GitHub login. **Not done**: no
database has been audited for holds already stranded this way, and nothing
repairs one — the fix only prevents new ones. Real-money gaming is off by
default, so production exposure is expected to be nil, but that is not
verified against any real database.
**In-transaction race coverage (PR #8, merged)**: the overlap test above only
reaches a competing sweep that finds the match cancelled *before* the first
refund starts. PR #8 (merge commit `b968e4a009bb39b773a441e6fdfefb5494b7c2ca`,
test commit `95226d8d2590347698ed434d15b85f4caa4bace8`; test-only, one file
`test/match-stakes.e2e-spec.ts`) adds "a recovery sweep that races an in-flight
refund waits for it, then pays nothing". It pauses the first refund *inside*
its settlement transaction (after the real `applyEntry` has written the
uncommitted settlement row, x's wallet update and the `STAKE_REFUND` entry),
captures that transaction's backend pid, starts a competing recovery sweep, and
waits — by polling `pg_stat_activity`/`pg_blocking_pids` with a 5 s deadline,
no sleeps — until Postgres reports a backend blocked by the first
(`wait_event_type = 'Lock'`, on the `settlements` insert). It then releases the
gate and asserts the competing sweep returned only after the refund was
committed, exactly once (one settlement, one `STAKE_REFUND`, balances correct),
and that the second `settle()` never reached the ledger. `finally` always
releases the gate and settles both sweeps. This is the path previously argued
only from the code; it is now exercised against real Postgres. CI: PR run
[39516269695](https://github.com/Ahmed004-art/playLe/actions/runs/39516269695)
(head `95226d8`) passed Backend, Admin and Mobile; the post-merge run on `main`
[39517060421](https://github.com/Ahmed004-art/playLe/actions/runs/39517060421)
failed its first attempt in Mobile's *Build Android (debug)* step — an
unrelated, test-only change, cause not diagnosed because the job log needs a
GitHub login — and passed all three jobs on attempt 2. One run each; the test
has not been run repeatedly, and per-test lines are not visible. It covers the
race on *current* code in one process; it does not recreate cross-process
scheduling and does not explain run 39258189645.
**Status of the historical cause: UNCONFIRMED.** The race remains the best fit
and the swallowed-`settle()`-failure explanation is weakened (no `Settlement
failed for` line, which every settlement-failure log site would have produced),
but no log line ties any event to that match.
**Stranded-stake audit — now possible (merged: PR #14,
`fix/item-26-stranded-holds`, merge commit `3689a0f`; CI on that merge commit,
run 40264069369, passed Backend, Admin and Mobile)**: a hold stranded by the
pre-PR #6 late-confirm defect was invisible to every reconciliation check (the
stake is terminal, so not `ORPHANED_HOLD`; a settlement exists, so not
`MISSING_SETTLEMENT`; the wallet still matches its ledger). The settlement
`ReconciliationService` now has a read-only `STRANDED_HOLD` check: in a
COMPLETED settlement every player with `heldAt` set must have a settlement
entry (a win, draw or refund releases every held stake), and any who does not
is reported with match, stake, settlement and user. Unit spec
`reconciliation.stranded.spec.ts` (4 of its 6 cases fail on the previous
service) and an e2e case recreating the exact pre-PR #6 end state. Nothing
repairs a stranded hold automatically - an admin decides. The audit itself
(running it against a real database) is still to do.
**Severity**: the PR #3 gap and the PR #6 defect — each Medium before any
real-money launch (money held with no automatic recovery), both now fixed.
The residual (original failure still unexplained; no audit of existing
stranded holds) — Low.
**Owner**: project owner may fetch the log of run 39258189645 and run the
search above — the only thing that would settle H1 vs H2. Before any
real-money launch, run the admin reconciliation (`GET
/api/v1/admin/reconciliation/run`) against the target database and resolve any
`STRANDED_HOLD` it reports.

### 27. Completion webhook amount/currency validation — implemented; the Monime paid-amount field is unverified
**Status**: The gap is closed in code and merged - PR #12
(`test/webhook-amount-currency-validation`), merge commit `df3ad3e`; CI on that
merge commit (run 39537847094) passed Backend, Admin and Mobile. The Monime
paid-amount field itself is still unverified (below). **The gap**: `DepositsService.completeFromProviderEvent`
credits the deposit's own *stored* amount and never read an amount or currency
from the event, so a verified `deposit.completed` event for a different amount
or currency (a partial or over-payment, a different currency) would still have
credited the full stored amount for money that was not paid. Not exploitable
by a user (no client input reaches it) and unreachable today (every real Monime
webhook is rejected by the fail-closed signature check — items 1–2), but a
correctness hole that would have opened the moment signature verification
shipped.
**The contract** (ADR-019, "Completion events: the reported amount and
currency must match"): `WebhookDepositPayload` gains optional `amountMinor` (a
canonical non-negative decimal-integer **string** of minor units — never a JS
number — validated before any `BigInt` conversion) and `currency` (upper-case
3-letter code), set together by a provider that reports what was *paid*.
`processProviderWebhook` checks them before claiming or crediting. Neither
present = a provider that does not report them (fake/manual — unchanged).
Otherwise both must be present, well-formed and equal to the deposit's; if
not, the event is stored `REJECTED` and linked to the deposit, and the deposit
stays `PENDING` — not claimed, not `FAILED`, no ledger credit, no
notification, no automatic refund. A later valid event (different id)
completes it exactly once through the existing conditional claim; replaying
the same event id, rejected or not, is stopped by the unique
`(provider, providerEventId)` index and changes nothing further.
**Operators**: `PaymentReconciliationService.findRejectedCompletions` reports a
`REJECTED` `deposit.completed` event on a not-yet-`COMPLETED` deposit as an
`AMOUNT_MISMATCH` anomaly (an existing, previously unused enum value — no
migration), once per deposit, until a later valid event completes it. A real
payment that was rejected is **not** credited automatically — an operator must
reconcile it with the provider.
**Tests**: service-level (fakes, including event-id replay), Monime parser (provisional),
reconciliation unit spec, and database-backed e2e cases in
`test/wallet.e2e-spec.ts` and `test/payments-phase6.e2e-spec.ts`. The e2e
cases need Postgres and were **not run locally** (no database on the
development machine, by design) — they are verified by CI (run 39537847094 on
the PR #12 merge commit).
**OPEN — the Monime paid-amount path is provisional and unverified**:
`MonimeProvider` completes a deposit only when `data.progress.totalPaymentSum`
(`{ currency, value }`, integer minor units) is present and well-formed;
otherwise the payload is null, the event is stored `IGNORED` (an
`ORPHAN_PROVIDER_EVENT`) and nothing is completed. It deliberately never uses
`data.amount` (the payment code's *configured* amount) in place of what was
paid. These field names come from Monime's public documentation, not a
captured delivery, and that documentation is internally inconsistent and
silent on partial/over-payments. **Required before the parser is considered
final**: capture one real Test-mode `payment_code.completed` delivery and
verify (a) the actual paid-amount field and name, (b) whether the paid amount
can differ from the configured one, (c) the currency fields, (d) whether our
own reference or only the payment-code id is echoed. The provisional parser
tests in `monime.provider.spec.ts` must be re-checked against that payload.
**`caph` compatibility pass (merged: PR #13, `fix/monime-test-webhook-compat`,
merge commit `634adf9`; CI on that merge commit, run 40262242946, passed
Backend, Admin and Mobile)**: requests now pin
`Monime-Version` (default `caph.2025-08-23`, validated against the documented
values; the Space's webhook must use `apiRelease: "caph"` to match) and send
`mode: "one_time"`; the paid amount is read from every documented location
(`progress.totalPaymentSum`, `processedPaymentData.amount`, `paymentData.amount`)
and fails closed on a malformed location or a disagreement; `payment.*` and
`payment_code.processed` are deliberately not mapped to a credit; and a
rejected delivery now logs header **names**, body size and the claimed event
(never values) so the signature header can be found on a real Test-mode
delivery. **Established from the official `caph` documentation** — the webhook
verification method is `HS256` (caller-supplied secret, 32–256 characters) or
`ES256`; **not** established anywhere public — the signature header name, its
value format, the signed bytes, the encoding, any timestamp tolerance, and the
real `caph` completion payload and event names. Signature verification
therefore stays **fail-closed** (nothing is guessed), and
`MONIME_WEBHOOK_SECRET` is still unused. The signature header NAME is now
documented (`Monime-Signature`, "cryptographic signature with timestamp") and a
rejected delivery logs whether it was present. **Fixed**: an unauthenticated
delivery used to be answered 200 while nothing was stored for it (silently
dropped, never retried); it is now answered **401** so the sender retries and
alerts, and a retry with a valid signature completes the deposit exactly once
(ADR-019, "Response codes"). Test-mode webhooks cannot be created through the
API (`403 Test mode is not supported for this endpoint: '/v1/webhooks'`); the
Monime dashboard's Test-mode "Create Webhook" form is the supported route.
**Capture attempt (2026-10-26) — no delivery**: a Test webhook was configured
through that dashboard form against a capture receiver behind an ngrok tunnel.
The tunnel stayed up and pointed at the receiver, and ngrok's own inspector
recorded **zero inbound requests** over the whole window - not even one to a
wrong path - so Monime made no delivery attempt at all; nothing on the PlayLe
side was involved. Why is not established (the dashboard form has no event
selector and the docs do not say which events a dashboard webhook receives, nor
how a Test payment code is completed). Next step is Monime's, via the only
documented developer contact (`dev@monime.io`): how does a Test-mode webhook
receive events, and how is a Test payment code completed?
**The Monime integration remains NOT production-ready**: signature
verification still always fails closed (items 1–2), this paid-amount path is
unverified, and business-model eligibility is unconfirmed (item 3).
**Severity**: High before any live Monime deposit (it would credit unpaid
money), none today. **Owner**: project owner — the same captured Test-mode
webhook that unblocks item 1 settles this.

---

This file is updated whenever a phase's audit or implementation work
surfaces a new durable item, or resolves an existing one with evidence.
See the current phase's own report for what that phase specifically
did; this file is the accumulated cross-phase picture.

### 28. Provider events that stay `RECEIVED` — recovered on redelivery (Phase 13 PR 2), now reported (PR 3)
**Status**: Closed in code and merged - PR #22
(`feat/phase-13-reconciliation-monitoring`), merge commit `cea99f9`; CI on that
merge commit (run 40571951006), including the database-backed e2e cases, passed
Backend, Admin and Mobile. **The gap**: a webhook's `ProviderEvent` is stored `RECEIVED`
before any money moves. PR 2 made a redelivery of an unfinished event with the
same type and payload process it again, but an event whose provider never
retries — or retries with different content, which is never processed — stayed
`RECEIVED` forever with nothing reporting it.
**The fix** (detection only): `PaymentReconciliationService.runOnce` now also
runs `findStaleReceivedEvents`, which reports every event still `RECEIVED` and
*strictly* older than `PROVIDER_EVENT_STALE_AFTER_MS` (default 15 minutes;
validated 5–45 minutes — far above the 15 s a money transaction can run, below
the 60-minute stuck-withdrawal threshold) as a `STALE_PROVIDER_EVENT` anomaly.
It never reprocesses an event or touches a deposit, withdrawal, wallet or
ledger row. One anomaly per related deposit/withdrawal (found through the
payload's provider reference), and one per event when nothing matches, keyed on
`details.eventKey` (`provider/providerEventId`) with a JSON-path lookup so
unrelated events are never folded together. Dedupe is against OPEN anomalies
only: resolving one while the event is still stale raises a new one on the next
run. Visible through the existing `/admin/payment-reconciliation` API; one
additive enum migration (`20261027160000_phase13_stale_provider_event_anomaly`),
no new table.
**Still open**: reconciliation is on-demand (nobody is paged — an admin has to
run it); there is no admin UI for payment anomalies (API only); an anomaly
stays OPEN after its event is later recovered until an admin resolves it; an
anomaly grouped on a deposit/withdrawal does not distinguish a second stale
event that appears after the first was resolved from one already counted;
nothing automatically re-drives or fails a stale event — that needs the
provider's redelivery or an operator.

### 29. A payout HTTP error of any status was treated as a definite failure
**Status**: Fixed and merged - PR #24 (`fix/item-29-ambiguous-payout`), merge
commit `5976f67`; CI on that merge commit (run 46053307279) passed Backend,
Admin and Mobile (ADR-019, "Only an established failure releases a payout
hold"). **The defect**: `MonimeProvider.initiatePayout` mapped
every non-2xx answer to `FAILED`, which released the hold although a payout
might have been created. Fixing it also closed: success responses naming no
payout being trusted; an admin releasing a hold while a request was in flight,
interrupted or unresolved; and `submitPayout` being able to send a second
request under a new idempotency key.
**Still open (Monime)**:
- A payout with no stored reference cannot be checked or matched to a webhook.
  Its funds stay held with no in-app way to release them. Needed: a documented
  lookup by our metadata or idempotency key, or confirmation of same-key replay
  (including after 24 h).
- Whether `failed` is final, and whether any error status guarantees no payout
  (429 is documented as "Nothing happened" but is not relied on), are
  unconfirmed. The response and status shapes are from documentation, never
  from a real payout.
- A payout with no stored reference cannot be polled. The recovery sweep
  (item 32) polls in-progress payouts that have a stored reference
  (`refreshPayoutFromProvider` -> `checkPayoutStatus`), but one without a
  reference is never polled and stays held (see the first bullet).
**Before deploying to any database that has run Monime payouts**: attempts
written by the old code as `FAILED` after an HTTP error look like proven
failures. Review `PAYOUT_SUBMIT` rows with status `FAILED` whose
`failureReason` starts "Monime rejected the payout": any on an `APPROVED` or
`PROCESSING` withdrawal, and any on a `FAILED` one (that hold was already
released and the payout may have been made). No database was checked.
**Severity**: High before any live payout while the Monime questions above
and the database check remain open (the code fix itself is merged).
**Owner**: project owner (Monime questions, database check).

*There is no item 30.* Item 31 was added directly after item 29 (commit
`f253227`), and no item 30 has ever existed in this file's history. The
numbers are kept as they are so that existing references stay valid.

### 31. H1 - admin completion of an unresolved payout
**Status**: Fixed and merged - PR #25 (`fix/h1-safe-admin-completion`), merge
commit `e61ddbb`; CI on that merge commit (run 46057768980) passed Backend,
Admin and Mobile (ADR-019, "Admin completion needs provider evidence too").
**The defect**: `WithdrawalsService.complete` checked only the withdrawal's
status, so an admin could debit the hold while a payout request was in flight
or its outcome unknown; a later provider failure left the user debited for a
payout never made, and nothing in reconciliation reported it when no payout
reference had been stored.
**Still open**: a payout with no stored reference cannot be completed or
failed in-app at all (item 29). Completion trusts a provider `completed`
status, which, like `failed`, is unverified against a real payout.
**Severity**: High before any live payout while the open points above remain
(the code fix itself is merged). **Owner**: payments.

### 32. Payment recovery: polling, scheduled reconciliation, alerts
**Status**: Implemented and merged - PR #27 (`feat/payment-recovery`), merge
commit `62811ca`; CI on that merge commit (run 46072176985) passed Backend,
Admin and Mobile (ADR-019, "Payment recovery"). **Still open**: alerts are `PAYMENT ALERT` error log lines only -
nothing pages a person until a log alert or a real delivery channel is set up
in the deployment; deposits are never credited by polling (the paid-amount
field is unconfirmed, see item 27/MONIME_SETUP action 3); a payout with no
stored reference still cannot be polled (item 29). **Owner**: payments; log
alerting is a deployment task.

### 33. Production deployment and Monime Live - prepared, not yet created
**Status**: `render.yaml` and docs/deployment/PRODUCTION.md describe the
production setup; completions without a paid amount are confirmed from the
payment code (ADR-019). **Still open (owner)**: Render account and billing, a
domain with `api.` and `admin.` subdomains, Live Monime credentials and webhook,
a log alert on `PAYMENT ALERT`, Monime's written approval, legal documents, and
the Live activation decision. Monime Test mode does not support payouts, so the
first payout verification is a small Live one.

### 34. Penalty Shootout launch is not authorized - owner decision
**Status**: Implemented and seeded disabled (ADR-027). Enabling it
(`UPDATE "games" SET "enabled" = true WHERE "id" = 'penalty_shootout'`), and
any real-money use, is the owner's decision. Not verified on a physical
device. **Owner**: project owner.

### 35. Ice Hockey launch is not authorized - owner decision
**Status**: Implemented and seeded disabled (ADR-028). Enabling it
(`UPDATE "games" SET "enabled" = true WHERE "id" = 'ice_hockey'`), and any
real-money use, is the owner's decision. Not verified on a physical device.
**Owner**: project owner.

### 36. Find the Marble launch is not authorized - owner decision
**Status**: Implemented and seeded disabled (ADR-029). Enabling it
(`UPDATE "games" SET "enabled" = true WHERE "id" = 'find_the_marble'`), and
any real-money use, is the owner's decision. Not verified on a physical
device. **Owner**: project owner.

### 37. Ludo launch is not authorized - owner decision
**Status**: Implemented and seeded disabled (ADR-030). Enabling it
(`UPDATE "games" SET "enabled" = true WHERE "id" = 'ludo'`), and any
real-money use, is the owner's decision. Not verified on a physical device.
Known limitation: a player eliminated from a 3-4 player match stays in it
until it ends, so cannot start another match meanwhile. Multi-player direct
challenges are not built (3-4 player matches come from matchmaking).
**Owner**: project owner.

### 38. A suspended player's matches in play - decided
**Status**: Closed by owner decision (ADR-032, "Owner decisions"). Suspension
does not end a match in play and adds no settlement or refund behaviour: an
ACTIVE match ends under the existing rules (normally a turn-timeout loss,
settled as usual; elimination in 3-4 player Ludo), and a staked match WAITING
for stakes expires with the usual refunds. No senior-admin role: admin
accounts cannot be suspended from the dashboard. **Owner**: project owner.

### 39. Notification centre limitations (Phase 14.3)
**Status**: Partly closed in Phase 14.3.1 (ADR-033). Notifications are now
written in the action's own transaction under a savepoint, so a crash after
commit no longer loses one, and a rolled-back action leaves none; the badge
refreshes on reconnect; suspended recipients get no pushes. Still open: no
push, email or SMS delivery (alerts only while the app is open); the realtime
push itself is best-effort and not retried; notifications are kept
indefinitely (no retention or pruning). **Owner**: project owner.

### 40. Betting history limitations (Phase 14.4)
**Status**: Open, by design (ADR-034). The outcome rules exist twice - in the
API (`describeBetting`) and in the mobile detail screen
(`describeFinancialOutcome`, built from the existing financial endpoint) -
and must change together. Dates are the match's creation time, not its
settlement time. A match's dispute status is not shown in the history. There
is no admin or export view of a player's betting history, and no totals.
**Owner**: project owner.

### 41. Player reporting limitations (Phase 14.5)
**Status**: Open, by design (ADR-035). Reporters get no follow-up and cannot
list their own reports; reports carry no evidence attachments (no chat
exists yet); reports are deleted with either player's account (account
closure is not built); the admin queue has no assignment, priority or
new-report notification; an ACTIONED decision is a label - any action
(e.g. suspension) is taken separately in user management; the per-reporter
cap (20 per 24 hours) is a fixed constant. **Owner**: project owner.

### 42. Reporting: deterministic daily-limit concurrency test (deferred improvement)
**Status**: Deferred, non-blocking. Not a defect: the per-reporter advisory
lock (ADR-035, review M2) makes the daily limit correct, and the two
concurrency tests in `apps/api/test/reports.e2e-spec.ts` pass with it. The
gap is regression detection: both tests rely on the five requests
overlapping in time. Run once against the pre-fix code, the five-request test
happened to pass, and only the two-reporter test caught the race. Improvement:
have the test hold `pg_advisory_xact_lock(1451, hashtext(reporterId))` in its
own transaction and wait in `pg_locks` until the queued requests are waiting
for it before releasing. Removing the lock would then fail the test every
time. Source: final review of PR #40 (L1). **Owner**: project owner.

### 43. Reporting: graceful handling of advisory-lock wait timeouts (deferred improvement)
**Status**: Deferred, non-blocking. A report transaction waits for its
reporter's advisory lock while holding a pooled database connection, with no
wait limit of its own. In practice the social rate limit (20 per minute) and
millisecond-long lock holds keep this small. Under heavy load, though, the
wait would end in a Prisma transaction timeout (P2028) and a generic 500
instead of a clear "try again". Improvement: `SET LOCAL lock_timeout` (e.g.
2 s) or `pg_try_advisory_xact_lock` with a short retry, with a timeout turned
into a 429. The same pattern exists for the block pair lock and the
friend-slot lock. Source: final review of PR #40 (L2). **Owner**: project
owner.

### 44. Reporting: classify the description CHECK violation structurally (deferred improvement)
**Status**: Deferred, non-blocking. `ReportsService.create` maps a violation
of the `player_reports_description_length` CHECK to a 400 by looking for the
constraint name in the error message text. The code-point validation (review
M1) makes this path unreachable in practice, so it is only a safety net.
Improvement: match structured error information instead - the
Prisma/PostgreSQL error code for a check violation (`23514`) and the
constraint name from the error metadata - so the message text, which can
include row data, can never decide the response. Source: final review of PR
#40 (L3). **Owner**: project owner.

### 45. Reporting: optional review improvements (deferred, not merge blockers)
**Status**: Deferred, optional. These were recorded in the first independent
review of PR #40 as Low, non-blocking findings. None is a defect that needs
urgent action, and none is scheduled:
- **Admins reporting and deciding.** An admin account can submit a report
  and then decide it themselves. Consider refusing reports from ADMIN
  accounts, or refusing a decision by the report's own reporter. (L1)
- **Duplicates per context.** One reporter can hold one open profile report
  plus one per shared match against the same player, and can re-report as
  soon as a report is decided. Consider an overall cap on open reports per
  reporter per reported player. (L2)
- **Invisible characters.** Description cleaning keeps the LRM, RLM and ALM
  direction marks, zero-width characters and the U+2028/U+2029 line
  separators. Admin decision reasons are trimmed but not cleaned. (L3)
- **Closing the sheet mid-send.** The report sheet blocks back navigation
  while sending, but closing it by dragging or by tapping outside it has not
  been verified on the CI Flutter version. At worst the confirmation is
  lost; the report is still sent once. (L4)
- **Integration tests.** No test drives `MatchScreen` end to end to show it
  supplies the `MatchReportScope`, and none renders `LudoScreen` with several
  opponents; the scope and the shared status bar are tested directly. (L5)
- **Ludo labels.** In the "Report which player?" list, two opponents hidden
  by blocks are both labelled "A player". Consider seat or colour labels.
  (L6)
- **Expired sessions.** On a 401 the report sheet shows "session expired"
  but does not sign the player out, unlike other screens. (L7)

**Owner**: project owner.

### 46. Quick chat limitations (Phase 14.6)
**Status**: Open, by design (ADR-036). Not defects; recorded so they are
decided deliberately later:
- **No admin view.** Admins cannot see match chat, and chat is not attached
  to player reports. Only catalog messages exist, so there is no free text
  to moderate.
- **No retention policy.** Messages are kept until their match is deleted.
- **Catalog changes need a deploy.** The texts are English only, and there
  is no per-player mute (a block already hides a player's messages).
- **Fixed limits.** The rate limits (3 per 10 seconds and 60 per match, per
  player) are constants.
- **Lock waits have no timeout of their own.** The per-sender advisory lock
  wait is the same pattern as item 43.
- **Delivery is best-effort.** A missed push is recovered from
  `GET /matches/:id/chat`, which the app calls on every reconnection.
- **Not verified on a physical device.**

**Owner**: project owner.

### 47. Quick chat: deferred review findings (Phase 14.6, PR #42)
**Status**: Deferred, non-blocking. Recorded from the independent reviews of
PR #42, which approved it with minor issues. One bullet, the flaky friends
test, has since been fixed (Phase 14.7 PR A, PR #44). None of the others is
scheduled:
- **Rejected sends take the match row lock (L1).** Requests that end in a
  429, and retries of an already-sent message, still briefly take the match
  row `FOR SHARE`, and the wait has no lock timeout (see item 43). Do the
  retry and rate-limit checks before the row lock, and add a lock timeout.
- **Chat reloads after every move (L2).** The app reloads chat on every
  `match:state` push, and overlapping loads are not ordered, so an older
  response can briefly overwrite `canChat`. Reload less often, and ignore
  stale responses.
- **Unread count while the sheet is open (L3).** Messages that arrive while
  the sheet is open, and are seen there, still raise the badge.
- **Timing-dependent tests (L4).** The concurrent-send test only catches a
  missing sender lock if the requests overlap (as in item 42). No test races
  a message against the move that ends the match. Add deterministic lock
  tests with `waitForBackendBlockedBy`.
- **401 on send (L5).** It says "Check your connection" instead of signing
  the player out (as in item 45, L7).
- **Long sender names hide the message (N1).** In the bubble, the name comes
  first and the line is cut at the end, so a name of about 20 or more
  characters can hide the message. Display names can be 30 characters. Cut
  the name short separately so the message gets priority, and test that the
  message is visible.
- **Tap-through is untested (N2).** Since the bubble moved into the app bar,
  the tap-through test taps nothing under it. Test a tap on the bubble
  itself.
- **Close-button spacing (N3).** The bubble's left margin assumes the close
  button is as wide as the app bar is tall, and it assumes left-to-right
  layout. Both hold today.
- **Informational.** The per-IP `matches` throttle is shared by players
  behind one carrier IP. The database check covers the id format only, not
  catalog membership. The 10-second window uses the API's clock. A game
  module removed from the code would make chat for its old matches fail with
  a 500. Lock keys can collide, which only makes two senders wait for each
  other.
- **Flaky test - fixed (Phase 14.7 PR A).** The friends test "a send waits
  for the pair lock…" was timing-dependent: `waitForBackendBlockedBy` could
  see a blocked connection before Postgres recorded what it was waiting for.
  **Evidence:** PR #44 (merge commit `b892d92`).
  - **The helper:** `test/pg-locks.ts` now waits until every blocked
    connection reports a wait event.
  - **Lock release:** the friends and blocks race tests release their locks
    through `releaseAndSettle`.
  - **CI:** all three jobs passed on `main` at `b892d92`.
  - **Still open:** the private copy in match-stakes (item 48).

**Owner**: project owner.

### 48. Social connections: deferred review findings (Phase 14.7 PR A, PR #44)
**Status**: Deferred, non-blocking. Recorded from the independent reviews of
PR #44 (merge commit `b892d92`), which approved it; none is scheduled.
**Severity**: Low (the first two), Informational (the rest).
- **Copied lock-wait code in match-stakes.**
  - **Where:** `apps/api/test/match-stakes.e2e-spec.ts` (about lines
    617-635) has its own copy of the old `waitForBackendBlockedBy`.
  - **The flaw:** it returns as soon as a blocked connection appears, before
    Postgres has recorded the wait event. Its `wait_event_type === 'Lock'`
    check can therefore still fail at random.
  - **Why it's safe meanwhile:** its `finally` releases the gate and settles
    both sweeps, so a failure cannot leave a transaction open.
  - **Fix:** use the shared helper from `test/pg-locks.ts`. It is test-only,
    but it lives in a settlement test file.
- **A lock wait that briefly isn't `Lock`.**
  - **The gap:** `waitForBackendBlockedBy` now waits until every blocked
    connection reports a wait event. In very rare cases, a waiter can
    briefly report a different kind of wait (an LWLock wait, for example on
    the lock manager) between being queued and going to sleep. A caller's
    `'Lock'` check would then fail.
  - **The timeout message:** if a connection is blocked but never reports a
    wait event, the timeout error still says "No backend became blocked".
  - **Fix:** poll until every row reports `'Lock'`, and include the last
    rows seen in the timeout error. No assertion would be weakened.
- **Monitor 429s from username lookup in production.**
  - **The limit:** `GET /users/lookup` now has its own `social` budget per
    IP, 20 per minute by default (ADR-037). Players behind one carrier NAT
    IP share it.
  - **Before login:** the throttle runs before authentication, so requests
    without a token also count, and get 429 instead of 401 once the budget
    is spent.
  - **Older app versions:** their direct-challenge and Find-a-player lookups
    show the generic error message on a 429.
  - **Watch for:** 429 rates on this route after launch.
  - **Also check:** `TRUST_PROXY_HOPS` is set behind a load balancer, or
    every player shares one budget.
  - **If needed:** consider a per-player tracker.
- **Informational review notes (no action required):**
  - **A lock holder can outlive an abandoned test.**
    - **When:** only if the connection pool were exhausted.
    - **What happens:** `holdTransaction` could take its lock after vitest
      had given up on the test, at `RACE_TEST_TIMEOUT_MS`.
    - **Why it's harmless:** the holder's 20 s transaction timeout ends it.
      Each test uses new players, so it cannot affect another test.
    - **Optional fix:** make that timeout slightly shorter than the test
      budget.
  - **A hung request makes the test time out.** If a production bug left a
    request that never returned, `releaseAndSettle` would wait for it. The
    test would then fail at its 15 s timeout rather than with the helper's
    message. That is still a loud, correct failure.
  - **Four concurrency tests correctly keep the default timeout.** These
    are the four parallel tests in the race sections: one in the blocks
    suite's block-vs-challenge-accept race section, and three in the friends
    suite's block-vs-friend-operation race section. They run requests in
    parallel, but hold no test-owned lock and never call
    `waitForBackendBlockedBy`, so they don't need `RACE_TEST_TIMEOUT_MS`.
    Other parallel tests elsewhere in the suites also keep the default, for
    the same reason.

**Owner**: project owner.

### 49. Mobile social connections: deferred review notes (Phase 14.7 PR B, PR #46)
**Status**: Deferred, non-blocking. Recorded from the independent reviews of
PR #46 (merge commit `764cdb0`). The final review approved it with no
Critical, High, Medium or Low findings. Of the earlier review's findings,
M1 (409 refusals shown as stale), L1 (Friends lists stale after acting on a
profile) and L3 (missing tests) were fixed in the PR before merge. L2 (a
failed refresh after a successful action shows the error view, with Retry)
was accepted as is. None of these is scheduled. **Severity**: Informational.
- **The profile's Challenge wiring is untested end to end.**
  - **The gap:** Challenge appears only when the profile screen is given the
    challenge flow. The production router's `/players/:userId` route gives
    it (`app_router.dart`). `auth_routing_test.dart` builds the production
    router, but no test exercises that route, so a wiring mistake would
    silently hide Challenge.
  - **Fix:** a small test that opens the production router's
    `/players/:userId` route and checks Challenge on a friend's profile.
- **Find a player uses more of the lookup limit.** Every action in Find a
  player is followed by one more lookup, and lookups share the per-IP
  `social` limit of 20 a minute (item 48). A burst of actions could show a
  rate-limit message. Watch this with item 48's 429 monitoring.
- **Notification taps stack Friends screens.** Opening a friend notification
  pushes a new Friends screen, so repeated taps can stack several. Each one
  opens on the right tab. Consider replacing an open Friends screen instead.
- **Not verified on a physical device**, like the rest of Phase 14.

**Owner**: project owner.

### 50. Account deletion: retention decisions and accepted residuals (Phase 15, ADR-038)
**Status**: Open, non-blocking. Recorded from the independent review of
PR #50. **Severity**: Low.
- **Waiting on the lawyer:** the date of birth and past withdrawals' payout
  details (`withdrawals.destinationDetails`) are kept on a deleted account
  until the legal retention period is known. Retired usernames are kept
  too, by design. Revisit all three when the lawyer answers.
- **In-flight requests (accepted residual):** a request already past
  authentication when the deletion commits can still write afterwards (a
  deposit row, a friend request, a block, a notification or a refresh-token
  row). All are invisible to other players, and a deposit is visible to
  payment reconciliation. An optional cleanup sweep could remove the social
  and session rows.
- **A self-exclusion sent at the same moment as a deletion** is either seen
  by the deletion (which then refuses) or lands on the already-anonymized
  account, where it is kept. Either is acceptable: the player asked for both.
- **Open WebSockets are not force-disconnected**, as with a suspension:
  their next heartbeat is refused.
- **Not built:** a data export ("download my data").

**Owner**: project owner (retention), engineering (sweep).
