-- Phase 14.1 (ADR-031): a preset avatar key per player. Nullable, no
-- default, so every existing row is unchanged. Values are validated in
-- the API against AVATAR_PRESETS; no uploads or image storage exist.
ALTER TABLE "users" ADD COLUMN "avatarKey" TEXT;
