# API

## How Mobile and Admin Talk to the API

Both `apps/mobile` (Flutter) and `apps/admin` (Next.js) talk to `apps/api`
(NestJS) over:

- **REST over HTTPS** for request/response operations, documented via
  OpenAPI/Swagger (served at `/api/docs` in development — see
  `apps/api/src/main.ts`).
- **WebSockets (Socket.IO)** for real-time match/matchmaking/challenge
  push, per [ADR-006](../decisions/ADR-006-realtime.md) and
  [ADR-014](../decisions/ADR-014-realtime-command-transport.md)
  (implemented as of Phase 4 — see below).

Because Flutter/Dart cannot consume the TypeScript `packages/shared`
contracts, the mobile app's request/response models are (in Phase 1 and
near-term) hand-written Dart classes kept in sync with the OpenAPI spec by
convention. The admin app, being TypeScript, can import shared types
directly from `@playle/shared`. Automatic Dart client generation from the
OpenAPI spec may be introduced later if/when the API surface is large
enough to justify the tooling (see `CLAUDE.md`, "avoid over-engineering").

## Versioning

The API uses URI versioning: all routes are prefixed `/api/v1/...`
(`CURRENT_API_VERSION` in `@playle/shared`). A new major version gets a new
prefix (`/api/v2/...`); existing versions are not broken in place.

## Standard Response Shapes

Errors use a single standard shape across the whole API (see
`packages/shared/src/http.ts` and
`apps/api/src/common/filters/http-exception.filter.ts`):

```json
{
  "statusCode": 404,
  "error": "Not Found",
  "message": "Resource not found",
  "path": "/api/v1/health",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

Validation failures (`class-validator`) populate `message` as an array of
human-readable field errors.

**Exception**: `GET /health` does not use this error envelope even when it
returns a non-2xx status. It always returns its own
`{ status, timestamp, checks }` shape (200 when healthy, 503 when
degraded) by writing the response directly rather than throwing, because
it's an infra status report, not an API error — see
`apps/api/src/health/health.controller.ts` for why routing it through the
global exception filter would discard the actual postgres/redis status.

## Validation

Every endpoint's input is validated via a global `ValidationPipe`
(`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
Unknown properties are rejected, not silently dropped-and-ignored, to fail
loudly on client/server contract drift during development.

## Documentation

OpenAPI/Swagger is generated from the NestJS controllers/DTOs via
`@nestjs/swagger` and served in development at `GET /api/docs`
(JSON at `/api/docs-json`). Every endpoint (health, and now the
authentication endpoints below) has Swagger decorators (`@ApiTags`,
`@ApiOperation`, `@ApiResponse`, DTOs with `@ApiProperty`) as part of its
definition of done, not added retroactively — this remains the standard
for every endpoint added in future phases too.

## Authentication Endpoints (Phase 2)

Full architecture: [ADR-011](../decisions/ADR-011-authentication.md).

| Endpoint | Auth required | Notes |
|---|---|---|
| `POST /api/v1/auth/register` | No | Creates an account, returns tokens (auto-login). Stricter rate limit. |
| `POST /api/v1/auth/login` | No | `{ identifier, password }` — identifier is an email or phone number. Stricter rate limit. |
| `POST /api/v1/auth/refresh` | No (refresh token in body) | Rotates the refresh token; the old one stops working immediately. |
| `POST /api/v1/auth/logout` | Yes (Bearer) | Revokes the given refresh token. |
| `GET /api/v1/auth/me` | Yes (Bearer) | The authenticated user's own safe account info. |
| `POST /api/v1/auth/change-password` | Yes (Bearer) | Revokes every session on success — re-authentication required. |
| `POST /api/v1/auth/mfa/verify` | No (MFA challenge token in body) | Phase 6. Completes a login `/auth/login` paused for an MFA challenge — `{ mfaChallengeToken, code }` (TOTP or recovery code), returns the normal token pair. |

As of Phase 6, `POST /auth/login` (and `POST /admin/session/login`)
returns `{ mfaRequired: true, mfaChallengeToken }` instead of tokens when
the account has MFA enrolled — see "Account Security Endpoints" below.

`register` and `login` return the same shape:

```json
{
  "user": { "id": "...", "email": "...", "username": "...", "role": "USER", "status": "ACTIVE", "...": "..." },
  "accessToken": "ey...",
  "refreshToken": "opaque-random-string",
  "refreshTokenExpiresAt": "2026-01-31T00:00:00.000Z"
}
```

