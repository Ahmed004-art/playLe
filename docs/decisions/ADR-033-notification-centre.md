# ADR-033: Notification centre

## Status
Accepted (2026-11-29). Phase 14.3, approved by the owner; creation made
transactional in Phase 14.3.1 (see "Creation").

## Context
Realtime events (friend requests, challenges, match found, match state)
reached only the screen that happened to be listening, and nothing was kept:
a player who was elsewhere in the app, or away, missed them. The existing
`NotificationOutbox` is a different concern - an email/SMS delivery queue,
with a fake adapter until a provider exists (OUTSTANDING_WORK item 6).

## Decision

### Storage
A new table, `inbox_notifications` (`InboxNotification`), one row per
recipient per event:

| Column | Meaning |
|---|---|
| `userId` | the recipient (FK, cascade on delete) |
| `kind` | `FRIEND_REQUEST_RECEIVED`, `FRIEND_REQUEST_ACCEPTED`, `CHALLENGE_RECEIVED`, `CHALLENGE_ACCEPTED`, `MATCH_FOUND`, `MATCH_RESULT` |
| `actorUserId` | the other player, if one (a plain id, not a FK) |
| `matchId`, `challengeId` | what it is about |
| `data` | small, non-private facts (`gameId`, `outcome`, `terminationReason`, player count) |
| `dedupeKey` | e.g. `match:<id>:result`; **unique with `userId`** |
| `readAt`, `createdAt` | |

Indexes: `(userId, createdAt)`, `(userId, readAt)`, unique
`(userId, dedupeKey)`. One additive migration (a new enum and table).

### Creation: in the action's own transaction (Phase 14.3.1)
The inbox table is its own transactional outbox. Each action writes its
notifications **inside the same database transaction** as the action
(`InboxService.writeInTx`), and they commit or roll back together:

- friend request sent -> recipient; crossed request or accept -> sender;
- challenge created -> opponent (creation now runs in a small transaction);
  challenge accepted -> challenger, with the match;
- matchmaking forms a match -> every player;
- a match finishes -> every player (`writeMatchResultInTx`), on all four
  paths that end a match: a command (move, resignation, agreed draw), a turn
  timeout, a two-player disconnect (its conditional update now runs in a small
  transaction) and a multi-player disconnect. In the command path the result
  rows are written before the command row, the transaction's last write.

**Savepoint.** The insert runs under `SAVEPOINT inbox_write`. If it fails,
`ROLLBACK TO SAVEPOINT` undoes only the insert - without it PostgreSQL would
abort the whole transaction - and the action commits without its
notification (logged). The insert is a `createManyAndReturn` with
`skipDuplicates`, i.e. `INSERT ... ON CONFLICT DO NOTHING RETURNING`, on the
unique `(userId, dedupeKey)` index: a duplicate is not an error and does not
need the savepoint, and concurrent transactions delivering the same event
yield exactly one row (the later one waits on the index, then skips).

**After commit.** `pushCreated` sends `notification:new` for the rows the
transaction actually inserted (never for a rolled-back attempt), with the
view and unread count. It is best-effort and never throws; it skips a
recipient who is not ACTIVE (a suspended player's open socket gets nothing)
and a notification hidden by a block. A lost push costs only an alert: the
inbox and count are right on the next read, and the app refreshes its count
whenever the socket reconnects.

The match-result outcome is read from the match as the finishing transaction
sees it; stakes and settlement are not read or written, and settlement still
runs after commit exactly as before.

**Evidence** (`test/inbox.e2e-spec.ts`): with every post-commit step made to
throw (a simulated crash), the application is restarted over the same
database and every notification - friend request, challenge, accept,
resignation, turn timeout, disconnect - is there; a forced failure of the
command row rolls back the match and leaves no result notification; a
database trigger making the notification insert fail leaves the challenge,
accept and resignation committed with no notification and no push; four
concurrent first deliveries insert one row returned to one writer; five
concurrent challenges and five concurrent friend requests each notify.

### Reading: private, block-aware
`/notifications` routes act only on the authenticated caller - there is no
user id in any route:

- `GET /notifications?cursor=&limit=` - newest first, cursor pages; a cursor
  that is not one of the caller's own returns an empty page;
- `GET /notifications/unread-count`;
- `POST /notifications/:id/read` - idempotent, 404 for anyone else's id;
- `POST /notifications/read-all`.

Names are never stored: the actor is resolved at read time through
`ProfilesService.getSummaries`, so the existing rules apply - an inactive
(e.g. suspended) actor is shown without a name. A notification whose actor
has a **block** with the recipient, in either direction, is neither listed
nor counted. A suspended recipient cannot read their inbox (the JWT guard),
and their notifications wait for reinstatement.

### Realtime and mobile
After creating a row, the API pushes `notification:new` to the recipient
with the same view and the new unread count. The mobile app's
`NotificationsController` (one per session, started and stopped with the
session) keeps the badge count from the server and turns each push into an
app-wide snack bar, with "View" opening what it is about. `WebSocketClient`
now remembers its subscriptions and re-attaches them to a new socket, so a
session-long listener is not lost if the socket is replaced. The inbox screen
lists, pages, marks one or all read; the Account screen's app bar has a bell
with the unread badge.

## Consequences / limitations
- The savepoint protects against a failed insert, but a notification write is
  still a statement inside the action's transaction: it adds a little time to
  it, and a database failure severe enough to break the whole transaction
  affects the action and its notification alike (as it would anyway).
- Only the realtime push is outside the transaction; it is not retried. The
  inbox and the reconnect refresh make up for a missed alert.
- Match-found notifications are kept in the inbox and badge but get no
  pop-up: matchmaking already takes the player into the match.
  Challenge-accepted still pops up, because nothing else takes the challenger
  into the match.
- No push notifications, email or SMS: an alert appears only while the app is
  open; the inbox catches up the rest.
- Notifications are kept indefinitely; there is no retention or pruning yet.
- Disabled games are unaffected; nothing financial is read or written.
