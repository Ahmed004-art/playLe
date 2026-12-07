# ADR-037: The viewer's relationship on profile and lookup

## Status
Accepted (2026-12-07). Phase 14.7, approved by the owner and delivered in
two PRs:
- **PR A (API):** PR #44, merge commit `b892d92`.
- **PR B (mobile):** PR #46, merge commit `764cdb0` - see "Mobile client"
  below.

Deferred review findings are in OUTSTANDING_WORK items 48 (PR A) and 49
(PR B).

## Context
The mobile app could not tell a player what their relationship to another
player was:

- **Profile:** `GET /users/:id/profile` returned nothing about it, so the
  profile screen could offer no friend or block actions.
- **Find a player:** the app guessed the relationship from the friends,
  requests and blocked lists it had loaded. Those lists are paged (20 at a
  time), so with more entries than one page the guess could be wrong.

The audit also found three smaller gaps in the social layer (ADR-026):

- **Suspended requesters:** a friend request from a player who was later
  suspended was hidden from the recipient's inbox, but could still be
  accepted by id.
- **Lookup throttling:** exact username lookup had no social rate limit.
- **A flaky test:** the PostgreSQL lock-wait test helper was intermittently
  unreliable.

Constraints from the owner:

- **Blocking:** a player must never learn that someone blocked them, and the
  existing 404 rules stay as they are.
- **Scope:** reuse the existing friends and blocks endpoints. No schema
  change and no new tables.
- **Out of scope:** following, partial search, privacy settings, any change
  to username case sensitivity, cancellation realtime events, and any change
  to friend limits, the pair lock or notifications.

## Decision

### A `relationship` object on both responses
`GET /users/:id/profile` and `GET /users/lookup` each gain one field:

```json
"relationship": { "state": "REQUEST_RECEIVED", "requestId": "…" }
```

| State | Meaning | `requestId` |
|---|---|---|
| `SELF` | The viewer's own account | null |
| `BLOCKED_BY_YOU` | The viewer has blocked this player | null |
| `FRIEND` | A friendship row exists | null |
| `REQUEST_RECEIVED` | This player's pending request to the viewer | the request id (accept or decline) |
| `REQUEST_SENT` | The viewer's pending request to this player | the request id (cancel) |
| `NONE` | None of the above | null |

**Precedence** is `SELF`, `BLOCKED_BY_YOU`, `FRIEND`, a pending request, then
`NONE`. Blocking already deletes the friendship and cancels pending requests,
so the states cannot overlap; the order is only a safeguard.

**Compatibility:** the change is additive. Older app versions ignore the field.

### Block privacy is unchanged
- **Blocked by the other player:** if they have blocked the viewer, both
  endpoints still answer with exactly the 404 of an unknown id or username.
  That includes a mutual block.
- **No reverse state:** no state means "they blocked you". `BLOCKED_BY_YOU`
  only describes the viewer's own block, which they can already see in
  `GET /blocks`.
- **Unblocking in a mutual block:** the viewer still has a way to unblock.
  `GET /blocks` lists every block the viewer made, including one in a mutual
  block, and `DELETE /blocks/:userId` removes it. The profile then stays a
  404 for as long as the other player's block remains, so nothing is revealed.

### Transitions
Every transition uses an endpoint that already exists.

| From | Action | To |
|---|---|---|
| `NONE` | Viewer sends a request / the player sends one / viewer blocks | `REQUEST_SENT` / `REQUEST_RECEIVED` / `BLOCKED_BY_YOU` |
| `REQUEST_SENT` | Viewer cancels, or the player declines / the player accepts | `NONE` / `FRIEND` |
| `REQUEST_RECEIVED` | Viewer accepts, or sends a crossed request / declines, or the player cancels | `FRIEND` / `NONE` |
| `FRIEND` | Either player removes the friendship | `NONE` |
| any visible state | Viewer blocks | `BLOCKED_BY_YOU` |
| `BLOCKED_BY_YOU` | Viewer unblocks | `NONE` (nothing is restored) |
| any | The player blocks the viewer, or is suspended or disabled | 404 |

A suspended viewer still gets a 401 from `JwtAuthGuard`.

### Where it is computed
`ProfilesService.relationshipFor(viewerId, playerId, blocks)`:

- **Inputs:** it reuses the block relation the visibility check has already
  loaded, so the block check runs once.
- **Queries:** two indexed reads, run in parallel: the friendship by its
  primary key (`orderPair`), and the friend request by its unique
  `pendingPairKey` (`pairKeyOf`).