Never expect `passwordHash` or any refresh-token hash in a response —
`UsersService.toSafeUser()` strips it server-side before any response is
built.

Authenticated requests use `Authorization: Bearer <accessToken>`.
Protected routes return `401` for a missing/invalid/expired token and
`403` for a valid token whose role doesn't satisfy a `@Roles(...)`
requirement on that route.

## Wallet, Deposits & Withdrawals Endpoints (Phase 3)

Full architecture: [ADR-012](../decisions/ADR-012-financial-architecture.md),
[ADR-013](../decisions/ADR-013-payment-provider-abstraction.md). All
amounts in requests/responses are **decimal strings of integer minor
units** (1 SLE = 100 minor units) — e.g. `"50000"` = Le500.00 — never a
JSON number. All routes below require `Authorization: Bearer <accessToken>`
unless noted.

| Endpoint | Notes |
|---|---|
| `GET /api/v1/wallet` | Own balances (`availableBalanceMinor`, `heldBalanceMinor`, `totalBalanceMinor`, `currency`). |
| `GET /api/v1/wallet/transactions` | Own ledger history, newest first, cursor-paginated. |
| `POST /api/v1/deposits` | Requires `Idempotency-Key` header. Minimum Le5 (`500` minor units), enforced server-side. |
| `GET /api/v1/deposits`, `GET /api/v1/deposits/:id` | Own deposits. |
| `POST /api/v1/withdrawals` | Requires `Idempotency-Key` header. Minimum Le5; holds the amount immediately (`availableBalanceMinor -= amount`, `heldBalanceMinor += amount`); requires admin approval before any payout. |
| `GET /api/v1/withdrawals`, `GET /api/v1/withdrawals/:id` | Own withdrawals. |
| `POST /api/v1/withdrawals/:id/cancel` | Only while `PENDING_REVIEW`; releases the hold. |
| `POST /api/v1/payments/webhooks/monime` | No auth guard (external caller) — authenticity via provider signature verification instead, which **always rejects** for the real Monime path (confirmed HMAC-SHA256 algorithm, unverified canonical string — see ADR-019, fail-closed, unresolved as of Phase 6). Routes to deposit- or payout-handling by event-type prefix. |

A deposit only reaches `COMPLETED` (crediting the ledger) via a verified
provider event — never from a client call claiming success. As of
Phase 6, a real `MonimeProvider` call (Payment Code for a deposit,
Payout for a withdrawal) is test-mode-exercisable; a deposit response
may include `paymentInstructions` (USSD code + expiry); a deposit can
also reach `EXPIRED` (`deposit.expired` webhook, no ledger effect) and
a withdrawal can sit in the new `PROCESSING` state between `APPROVED`
and its terminal outcome while a live payout is in flight — see
ADR-019.

### Admin financial endpoints (require `role: 'ADMIN'`)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/wallets/:userId` | Any user's balances. |
| `GET /api/v1/admin/ledger?userId=` | Ledger entries, optionally filtered by user. |
| `GET /api/v1/admin/deposits`, `GET /api/v1/admin/withdrawals` | Optionally filtered by `userId`/`status`. |
| `POST /api/v1/admin/withdrawals/:id/approve` \| `/reject` \| `/complete` \| `/fail` | Each requires `{ reason }` (≥10 chars), recorded against the acting admin. As of Phase 6, `approve` also submits the live payout; `complete`/`fail` additionally accept a withdrawal in `PROCESSING` (a stuck/unknown-outcome payout resolved by hand after out-of-band reconciliation) — still mandatory-reason, still audited, never a "just mark it paid" shortcut. |
| `POST /api/v1/admin/wallets/:userId/adjustments` | `{ direction: 'CREDIT'\|'DEBIT', amountMinor, reason }` — the **only** balance-editing path besides deposits/withdrawals; a `DEBIT` cannot drive the balance negative. |
| `GET /api/v1/admin/provider-operations` | Phase 6. Every outbound payment-provider call (deposit-initiation, payout submission/status checks), optionally filtered by `userId`, cursor-paginated. |
| `GET /api/v1/admin/provider-events` | Phase 6. Every inbound webhook delivery attempt, valid or not — the full raw audit trail, cursor-paginated. |

