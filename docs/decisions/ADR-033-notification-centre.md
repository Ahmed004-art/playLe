# ADR-033: Notification centre

## Status
Accepted (2026-11-29). Phase 14.3, approved by the owner.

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

### Creation: idempotent and never in the way
`InboxService.notify` is called **after** the action's own transaction has
committed, next to the realtime emit that already followed it:

- friend request sent -> recipient; crossed request or accept -> sender;
- challenge created -> opponent; challenge accepted -> challenger (with the
  match);
- matchmaking forms a match -> every player;
- a match finishes -> every player (`notifyMatchResult`), from each of the
  four paths that emit `match:completed`: a command, a turn timeout, a
  two-player disconnect, a multi-player disconnect.

It never throws: every error is logged and swallowed, so a notification
failure cannot fail or roll back matchmaking, a challenge, a friendship or
settlement (an e2e test makes the insert fail and checks the challenge,
accept and resignation all still succeed). Duplicates hit the unique index
and are skipped, so a retried request, or a sweep and a command racing to
finish the same match, produce one notification per recipient; only a row
actually created is pushed. The result outcome (`WON`/`LOST`/`DRAW`/
`NO_RESULT`) is read from the match's own stored result; stakes and
settlement are not read or written.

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
- Creation happens after commit and is best-effort: if the process dies in
  between, that one notification is lost (the action itself is not). A
  transactional outbox would close this; not built.
- No push notifications, email or SMS: an alert appears only while the app is
  open; the inbox catches up the rest.
- Notifications are kept indefinitely; there is no retention or pruning yet.
- Disabled games are unaffected; nothing financial is read or written.