- **Callers:** the lookup controller calls the same method, so the two
  endpoints cannot disagree.
- **Placement:** it lives in `ProfilesService`, not `FriendsService`, so no
  new dependency between modules is added (`UsersModule` already depends on
  `BlocksModule`).
- **Not locked:** the answer is a point-in-time read. Every action a client
  takes from it goes through the existing endpoints, which re-check under
  the pair lock. A stale answer can therefore only cost a 404 or 409, never
  a wrong outcome. In particular, a stale `requestId` gets the existing 409
  "no longer pending".

### A suspended requester's request cannot be accepted
`FriendsService.acceptRequest` now reads the requester's status inside its
existing transaction, after the pair lock and the friend slots and before
anything else. It reads it with `SELECT ... FOR SHARE` (below).

- **If the requester is not ACTIVE:** it throws the same 404 "Friend request
  not found" as an unknown request.
- **The request is kept:** the throw rolls the transaction back, so the
  request stays PENDING. If the requester is reinstated it reappears in the
  inbox, as `listRequests` already behaves, and can be accepted.
- **Decline and cancel are still allowed:** they only close the request.
- **Order:** the status check comes before the block re-check, so a suspended
  requester always gets the same answer, whatever else is going on. One
  narrow consequence: a request that was created at the same moment as a
  block, from a requester who is now suspended, stays PENDING (and hidden)
  until reinstated or declined. If the requester is reinstated, the next
  accept then cancels it.
- **Unchanged:** the friend limits, the lock order and the notifications
  written on accept.