### Admin payment-reconciliation endpoints (require `role: 'ADMIN'`, Phase 6)

Full architecture: [ADR-019](../decisions/ADR-019-production-payments.md).
`PaymentReconciliationService` is distinct from Phase 5's
`GET /admin/reconciliation/run` (match-financial reconciliation, below)
— this one only ever checks deposit/withdrawal/provider-event
consistency, never match/settlement state, and never mutates money.

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/payment-reconciliation/run` | Runs all 9 anomaly checks now, persists any newly-detected ones (deduplicated against already-`OPEN` rows), and returns the report. |
| `GET /api/v1/admin/payment-reconciliation/anomalies` | List recorded anomalies, optionally filtered by `status`, cursor-paginated. |
| `POST /api/v1/admin/payment-reconciliation/anomalies/:id/resolve` | `{ resolutionNote }` (≥10 chars). Marks an anomaly resolved after the admin has reviewed/fixed the underlying issue through the ordinary deposit/withdrawal/ledger paths — never itself a money-mutating action. |

## Game Platform & Matchmaking Endpoints (Phase 4; two games as of Phase 7; lifecycle integrity as of Phase 9)

Full architecture: [ADR-014](../decisions/ADR-014-realtime-command-transport.md),
[ADR-015](../decisions/ADR-015-game-module-architecture.md),
[ADR-022](../decisions/ADR-022-checkers-game-module.md),
[ADR-024](../decisions/ADR-024-match-lifecycle-integrity.md). All routes
below require `Authorization: Bearer <accessToken>` unless noted. A
match command (a move) travels over REST, not WebSocket — WebSocket is
used only for server→client push and for joining a match's room. Every
route below is identical regardless of which game a match is playing —
`gameId` is just data; see ADR-022 for how Checkers was added with zero
changes to this surface.

| Endpoint | Notes |
|---|---|
| `GET /api/v1/games` | The game catalog — `tic_tac_toe` and, as of Phase 7, `checkers`. |
| `GET /api/v1/games/:id` | A single game's catalog entry. |
| `POST /api/v1/matchmaking/join` | `{ gameId }`. Returns `QUEUED` or, if an opponent was already waiting, `MATCHED` with the new `matchId` immediately. Rejects (409) if the caller already holds a `WAITING`/`READY`/`ACTIVE` match (Phase 9 — previously only checked `ACTIVE`). |
| `POST /api/v1/matchmaking/leave` | `{ gameId }`. Removes the caller from the queue. |
| `POST /api/v1/challenges` | `{ gameId, opponentUserId }`. Rejects self-challenge, a duplicate pending challenge between the same two users for the same game, and (Phase 9) a challenger who already holds a `WAITING`/`READY`/`ACTIVE` match. |
| `GET /api/v1/challenges` | Own sent + received challenges. |
| `POST /api/v1/challenges/:id/accept` \| `/decline` \| `/cancel` | Atomic conditional transition (`PENDING` -> target status); exactly one of two concurrent accept attempts succeeds. Accept creates the `Match` via `createMatchGuarded` (Phase 9), which also rejects if either participant already holds a conflicting match — the whole transaction (including the challenge's own status transition) rolls back, leaving the challenge `PENDING`. |
| `GET /api/v1/matches` | Own match history, cursor-paginated. |
| `GET /api/v1/matches/betting-history` | Phase 14.4 (ADR-034). The caller's own finished matches, plus staked matches still open, newest first; `?outcome=WIN\|LOSS\|DRAW\|REFUND\|CANCELLED\|FREE\|PENDING&gameId=&from=&to=&cursor=&limit=` (`from`/`to` are ISO instants on the match's creation time). Each item: `id`, `gameId`, `status`, `winnerUserId`, `resultIsDraw`, `terminationReason`, `players` (with identities, as in `GET /matches`), `createdAt`, `completedAt`, `outcome` (also `UNRESOLVED`), and `financial` (`null` for free play): `currency`, `stakeAmountMinor`, `stakeStatus`, `stakeHeld`, `settlementStatus`, `settlementOutcome`, `poolAmountMinor`, `platformFeeAmountMinor`, `payoutAmountMinor`, `netAmountMinor`, `settledAt` - amounts `null` until settlement completes. The outcome comes from the caller's own settlement entry, never from the match result. Read-only; no parameter selects another user. |
| `PATCH /api/v1/users/me/profile` | Phase 14.1 (ADR-031). `{ displayName?, avatarKey? }` - your own profile only (no id is accepted; extra fields are a 400). `displayName`: 2-30 letters (with combining marks), numbers, spaces and `. _ - '`; the words playle, admin, support, moderator, official and system are reserved as whole words ("Supporter" is fine); null or blank clears it. `avatarKey`: one of the 12 preset keys, or null. Returns `{ id, username, displayName, avatarKey }`. Profiles, summaries and `GET /auth/me` also return `avatarKey`. |
| `GET /api/v1/me/account-deletion` | Phase 15 (ADR-038). `{ eligible, blockers, mfaRequired }`. `blockers` lists what must be resolved before the account can be deleted: `WALLET_BALANCE`, `PENDING_DEPOSIT`, `WITHDRAWAL_IN_PROGRESS`, `OPEN_MATCH`, `OPEN_STAKE`, `OPEN_DISPUTE`, `RESPONSIBLE_GAMING_RESTRICTION` (an active self-exclusion or cooling-off; only an admin can delete the account then). |
| `POST /api/v1/me/account-deletion` | Phase 15 (ADR-038). `{ password, mfaCode? }` (`mfaCode` - six digits - required when two-step verification is on). 204: the account is anonymized and closed, every session ends and the username is retired; financial and match records are kept under the anonymous id. 403 for a wrong password or code (never 401); 409 when something must be resolved first. `auth` rate limit. |
| `GET /api/v1/users/:id/profile` | Phase 12 (ADR-026). A player's public profile: `id`, `username`, `displayName`, `avatarKey`, `gamesPlayed`, `wins`, `losses`, `draws` and (Phase 14.7, ADR-037) `relationship`. `404` - the same body as an unknown id - for a player who is not ACTIVE or who has blocked you. |
| `GET /api/v1/users/lookup?username=` | Phase 12 (ADR-026). Exact, case-sensitive username to `{ id, username, relationship }` (`relationship` since Phase 14.7, ADR-037). Not a search. `404` for an unknown username, a player who is not ACTIVE, or one who has blocked you - all identical. Limited by the `social` throttler since Phase 14.7. |
| `relationship` (both of the above) | Phase 14.7 (ADR-037). `{ state, requestId }`, your own relationship to that player. `state` is `SELF`, `BLOCKED_BY_YOU` (you blocked them), `FRIEND`, `REQUEST_RECEIVED` (their pending request to you), `REQUEST_SENT` (your pending request to them) or `NONE`. `requestId` is the pending request's id for `REQUEST_RECEIVED` (accept/decline) and `REQUEST_SENT` (cancel), otherwise null. There is no state for "they blocked you": such a player is a 404. A point-in-time answer; act through the existing friends and blocks endpoints, which re-check. |
| `GET /api/v1/matches/:id` | A single match, including players (each with `username`, `displayName` and `avatarKey` since Phase 14.1 - `null` for a player hidden from the viewer by a block, as in `GET /users/summaries`), state, result, `turnDeadlineAt` (Phase 9, display-only), `pendingDrawOfferByUserId` (Phase 9), and `supportsResignation`/`supportsDraws` capability flags (Phase 9). `404` (not `403`) for a non-participant. `state` is opaque and game-specific — for Checkers, see `CheckersState` in `apps/api/src/games/checkers/checkers.types.ts`. |
| `POST /api/v1/matches/:id/commands` | `{ commandId, type?, payload }` — `commandId` is a client-generated UUID, the idempotency key; a retried submission with the same id returns the original result rather than reapplying the command. `type` defaults to `"MOVE"`; Phase 9 adds `"RESIGN"`, `"DRAW_OFFER"`, `"DRAW_ACCEPT"`, `"DRAW_REJECT"` (empty `payload`), all processed inside the same row-locked transaction as a move — see ADR-024. Tic-Tac-Toe's move `payload` is `{ cell }`; Checkers' is `{ from: {row, col}, to: {row, col} }` — one command per diagonal step or jump, several per turn during a multi-jump (see ADR-022). |

