# ADR-037: The viewer's relationship on profile and lookup

## Status
Proposed (2026-12-06). Phase 14.7, PR A (API). Approved by the owner as a
specification; the mobile changes follow in a separate PR.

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
anything else.

- **If the requester is not ACTIVE:** it throws the same 404 "Friend request
  not found" as an unknown request.
- **The request is kept:** the throw rolls the transaction back, so the
  request stays PENDING. If the requester is reinstated it reappears in the
  inbox, as `listRequests` already behaves, and can be accepted.
- **Decline and cancel are still allowed:** they only close the request.
- **Order:** the status check comes before the block re-check, so a suspended
  requester always gets the same answer, whatever else is going on.
- **Unchanged:** the friend limits, the lock order and the notifications
  written on accept.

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
- **Locks are always released:** the friends and blocks tests that hold the
  pair lock now release it in a `finally` block, so a failing assertion can
  no longer leave the held transaction open and time out `afterAll`.
- **Callers that needed no change:** the wallet and payments callers already
  released in `finally`.

## Consequences
- **Profile screen:** the mobile app can show the right actions on a profile
  and in Find a player from one server answer, whatever the size of the
  player's lists. That change is the mobile PR.
- **Cost:** each profile or lookup response costs two more indexed reads.
- **Rate limit:** lookup now shares the per-IP `social` budget. Players
  behind one carrier IP share it, the same caveat as the other social routes.
- **Nothing else changes:** no schema, migration, admin, financial or game
  changes. Usernames stay case-sensitive; that question (G3) is a separate
  investigation needing its own approval.
