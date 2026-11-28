# ADR-032: Admin user management and moderation base

## Status
Accepted (2026-11-29). Phase 14.2, approved by the owner. Two decisions are
left open for the owner (see "Open decisions").

## Context
The admin dashboard could manage money and disputes but not people or games.
`UserStatus.SUSPENDED` existed and was already enforced - `JwtAuthGuard`
re-reads the user on every request, and login and token refresh refuse any
non-`ACTIVE` account - but nothing could set it. Games could only be switched
with SQL, and the audit log had no viewer.

## Decision

### Authorization
Every new endpoint is under `/admin/*` with `JwtAuthGuard` + `RolesGuard` +
`@Roles('ADMIN')`, enforced on the server. Mutations also pass the global
admin `CsrfGuard` for cookie sessions and the stricter `adminFinance` rate
limit, and need a reason of 10-500 characters (trimmed), as admin withdrawal
actions do. The validation pipe rejects unknown fields.

### Users
- `GET /admin/users?q=&status=&role=&cursor=&limit=`: search by part of a
  username, display name, email or phone (case-insensitive), or an exact id.
- `GET /admin/users/:id`: profile, read-only balances, matches played, open
  (WAITING/READY/ACTIVE) matches, whether the caller may suspend the account
  (and why not), the suspension in force, and moderation history.
- `POST /admin/users/:id/suspend` and `/reinstate` with `{ reason }`.

**Protected accounts.** The authorization model has one ADMIN role with no
hierarchy, so it does not permit an admin to suspend themselves or another
admin; the platform SYSTEM account is never suspendable. These are refused
with 403 (and the conditional update also requires `role = USER`).

**What a suspension does**, in one transaction with its audit entry:
- `ACTIVE -> SUSPENDED`, conditionally, so two concurrent requests cannot both
  succeed;
- revokes the user's refresh tokens (access tokens already stop on the next
  request);
- cancels the user's PENDING challenges (no money is held at that stage).

After commit, best-effort: removes the user from the matchmaking queue,
clears their online presence, and notifies the other side of each cancelled
challenge.

**Open realtime sockets.** A socket is authenticated when it connects, and a
new connection by a suspended user is refused. A socket already open at
suspension is not force-closed - closing it would trigger the existing
disconnect-forfeit rule and change how their open matches end - but the
gateway now re-checks the account on every message, so `match:join` is
refused and presence heartbeats are ignored. That socket can still receive
pushes about the player's own matches until it disconnects (read-only).

**What it never does**: change a wallet balance, write a ledger entry, touch a
stake, settlement or deposit/withdrawal, or alter any finished match. Tests
assert balances, ledger entry count and a finished match's result are
unchanged.

**Reinstatement**: `SUSPENDED -> ACTIVE`, conditionally, with a reason. The
user signs in again (their sessions were revoked).

### Match creation safeguard
`MatchesService.createMatchGuarded` - the one place matchmaking and challenge
accepts form matches - now re-checks, inside its locked transaction, that the
game is still enabled and every player is ACTIVE. This closes two gaps: a
challenge created before a game was disabled (or before a player was
suspended) could previously still be accepted into a match. Matchmaking's
recovery path no longer re-queues an inactive player.

### Games
`GET /admin/games` lists every game with `implemented` (registered on this
server) and its open-match count. `POST /admin/games/:id/enable|disable` with
`{ reason }` flips the existing `Game.enabled` - the same switch the catalog,
matchmaking, challenge creation and (now) match creation check. A game with no
implementation cannot be enabled. Disabling stops new matches only; matches
already in play finish under the unchanged rules. Real-money play stays behind
its own separate flags. No game was enabled by this change.

### Audit log
New `AdminAuditAction` values `USER_SUSPENDED`, `USER_REINSTATED`,
`GAME_ENABLED`, `GAME_DISABLED`, and two nullable columns on
`admin_audit_logs`, `targetType` (`USER` / `GAME`) and `targetId` (plain
values, not foreign keys, so the trail outlives its targets), with indexes on
`(targetType, targetId)` and `createdAt`. Moderation entries are written in the
same transaction as the change they record; the existing security events keep
their fire-and-forget recording. `GET /admin/audit-logs` filters by action,
admin, target type and id, and a `from`/`to` time window, newest first, with
cursor pages.

### Migrations
Two additive migrations: one adds the four enum values (`ALTER TYPE ... ADD
VALUE`), one adds the two nullable columns and the indexes. No existing row is
rewritten.

## Owner decisions
1. **A suspended player's matches in play** (owner decision: continue under
   the existing rules, no voids or refunds). Suspension does not end them and
   no new settlement or refund behaviour was added. Under the existing rules a
   suspended player cannot move, so an ACTIVE match ends when their turn clock
   runs out (a loss by `TURN_TIMEOUT`, settled normally - in a 3-4 player Ludo
   match they are eliminated); a staked match still WAITING for stakes expires
   (`WAITING_TIMEOUT`) with the usual refunds. The admin user page warns about
   open matches before suspending. Alternatives (e.g. voiding the match and
   refunding everyone) would be new settlement behaviour and need a decision.
2. **Suspending admins** (owner decision: no senior-admin role; admin accounts
   stay protected). Not possible from the dashboard.
3. **Reasons** (owner decision): mandatory, 10-500 characters, for suspension,
   reinstatement and game enable/disable alike.

## Consequences
- A player still waiting alone in the queue of a game that is then disabled
  stays "searching" until they cancel; no match can form.
- Player reporting, appeals and free-text moderation are later milestones.
