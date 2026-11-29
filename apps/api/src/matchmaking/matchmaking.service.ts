import { InboxService } from '../inbox/inbox.service.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { InboxNotification, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { GamesService } from '../games/games.service.js';
import { MatchesService, type StakeSpec } from '../matches/matches.service.js';
import { RealtimeEmitterService } from '../realtime/realtime-emitter.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { MatchStakesService } from '../match-stakes/match-stakes.service.js';
import type { StakeRequestDto } from '../match-stakes/dto/stake-request.dto.js';

export type JoinResult =
  { status: 'QUEUED' } | { status: 'MATCHED'; matchId: string };

const QUEUED_USERS_KEY = 'matchmaking:queued-users';

/**
 * A free-play queue key is unchanged from Phase 4 (`matchmaking:queue:
 * {gameId}`) — zero behavior change for existing free-play clients. A
 * staked queue key additionally segments by currency+amount, since only
 * players who requested the identical stake can ever be paired (equal-
 * stake is enforced by construction — see
 * docs/decisions/ADR-016-match-financial-architecture.md).
 */
const queueKeyFor = (
  gameId: string,
  stake?: StakeSpec,
  playerCount?: number,
): string => {
  const base = stake
    ? `matchmaking:queue:${gameId}:${stake.currency}:${stake.amountMinor}`
    : `matchmaking:queue:${gameId}`;
  // ADR-030: a game playable by several player counts gets one queue per
  // count. A game with a single count keeps its existing key unchanged.
  return playerCount === undefined ? base : `${base}:players:${playerCount}`;
};

/**
 * Atomically checks the queue length and pops exactly `n` entries only if
 * that many are present — this single Lua script is what prevents two
 * concurrent `join` calls from both reading "enough players are
 * waiting" and forming two matches out of the same people. See
 * docs/decisions/ADR-015-game-module-architecture.md (concurrency).
 */
const TRY_MATCH_SCRIPT = `
local queueKey = KEYS[1]
local n = tonumber(ARGV[1])
local len = redis.call('LLEN', queueKey)
if len < n then
  return {}
end
local result = {}
for i = 1, n do
  table.insert(result, redis.call('LPOP', queueKey))
end
return result
`;

