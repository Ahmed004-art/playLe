import { describe, expect, it, vi } from 'vitest';
import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  SOCIAL_LOCK_BUSY_MESSAGE,
  SOCIAL_LOCK_TIMEOUT_MS,
  boundLockWaits,
  isLockTimeoutError,
  rethrowAsBusyIfLockTimeout,
} from './social-lock-timeout.js';

// OUTSTANDING_WORK items 43, 46 and 47: only a genuine lock timeout may
// become a 429.

const known = (code: string, meta?: Record<string, unknown>, message = 'x') =>
  new Prisma.PrismaClientKnownRequestError(message, {
    code,
    clientVersion: 'test',
    meta,
  });

const unknown = (message: string) =>
  new Prisma.PrismaClientUnknownRequestError(message, {
    clientVersion: 'test',
  });

describe('isLockTimeoutError', () => {
  it('recognises a raw query that hit lock_timeout (P2010, SQLSTATE 55P03)', () => {
    expect(
      isLockTimeoutError(
        known('P2010', {
          code: '55P03',
          message: 'ERROR: canceling statement due to lock timeout',
        }),
      ),
    ).toBe(true);
  });

  it('recognises a non-raw statement that hit lock_timeout', () => {
    expect(
      isLockTimeoutError(
        unknown(
          'Error occurred during query execution: ConnectorError(... code: "55P03", message: "canceling statement due to lock timeout" ...)',
        ),
      ),
    ).toBe(true);
  });

  it('is false for every other failure', () => {
    for (const error of [
      known('P2002', { target: ['x'] }), // unique violation
      known('P2028', undefined, 'Transaction API error: timeout'), // tx timeout
      known('P2034', undefined, 'deadlock detected'), // deadlock / conflict
      known('P2010', { code: '40P01', message: 'deadlock detected' }),
      known('P2010', { code: '23505', message: 'duplicate key' }),
      unknown('connection reset by peer'),
      unknown('canceling statement due to statement timeout (57014)'),
      new Error('canceling statement due to lock timeout 55P03'), // not Prisma
      new ConflictException('This friend request is no longer pending'),
      new HttpException('x', HttpStatus.TOO_MANY_REQUESTS),
      undefined,
      'lock timeout',
    ]) {
      expect(isLockTimeoutError(error)).toBe(false);
    }
  });
});

describe('rethrowAsBusyIfLockTimeout', () => {
  it('turns a lock timeout into a 429 with the retry message', () => {
    const thrown = (() => {
      try {
        rethrowAsBusyIfLockTimeout(known('P2010', { code: '55P03' }));
      } catch (e) {
        return e;
      }
    })();
    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(429);
    expect((thrown as HttpException).message).toBe(SOCIAL_LOCK_BUSY_MESSAGE);
  });

  it('rethrows anything else unchanged, as the same object', () => {
    const original = known('P2002', { target: ['x'] });
    expect(() => rethrowAsBusyIfLockTimeout(original)).toThrow(original);
    const conflict = new ConflictException('no');
    expect(() => rethrowAsBusyIfLockTimeout(conflict)).toThrow(conflict);
  });
});

describe('boundLockWaits', () => {
  it('sets a transaction-local lock_timeout through a bound parameter', async () => {
    const tx = { $executeRaw: vi.fn(() => Promise.resolve(1)) };

    await boundLockWaits(tx as never);

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, value] = tx.$executeRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      unknown,
    ];
    // set_config(..., true) is SET LOCAL: it ends with the transaction.
    expect(strings.join('?')).toBe(
      "SELECT set_config('lock_timeout', ?, true)",
    );
    expect(value).toBe(`${SOCIAL_LOCK_TIMEOUT_MS}ms`);
  });
});
