import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { ProfilesService } from './profiles.service.js';
import { BlocksService } from '../blocks/blocks.service.js';

/**
 * Phase 12 PR 2 - profiles, summaries and match statistics. The database is a
 * fake, so these prove the service's own behaviour: who is hidden, what is
 * returned, how many queries run, and the rules the statistics query encodes.
 * That the SQL really counts the right rows against Postgres is proved by
 * test/profiles.e2e-spec.ts, which only runs in CI.
 */

type UserRow = {
  id: string;
  username: string;
  displayName: string | null;
  avatarKey: string | null;
  status?: string;
  // Present on the fake row to prove they are never copied into a response.
  email?: string;
  phoneNumber?: string | null;
  dateOfBirth?: Date;
  role?: string;
  passwordHash?: string;
};

const user = (id: string, extra: Partial<UserRow> = {}): UserRow => ({
  id,
  username: `name-${id}`,
  displayName: null,
  avatarKey: null,
  status: 'ACTIVE',
  email: `${id}@example.com`,
  phoneNumber: '+23270000000',
  dateOfBirth: new Date('2000-01-01'),
  role: 'ADMIN',
  passwordHash: 'secret-hash',
  ...extra,
});

function build(
  options: {
    users?: UserRow[];
    blocks?: { blockerId: string; blockedId: string }[];
    statsRow?: { wins: bigint; losses: bigint; draws: bigint } | undefined;
    friendships?: { userLowId: string; userHighId: string }[];
    requests?: {
      id: string;
      requesterId: string;
      status: string;
      pendingPairKey: string | null;
    }[];
  } = {},
) {
  const {
    users = [],
    blocks = [],
    statsRow,
    friendships = [],
    requests = [],
  } = options;
  const prisma = {
    user: {
      findUnique: vi.fn((args: { where: { id: string } }) =>
        Promise.resolve(users.find((u) => u.id === args.where.id) ?? null),
      ),
      findMany: vi.fn(
        (args: { where: { id: { in: string[] }; status: string } }) =>
          Promise.resolve(
            users.filter(
              (u) =>
                args.where.id.in.includes(u.id) &&
                u.status === args.where.status,
            ),
          ),
      ),
    },
    userBlock: { findMany: vi.fn(() => Promise.resolve(blocks)) },
    friendship: {
      findUnique: vi.fn(
        (args: {
          where: {
            userLowId_userHighId: { userLowId: string; userHighId: string };
          };
        }) => {
          const { userLowId, userHighId } = args.where.userLowId_userHighId;
          return Promise.resolve(
            friendships.find(
              (f) => f.userLowId === userLowId && f.userHighId === userHighId,
            ) ?? null,
          );
        },
      ),
    },
    friendRequest: {
      findUnique: vi.fn((args: { where: { pendingPairKey: string } }) =>
        Promise.resolve(
          requests.find(
            (r) => r.pendingPairKey === args.where.pendingPairKey,
          ) ?? null,
        ),
      ),
    },
    $queryRaw: vi.fn(() =>
      Promise.resolve(statsRow === undefined ? [] : [statsRow]),
    ),
  };
  const blocksService = new BlocksService(prisma as never, {} as never);
  const service = new ProfilesService(prisma as never, blocksService);
  return { service, prisma };
}

const PUBLIC_PROFILE_KEYS = [
  'avatarKey',
  'displayName',
  'draws',
  'gamesPlayed',
  'id',
  'losses',
  'relationship',
  'username',
  'wins',
];