### Notification endpoints (Phase 14.3 - ADR-033; the signed-in user's own only)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/notifications` | `?cursor=&limit=` (1-100), newest first. Each item: `id`, `kind`, `read`, `createdAt`, `actor` (`{ id, username, displayName, avatarKey }` or null), `matchId`, `challengeId`, `gameId`, `outcome` (MATCH_RESULT), `terminationReason`. Notifications from a player with a block either way are omitted. |
| `GET /api/v1/notifications/unread-count` | `{ count }`, with the same block rule. |
| `POST /api/v1/notifications/:id/read` | 204, idempotent; 404 for anyone else's id. |
| `POST /api/v1/notifications/read-all` | `{ updated }`. |

Realtime: `notification:new` `{ notification, unreadCount }` to the recipient.

### Player reports (Phase 14.5 - ADR-035)

| Endpoint | Notes |
|---|---|
| `POST /api/v1/reports` | `{ reportedUserId, reason, description?, matchId? }`. `reason`: `CHEATING`, `HARASSMENT`, `OFFENSIVE_NAME_OR_AVATAR`, `UNSPORTSMANLIKE`, `SCAM_OR_SPAM`, `OTHER`. `description` is cleaned (control and bidi characters removed, whitespace tidied), max 500. 201 with a receipt `{ id, reportedUserId, matchId, reason, status, createdAt }`. 400 invalid or yourself; 404 not a player, or a match you did not both play; 409 an open report already exists for this player here; 429 over 20 reports in 24 hours. There is no endpoint for players to read reports. |
| `GET /api/v1/admin/reports` | ADMIN. `?status=&reason=&reportedUserId=&reporterId=&cursor=&limit=`, newest first. Each: `id`, `reason`, `description`, `status`, `createdAt`, `reporter` and `reportedUser` (`{ id, username, displayName, status }`), `match` (`{ id, gameId, status, createdAt }` or null), `matchId`, `decisionReason`, `decidedByAdminId`, `decidedByUsername`, `decidedAt`. |
| `GET /api/v1/admin/reports/:id` | ADMIN. The same plus `reportsAgainstPlayer: { open, total }`. |
| `POST /api/v1/admin/reports/:id/decision` | ADMIN (CSRF for cookie sessions). `{ decision: REVIEWED\|DISMISSED\|ACTIONED, reason }` (reason 10-500 characters). OPEN reports only (409 otherwise). Audited as `REPORT_*` with `targetType: 'REPORT'`. Changes nothing else. |

