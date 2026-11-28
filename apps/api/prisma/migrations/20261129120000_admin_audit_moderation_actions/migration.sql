-- AlterEnum
-- Phase 14.2 (ADR-032). Additive only: four new values, nothing rewritten.
-- Kept apart from the column changes so each migration stays trivially safe.
ALTER TYPE "AdminAuditAction" ADD VALUE 'USER_SUSPENDED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'USER_REINSTATED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'GAME_ENABLED';
ALTER TYPE "AdminAuditAction" ADD VALUE 'GAME_DISABLED';
