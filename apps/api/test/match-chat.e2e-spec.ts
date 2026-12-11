import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MatchesService } from '../src/matches/matches.service.js';
import {
  QUICK_CHAT_BURST_LIMIT,
  QUICK_CHAT_MATCH_LIMIT,
} from '../src/match-chat/match-chat.service.js';
import { QUICK_CHAT_MESSAGES } from '../src/match-chat/quick-chat-catalog.js';
import {
  SOCIAL_LOCK_BUSY_MESSAGE,
  SOCIAL_LOCK_TIMEOUT_MS,
} from '../src/common/social-lock-timeout.js';
import {
  RACE_TEST_TIMEOUT_MS,
  holdTransaction,
  releaseAndSettle,
  waitForBackendBlockedBy,
} from './pg-locks.js';

/**
 * In-game quick chat (Phase 14.6 - ADR-036) against the real API, PostgreSQL
 * and Socket.IO: catalog-only messages, match membership, suspension, blocks,
 * ended matches, rate limits, idempotency, realtime delivery, reconnection,
 * isolation between matches, Ludo elimination - and that chat changes no
 * match state, wallet, ledger, stake or settlement.
 */

type TestUser = { accessToken: string; userId: string };

interface ChatMessage {
  id: string;
  matchId: string;
  senderId: string;
  messageId: string;
  category: string;
  text: string;
  createdAt: string;
}