### In-game quick chat (Phase 14.6 - ADR-036)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/matches/:id/chat` | Participants only (404 otherwise; 400 for a non-UUID id). `{ matchId, canChat, catalog: [{ id, category, text }], messages: [...] }`. `canChat` is true while the match is `ACTIVE` and you are still playing (not eliminated). `messages`: the 50 most recent, oldest first, empty unless `canChat`; messages from players with a block either way, or whose account is not active, are left out. |
| `POST /api/v1/matches/:id/chat` | `{ messageId, clientMessageId }` - a catalog id and a UUID idempotency key; no text field (any extra field is a 400). 201 with `{ id, matchId, senderId, messageId, category, text, createdAt }` (the text from the server catalog). A retry with the same `clientMessageId` returns the same message, delivered once; the same key with a different message is a 409. 400 not a catalog message; 403 eliminated; 404 not your match; 409 match not in progress; 429 over 3 messages in 10 seconds or 60 in the match. Never changes the match, a stake, a settlement or a wallet. |

### Admin user, game and audit endpoints (Phase 14.2 - ADR-032; require `role: 'ADMIN'`)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/users` | `?q=&status=&role=&cursor=&limit=`. `q` (2-100 chars) matches part of a username, display name, email or phone, or an exact id. |
| `GET /api/v1/admin/users/:id` | Profile, read-only wallet balances, matches played, open matches, `canSuspend`/`protectedReason`, the suspension in force and moderation history. |
| `POST /api/v1/admin/users/:id/suspend` | `{ reason }` (10-500 chars). Only an ACTIVE player; never your own account, an admin or the system account (403). Revokes sessions, cancels pending challenges, removes from matchmaking. Never touches balances, financial records or finished results. 409 if not active. |
| `POST /api/v1/admin/users/:id/delete` | Phase 15 (ADR-038). `{ reason }` (10-500 chars). Deletes a player's account on their request - the same anonymization and blockers as self-service. Active, suspended or disabled players; never your own account, an admin or the system account (403). 409 if already deleted or something must be resolved first. Recorded as `USER_DELETED`. |
| `POST /api/v1/admin/users/:id/reinstate` | `{ reason }`. SUSPENDED -> ACTIVE. 409 if not suspended. |
| `GET /api/v1/admin/games` | Every game with `enabled`, `implemented` and open-match count. |
| `POST /api/v1/admin/games/:id/enable` \| `/disable` | `{ reason }`. Flips `Game.enabled`; an unimplemented game cannot be enabled (400). Matches in play are unaffected. |
| `GET /api/v1/admin/audit-logs` | `?action=&adminId=&targetType=USER\|GAME&targetId=&from=&to=&cursor=&limit=`, newest first. |

