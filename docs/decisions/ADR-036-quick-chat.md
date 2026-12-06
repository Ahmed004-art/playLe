# ADR-036: In-game quick chat

## Status
Accepted (2026-12-06). Phase 14.6, approved by the owner; merged in PR #42
(merge commit `13e3bf2`).

## Context
Players in a match had no way to talk to each other. The owner asked for
quick chat during an active match: a curated set of predefined messages
(friendly, competitive, neutral and reactions), with **no free text** and no
client-supplied message content. Further requirements:

- **Who:** chat belongs to one match, and only players currently taking part
  in it may send or receive.
- **Existing rules:** suspension and blocking are respected, and the existing
  rules for eliminated players are kept.
- **Realtime:** messages arrive through the existing realtime layer, with
  reconnection handled, no duplicates, and nothing crossing between matches.
- **Safety:** server-side rate limiting, and chat must never affect game
  state, results or money.
- **Out of scope:** voice, images, files and private messages.

## Decision

### The catalog is server-owned; only an id is stored
`src/match-chat/quick-chat-catalog.ts` holds the approved messages: 18 messages
in four categories (`FRIENDLY`, `COMPETITIVE`, `NEUTRAL`, `REACTION`), each an
`id`, a `category` and a `text`.

- **What clients send:** the id only.
- **What is stored:** the id only, in `match_chat_messages.messageKey`. No
  text is ever stored.
- **Where text comes from:** the catalog, when a message is delivered or
  read. A catalog edit therefore changes the text everywhere.
- **Removing an entry:** old messages that used it are hidden.
- **Lookup:** a `Map`, so keys such as `constructor` or `__proto__` never
  resolve.
- **Database check:** the CHECK `match_chat_messages_key_format` allows only
  `^[a-z][a-z0-9_]{0,31}$`. A key with spaces or punctuation is refused even
  if the API were bypassed.

### Transport: REST to send, a per-user push to deliver
Sending follows ADR-014, where commands travel over REST.

**Endpoints**
- `POST /api/v1/matches/:id/chat` takes `{ messageId, clientMessageId }`.
  `clientMessageId` is a UUID that serves as an idempotency key. The global
  `forbidNonWhitelisted` pipe answers 400 to any other field, including
  `text`.
- `GET /api/v1/matches/:id/chat` returns `{ canChat, catalog, messages }`
  with the 50 most recent messages. The app calls it on opening a match and
  after every (re)connection.

**Delivery** is the `match:chat` event, carrying
`{ id, matchId, senderId, messageId, category, text, createdAt }`.
- **Where it goes:** to each recipient's own `user:{id}` room, never to the
  shared `match:{id}` room. That room has no per-recipient filtering, so a
  blocked or suspended player who had joined it, or any socket that is still
  in it, would otherwise receive the message.
- **The sender:** gets it too, for their other devices.
- **Telling matches apart:** every push carries its `matchId`, which the app
  checks.

### Who may chat
Rules are evaluated on the server for every request. Nothing from the client
is trusted.

| Situation | Send | Receive / read |
|---|---|---|
| Not a player in the match (or no such match) | 404, the same answer for both | 404; never pushed |
| Match not `ACTIVE` (waiting for stakes, or ended) | 409 | `canChat: false`, no messages |
| Eliminated in a multi-player game (`activePlayerIds`, ADR-030) | 403 | `canChat: false`, no messages; no pushes |
| Account suspended or banned | 401 (`JwtAuthGuard` re-reads the account on every request) | Not pushed, even on an already-open socket; their messages are hidden from others' history |
| A block between sender and recipient, either way | Accepted (201) | Not pushed; hidden from history |

**Eliminated players.** They keep exactly the rights they had before: they
can still open and view the match. Chat counts as taking part, so they
neither send nor receive it. This phase changes nothing in Ludo or in
elimination itself.

**Blocking.** A block is never revealed. The blocked player's send is
accepted as usual, but nobody on the other side of the block sees it. Their
own history still shows it. A block made mid-match takes effect for the next
message. Blocking still never touches the match itself (ADR-026).

