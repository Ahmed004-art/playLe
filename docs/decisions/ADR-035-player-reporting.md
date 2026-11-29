# ADR-035: Player reporting

## Status
Accepted (2026-11-29). Phase 14.5, approved by the owner.

## Context
Players had no way to flag cheating, abuse or offensive names. Admins could suspend players (Phase 14.2, ADR-032) but only on information from outside the app.

The owner's requirements:
- **Reporting:** report another player from a profile or a match, with predefined reasons and an optional short description. No self-reports, and no duplicate active reports for the same player and context. Match reports only from real participants.
- **Admin review:** an admin queue showing details, with decisions of reviewed, dismissed or actioned. Each needs a reason and is audited.
- **Privacy:** reporters are never revealed to reported players.
- **No consequences from a report alone:** nothing automatic (no suspension, ban, funds or match outcome change), and no wallet, ledger, stake, payout or settlement change.
- **Existing behaviour kept:** block and suspension behaviour stay as they are.

## Decision

### Storage
A new table `player_reports` (`PlayerReport`):

| Column | Meaning |
|---|---|
| `reporterId`, `reportedUserId` | FKs to users (cascade on delete) |
| `matchId` | the match, for a match report (FK, set null if the match is removed) |
| `contextKey` | `profile` or `match:<matchId>`, kept even if the match row goes |
| `reason` | `CHEATING`, `HARASSMENT`, `OFFENSIVE_NAME_OR_AVATAR`, `UNSPORTSMANLIKE`, `SCAM_OR_SPAM`, `OTHER` |
| `description` | optional, at most 500 characters |
| `status` | `OPEN` (the only active status), `REVIEWED`, `DISMISSED`, `ACTIONED` |
| `decisionReason`, `decidedByAdminId`, `decidedAt` | the admin decision |

Hand-written in the migration (Prisma cannot express them):
- **One open report per context:** the partial unique index `player_reports_open_once` on `(reporterId, reportedUserId, contextKey) WHERE status = 'OPEN'`.
- **No self-reports:** a `CHECK` that the reporter and reported player differ.
- **Description length:** a `CHECK` that the description is at most 500 characters.

Three new `AdminAuditAction` values record decisions: `REPORT_REVIEWED`, `REPORT_DISMISSED` and `REPORT_ACTIONED`, with `targetType = 'REPORT'`. They are in a separate, additive migration, as in Phase 14.2.

### Submitting: `POST /v1/reports`
Body: `{ reportedUserId, reason, description?, matchId? }`. Signed-in players only, under the social rate limit.

- **Validation:**
  - **Fields:** every field is validated, and unknown fields are rejected, so a player can't set `status` or `reporterId`.
  - **Description cleaning** (`cleanReportDescription`): the description is NFC-normalised, and control characters and bidirectional override characters are removed. Whitespace is tidied, blank lines are limited to one, and an empty result becomes no description. The 500-character limit applies after cleaning and is counted in Unicode code points, the unit of PostgreSQL's `char_length()` in the CHECK constraint, so text the API accepts can never fail the CHECK. An emoji with a variation selector counts as two characters and an astral emoji as one (review M1). The mobile field limits and counts the same way.
- **Who can be reported:** only players (`role = USER`), and not yourself (400). Unknown users, admins and the system account all get the same 404, so ids can't be probed for roles.
- **Match reports:** both the reporter and the reported player must have played in the match. Otherwise, or if the match doesn't exist, the answer is 404, so a match id reveals nothing to an outsider.
- **Duplicates:** a second open report on the same player in the same context returns 409, and so does a concurrent identical submission, enforced by the partial unique index. A different context (another match, or the profile) is a separate report. A new report is possible once the previous one is decided.
- **Abuse limit:** at most 20 reports per reporter per rolling 24 hours (429). The count and the insert run in one transaction holding a per-reporter advisory lock (`pg_advisory_xact_lock(1451, hashtext(reporterId))`), so simultaneous submissions can't exceed the limit. Different reporters never wait for each other (review M2).
- **Response:** a receipt of the report only (id, reported player, match, reason, status, time).

There is **no player-facing read endpoint**: nobody, including the reported player, can list or open reports, so a reporter's identity is never exposed to players. The reported player isn't notified.

### Admin review: `/v1/admin/reports` (ADMIN role, server-side)
- **`GET /`:** newest first, cursor-paged, filterable by status, reason, reported player and reporter. Each report includes the reporter and reported player (id, username, display name, status), the match (game, status), the reason, description, date and any decision.
- **`GET /:id`:** the same, plus how many reports (open and total) there are about the same player.
- **`POST /:id/decision`:** `{ decision: REVIEWED | DISMISSED | ACTIONED, reason }`. The reason uses the moderation rule (10–500 characters, trimmed).
  - **Open reports only:** the update is conditional on the report being OPEN, so of two concurrent decisions exactly one succeeds. Deciding an already-decided report returns 409.
  - **Audit:** the audit entry (action, admin, reason, IP, user agent) is written in the same transaction.
  - **Protections:** the stricter admin-mutation rate limit and, for cookie sessions, the global admin CSRF guard apply.

A decision **changes nothing else**. No suspension, block, session revocation, wallet, ledger, stake, settlement or match change follows from it, even for ACTIONED. An admin who acts against a player does so in user management, which has its own audit entry, and marks the report ACTIONED.

### Admin app
- **Queue:** "Player reports" (`/reports`), which opens on OPEN reports, with a status filter.
- **Report page** (`/reports/:id`): the reporter, the reported player (linking to user management), the match, the description and the report counts. It offers three decision buttons with a required reason and a confirmation.
- **Audit log:** gains a Report target filter and links to the report.

### Mobile
- **Entry points:**
  - **Profile:** another player's loaded profile shows a report (flag) action. Your own profile never does.
  - **Matches:** `MatchScreen` wraps every game screen in a `MatchReportScope` naming the other players. The shared `MatchStatusBar` shows a flag button when it finds one, so all seven games get the same entry point without any game screen changing. With several opponents (Ludo), the player picks one first.
- **Report sheet:**
  - **Form:** the reasons with short hints, an optional 500-character description, and a single Send button. Send is disabled until a reason is chosen and while sending, and the sheet can't be closed mid-send, so it can't be sent twice.
  - **Outcome:** on success a snack bar confirms the report and says the player isn't told who reported them. An existing open report closes the sheet with "already reported". Other failures stay open with a message so the player can retry.

## Consequences / limitations
- **No updates for reporters:** reporters get no follow-up on what happened, and there's no player-facing list of their own reports.
- **No evidence attachments:** there are no screenshots or chat excerpts. In-app chat doesn't exist yet.
- **Cascading deletes:** reports are removed if either player's account is deleted. Account deletion isn't a feature yet; see the account-closure item.
- **Simple queue:** the queue is newest first, with no assignment, priority or SLA, and no notification to admins when a report arrives.
- **Separate actions:** an ACTIONED decision is a label. The action itself (e.g. a suspension) is a separate, separately audited step.
- **Daily limit:** the per-reporter cap is a fixed constant (`MAX_REPORTS_PER_DAY`).
