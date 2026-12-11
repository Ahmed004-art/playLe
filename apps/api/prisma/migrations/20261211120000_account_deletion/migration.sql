-- Phase 15 (ADR-038): account deletion by anonymization. Additive only.

-- AlterEnum
ALTER TYPE "UserStatus" ADD VALUE 'DELETED';

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE 'USER_DELETED';

-- AlterTable
ALTER TABLE "users" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "retired_usernames" (
    "username" TEXT NOT NULL,
    "retiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retired_usernames_pkey" PRIMARY KEY ("username")
);
