import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Per-test timeout for the PostgreSQL race tests (Phase 14.7, review L1):
 * comfortably above `waitForBackendBlockedBy`'s default 5 s, so a lock that
 * is never taken fails with the helper's own message, and the test's
 * `finally` runs while the test is still the current one - not after vitest
 * has abandoned it at its default 5 s and moved on to the next test.
 */
export const RACE_TEST_TIMEOUT_MS = 15_000;

/** A test-owned transaction parked while it holds a lock. */
export interface HeldTransaction {
  /** The backend holding the lock, for `waitForBackendBlockedBy`. */
  pid: number;
  /** Lets the transaction run `whileHeld` and commit. */
  release: () => void;
  /** Settles when the transaction has committed or rolled back. */
  held: Promise<void>;
}

/**
 * Opens a transaction, runs `acquire` (which takes the lock), then parks
 * until `release()`; `whileHeld` then runs inside the same transaction
 * before it commits.
 *
 * Resolves once the lock is held. If the transaction fails before that - a
 * pool `maxWait` timeout, a failing `acquire` - this rejects promptly with
 * that error instead of waiting forever for a lock that will never be held
 * (review L3).
 */
export async function holdTransaction(
  prisma: PrismaService,
  acquire: (tx: Prisma.TransactionClient) => Promise<unknown>,
  whileHeld: (tx: Prisma.TransactionClient) => Promise<unknown> = () =>
    Promise.resolve(),
): Promise<HeldTransaction> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let acquired!: (pid: number) => void;
  const ready = new Promise<number>((resolve) => {
    acquired = resolve;
  });
  const held = prisma.$transaction(
    async (tx) => {
      await acquire(tx);
      const [row] = await tx.$queryRaw<
        { pid: number }[]
      >`SELECT pg_backend_pid() AS pid`;
      acquired(row.pid);
      await gate;
      await whileHeld(tx);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
  const endedFirst = held.then(() => {
    throw new Error(
      'The lock-holding transaction ended before taking its lock',
    );
  });
  const pid = await Promise.race([ready, endedFirst]);
  return { pid, release, held };
}

/**
 * Cleanup for a race test's `finally` (review L2): releases the holder (if
 * any) and waits for it and every in-flight promise to settle, so nothing -
 * no transaction, no request - outlives the test.
 *
 * It never throws, so it cannot replace the error that made the test fail.
 * On the success path the caller awaits `holder.held` (and its own pending
 * promises) after the `finally`, which surfaces any failure of theirs.
 */
export async function releaseAndSettle(
  holder: Pick<HeldTransaction, 'release' | 'held'> | undefined,
  ...inFlight: Array<Promise<unknown> | undefined>
): Promise<void> {
  holder?.release();
  await Promise.allSettled(
    [holder?.held, ...inFlight].filter(
      (p): p is Promise<unknown> => p !== undefined,
    ),
  );
}

export interface BlockedBackend {
  pid: number;
  wait_event_type: string | null;
  query: string;
}

/**
 * Resolves with the backends that Postgres reports as blocked by
 * `blockerPid`, polling `pg_blocking_pids` from the caller's own connection
 * until at least one appears. A bounded condition wait, not a sleep: it
 * returns the moment the block is visible and throws if it never is within
 * `timeoutMs`, so a lock dependency that does not exist fails loudly instead
 * of hanging or passing vacuously.
 *
 * It also waits until every one of those backends reports a wait event.
 * `pg_blocking_pids` reads the live lock table, but `pg_stat_activity`'s
 * `wait_event_type` is published separately by the waiting backend, so for a
 * moment a backend can already be listed as blocked while its wait event is
 * still null. Returning then made callers' `wait_event_type === 'Lock'`
 * checks flaky (Phase 14.7). The wait event is still returned, not assumed:
 * callers keep asserting it is `'Lock'`, so a backend waiting on anything
 * else still fails them.
 *
 * Pass `{ query }` when the caller checks which statement is waiting.
 * `pg_stat_activity.query` can briefly still show the backend's previous
 * statement, so the helper keeps polling until a blocked backend's query
 * matches, then returns only the matching rows. Use a regex without the
 * `g` or `y` flag (`test` on those is stateful).
 */
export async function waitForBackendBlockedBy(
  prisma: PrismaService,
  blockerPid: number,
  options: number | { timeoutMs?: number; query?: RegExp } = {},
): Promise<BlockedBackend[]> {
  const { timeoutMs = 5000, query } =
    typeof options === 'number' ? { timeoutMs: options } : options;
  const deadline = Date.now() + timeoutMs;
  let last: BlockedBackend[] = [];
  while (Date.now() <= deadline) {
    const rows = await prisma.$queryRaw<BlockedBackend[]>`
      SELECT pid, wait_event_type, query FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))`;
    last = rows;
    if (rows.length > 0 && rows.every((r) => r.wait_event_type !== null)) {
      if (!query) {
        return rows;
      }
      // `pg_stat_activity.query` is published apart from the lock table too:
      // a backend already waiting can briefly still show its previous
      // statement (seen in CI: the `set_config('lock_timeout', ...)` that
      // precedes the advisory lock). With [query], keep polling until the
      // waiting statement is the expected one, and return only those rows.
      const matching = rows.filter((r) => query.test(r.query));
      if (matching.length > 0) {
        return matching;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    `No backend became blocked by pid ${blockerPid}` +
      (query ? ` on a statement matching ${String(query)}` : '') +
      ` within ${timeoutMs}ms (last seen: ${JSON.stringify(last)})`,
  );
}
