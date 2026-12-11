# ADR-038: Account deletion by anonymization

## Status
Proposed (2026-12-11). Approved by the owner as a specification (option A,
"anonymize and close"), together with four decisions recorded below. PR 1
is the API, the database change and the admin action; PR 2 is the mobile
flow, the admin UI and the public web page.

## Context
- **Google Play requirement:** apps with accounts must let players delete
  them, in the app and through a web link.
- **Previously deferred:** account closure was deferred
  (OUTSTANDING_WORK, CLAUDE.md).
- **Financial records must be kept:** the ledger, wallet, deposits,
  withdrawals, stakes, settlements and disputes point to the `users` row,
  and several of those relations are `onDelete: Restrict`. Auditing and
  anti-money-laundering duties also require keeping them.

## Decision

### The row is anonymized, never removed
A deleted account keeps its id and its financial, match and audit records.
Everything that identifies the person is erased or replaced, and the account
is closed for good:

- **New status:** `DELETED` (with a `deletedAt` date). Every existing check
  for "not an active player" already applies to it:
  - `JwtAuthGuard` rejects requests, login fails and refresh is refused;
  - profiles and username lookup answer 404;
  - summaries omit the player;
  - friends, blocks, reports and chat refuse them.
- **Replaced:**
  - email becomes `deleted+<id>@deleted.invalid`, which frees the real
    address;
  - username becomes `deleted_<id>`;
  - the password becomes an unusable hash of random bytes.
- **Cleared:** phone number, display name, avatar, verification dates and
  last login.
- **Removed:** refresh tokens (signed out everywhere), password-reset and
  verification codes, the MFA credential, queued email/SMS, inbox
  notifications, friendships, friend requests, and blocks in both
  directions. Pending challenges are cancelled, as a suspension does.
- **Kept, under the anonymous id:** the ledger, wallet, deposits,
  withdrawals, stakes, settlements, disputes, matches and results,
  quick-chat messages (catalog ids only), player reports,
  responsible-gaming restrictions, and the admin audit log.

### Owner decisions (2026-12-11)
1. **Zero balance required.** Deletion is refused while the wallet holds
   anything, available or held. Support handles small leftovers through an
   audited admin adjustment.
2. **Usernames are retired.** A deleted account's username goes into
   `retired_usernames` and can never be registered again, so nobody can
   impersonate the old owner. Registration answers exactly as for a taken
   name.
3. **Date of birth and past payout details are kept** until the legal
   retention period is known. `withdrawals.destinationDetails` is part of
   the financial record. Both will be revisited when the lawyer answers
   (OUTSTANDING_WORK).
4. **Self-exclusion is kept.** Deleting an account never lifts a
   responsible-gaming restriction (see ADR-021, item 8).
5. **No self-service deletion during a restriction.** Deleting frees the
   real email and phone, and restrictions are recorded per account, so a
   self-excluded player could otherwise delete and register again with the
   same details and no restriction. While a self-exclusion or a cooling-off
   is active (and not past its end), the player cannot delete their own
   account. An admin can still delete it with a recorded reason (for
   example, a legal request); the restriction row stays on the anonymized
   account either way.

### When deletion is refused
`409`, naming what must be resolved first. `GET /me/account-deletion`
returns the same list as data. The blockers are:
- a wallet balance (available or held);
- a pending deposit;
- a withdrawal in review, approved or processing;
- an open match (waiting, ready or active);
- an open stake (pending, held, active, settling or disputed);
- an open dispute (open or under review) on one of the player's matches;
- for self-service only: an active self-exclusion or cooling-off
  (`RESPONSIBLE_GAMING_RESTRICTION`, decision 5).

### Confirming who is asking
- **Password:** `POST /me/account-deletion` requires the password. A wrong
  password is a **403**, not a 401, so the app never mistakes it for an
  expired session.
- **Authenticator code:** required when two-step verification is on. Only
  a current code is accepted (`MfaService.verifyCurrentCode`); recovery
  codes are not, so a player who has lost their authenticator goes through
  support and the admin action.
- **Rate limit:** the route uses the `auth` throttler, as a password
  change does.

### Concurrency
- **One transaction,** with the blockers re-checked under locks.
- **Lock order:**
  1. the per-user advisory lock that `MatchesService.createMatchGuarded`
     takes, so no new match can start for the player meanwhile;
  2. the wallet row (`FOR UPDATE`), as the ledger does;
  3. the `users` row (`FOR UPDATE`).

  This is the same order as the money transactions. The ledger locks the
  wallet and then checks the user row through its foreign key, so locking
  the user row first could deadlock.
- **Remaining deadlocks are detected, not prevented.** A concurrent
  challenge accept, friend-request accept or re-block can lock rows in the
  opposite order to the deletion's row deletes. Postgres aborts one side;
  nothing is left half-done. A deletion that loses answers a retryable 409.
- **Retired usernames and registration:** registration checks
  `retired_usernames` before inserting and again after (a deletion
  committing in between is then seen, under READ COMMITTED, and the
  registration rolls back). Retiring uses `skipDuplicates`, so deleting an
  account can never fail on an already-retired name.
- **After commit, best effort:** removal from matchmaking, clearing of
  presence, and `challenge:resolved` events to the other players.
- **Residual (OUTSTANDING_WORK item 50):** a request already past
  authentication when the deletion commits can still write afterwards:
  - **A deposit:** the row is inserted before the provider call, so the
    window is milliseconds. Its money would sit on the anonymized account's
    wallet, visible to payment reconciliation and the admin. It is accepted
    and recorded rather than closed by changing the payment code.
  - **A withdrawal:** effectively impossible, because the balance is zero
    and the debit would fail.
  - **Social and session rows:** a friend request, a block, a notification,
    or a refresh token from a rotation. The rotation then fails, so no token
    is returned. Every reader filters on active players, so these rows are
    invisible.

### Admin action
`POST /admin/users/:id/delete`:
- **Who:** admin only, with a recorded reason (10-500 characters, as for a
  suspension).
- **Checks:** the same blockers.
- **Targets:** works for active, suspended or disabled players. Refused for
  admin and system accounts and for the caller themselves.
- **Purpose:** carries out requests received through the web page from
  players who cannot sign in.
- **Audit:** both paths write `USER_DELETED`. For a self-service deletion
  the actor is the player themselves.

## Consequences
- **Schema:** one additive migration (`20261211120000_account_deletion`):
  - a new `UserStatus` value;
  - a new `AdminAuditAction` value;
  - the `users.deletedAt` column;
  - the `retired_usernames` table.
- **Admin app:** its TypeScript status types do not list `DELETED` yet.
  They are updated in PR 2.
- **Deploy the migration and the code together:** an old Prisma client that
  reads a `DELETED` user would fail on the unknown enum value.
- **Not included:** a data export ("download my data") and identity
  verification (KYC); either would be its own milestone.
