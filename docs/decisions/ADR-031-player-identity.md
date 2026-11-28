# ADR-031: Player identity - display names, preset avatars and names in matches

## Status
Accepted (2026-11-29). Phase 14.1, approved by the owner.

## Context
Players could not set the `displayName` or `avatarUrl` the database already
had, and match responses carried only user ids, so match screens said
"Opponent" and Ludo showed colours only. Owner decisions for this milestone:
preset avatars only (no uploads, no paid storage); no account closure yet.

## Decision

### Editing your own profile
`PATCH /users/me/profile` with optional `displayName` and `avatarKey`. The
user is always the authenticated caller: there is no id in the path or body,
and the global `forbidNonWhitelisted` pipe rejects any extra field (so a
`userId`/`id` in the body is a 400). There is no per-user edit route. An
omitted field is unchanged; `null` clears it. The route uses the existing
`social` rate limit.

**Display name** (`users/profile-rules.ts`, the single source of the rules):
NFC-normalised, whitespace collapsed and trimmed; blank clears it. 2-30
characters (code points); letters (with their combining marks, so Devanagari,
Arabic or Thai names work) and digits of any script, plus space and
`. _ - '`, starting and ending with a letter or digit. No control, format or
zero-width characters, emoji, symbols or markup, and no run of four or more
stacked combining marks.

**Reserved terms** (owner-refined): `playle`, `admin`, `support`,
`moderator`, `official` and `system`, matched case-insensitively as **whole
words**, where words are separated by spaces, dots, underscores or hyphens:
"PlayLe Support", "admin.team", "team_moderator" and "my-system" are rejected;
"Supporter", "Administrator", "Systematic" and "PlayLeFan" are accepted. Words
are compared after NFKC folding, so full-width look-alikes ("ａｄｍｉｎ") are
caught. Not caught: an apostrophe joins a word ("Admin's" is one word),
camel-case runs ("PlayLeAdmin") are one word, and cross-script homoglyphs (a
Cyrillic "а" in "аdmin") are not folded. Display names are not unique; the
username stays the unique identifier.

**Avatar**: a new nullable `users.avatarKey` column holding one of twelve
preset keys (`AVATAR_PRESETS`). The mobile app draws each as a built-in icon
on a colour; no image is stored or served. `avatarUrl` stays unused.

### Names in match data
Each `players[]` entry of `GET /matches` and `GET /matches/:id` gains
`username`, `displayName` and `avatarKey`. They come from
`ProfilesService.getSummaries`, one query per response, so the rule is exactly
that of `GET /users/summaries`: a player with a block in either direction
with the viewer, or an inactive account, is unnamed (`null`) - the match still
lists them by id and seat. Admin match views are unchanged (names `null`).
Realtime `match:state` pushes do not carry players and are unchanged.

### Mobile
- Edit Profile screen (`/account/profile`, from the Account screen): display
  name with a local length check (the server decides the rest) and a grid of
  the preset avatars plus initials; saving refreshes the signed-in user.
- `PlayerAvatar` draws a preset when given one, initials otherwise; shown on
  the Account and player profile screens.
- Match screens use the opponent's name in the turn/disconnect status and the
  score lines, falling back to "Opponent"; Ludo shows "name (colour)" in its
  prompt and events and the name on each player chip.
- Match history uses the names in the match list, naming every opponent of a
  3-4 player match, and only falls back to a summaries lookup when absent.
- The catalog shows a distinct built-in icon per game (`Game.iconKey`).

## Consequences
- No wallet, stake, settlement, ledger or payment code changed.
- Friends lists and friend requests do not yet return avatars (initials there).
- Account closure, uploads, and moderation of names beyond the reserved words
  are not built; a report/moderation flow is a later Phase 14 milestone.