### Admin match endpoints (require `role: 'ADMIN'`)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/matches` | All matches, optionally filtered by `gameId`/`status`. |
| `GET /api/v1/admin/matches/:id` | A single match. Read-only — there is no endpoint to set or override a result; the server is the sole authority over outcomes (ADR-008). |

### WebSocket events (Socket.IO, server→client push only)

The client authenticates on connect via `handshake.auth.token` and
receives an explicit `connected` acknowledgment before it is safe to
emit anything else (closes a connect-vs-authentication race found during
Phase 4 testing). A client emits `match:join` with a `matchId` to
subscribe to that match's room; the server re-verifies real match
membership server-side before adding the socket to the room — it never
trusts the client's claim.

| Event | Payload | When |
|---|---|---|
| `connected` | `{ userId }` | Right after a successful authenticated connection. |
| `match:found` | `{ matchId }` | Pushed to both players' personal rooms when matchmaking forms a match. |
| `match:state` | `{ matchId }` | After any accepted command; the client re-fetches `GET /matches/:id` rather than trusting a pushed state blob. |
| `match:completed` | `{ matchId, winnerUserId, resultIsDraw, terminationReason }` | When a match reaches a terminal status. `terminationReason` (Phase 9) is populated consistently across every terminal path (normal completion, disconnect forfeit, turn timeout, resignation, agreed draw) — previously only the disconnect-forfeit path included a (differently-named) reason field at all. The client still re-fetches rather than trusting this payload as authoritative. |
| `challenge:received` / `challenge:resolved` | `{ challengeId }` | On challenge create / accept / decline / cancel / expire. |
| `player:left` / `player:reconnected` | `{ matchId, userId }` | On disconnect/reconnect of a match participant. |
| `match:chat` | `{ id, matchId, senderId, messageId, category, text, createdAt }` | Phase 14.6 (ADR-036): a quick-chat message, pushed to the sender's and each eligible recipient's **personal** room (never the match room) - not to eliminated, suspended or block-related players, nor outsiders. De-duplicate by `id`; after reconnecting, catch up with `GET /matches/:id/chat`. |

No separate `stake_confirmed`/`settlement_completed` event exists
(Phase 5): a stake reaching `ACTIVE` already pushes `match:state`, and
settlement always follows a `match:completed` push — both already mean
"something changed, re-fetch" in this client, so the mobile/admin client
re-fetches `GET /matches/:id/financial` on either event rather than the
server maintaining a second, narrower set of financial-only events.

## Match Stakes, Settlement & Disputes Endpoints (Phase 5)

Full architecture: [ADR-016](../decisions/ADR-016-match-financial-architecture.md),
[ADR-017](../decisions/ADR-017-deterministic-settlement.md),
[ADR-018](../decisions/ADR-018-financial-state-machines.md). Stakes are
optional on matchmaking-join/challenge-create — omitting `stake` is
ordinary free play, unchanged from Phase 4. All amounts are decimal
strings of minor units, same convention as Phase 3.

| Endpoint | Notes |
|---|---|
| `POST /api/v1/matchmaking/join` | `{ gameId, stake?: { amountMinor, currency }, playerCount? }`. Only players requesting the identical stake are ever paired. `playerCount` (2-4, ADR-030) applies to a game playable by several counts, such as Ludo; it defaults to the game's minimum, must lie within the game's range (400 otherwise), and only players who asked for the same count are matched. |
| `POST /api/v1/challenges` | `{ gameId, opponentUserId, stake?: { amountMinor, currency } }`. The stake is immutable once set — accepting commits to exactly this amount. |
| `POST /api/v1/matches/:id/stake/confirm` | Holds the caller's stake for a `WAITING` financially-backed match. The match becomes `ACTIVE` once every player has confirmed. Idempotent and concurrency-safe. |
| `GET /api/v1/matches/:id/financial` | The match's `MatchStake` and `Settlement` (both `null` for free play). `404` for a non-participant. |
| `POST /api/v1/matches/:id/dispute` | `{ reason }` (≥10 chars). Only a completed/abandoned match you played in; rejects a duplicate open dispute. |
| `GET /api/v1/disputes` | The authenticated user's own disputes. |