### Atomicity, rate limits and idempotency
A send is one transaction, which does the following in order:
1. Takes a two-key advisory lock (namespace `1461`) on the sender and match,
   so two sends from the same player in the same match run one after the
   other. Nobody else waits.
2. Reads the match row `FOR SHARE`. This conflicts with the `FOR UPDATE`
   that every command and timeout takes, so a message can never commit after
   a command that ended the match commits.
3. Returns the stored message if `(matchId, senderId, clientMessageId)`
   already exists, delivering nothing again. The same key used for a
   different message is a 409.
4. Checks the status and entitlement.
5. Checks two limits per player per match:
   - at most 3 messages in any 10 seconds;
   - at most 60 messages in total.
   Either one answers 429.
6. Inserts the message.

The opt-in `matches` throttler (per IP) also applies to the route.
Identical sends that run at the same time return the same message, because
of the lock and the unique index. Delivery runs after the commit and is best
effort: a missed push is recovered from `GET`.

### Chat cannot influence play or money
`MatchChatService` reads `matches` and `match_players` and writes only
`match_chat_messages`. It never touches a match's state, commands, turn
timer, draw offers, stakes, settlements, wallets or the ledger, and no game,
settlement or wallet code reads chat. The e2e tests check this on a staked
match: a snapshot of the match, its commands, stake, settlements, wallets and
ledger is identical before and after chatting, and settlement afterwards is
the usual 2,000 pool, 200 fee and 1,800 payout.

### Mobile
**Controller.** `QuickChatController` (`lib/core/chat/`) belongs to one match.
- **Loading:** it loads from `GET`, then reloads whenever the socket sends
  `connected` (every reconnection) and on `match:state` or `match:completed`
  for its match. That is how it notices an elimination or the end of the
  match.
- **Duplicates:** it shows each message once, by server id, whether it came
  from a push, the POST reply or history, and ignores pushes for other
  matches.
- **Retries:** a send that got no reply is retried once with the same
  `clientMessageId`.
- **Errors:** 403, 404 or 409 turns chat off; 429 shows "too quickly".

**Where it appears.** `MatchScreen` wraps every game screen in a
`QuickChatScope`, an `InheritedNotifier` like ADR-035's `MatchReportScope`.
- **Status bar:** the shared `MatchStatusBar` then shows a chat button with
  an unread badge while chat is available. No game screen changed.
- **The sheet:** the button opens a compact bottom sheet with the last few
  messages and the catalog grouped by category. One tap sends and closes the
  sheet. There is no text field.
- **Incoming messages:** each appears as a small bubble for 4 seconds. It
  never takes taps, never stacks and never opens anything.
  - **Where:** inside the app bar's title area, to the right of the close
    button. It covers only the game's name while it shows.
  - **Why there:** every game's `MatchStatusBar` (turn, countdown, chat and
    report buttons) and the board sit below the app bar, so the bubble can
    never cover them. It was first placed just below the app bar, where it
    overlapped the status bar (review M1 of PR #42).
  - **Fitting:** a long message is cut short with an ellipsis, and at large
    text sizes the bubble is scaled down to stay within the toolbar. Layout
    tests check this at 320 and 360 px for all seven games.
- **Failures:** shown as a 2-second snack bar.

## Consequences / limitations
- **No moderation or reporting of chat.** Chat isn't an admin view and isn't
  attached to player reports. The only messages possible are the catalog's,
  so there is no content to moderate.
- **Retention:** messages are kept until the match row is deleted; there is
  no retention policy yet.
- **Catalog changes need a deploy.** The texts are English only, and there
  is no per-player mute (a block already hides a player).
- **Fixed limits:** the rate limits are constants.
- **The advisory-lock wait has no timeout of its own**, which is the same
  pattern as OUTSTANDING_WORK item 43.
- **Verified in tests only:** on the API with real PostgreSQL and Socket.IO,
  and in Flutter widget tests. Not verified on a physical device.