/** Resolves on the named event, or rejects if it doesn't fire in time. */
function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for "${event}"`)),
      timeoutMs,
    );
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How long to wait before concluding that an event was NOT delivered. The
 * server emits before it answers the POST, so on localhost anything sent has
 * long arrived by then.
 */
const SILENCE_MS = 400;

describe('Match quick chat (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let matchesService: MatchesService;
  let baseUrl: string;
  const runId = randomUUID().slice(0, 8);
  const sockets: Socket[] = [];

  const email = (label: string) => `${label}-${runId}@example.com`;
  const username = (label: string) =>
    `${label.replace(/[^a-z0-9]/gi, '').slice(0, 6)}${randomUUID().replace(/-/g, '').slice(0, 10)}`.slice(
      0,
      20,
    );

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://localhost:${address.port}`;

    prisma = moduleFixture.get(PrismaService);
    matchesService = moduleFixture.get(MatchesService);
  }, 30000);

  afterEach(() => {
    for (const socket of sockets) socket.disconnect();
    sockets.length = 0;
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { contains: runId } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const matchIds = (
      await prisma.matchPlayer.findMany({
        where: { userId: { in: userIds } },
        select: { matchId: true },
      })
    ).map((m) => m.matchId);
    const matchStakeIds = (
      await prisma.matchStake.findMany({
        where: { matchId: { in: matchIds } },
        select: { id: true },
      })
    ).map((s) => s.id);
    await prisma.settlement.deleteMany({
      where: { matchStakeId: { in: matchStakeIds } },
    });
    await prisma.matchStake.deleteMany({
      where: { id: { in: matchStakeIds } },
    });
    await prisma.adminAuditLog.deleteMany({
      where: { adminId: { in: userIds } },
    });
    await prisma.inboxNotification.deleteMany({
      where: { userId: { in: userIds } },
    });
    // match_chat_messages rows cascade with their match.
    await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
    await prisma.challenge.deleteMany({
      where: {
        OR: [
          { challengerId: { in: userIds } },
          { opponentId: { in: userIds } },
        ],
      },
    });
    await prisma.userBlock.deleteMany({
      where: {
        OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }],
      },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.ledgerEntry.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  let seq = 0;
  async function registerUser(label: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: email(`${label}${seq++}`),
        username: username(label),
        password: 'Passw0rd1',
        dateOfBirth: '2000-01-01',
      })
      .expect(201);
    return { accessToken: res.body.accessToken, userId: res.body.user.id };
  }

  const api = (user: TestUser | null) => {
    const auth = (r: request.Test) =>
      user ? r.set('Authorization', `Bearer ${user.accessToken}`) : r;
    return {
      get: (path: string) =>
        auth(request(app.getHttpServer()).get(`/api/v1${path}`)),
      post: (path: string, body?: object) =>
        auth(request(app.getHttpServer()).post(`/api/v1${path}`)).send(
          body ?? {},
        ),
    };
  };

  const send = (
    user: TestUser | null,
    matchId: string,
    messageId = 'good_luck',
    clientMessageId: string = randomUUID(),
  ) =>
    api(user).post(`/matches/${matchId}/chat`, { messageId, clientMessageId });

  const view = (user: TestUser | null, matchId: string) =>
    api(user).get(`/matches/${matchId}/chat`);

  /** A free tic-tac-toe match from an accepted challenge; x moves first. */
  async function matchBetween(x: TestUser, o: TestUser): Promise<string> {
    const challenge = await api(x)
      .post('/challenges', { gameId: 'tic_tac_toe', opponentUserId: o.userId })
      .expect(201);
    const accepted = await api(o)
      .post(`/challenges/${challenge.body.id}/accept`)
      .expect(200);
    return accepted.body.matchId as string;
  }

  async function pair(label: string) {
    const x = await registerUser(`${label}x`);
    const o = await registerUser(`${label}o`);
    return { x, o, matchId: await matchBetween(x, o) };
  }

  const move = (user: TestUser, matchId: string, cell: number) =>
    api(user)
      .post(`/matches/${matchId}/commands`, {
        commandId: randomUUID(),
        payload: { cell },
      })
      .expect(200);

  /** x wins on the top row. */
  async function finish(matchId: string, x: TestUser, o: TestUser) {
    for (const [p, cell] of [
      [x, 0],
      [o, 3],
      [x, 1],
      [o, 4],
      [x, 2],
    ] as const) {
      await move(p, matchId, cell);
    }
  }

  /** A connected, authenticated socket recording every `match:chat` push. */
  async function listen(user: TestUser) {
    const socket = io(baseUrl, {
      auth: { token: user.accessToken },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    const received: ChatMessage[] = [];
    socket.on('match:chat', (m: ChatMessage) => received.push(m));
    await waitForEvent(socket, 'connected');
    return { socket, received };
  }

  /** Waits until `received` holds a message with `id`. */
  async function until(received: ChatMessage[], id: string) {
    for (let i = 0; i < 50; i++) {
      if (received.some((m) => m.id === id)) return;
      await pause(50);
    }
    throw new Error(`message ${id} was not delivered`);
  }

  describe('catalog and sending', () => {
    it('shows each player the server catalog, covering four categories', async () => {
      const { x, matchId } = await pair('cat');
      const res = await view(x, matchId).expect(200);
      expect(res.body.canChat).toBe(true);
      expect(res.body.messages).toEqual([]);
      expect(res.body.catalog).toEqual(
        QUICK_CHAT_MESSAGES.map((m) => ({ ...m })),
      );
      expect(
        new Set(res.body.catalog.map((m: { category: string }) => m.category)),
      ).toEqual(new Set(['FRIENDLY', 'COMPETITIVE', 'NEUTRAL', 'REACTION']));
    });

    it('sends a catalog message; the text comes from the server, and only the id is stored', async () => {
      const { x, o, matchId } = await pair('snd');
      const res = await send(x, matchId, 'nice_move').expect(201);
      expect(res.body).toMatchObject({
        matchId,
        senderId: x.userId,
        messageId: 'nice_move',
        category: 'REACTION',
        text: 'Nice move!',
      });

      const row = await prisma.matchChatMessage.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(row.messageKey).toBe('nice_move');
      expect(Object.keys(row).sort()).toEqual(
        [
          'clientMessageId',
          'createdAt',
          'id',
          'matchId',
          'messageKey',
          'senderId',
        ].sort(),
      );

      const theirs = await view(o, matchId).expect(200);
      expect(theirs.body.messages.map((m: ChatMessage) => m.id)).toEqual([
        res.body.id,
      ]);
    });

    it('requires authentication', async () => {
      const { matchId } = await pair('auth');
      await send(null, matchId).expect(401);
      await view(null, matchId).expect(401);
    });
  });

  describe('input validation', () => {
    let x: TestUser;
    let matchId: string;
    beforeAll(async () => {
      ({ x, matchId } = await pair('val'));
    });

    it.each([
      ['an unknown id', 'not_a_message'],
      ['an inherited object key', 'constructor'],
      ['free text', 'Hello there!'],
      ['a prototype key', '__proto__'],
      ['an over-long id', 'a'.repeat(40)],
      ['an empty id', ''],
    ])('rejects %s', async (_label, messageId) => {
      await send(x, matchId, messageId).expect(400);
    });

    it('rejects any text field, and a missing or malformed clientMessageId', async () => {
      await api(x)
        .post(`/matches/${matchId}/chat`, {
          messageId: 'hello',
          clientMessageId: randomUUID(),
          text: 'Free text',
        })
        .expect(400);
      await api(x)
        .post(`/matches/${matchId}/chat`, { messageId: 'hello' })
        .expect(400);
      await send(x, matchId, 'hello', 'not-a-uuid').expect(400);
      await api(x)
        .post(`/matches/${matchId}/chat`, {
          messageId: ['hello'],
          clientMessageId: randomUUID(),
        })
        .expect(400);
    });

    it('rejects a malformed match id', async () => {
      await send(x, 'not-a-uuid').expect(400);
      await view(x, 'not-a-uuid').expect(400);
    });

    it('stored nothing for any rejected input', async () => {
      expect(await prisma.matchChatMessage.count({ where: { matchId } })).toBe(
        0,
      );
    });

    it('the database refuses a non-catalog-shaped key even if the API were bypassed', async () => {
      await expect(
        prisma.matchChatMessage.create({
          data: {
            matchId,
            senderId: x.userId,
            messageKey: 'You are terrible',
            clientMessageId: randomUUID(),
          },
        }),
      ).rejects.toThrow(/match_chat_messages_key_format/);
    });
  });

  describe('who may chat', () => {
    it('rejects an outsider with the same 404 as a match that does not exist', async () => {
      const { matchId } = await pair('out');
      const outsider = await registerUser('outz');
      const theirs = await listen(outsider);

      const a = await send(outsider, matchId).expect(404);
      const b = await send(outsider, randomUUID()).expect(404);
      expect(a.body.message).toBe(b.body.message);
      await view(outsider, matchId).expect(404);
      expect(await prisma.matchChatMessage.count({ where: { matchId } })).toBe(
        0,
      );
      await pause(SILENCE_MS);
      expect(theirs.received).toEqual([]);
    });

    it('never delivers to an outsider, even one that tries to join the match room', async () => {
      const { x, matchId } = await pair('outr');
      const outsider = await registerUser('outy');
      const theirs = await listen(outsider);
      theirs.socket.emit('match:join', { matchId });
      await waitForEvent(theirs.socket, 'match:error');

      await send(x, matchId).expect(201);
      await pause(SILENCE_MS);
      expect(theirs.received).toEqual([]);
    });

    it('refuses a suspended player, and hides their messages from others', async () => {
      const { x, o, matchId } = await pair('sus');
      const sent = await send(x, matchId, 'hello').expect(201);
      await prisma.user.update({
        where: { id: x.userId },
        data: { status: 'SUSPENDED' },
      });
      await send(x, matchId).expect(401);
      await view(x, matchId).expect(401);

      const theirs = await view(o, matchId).expect(200);
      expect(theirs.body.messages.map((m: ChatMessage) => m.id)).not.toContain(
        sent.body.id,
      );
    });

    it('does not deliver to a player suspended while connected', async () => {
      const { x, o, matchId } = await pair('susr');
      const theirs = await listen(o);
      await prisma.user.update({
        where: { id: o.userId },
        data: { status: 'SUSPENDED' },
      });
      await send(x, matchId).expect(201);
      await pause(SILENCE_MS);
      expect(theirs.received).toEqual([]);
    });

    it('refuses to send after the match has ended, and shows no chat', async () => {
      const { x, o, matchId } = await pair('end');
      await send(x, matchId, 'good_luck').expect(201);
      await finish(matchId, x, o);

      const res = await send(o, matchId, 'good_game').expect(409);
      expect(res.body.message).toMatch(/in progress/);
      const after = await view(o, matchId).expect(200);
      expect(after.body.canChat).toBe(false);
      expect(after.body.messages).toEqual([]);
      expect(await prisma.matchChatMessage.count({ where: { matchId } })).toBe(
        1,
      );
    });

    it('refuses to send before a staked match has started', async () => {
      const x = await registerUser('waitx');
      const o = await registerUser('waito');
      const admin = await registerUser('waita');
      await prisma.user.update({
        where: { id: admin.userId },
        data: { role: 'ADMIN' },
      });
      for (const p of [x, o]) {
        await api(admin)
          .post(`/admin/wallets/${p.userId}/adjustments`, {
            direction: 'CREDIT',
            amountMinor: '5000',
            reason: 'Test fixture credit for e2e setup',
          })
          .expect(200);
      }
      const challenge = await api(x)
        .post('/challenges', {
          gameId: 'tic_tac_toe',
          opponentUserId: o.userId,
          stake: { amountMinor: '1000', currency: 'SLE' },
        })
        .expect(201);
      const accepted = await api(o)
        .post(`/challenges/${challenge.body.id}/accept`)
        .expect(200);
      const matchId = accepted.body.matchId as string;

      await send(x, matchId).expect(409);
      expect((await view(x, matchId).expect(200)).body.canChat).toBe(false);
    });
  });

  describe('blocking', () => {
    it.each([
      ['the recipient blocked the sender', 'recipient'],
      ['the sender blocked the recipient', 'sender'],
    ])(
      'does not deliver when %s, and hides it from history',
      async (_label, who) => {
        const { x, o, matchId } = await pair(`blk${who[0]}`);
        const xs = await listen(x);
        const os = await listen(o);
        if (who === 'recipient') {
          await api(o).post('/blocks', { userId: x.userId }).expect(200);
        } else {
          await api(x).post('/blocks', { userId: o.userId }).expect(200);
        }

        // Accepted, so a block never reveals itself to the blocked player.
        const res = await send(x, matchId, 'wow').expect(201);
        await until(xs.received, res.body.id);
        await pause(SILENCE_MS);
        expect(os.received).toEqual([]);

        const theirs = await view(o, matchId).expect(200);
        expect(theirs.body.messages).toEqual([]);
        const mine = await view(x, matchId).expect(200);
        expect(mine.body.messages.map((m: ChatMessage) => m.id)).toEqual([
          res.body.id,
        ]);
      },
    );

    it('delivers again once the block is removed', async () => {
      const { x, o, matchId } = await pair('unb');
      const os = await listen(o);
      await api(o).post('/blocks', { userId: x.userId }).expect(200);
      await request(app.getHttpServer())
        .delete(`/api/v1/blocks/${x.userId}`)
        .set('Authorization', `Bearer ${o.accessToken}`)
        .expect(204);
      const res = await send(x, matchId).expect(201);
      await until(os.received, res.body.id);
    });
  });

  describe('rate limiting', () => {
    it(`allows ${QUICK_CHAT_BURST_LIMIT} messages in quick succession, then answers 429`, async () => {
      const { x, o, matchId } = await pair('rate');
      for (let i = 0; i < QUICK_CHAT_BURST_LIMIT; i++) {
        await send(x, matchId).expect(201);
      }
      const res = await send(x, matchId).expect(429);
      expect(res.body.message).toMatch(/too quickly/);
      // Per player: the opponent is not affected.
      await send(o, matchId).expect(201);
    });

    it('holds the burst limit under simultaneous sends', async () => {
      const { x, matchId } = await pair('ratec');
      const results = await Promise.all(
        Array.from({ length: 6 }, () => send(x, matchId)),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(
        QUICK_CHAT_BURST_LIMIT,
      );
      expect(statuses.filter((s) => s === 429)).toHaveLength(
        6 - QUICK_CHAT_BURST_LIMIT,
      );
      expect(
        await prisma.matchChatMessage.count({
          where: { matchId, senderId: x.userId },
        }),
      ).toBe(QUICK_CHAT_BURST_LIMIT);
    });

    it(`stops a player at ${QUICK_CHAT_MATCH_LIMIT} messages in one match`, async () => {
      const { x, matchId } = await pair('ratem');
      const earlier = new Date(Date.now() - 60 * 60 * 1000);
      await prisma.matchChatMessage.createMany({
        data: Array.from({ length: QUICK_CHAT_MATCH_LIMIT }, () => ({
          matchId,
          senderId: x.userId,
          messageKey: 'ok',
          clientMessageId: randomUUID(),
          createdAt: earlier,
        })),
      });
      const res = await send(x, matchId).expect(429);
      expect(res.body.message).toMatch(/most messages/);
    });
  });

  describe('idempotency and realtime delivery', () => {
    it('delivers to every player in realtime, including the sender', async () => {
      const { x, o, matchId } = await pair('rt');
      const xs = await listen(x);
      const os = await listen(o);
      const res = await send(x, matchId, 'bring_it_on').expect(201);
      await until(os.received, res.body.id);
      await until(xs.received, res.body.id);
      expect(os.received[0]).toEqual(res.body);
    });

    it('a retried send returns the same message and is stored and delivered once', async () => {
      const { x, o, matchId } = await pair('idem');
      const os = await listen(o);
      const key = randomUUID();
      const first = await send(x, matchId, 'hello', key).expect(201);
      const again = await send(x, matchId, 'hello', key).expect(201);
      expect(again.body).toEqual(first.body);
      await until(os.received, first.body.id);
      await pause(SILENCE_MS);
      expect(os.received).toHaveLength(1);
      expect(await prisma.matchChatMessage.count({ where: { matchId } })).toBe(
        1,
      );

      // Simultaneous identical retries too.
      const key2 = randomUUID();
      const both = await Promise.all([
        send(x, matchId, 'thanks', key2),
        send(x, matchId, 'thanks', key2),
      ]);
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      expect(both[0].body.id).toBe(both[1].body.id);

      // The same key for a different message is a conflict, not a send.
      await send(x, matchId, 'wow', key).expect(409);
      expect(await prisma.matchChatMessage.count({ where: { matchId } })).toBe(
        2,
      );
    });

    it('a player who was offline catches up from history after reconnecting, without duplicates', async () => {
      const { x, o, matchId } = await pair('rec');
      const first = await listen(o);
      const a = await send(x, matchId, 'hello').expect(201);
      await until(first.received, a.body.id);
      first.socket.disconnect();

      const missed = await send(x, matchId, 'your_turn').expect(201);

      const second = await listen(o);
      const history = await view(o, matchId).expect(200);
      expect(history.body.messages.map((m: ChatMessage) => m.id)).toEqual([
        a.body.id,
        missed.body.id,
      ]);
      // Reconnecting replays nothing over the socket.
      await pause(SILENCE_MS);
      expect(second.received).toEqual([]);

      const later = await send(x, matchId, 'thinking').expect(201);
      await until(second.received, later.body.id);
      expect(second.received.map((m) => m.id)).toEqual([later.body.id]);
    });

    it('keeps chat isolated between matches', async () => {
      const one = await pair('isoa');
      const two = await pair('isob');
      const twoX = await listen(two.x);
      const twoO = await listen(two.o);

      await send(one.x, one.matchId).expect(201);
      // A player of one match cannot post into, or read, another.
      await send(one.x, two.matchId).expect(404);
      await view(one.x, two.matchId).expect(404);

      await pause(SILENCE_MS);
      expect(twoX.received).toEqual([]);
      expect(twoO.received).toEqual([]);
      expect(
        (await view(two.x, two.matchId).expect(200)).body.messages,
      ).toEqual([]);
    });

    it('tags each push with its match, so a client can tell matches apart', async () => {
      // A player's earlier match has ended; only the current one can chat.
      const x = await registerUser('tagx');
      const o = await registerUser('tago');
      const old = await matchBetween(x, o);
      await finish(old, x, o);
      const current = await matchBetween(x, o);

      const os = await listen(o);
      const res = await send(x, current).expect(201);
      await until(os.received, res.body.id);
      expect(os.received.map((m) => m.matchId)).toEqual([current]);
      await send(x, old).expect(409);
    });
  });

  describe('multi-player matches (Ludo)', () => {
    async function ludoMatch(label: string, n: number) {
      const players: TestUser[] = [];
      for (let i = 0; i < n; i++)
        players.push(await registerUser(`${label}${i}`));
      // Created directly: chat does not depend on how a match was formed,
      // and Ludo stays disabled in the catalog.
      const game = await prisma.game.findUniqueOrThrow({
        where: { id: 'ludo' },
      });
      const match = await matchesService.createMatch(
        game,
        players.map((p) => p.userId),
      );
      return { players, matchId: match.id };
    }

    it('delivers to every other player in a four-player match', async () => {
      const { players, matchId } = await ludoMatch('ld4', 4);
      const listeners = await Promise.all(players.map((p) => listen(p)));
      const res = await send(players[2], matchId, 'have_fun').expect(201);
      for (const l of listeners) await until(l.received, res.body.id);
    });

    it('an eliminated player can no longer send or receive, and the others carry on', async () => {
      const { players, matchId } = await ludoMatch('ld3', 3);
      const [a, b, c] = players;
      const listeners = await Promise.all(players.map((p) => listen(p)));

      const resigned = await api(b)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          type: 'RESIGN',
          payload: {},
        })
        .expect(200);
      expect(resigned.body.resultStatus).toBe('ACCEPTED');
      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
      });
      expect(match.status).toBe('ACTIVE');

      const refused = await send(b, matchId).expect(403);
      expect(refused.body.message).toMatch(/no longer playing/);
      const theirView = await view(b, matchId).expect(200);
      expect(theirView.body.canChat).toBe(false);
      expect(theirView.body.messages).toEqual([]);
      // They can still see the match itself, as before this phase.
      await api(b).get(`/matches/${matchId}`).expect(200);

      const res = await send(a, matchId, 'so_close').expect(201);
      await until(listeners[2].received, res.body.id);
      await pause(SILENCE_MS);
      expect(listeners[1].received).toEqual([]);
      expect(
        (await view(c, matchId).expect(200)).body.messages.map(
          (m: ChatMessage) => m.id,
        ),
      ).toEqual([res.body.id]);
    });
  });

  describe('no effect on play or money', () => {
    async function snapshot(matchId: string, userIds: string[]) {
      const match = await prisma.match.findUniqueOrThrow({
        where: { id: matchId },
        include: { players: { orderBy: { seat: 'asc' } } },
      });
      return {
        match: {
          status: match.status,
          state: match.state,
          stateVersion: match.stateVersion,
          turnDeadlineAt: match.turnDeadlineAt,
          winnerUserId: match.winnerUserId,
          players: match.players.map((p) => ({
            userId: p.userId,
            disconnectedAt: p.disconnectedAt,
            leftAt: p.leftAt,
          })),
        },
        commands: await prisma.matchCommand.count({ where: { matchId } }),
        stake: await prisma.matchStake.findUnique({
          where: { matchId },
          include: { players: { orderBy: { userId: 'asc' } } },
        }),
        settlements: await prisma.settlement.count({
          where: { matchStake: { matchId } },
        }),
        wallets: await prisma.wallet.findMany({
          where: { userId: { in: userIds } },
          orderBy: { userId: 'asc' },
        }),
        ledger: await prisma.ledgerEntry.count({
          where: { userId: { in: userIds } },
        }),
      };
    }

    it('chatting in a staked match changes no state, stake, wallet, ledger or settlement, and settlement is unchanged', async () => {
      const x = await registerUser('finx');
      const o = await registerUser('fino');
      const admin = await registerUser('fina');
      await prisma.user.update({
        where: { id: admin.userId },
        data: { role: 'ADMIN' },
      });
      for (const p of [x, o]) {
        await api(admin)
          .post(`/admin/wallets/${p.userId}/adjustments`, {
            direction: 'CREDIT',
            amountMinor: '5000',
            reason: 'Test fixture credit for e2e setup',
          })
          .expect(200);
      }
      const challenge = await api(x)
        .post('/challenges', {
          gameId: 'tic_tac_toe',
          opponentUserId: o.userId,
          stake: { amountMinor: '1000', currency: 'SLE' },
        })
        .expect(201);
      const accepted = await api(o)
        .post(`/challenges/${challenge.body.id}/accept`)
        .expect(200);
      const matchId = accepted.body.matchId as string;
      for (const p of [x, o]) {
        await api(p).post(`/matches/${matchId}/stake/confirm`).expect(200);
      }
      await move(x, matchId, 0);

      const before = await snapshot(matchId, [x.userId, o.userId]);
      expect(before.match.status).toBe('ACTIVE');
      await send(x, matchId, 'watch_this').expect(201);
      await send(o, matchId, 'not_over_yet').expect(201);
      await send(o, matchId, 'nice_move').expect(201);
      expect(await snapshot(matchId, [x.userId, o.userId])).toEqual(before);

      // The rest of the game and its settlement run exactly as without chat.
      for (const [p, cell] of [
        [o, 3],
        [x, 1],
        [o, 4],
        [x, 2],
      ] as const) {
        await move(p, matchId, cell);
      }
      const financial = await api(x)
        .get(`/matches/${matchId}/financial`)
        .expect(200);
      expect(financial.body.settlement).toMatchObject({
        status: 'COMPLETED',
        poolAmountMinor: '2000',
        platformFeeAmountMinor: '200',
      });
      const winner = await prisma.wallet.findUniqueOrThrow({
        where: { userId: x.userId },
      });
      expect(winner.availableBalanceMinor).toBe(5000n - 1000n + 1800n);
      expect(winner.heldBalanceMinor).toBe(0n);
    });

    it('a chat message is not a match command and never changes whose turn it is', async () => {
      const { x, o, matchId } = await pair('turn');
      const before = await snapshot(matchId, [x.userId, o.userId]);
      // o is not on turn; chatting does not let them move or pass.
      await send(o, matchId, 'your_turn').expect(201);
      expect(await snapshot(matchId, [x.userId, o.userId])).toEqual(before);
      const rejected = await api(o)
        .post(`/matches/${matchId}/commands`, {
          commandId: randomUUID(),
          payload: { cell: 4 },
        })
        .expect(200);
      expect(rejected.body.resultStatus).toBe('REJECTED');
    });
  });

  describe('bounded lock waits and lock order (OUTSTANDING_WORK items 46, 47 L1)', () => {
    const messagesOf = (matchId: string, senderId: string) =>
      prisma.matchChatMessage.count({ where: { matchId, senderId } });

    /** Holds the match row as a command or timeout does (`FOR UPDATE`). */
    const holdMatchRow = (matchId: string) =>
      holdTransaction(
        prisma,
        (tx) =>
          tx.$executeRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`,
      );

    it(
      'a send kept waiting on the sender lock past the timeout is a 429 and stores nothing',
      async () => {
        const { x, matchId } = await pair('lts');
        // The chat sender lock (namespace 1461, see MatchChatService).
        const lock = await holdTransaction(
          prisma,
          (tx) =>
            tx.$executeRaw`SELECT pg_advisory_xact_lock(1461::int, hashtext(${`${matchId}:${x.userId}`}))`,
        );
        const pending = send(x, matchId).then((r) => r);
        let res!: request.Response;
        try {
          const blocked = await waitForBackendBlockedBy(prisma, lock.pid, {
            query: /pg_advisory_xact_lock/,
          });
          expect(blocked[0].wait_event_type).toBe('Lock');
          expect(blocked[0].query).toMatch(/pg_advisory_xact_lock/);
          res = await pending;
        } finally {
          await releaseAndSettle(lock, pending);
        }
        await lock.held;

        expect(res.status).toBe(429);
        expect(res.body.message).toBe(SOCIAL_LOCK_BUSY_MESSAGE);
        expect(await messagesOf(matchId, x.userId)).toBe(0);
        await send(x, matchId).expect(201);
      },
      RACE_TEST_TIMEOUT_MS,
    );

    it(
      'a send kept waiting on the match row past the timeout is a 429 and stores nothing',
      async () => {
        const { x, matchId } = await pair('ltm');
        const lock = await holdMatchRow(matchId);
        const pending = send(x, matchId).then((r) => r);
        let res!: request.Response;
        try {
          const blocked = await waitForBackendBlockedBy(prisma, lock.pid, {
            query: /FOR SHARE/,
          });
          expect(blocked[0].wait_event_type).toBe('Lock');
          expect(blocked[0].query).toMatch(/FOR SHARE/);
          res = await pending;
        } finally {
          await releaseAndSettle(lock, pending);
        }
        await lock.held;

        expect(res.status).toBe(429);
        expect(res.body.message).toBe(SOCIAL_LOCK_BUSY_MESSAGE);
        expect(await messagesOf(matchId, x.userId)).toBe(0);
        await send(x, matchId).expect(201);
      },
      RACE_TEST_TIMEOUT_MS,
    );

    it(
      'a rate-limited send and a retry are answered without taking the match row',
      async () => {
        const { x, matchId } = await pair('ltr');
        const firstKey = randomUUID();
        await send(x, matchId, 'good_luck', firstKey).expect(201);
        for (let i = 1; i < QUICK_CHAT_BURST_LIMIT; i++) {
          await send(x, matchId).expect(201);
        }

        // A command (or timeout) holds the match row for the whole test. A send
        // that took the row would wait for it and end in the lock timeout.
        const lock = await holdMatchRow(matchId);
        try {
          const startedAt = Date.now();
          const limited = await send(x, matchId);
          const retried = await send(x, matchId, 'good_luck', firstKey);
          const elapsed = Date.now() - startedAt;

          expect(limited.status).toBe(429);
          expect(limited.body.message).toMatch(/too quickly/);
          expect(retried.status).toBe(201);
          expect(
            await prisma.matchChatMessage.findFirstOrThrow({
              where: { matchId, senderId: x.userId, clientMessageId: firstKey },
            }),
          ).toMatchObject({ id: retried.body.id });
          // Both answered without waiting on the held row.
          expect(elapsed).toBeLessThan(SOCIAL_LOCK_TIMEOUT_MS);
          // Nothing is waiting on the holder either.
          expect(
            await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE ${lock.pid}::int = ANY(pg_blocking_pids(pid))`,
          ).toEqual([{ n: 0 }]);
        } finally {
          await releaseAndSettle(lock);
        }
        await lock.held;
        expect(await messagesOf(matchId, x.userId)).toBe(
          QUICK_CHAT_BURST_LIMIT,
        );
      },
      RACE_TEST_TIMEOUT_MS,
    );
  });
});