A move submitted before every player has confirmed their stake, or
after the match ends, is rejected the same way as any other invalid
command (see Phase 4's `POST /matches/:id/commands`) — settlement
itself is never triggered by a client call; it is derived entirely from
the match's own authoritative result once it reaches a terminal state.

### Admin financial-match & dispute endpoints (require `role: 'ADMIN'`)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/matches/:id/financial` | Full financial detail for any match — stake, pool, fee, settlement, per-party entries. No participant restriction. Read-only. |
| `GET /api/v1/admin/disputes`, `GET /api/v1/admin/disputes/:id` | Optionally filtered by `status`. |
| `POST /api/v1/admin/disputes/:id/resolve` | `{ status, resolution }` (≥10 chars). Status + audit only — **never moves money**. An upheld dispute's actual correction, if any, is a separate call to the existing `POST /admin/wallets/:userId/adjustments`. |
| `GET /api/v1/admin/reconciliation/run` | Runs every anomaly check (orphaned holds, missing/duplicate/unbalanced settlements, wallet/ledger mismatches) now and returns the report. Never modifies any record. |

## Account Security Endpoints (Phase 6)

Full architecture: [ADR-020](../decisions/ADR-020-account-security.md).

| Endpoint | Auth required | Notes |
|---|---|---|
| `POST /api/v1/admin/session/login` | No | `{ identifier, password }`. Issues `admin_access_token`/`admin_refresh_token` (httpOnly) + `admin_csrf_token` (readable) cookies instead of a JSON token body. A non-admin role revokes the session it just issued and returns the same generic "Invalid credentials" as a wrong password. Returns `{ mfaRequired: true, mfaChallengeToken }` instead when MFA is enrolled. |
| `POST /api/v1/admin/session/mfa/verify` | No (MFA challenge token in body) | Completes an admin login paused for MFA; sets cookies instead of returning tokens. |
| `POST /api/v1/admin/session/refresh` | Yes (cookie) | Rotates the session cookies. |
| `POST /api/v1/admin/session/logout` | Yes (cookie) | Clears the session cookies and revokes the refresh token. |
| `GET /api/v1/admin/session/me` | Yes (cookie) | The authenticated admin's own safe account info. |
| `GET /api/v1/auth/sessions` | Yes (Bearer) | Lists the authenticated user's active sessions (derived from `RefreshToken`). |
| `POST /api/v1/auth/sessions/:id/revoke` | Yes (Bearer) | Revokes one session. `404` (not `403`) for another user's session — IDOR-safe. |
| `POST /api/v1/auth/sessions/revoke-all` | Yes (Bearer) | Ends every session for the account. |
| `GET /api/v1/auth/mfa/status` | Yes (Bearer) | Whether MFA is currently enabled. |
| `POST /api/v1/auth/mfa/enroll` | Yes (Bearer) | Starts (or resumes) TOTP enrollment; returns the secret/QR data. Enforces nothing until confirmed. |
| `POST /api/v1/auth/mfa/confirm` | Yes (Bearer) | `{ code }`. Proves the enrolled device works; enables MFA and returns 8 single-use recovery codes (shown once). |
| `POST /api/v1/auth/mfa/disable` | Yes (Bearer) | `{ code }`. Requires a current, valid TOTP code — a stolen access token alone cannot disable MFA. |
| `POST /api/v1/auth/password-reset/request` | No | `{ identifier }`. Always returns the identical generic message whether or not the identifier matches an account. |
| `POST /api/v1/auth/password-reset/confirm` | No | `{ token, newPassword }`. Revokes every existing session for the account on success. |
| `POST /api/v1/auth/verification/request` | Yes (Bearer) | `{ channel: 'EMAIL'\|'SMS' }`. Sends a one-time 6-digit code via `FakeDeliveryAdapter` — no real email/SMS provider. |
| `POST /api/v1/auth/verification/confirm` | Yes (Bearer) | `{ channel, code }`. 5-attempt throttle; a fresh request supersedes an older unconsumed one for the same purpose. |

CSRF: every mutating `/admin/*` request made with cookie auth (no
`Authorization` header) must echo the `admin_csrf_token` cookie's value
in an `X-CSRF-Token` header, except `POST /admin/session/login` itself.
A request with an `Authorization` header is exempt (not
cookie/CSRF-exploitable).

## Eligibility & Responsible-Gaming Endpoints (Phase 6, rolling-window enforcement in Phase 8)

Full architecture: [ADR-021](../decisions/ADR-021-eligibility-and-responsible-gaming.md)
and [ADR-023](../decisions/ADR-023-rolling-window-responsible-gaming.md).
`REAL_MONEY_GAMING_ENABLED` and `ELIGIBILITY_POLICY_CONFIGURED` must
both be `true` before any real-money deposit or stake proceeds.

| Endpoint | Auth required | Notes |
|---|---|---|
| `GET /api/v1/auth/responsible-gaming/status` | Yes (Bearer) | The authenticated user's currently active restrictions. |
| `GET /api/v1/auth/responsible-gaming/usage` | Yes (Bearer) | The authenticated user's current rolling-window sums (stake held, realized losses, deposited) — the same figures actually enforced (Phase 8, ADR-023). |
| `POST /api/v1/auth/responsible-gaming/self-exclude` | Yes (Bearer) | Permanently self-excludes from real-money play. **There is no endpoint, for any role, that lifts this.** |
| `POST /api/v1/auth/responsible-gaming/cooling-off` | Yes (Bearer) | `{ durationMinutes }`. Starts a time-limited cooling-off period. |
| `POST /api/v1/auth/responsible-gaming/deposit-limit` | Yes (Bearer) | `{ limitMinor }`. Enforced as a rolling-window ceiling over completed deposits (Phase 8), in addition to the existing per-deposit maximum. |
| `POST /api/v1/auth/responsible-gaming/stake-limit` | Yes (Bearer) | `{ limitMinor }`. Enforced as a rolling-window ceiling over held stakes (Phase 8), in addition to the existing per-stake maximum. |
| `POST /api/v1/auth/responsible-gaming/loss-limit` | Yes (Bearer) | `{ limitMinor }`. Enforced as a rolling-window ceiling over realized (`LOSER`-role) settlement losses (Phase 8) — a win, draw, or cancelled match never counts toward it. |

Self-exclusion and cooling-off block deposits and real-money stakes but
**never** withdrawals — letting an at-risk user withdraw their own money
is the responsible-gaming-correct behavior, not a loophole.

### Admin responsible-gaming endpoints (require `role: 'ADMIN'`)

| Endpoint | Notes |
|---|---|
| `GET /api/v1/admin/responsible-gaming` | Restriction history, optionally filtered by `userId`. Read-only — no action anywhere lifts or edits a restriction. |
| `GET /api/v1/admin/responsible-gaming/:userId/usage` | That user's current rolling-window usage (Phase 8) — the same figures `EligibilityService` enforces. Read-only. |

## Phase Scope

Authentication/identity (Phase 2), wallet/ledger/deposits/withdrawals
(Phase 3), the game platform/matchmaking/challenges/real-time layer
(Phase 4), match stakes/settlement/disputes/reconciliation (Phase 5),
production (test-mode) Monime payment integration/admin session
security/account security/eligibility-responsible gaming (Phase 6), a
second game, Checkers, proving the game-platform endpoints above are
genuinely game-agnostic (Phase 7), real rolling-window stake/deposit/
loss-limit enforcement (Phase 8), and match lifecycle integrity —
server-authoritative turn timers, resign/draw-offer commands, advisory-
lock duplicate-match prevention, and richer terminal-outcome semantics
(Phase 9, above) — exist. Later phases added more games (Dice,
Penalty Shootout, Ice Hockey, Find the Marble and Ludo, all seeded
disabled), the social features (Phase 12 and Phase 14.7) and the rest of
Phase 14. A *live* Monime integration is not in place: webhook signature
verification is implemented but not yet confirmed against a real Monime
delivery, and it fails closed without a secret. See `CLAUDE.md` and
`docs/development/OUTSTANDING_WORK.md` for the full "do not build yet"
list and every other known-open item.