describe('ProfilesService.getProfile', () => {
  it('returns exactly the public fields and never anything private', async () => {
    const { service } = build({
      users: [user('v'), user('p', { displayName: 'Pee' })],
      statsRow: { wins: 3n, losses: 2n, draws: 1n },
    });

    const profile = await service.getProfile('v', 'p');

    expect(Object.keys(profile).sort()).toEqual(PUBLIC_PROFILE_KEYS);
    expect(profile).toEqual({
      id: 'p',
      username: 'name-p',
      displayName: 'Pee',
      avatarKey: null,
      gamesPlayed: 6,
      wins: 3,
      losses: 2,
      draws: 1,
      relationship: { state: 'NONE', requestId: null },
    });
    const json = JSON.stringify(profile);
    for (const secret of [
      'example.com',
      '+2327',
      '2000-01-01',
      'ADMIN',
      'secret-hash',
      'ACTIVE',
    ]) {
      expect(json).not.toContain(secret);
    }
  });

  it('returns a null display name as stored', async () => {
    const { service } = build({
      users: [user('v'), user('p', { displayName: null })],
    });

    expect((await service.getProfile('v', 'p')).displayName).toBeNull();
  });

  it('404s for a player that does not exist', async () => {
    const { service } = build({ users: [user('v')] });

    await expect(service.getProfile('v', 'nobody')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('404s for a player that is not ACTIVE', async () => {
    const { service } = build({
      users: [user('v'), user('p', { status: 'SUSPENDED' })],
    });

    await expect(service.getProfile('v', 'p')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a player who has blocked the viewer gets the exact same 404 as a nonexistent one', async () => {
    const hidden = build({
      users: [user('v'), user('p')],
      blocks: [{ blockerId: 'p', blockedId: 'v' }],
    });
    const missing = build({ users: [user('v')] });

    const hiddenError = await hidden.service
      .getProfile('v', 'p')
      .catch((e: NotFoundException) => e);
    const missingError = await missing.service
      .getProfile('v', 'nobody')
      .catch((e: NotFoundException) => e);

    expect(hiddenError).toBeInstanceOf(NotFoundException);
    expect((hiddenError as NotFoundException).getStatus()).toBe(404);
    expect((hiddenError as NotFoundException).getResponse()).toEqual(
      (missingError as NotFoundException).getResponse(),
    );
    // And it never got as far as computing statistics for them.
    expect(hidden.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('a blocker can still open the profile of a player they blocked', async () => {
    const { service } = build({
      users: [user('v'), user('p')],
      blocks: [{ blockerId: 'v', blockedId: 'p' }],
    });

    const profile = await service.getProfile('v', 'p');
    expect(profile.id).toBe('p');
    expect(profile.relationship).toEqual({
      state: 'BLOCKED_BY_YOU',
      requestId: null,
    });
  });

  it('is hidden when both have blocked each other (the other side blocked the viewer)', async () => {
    const { service } = build({
      users: [user('v'), user('p')],
      blocks: [
        { blockerId: 'v', blockedId: 'p' },
        { blockerId: 'p', blockedId: 'v' },
      ],
    });

    await expect(service.getProfile('v', 'p')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lets a player open their own profile without any block lookup', async () => {
    const { service, prisma } = build({ users: [user('v')] });

    const own = await service.getProfile('v', 'v');
    expect(own.id).toBe('v');
    expect(own.relationship).toEqual({ state: 'SELF', requestId: null });
    expect(prisma.userBlock.findMany).not.toHaveBeenCalled();
  });
});

describe('ProfilesService.relationshipFor (Phase 14.7 - ADR-037)', () => {
  // 'a' < 'b', so the canonical pair is (a, b) and its key is 'a:b'.
  const NO_BLOCKS = { blockedByViewer: false, blockedViewer: false };
  const pending = (id: string, requesterId: string) => ({
    id,
    requesterId,
    status: 'PENDING',
    pendingPairKey: 'a:b',
  });

  it('SELF for the viewer, without touching the database', async () => {
    const { service, prisma } = build();

    expect(await service.relationshipFor('a', 'a', undefined)).toEqual({
      state: 'SELF',
      requestId: null,
    });
    expect(prisma.friendship.findUnique).not.toHaveBeenCalled();
    expect(prisma.friendRequest.findUnique).not.toHaveBeenCalled();
  });

  it('BLOCKED_BY_YOU when the viewer blocked them, without reading friendships or requests', async () => {
    const { service, prisma } = build();

    expect(
      await service.relationshipFor('a', 'b', {
        blockedByViewer: true,
        blockedViewer: false,
      }),
    ).toEqual({ state: 'BLOCKED_BY_YOU', requestId: null });
    expect(prisma.friendship.findUnique).not.toHaveBeenCalled();
    expect(prisma.friendRequest.findUnique).not.toHaveBeenCalled();
  });

  it('FRIEND from the canonical friendship row, whichever side asks', async () => {
    const { service } = build({
      friendships: [{ userLowId: 'a', userHighId: 'b' }],
    });

    expect(await service.relationshipFor('a', 'b', NO_BLOCKS)).toEqual({
      state: 'FRIEND',
      requestId: null,
    });
    expect(await service.relationshipFor('b', 'a', NO_BLOCKS)).toEqual({
      state: 'FRIEND',
      requestId: null,
    });
  });

  it('REQUEST_SENT with the id to the sender, REQUEST_RECEIVED with the same id to the recipient', async () => {
    const { service, prisma } = build({ requests: [pending('req-1', 'a')] });

    expect(await service.relationshipFor('a', 'b', NO_BLOCKS)).toEqual({
      state: 'REQUEST_SENT',
      requestId: 'req-1',
    });
    expect(await service.relationshipFor('b', 'a', NO_BLOCKS)).toEqual({
      state: 'REQUEST_RECEIVED',
      requestId: 'req-1',
    });
    expect(prisma.friendRequest.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { pendingPairKey: 'a:b' } }),
    );
  });

  it('NONE when there is nothing between them', async () => {
    const { service } = build();

    expect(await service.relationshipFor('a', 'b', NO_BLOCKS)).toEqual({
      state: 'NONE',
      requestId: null,
    });
  });

  it('ignores a request row that is not PENDING', async () => {
    const { service } = build({
      requests: [{ ...pending('req-1', 'a'), status: 'DECLINED' }],
    });

    expect((await service.relationshipFor('a', 'b', NO_BLOCKS)).state).toBe(
      'NONE',
    );
  });

  it('a friendship wins over a stray pending request (precedence safeguard)', async () => {
    const { service } = build({
      friendships: [{ userLowId: 'a', userHighId: 'b' }],
      requests: [pending('req-1', 'b')],
    });

    expect(await service.relationshipFor('a', 'b', NO_BLOCKS)).toEqual({
      state: 'FRIEND',
      requestId: null,
    });
  });

  it('only ever exposes a state and a request id', async () => {
    const { service } = build({ requests: [pending('req-1', 'b')] });

    expect(
      Object.keys(await service.relationshipFor('a', 'b', NO_BLOCKS)).sort(),
    ).toEqual(['requestId', 'state']);
  });
});

describe('ProfilesService.getMatchStats', () => {
  it('maps the aggregate row to numbers and derives gamesPlayed', async () => {
    const { service } = build({
      statsRow: { wins: 4n, losses: 5n, draws: 2n },
    });

    expect(await service.getMatchStats('p')).toEqual({
      gamesPlayed: 11,
      wins: 4,
      losses: 5,
      draws: 2,
    });
  });

  it('reports zeros when the aggregate returns no row', async () => {
    const { service } = build({ statsRow: undefined });

    expect(await service.getMatchStats('p')).toEqual({
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
    });
  });

  it('keeps gamesPlayed equal to wins + losses + draws', async () => {
    const { service } = build({
      statsRow: { wins: 7n, losses: 0n, draws: 3n },
    });

    const stats = await service.getMatchStats('p');
    expect(stats.gamesPlayed).toBe(stats.wins + stats.losses + stats.draws);
  });

  it('runs exactly one query', async () => {
    const { service, prisma } = build({
      statsRow: { wins: 1n, losses: 1n, draws: 1n },
    });

    await service.getMatchStats('p');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  describe('the statistics query encodes the counting rules', () => {
    async function sqlFor(userId: string) {
      const { service, prisma } = build({
        statsRow: { wins: 0n, losses: 0n, draws: 0n },
      });
      await service.getMatchStats(userId);
      const [strings, ...values] = prisma.$queryRaw.mock
        .calls[0] as unknown as [string[], ...unknown[]];
      return {
        sql: strings.join('?').replace(/\s+/g, ' '),
        values,
      };
    }

    it('counts only COMPLETED matches', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toContain("WHERE m.status = 'COMPLETED'");
      for (const excluded of ['ABANDONED', 'CANCELLED', 'EXPIRED', 'ACTIVE']) {
        expect(sql).not.toContain(excluded);
      }
    });

    it('requires the player to be one of the match’s players', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toMatch(
        /EXISTS \( SELECT 1 FROM match_players p WHERE p\."matchId" = m\.id AND p\."userId" = \?\s*\)/,
      );
    });

    it('a win needs a non-draw result naming the player as winner', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toContain(
        `m."resultIsDraw" = false AND m."winnerUserId" = ?`,
      );
    });

    it('a loss needs a non-draw result naming a different winner who is also a player', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toContain('m."winnerUserId" IS NOT NULL');
      expect(sql).toContain('m."winnerUserId" <> ?');
      expect(sql).toMatch(
        /SELECT 1 FROM match_players w WHERE w\."matchId" = m\.id AND w\."userId" = m\."winnerUserId"/,
      );
    });

    it('a draw needs an explicit draw result with no winner', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toContain(
        `m."resultIsDraw" = true AND m."winnerUserId" IS NULL`,
      );
    });

    it('reads only matches and match_players - never money, stakes, settlement or challenges', async () => {
      const { sql } = await sqlFor('p');

      expect(sql).toMatch(/FROM matches m/);
      for (const forbidden of [
        'wallet',
        'ledger',
        'settlement',
        'stake',
        'challenge',
        'deposit',
        'withdrawal',
        'disconnectedAt',
        'terminationReason',
      ]) {
        expect(sql.toLowerCase()).not.toContain(forbidden.toLowerCase());
      }
    });

    it('binds the player id as a parameter, never into the SQL text', async () => {
      const { sql, values } = await sqlFor("p'; DROP TABLE matches;--");

      expect(sql).not.toContain('DROP TABLE');
      // One bound parameter per use of the id: the win, the loss and the
      // participation checks.
      expect(values).toEqual(Array(3).fill("p'; DROP TABLE matches;--"));
    });
  });
});

describe('ProfilesService.getSummaries', () => {
  const players = [user('v'), user('a'), user('b'), user('c'), user('d')];

  it('returns nothing - and runs no query - for an empty list', async () => {
    const { service, prisma } = build({ users: players });

    expect(await service.getSummaries('v', [])).toEqual([]);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.userBlock.findMany).not.toHaveBeenCalled();
  });

  it('returns only id, username, display name and preset avatar', async () => {
    const { service } = build({
      users: [user('v'), user('a', { displayName: 'Ay' })],
    });

    const [summary] = await service.getSummaries('v', ['a']);

    expect(Object.keys(summary).sort()).toEqual([
      'avatarKey',
      'displayName',
      'id',
      'username',
    ]);
    expect(summary).toEqual({
      id: 'a',
      username: 'name-a',
      displayName: 'Ay',
      avatarKey: null,
    });
    expect(JSON.stringify(summary)).not.toContain('example.com');
  });

  it('uses two queries however many players are asked for (no N+1)', async () => {
    const many = Array.from({ length: 50 }, (_, i) => user(`u${i}`));
    const { service, prisma } = build({ users: [user('v'), ...many] });

    const result = await service.getSummaries(
      'v',
      many.map((u) => u.id),
    );

    expect(result).toHaveLength(50);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.userBlock.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('hides a player in BOTH block directions', async () => {
    const { service } = build({
      users: players,
      blocks: [
        { blockerId: 'v', blockedId: 'a' }, // the viewer blocked a
        { blockerId: 'b', blockedId: 'v' }, // b blocked the viewer
        { blockerId: 'v', blockedId: 'c' }, // both ways with c
        { blockerId: 'c', blockedId: 'v' },
      ],
    });

    const result = await service.getSummaries('v', ['a', 'b', 'c', 'd']);

    expect(result.map((r) => r.id)).toEqual(['d']);
  });

  it('a hidden player is indistinguishable from a nonexistent one', async () => {
    const hidden = build({
      users: players,
      blocks: [{ blockerId: 'a', blockedId: 'v' }],
    });
    const missing = build({ users: players });

    expect(await hidden.service.getSummaries('v', ['a', 'd'])).toEqual(
      await missing.service.getSummaries('v', ['ghost', 'd']),
    );
  });

  it('omits players that are not ACTIVE', async () => {
    const { service } = build({
      users: [user('v'), user('a', { status: 'SUSPENDED' }), user('b')],
    });

    expect(
      (await service.getSummaries('v', ['a', 'b'])).map((r) => r.id),
    ).toEqual(['b']);
  });

  it('always includes the viewer themselves, with no block lookup for them', async () => {
    const { service, prisma } = build({ users: [user('v')] });

    expect((await service.getSummaries('v', ['v'])).map((r) => r.id)).toEqual([
      'v',
    ]);
    // Nobody else was asked about, so the block query was handed an empty
    // list and never ran.
    expect(prisma.userBlock.findMany).not.toHaveBeenCalled();
  });

  it('keeps the order of the requested ids', async () => {
    const { service } = build({ users: players });

    const result = await service.getSummaries('v', ['d', 'a', 'v', 'b']);

    expect(result.map((r) => r.id)).toEqual(['d', 'a', 'v', 'b']);
  });

  it('shows normal, unblocked players', async () => {
    const { service } = build({ users: players });

    expect(
      (await service.getSummaries('v', ['a', 'b'])).map((r) => r.id),
    ).toEqual(['a', 'b']);
  });
});
