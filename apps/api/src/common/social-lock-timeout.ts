import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Bounded lock waits for social writes - reports, quick chat, friends and
 * blocks (OUTSTANDING_WORK items 43, 46 and 47).
 *
 * Those transactions take advisory locks (the pair lock, friend slots, the
 * reporter and chat-sender locks) and row locks (`FOR SHARE` on a match or a
 * user, updates of friend and block rows) while holding a pooled database
 * connection. Without a limit, a wait lasts until Prisma's transaction
 * timeout and ends in a generic 500, holding the connection all along.
 *
 * Each such transaction now starts with `SET LOCAL lock_timeout`, so any one
 * statement waits at most this long for a lock. When it gives up, Postgres
 * raises SQLSTATE `55P03` (lock_not_available), the transaction rolls back
 * with nothing written, and the caller answers 429 "try again".
 *
 * Financial and match transactions (challenge acceptance, matchmaking,
 * `createMatchGuarded`, stakes, wallet, deposits, withdrawals, settlement)
 * do not use this: their lock waits are unchanged.
 */
export const SOCIAL_LOCK_TIMEOUT_MS = 2000;

/**
 * Transaction options for the social writes: long enough that several
 * bounded lock waits in a row still end in a lock timeout (429), not in
 * Prisma's own transaction timeout. The same values as
 * `MATCH_TRANSACTION_OPTIONS`, which reports and chat already used.
 */
export const SOCIAL_TRANSACTION_OPTIONS = {
  maxWait: 5000,
  timeout: 10000,
} as const;

/** What the player is told when a lock could not be taken in time. */
export const SOCIAL_LOCK_BUSY_MESSAGE =
  'This is busy right now. Please try again in a moment.';

/**
 * Bounds every lock wait for the rest of the current transaction. Must be the
 * first statement in the transaction, before any lock is requested.
 * `set_config(..., true)` is `SET LOCAL`: it ends with the transaction and
 * never leaks to the pooled connection's next user.
 */
export async function boundLockWaits(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${SOCIAL_LOCK_TIMEOUT_MS}ms`}, true)`;
}

/**
 * Whether [error] is Postgres giving up on a lock wait - SQLSTATE `55P03`
 * raised by `lock_timeout` - and nothing else. A unique violation, a
 * transaction timeout (P2028), a deadlock, a connection error or any other
 * failure is not.
 */
export function isLockTimeoutError(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) &&
    !(error instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return false;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Raw queries (`$executeRaw`, `$queryRaw`) report the SQLSTATE here.
    const meta = error.meta as { code?: unknown } | undefined;
    if (meta?.code === '55P03') {
      return true;
    }
  }
  // Other statements carry the database error in the message.
  return (
    /\b55P03\b/.test(error.message) &&
    /lock timeout|lock_not_available/i.test(error.message)
  );
}

/** Answers a lock timeout with 429; rethrows anything else unchanged. */
export function rethrowAsBusyIfLockTimeout(error: unknown): never {
  if (isLockTimeoutError(error)) {
    throw new HttpException(
      SOCIAL_LOCK_BUSY_MESSAGE,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  throw error;
}