@Injectable()
export class MatchmakingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly gamesService: GamesService,
    private readonly matchesService: MatchesService,
    private readonly emitter: RealtimeEmitterService,
    private readonly presenceService: PresenceService,
    private readonly matchStakesService: MatchStakesService,
    private readonly inbox: InboxService,
  ) {}

  async join(
    gameId: string,
    user: User,
    stakeRequest?: StakeRequestDto,
    requestedPlayerCount?: number,
  ): Promise<JoinResult> {
    const userId = user.id;
    const game = await this.gamesService.findEnabledById(gameId);

    const playerCount = requestedPlayerCount ?? game.minPlayers;
    if (playerCount < game.minPlayers || playerCount > game.maxPlayers) {
      throw new BadRequestException(
        game.minPlayers === game.maxPlayers
          ? `This game is for exactly ${game.minPlayers} players`
          : `This game is for ${game.minPlayers} to ${game.maxPlayers} players`,
      );
    }

    // Includes WAITING/READY, not just ACTIVE (Phase 9 — ADR-024, fixes
    // outstanding-work item 14): a staked match still waiting on stake
    // confirmation is exactly as conflicting as an active one — a user
    // mid-confirmation on one match must not be able to queue into a
    // second. The authoritative, race-safe version of this same check
    // runs again inside `createMatchGuarded` right before a match is
    // actually formed; this earlier check is advisory (fast, friendly
    // rejection), not the correctness mechanism.
    const alreadyInMatch = await this.prisma.matchPlayer.findFirst({
      where: {
        userId,
        match: { status: { in: ['WAITING', 'READY', 'ACTIVE'] } },
      },
    });
    if (alreadyInMatch) {
      throw new ConflictException(
        'You are already in an active or pending match',
      );
    }

    const stake = stakeRequest
      ? await this.matchStakesService.validateStakeRequest(user, stakeRequest)
      : undefined;

    const redis = this.redisService.getClient();
    const queueKey = queueKeyFor(
      gameId,
      stake,
      game.maxPlayers > game.minPlayers ? playerCount : undefined,
    );

    // Atomic "claim" of this user's queue slot — HSETNX prevents the
    // same user from being queued twice by a double-submitted request,
    // for any queue (free or staked).
    const claimed = await redis.hsetnx(QUEUED_USERS_KEY, userId, queueKey);
    if (claimed === 0) {
      throw new ConflictException('Already searching for a match');
    }

    await redis.rpush(queueKey, userId);
    await this.presenceService.set(userId, 'SEARCHING').catch(() => {});

    const popped = (await redis.eval(
      TRY_MATCH_SCRIPT,
      1,
      queueKey,
      playerCount,
    )) as string[];

    if (popped.length === 0) {
      return { status: 'QUEUED' };
    }

    await redis.hdel(QUEUED_USERS_KEY, ...popped);

    let match;
    let notifications: InboxNotification[];
    try {
      // The match and every player's MATCH_FOUND commit together (ADR-033).
      ({ match, notifications } = await this.prisma.$transaction(async (tx) => {
        const created = await this.matchesService.createMatchGuarded(
          game,
          popped,
          tx,
          stake,
        );
        const written = await this.inbox.writeInTx(
          tx,
          popped.map((matchedUserId) => {
            const others = popped.filter((id) => id !== matchedUserId);
            return {
              userId: matchedUserId,
              kind: 'MATCH_FOUND' as const,
              dedupeKey: `match:${created.id}:found`,
              actorUserId: others.length === 1 ? others[0] : null,
              matchId: created.id,
              data: { gameId: game.id, players: popped.length },
            };
          }),
        );
        return { match: created, notifications: written };
      }));
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      // Redis and Postgres are different consistency boundaries (ADR-024)
      // — the Lua pop above already removed `popped` from the queue, but
      // one of them turned out to already hold a WAITING/READY/ACTIVE
      // match by the time `createMatchGuarded`'s Postgres-side check ran
      // (formed via a different path in between). Rather than silently
      // dropping the others, safely re-queue whoever is genuinely still
      // free so an unrelated player's matchmaking attempt isn't lost to
      // someone else's race.
      const stillFree: string[] = [];
      for (const candidateUserId of popped) {
        const conflict = await this.prisma.matchPlayer.findFirst({
          where: {
            userId: candidateUserId,
            match: { status: { in: ['WAITING', 'READY', 'ACTIVE'] } },
          },
        });
        const account = await this.prisma.user.findUnique({
          where: { id: candidateUserId },
          select: { status: true },
        });
        // A suspended player is never put back in the queue (ADR-032).
        if (!conflict && account?.status === 'ACTIVE') {
          stillFree.push(candidateUserId);
        }
      }
      if (stillFree.length > 0) {
        await redis.lpush(queueKey, ...[...stillFree].reverse());
        for (const freeUserId of stillFree) {
          await redis.hsetnx(QUEUED_USERS_KEY, freeUserId, queueKey);
        }
      }
      if (!stillFree.includes(userId)) {
        throw new ConflictException(
          'You are already in an active or pending match',
        );
      }
      return { status: 'QUEUED' };
    }

    for (const matchedUserId of popped) {
      await this.presenceService.set(matchedUserId, 'IN_MATCH').catch(() => {});
      this.emitter.emitToUser(matchedUserId, 'match:found', {
        matchId: match.id,
        gameId: game.id,
      });
    }
    await this.inbox.pushCreated(notifications);

    return { status: 'MATCHED', matchId: match.id };
  }

  /** `gameId` is accepted for API-shape stability but no longer needed
   * to find the right queue — the user's queue key (free or staked) is
   * already recorded against their own id at join time. */
  async leave(userId: string): Promise<void> {
    const redis = this.redisService.getClient();
    const queueKey = await redis.hget(QUEUED_USERS_KEY, userId);
    if (!queueKey) {
      // Not currently queued — idempotent no-op (may already have been
      // matched or already left).
      return;
    }
    await redis.hdel(QUEUED_USERS_KEY, userId);
    await redis.lrem(queueKey, 0, userId);
    await this.presenceService.set(userId, 'ONLINE').catch(() => {});
  }
}
