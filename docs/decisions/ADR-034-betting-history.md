# ADR-034: Betting history

## Status
Accepted (2026-11-29). Phase 14.4, approved by the owner.

## Context
Players could see their match history (`GET /matches`, Phase 12) and their
wallet transactions (`GET /wallet/transactions`), but not the two together:
the match history deliberately carries no money, and a ledger row does not
say which game it came from or how the match ended. The per-match
`GET /matches/:id/financial` view (Phase 5) has the stake and settlement, but
only one match at a time, with no list, filter or player-facing screen
outside the end-of-match banner.

The owner's requirements: show each finished match's stake, pool, fee,
payout and net result; tell wins, losses, draws, refunds and free matches
apart; handle pending, incomplete and refunded records accurately; **never
infer a financial outcome from the match result alone**; players see only
their own; reuse existing records and endpoints; change no wallet, ledger,
stake, payout, settlement or fee logic.

## Decision

### One new read-only endpoint
`GET /api/v1/matches/betting-history?outcome=&gameId=&from=&to=&cursor=&limit=`
(`BettingHistoryService`, `src/match-stakes/`). It reads `Match`,
`MatchStake`, `Settlement` and the caller's own `SettlementEntry` rows. It
writes nothing, calls no financial service and never touches a wallet.

**Which matches:** every match the caller played that has finished
(`COMPLETED`, `CANCELLED`, `ABANDONED`, `EXPIRED`), plus any staked match
still open (the money is committed, so it belongs here). A free match in
progress is not listed. Newest first by creation time, cursor-paged like
`GET /matches`.

**Scope:** the only user id the query uses is the caller's, from the
session; there is no parameter for whose history to read (an unknown
parameter is a 400). Only the caller's own settlement entries are loaded,
never other players' or the platform's fee entry.

### The outcome comes from the records, never the game result
`describeBetting` (`src/match-stakes/betting-history.ts`) is pure:

| Outcome | Records |
|---|---|
| `FREE` | no `MatchStake` |
| `PENDING` | a stake, but no `COMPLETED` settlement (awaiting stakes, in play, settling, or failed and awaiting recovery) |
| `WIN` | completed `WIN` settlement + the caller's `WINNER` entry |
| `LOSS` | completed `WIN` settlement + the caller's `LOSER` entry |
| `DRAW` | completed `DRAW` settlement + `DRAW_PARTICIPANT` entry |
| `REFUND` | completed `CANCELLED`/`REFUND` settlement + `REFUND_RECIPIENT` entry |
| `CANCELLED` | completed `CANCELLED`/`REFUND` settlement, the caller never committed a stake (nothing taken, nothing returned) |
| `UNRESOLVED` | anything else (e.g. an entry whose role does not match the settlement's outcome); shown, never guessed |

So a match whose game was won but whose settlement has not run is
`PENDING`, not `WIN`; a disconnect forfeit is `WIN` only because settlement
paid it as one.

### Amounts are copied, not computed
| Field | Source |
|---|---|
| `stakeAmountMinor` | `MatchStake.stakeAmountMinor` |
| `stakeHeld` | the caller's `MatchStakePlayer.heldAt` is set |
| `poolAmountMinor`, `platformFeeAmountMinor` | the `Settlement` snapshot, once completed (fee `0` on draws and refunds) |
| `payoutAmountMinor` | the caller's entry `availableDeltaMinor` |
| `netAmountMinor` | the caller's entry `availableDeltaMinor + heldDeltaMinor` |

Every settlement entry is linked one-to-one to the `LedgerEntry` that
carried it out, so these equal the ledger. The e2e tests check them against
`GET /matches/:id/financial`, the ledger and the wallet balances. Until a
settlement completes, pool, fee, payout and net are `null`, never zero.

### Filters
`outcome` (any outcome except `UNRESOLVED`), `gameId`, and `from`/`to`
(ISO instants, on the match's creation time; `from` after `to` is a 400).
Each outcome filter is the database form of the same rules, so a filtered
list never disagrees with the outcome its rows show.

### Mobile
- **Betting history** (`/betting-history`, from Account and Wallet):
  - **Rows:** each shows the outcome (colour and icon per outcome), game, opponents, date and the net result (or the stake while pending, or "Free").
  - **Filters:** outcome chips, a game dropdown from the catalog and a date-range picker. A local day range is sent as UTC instants.
  - **Pagination:** cursor-paged on scroll, with stale responses dropped when the filter changes.
- **Match finances** (`/betting-history/:matchId`):
  - **Data:** built from the existing `GET /matches/:id` and `GET /matches/:id/financial`, both of which already 404 for non-participants.
  - **Classification:** `describeFinancialOutcome` applies the same rules to the existing response.
  - **Content:** stake (and whether it was taken), pool, fee, payout, net, settlement status and date, and the game result shown separately from the money.

**Pending wording** (`pendingStage`, from the review of PR #39) uses the match status first and the stake status second:

| Pending stage | Label |
|---|---|
| waiting or ready | "Awaiting stakes" |
| active | "In play" |
| completed, abandoned or unknown | "Settlement pending" |
| cancelled or expired, with the player's stake held | "Refund pending" |
| cancelled or expired, with the stake never taken | "Cancelled - settling" |
| failed settlement | "Settlement under review" |

A finished match is never shown as in play or awaiting stakes while its settlement or refund is still to run.

An untaken stake reads "(not yet taken)", never "staked". An unresolved outcome shows "Under review" in place of every outcome amount (pool, fee, payout, net).

## Consequences / limitations
- **Two copies of the classification rules.** They exist once in TypeScript (the list) and once in Dart (the detail, from existing data). Both are tested on the same cases; a rule change must update both.
- **Date filtering uses creation time.** The date filter and the row date use when the match was created, not when it was settled. A match spanning midnight is filed under the day it started.
- **No filter for unresolved rows.** `UNRESOLVED` rows appear only in the unfiltered list. None are expected: they would indicate inconsistent records, so they are shown, not hidden.
- **Disputes aren't shown.** The dispute status of a match is not part of this view; disputes stay on their own screen.
- **No admin or export view.** There's no admin view or export of player betting histories, and no totals or summaries.
- **Nothing financial changed.** No wallet, ledger, stake, settlement or fee code changed, and disabled games remain disabled.