### Status reads hold the player's row (`FOR SHARE`)
A plain read would leave a window (review finding L-1 on PR #44):

- **Accept:** it could read ACTIVE, an admin suspension could then commit,
  and accept would still create the friendship and notify the suspended
  player.
- **Send:** `sendRequest` checks the target's status before its
  transaction. A crossed request could therefore accept a request from a
  player suspended in between, and a plain send could create a new request
  to them.

Both paths now read the status with `SELECT status FROM users WHERE id = $1
FOR SHARE` (`FriendsService.isActiveForShare`). This happens inside the
transaction, after the pair lock and friend slots. A non-ACTIVE accept
requester gets the 404 "Friend request not found"; a non-ACTIVE send target
gets the 404 "Player not found", the same as the existing quick check.

**Why `FOR SHARE`:**
- **The conflict:** suspending or reinstating is an `UPDATE` of
  `users.status`, which takes `FOR NO KEY UPDATE` on the row. That conflicts
  with `FOR SHARE`.
- **Suspension first:** if a suspension is in progress, the read waits for
  it to commit and then sees SUSPENDED.
- **Read first:** if the read comes first, the suspension waits for the
  friend transaction to commit, which is the same as being suspended just
  after.
- **Not `FOR KEY SHARE`:** it does not conflict with a non-key update, so it
  would change nothing.

**No deadlock:**
- **Lock order:** the row lock is taken only after the advisory pair and
  friend-slot locks.
- **The other side:** no transaction that writes `users` rows (suspend,
  reinstate, last login, profile and password changes, password reset,
  verification) takes those advisory locks or locks any friend row.
- **Shared holders:** several `FOR SHARE` holders do not block each other.
- **Cost:** a player's own login or profile write can wait a few
  milliseconds behind a friend operation in progress on them.
- **The rule, written where the locks live:** the lock-order comments on
  `lockUserPair` (`blocks/pair-lock.ts`) and `lockFriendSlots`
  (`friends/friend-slot-lock.ts`) state both halves:
  - **Account rows last:** the order is pair lock, then friend slots, then
    the account row.
  - **No friend locks after an account write:** a transaction that writes
    a `users` row must never afterwards take a friend lock or touch a
    friend-request, friendship or inbox row.

**Tested against PostgreSQL** (`test/friends.e2e-spec.ts`):
- **Suspension first:** an accept, a crossed send and a plain send each wait
  behind an uncommitted suspension on the `FOR SHARE` read. They then answer
  404 and write nothing.
- **Accept first:** an accept already holding the account row makes a
  suspension wait. The friendship then stands, and the player is suspended
  afterwards.

### Lookup is socially throttled
`GET /users/lookup` now carries `@SocialThrottle()`, the same opt-in `social`
throttler as sending friend requests:

- **Limit:** 20 per minute by default (`SOCIAL_THROTTLE_*`).
- **Purpose:** each guess at an exact username costs one request against it.
- **Unchanged:** the profile and summaries routes.

### Lock-wait test helper (test-only)
`test/pg-locks.ts` `waitForBackendBlockedBy` now waits until every backend that
`pg_blocking_pids` reports as blocked also shows a `wait_event_type` in
`pg_stat_activity`.

- **The race:** `pg_blocking_pids` reads the live lock table, but
  `pg_stat_activity` publishes the wait event separately, so for a moment a
  blocked backend can still show null. A caller asserting
  `wait_event_type === 'Lock'` then failed.
- **No assertion is weakened:** the helper does not assume what the wait
  event is. Callers still assert that it is `Lock`.
- **Shared race-test helpers** (also in `test/pg-locks.ts`), used by all 10
  PostgreSQL race tests in the friends and blocks e2e suites:
  - **`holdTransaction`:** holds a lock in a test-owned transaction. If that
    transaction fails before it takes the lock, the test fails at once
    instead of hanging.
  - **`releaseAndSettle`:** runs in each test's `finally`. It releases the
    lock and waits for the holding transaction and every in-flight request
    to finish. It never throws, so it cannot replace the error that failed
    the test.
  - **`RACE_TEST_TIMEOUT_MS` (15 s):** a per-test timeout above the helper's
    5 s wait, so a missing lock fails with the helper's own message.
- **Callers that needed no change:** the wallet and payments callers already
  released their locks in `finally`. The match-stakes test still has a
  private copy of the old wait (OUTSTANDING_WORK item 48).

### Mobile client (PR B)
The app acts only on the relationship the server returns, never on its own
(paged) friends, requests and blocked lists.

- **Fails closed:** a missing field (an older server), an unrecognised state,
  a request state without a `requestId`, or a `requestId` on any other state
  is treated as unknown, and unknown offers no action at all.
- **Profile actions by state:** `NONE`: Add friend, Block. `REQUEST_SENT`:
  Cancel request, Block. `REQUEST_RECEIVED`: Accept, Decline, Block.
  `FRIEND`: Challenge, Remove friend, Block. `BLOCKED_BY_YOU`: Unblock.
  `SELF` or unknown: nothing. Challenge reuses the existing free-play
  challenge flow (`ChallengesController.challengeByUserId`). The controller
  also refuses an action that does not fit the current state, whatever the
  screen shows.
- **One action at a time, then re-fetch:** while an action runs every other
  is refused. Afterwards the profile is fetched again, whether the action
  succeeded or failed.
- **Stale or refused (relationship actions):** add, cancel, accept,
  decline, remove, block and unblock.
  - **401:** sign in again.
  - **404:** always stale: "This changed - refreshed."
  - **409:** stale only if the re-fetched relationship differs (or the player
    is no longer visible). Otherwise it was a refusal - a friend-list or
    pending-request limit - and the server's own message is shown.
- **Challenge keeps the challenge flow's own messages:** the stale-profile
  rule above does not apply to it.
  - **401:** sign in again.
  - **404:** "That player is unavailable right now."
  - **409 and other refusals:** the server's own reason, never "This
    changed - refreshed."
- **Find a player:** accepts and cancels by the lookup's `requestId`,
  unblocks by user id, and looks the player up again after every action.
- **Notifications:** `FRIEND_REQUEST_RECEIVED` opens `/friends?tab=requests`
  and `FRIEND_REQUEST_ACCEPTED` `/friends?tab=friends`. `?tab=blocked` opens
  the Blocked tab, and an unrecognised `tab` opens Friends.
- **Friends lists:** they are re-fetched when a profile opened from them
  closes, since the server sends no realtime event for remove, block,
  unblock or cancel.

## Consequences
- **Profile screen:** the mobile app shows the right actions on a profile
  and in Find a player from one server answer, whatever the size of the
  player's lists (PR B).
- **Cost:** each profile or lookup response costs two more indexed reads.
- **Rate limit:** lookup now has its own `social` budget per IP: 20 per
  minute by default, counted separately from every other socially throttled
  route, because `@nestjs/throttler` keys each budget by controller, handler,
  throttler name and IP.
  - **Shared IP:** players behind one carrier IP share that budget, the same
    caveat as the other social routes.
  - **Before login:** the throttle runs before authentication, so requests
    without a token also count, and get 429 instead of 401 once it is spent.
- **Nothing else changes:** no schema, migration, admin, financial or game
  changes. Usernames stay case-sensitive; that question (G3) is a separate
  investigation needing its own approval.
