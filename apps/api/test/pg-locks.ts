import type { PrismaService } from '../src/prisma/prisma.service.js';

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
 */
export async function waitForBackendBlockedBy(
  prisma: PrismaService,
  blockerPid: number,
  timeoutMs = 5000,
): Promise<BlockedBackend[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const rows = await prisma.$queryRaw<BlockedBackend[]>`
      SELECT pid, wait_event_type, query FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))`;
    if (rows.length > 0 && rows.every((r) => r.wait_event_type !== null)) {
      return rows;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    `No backend became blocked by pid ${blockerPid} within ${timeoutMs}ms`,
  );
}
