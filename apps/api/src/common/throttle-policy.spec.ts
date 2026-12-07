import 'reflect-metadata';
import {
  Controller,
  Post,
  Req,
  type ExecutionContext,
  type INestApplication,
  type Type,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Throttle } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AdminSessionController } from '../admin-auth/admin-session.controller.js';
import { AdminFinanceController } from '../admin/admin-finance.controller.js';
import { AuthController } from '../auth/auth.controller.js';
import { ChallengesController } from '../challenges/challenges.controller.js';
import { DepositsController } from '../deposits/deposits.controller.js';
import { WebhooksController } from '../deposits/webhooks.controller.js';
import { MatchesController } from '../matches/matches.controller.js';
import { UsersController } from '../users/users.controller.js';
import { FriendsController } from '../friends/friends.controller.js';
import { UsersService } from '../users/users.service.js';
import { ProfilesService } from '../users/profiles.service.js';
import { BlocksService } from '../blocks/blocks.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { socialThrottleSkipIf } from './social-throttle.js';
import { MatchmakingController } from '../matchmaking/matchmaking.controller.js';
import { MfaController } from '../mfa/mfa.controller.js';
import { WithdrawalsController } from '../withdrawals/withdrawals.controller.js';
import { optInThrottleSkipIf } from './opt-in-throttle.js';

/**
 * Throttle policy (Phase 13). Each named throttler (`auth`, `payments`,
 * `matches`, `stakes`) is opt-in: a route is limited by it only if it carries
 * `@Throttle({ <name>: {} })`. These tests read that metadata from the real
 * controllers, so adding a sensitive route without a decorator, or removing one
 * from an existing route, fails here.
 */
function limitedBy(
  controller: Type<unknown>,
  handler: string,
  name: string,
): boolean {
  const fn = (controller.prototype as Record<string, unknown>)[handler];
  if (typeof fn !== 'function') {
    throw new Error(`${controller.name}.${handler} does not exist`);
  }
  return (
    Reflect.hasMetadata(`THROTTLER:LIMIT${name}`, fn) ||
    Reflect.hasMetadata(`THROTTLER:LIMIT${name}`, controller)
  );
}

/**
 * Whether the opt-in `social` throttler (ADR-026) applies to a route: it is
 * skipped unless the handler or its controller carries `@SocialThrottle()`.
 */
function sociallyThrottled(
  controller: Type<unknown>,
  handler: string,
): boolean {
  const fn = (controller.prototype as Record<string, unknown>)[handler];
  if (typeof fn !== 'function') {
    throw new Error(`${controller.name}.${handler} does not exist`);
  }
  return !socialThrottleSkipIf({
    getHandler: () => fn,
    getClass: () => controller,
  } as never);
}

describe('social throttler policy per route', () => {
  it.each([
    // Exact username lookup (Phase 14.7 - ADR-037): one lookup per guess.
    [UsersController, 'lookup'],
    [UsersController, 'updateOwnProfile'],
    [FriendsController, 'send'],
  ] as Array<[Type<unknown>, string]>)(
    '%o.%s is limited by the social throttler',
    (controller, handler) => {
      expect(sociallyThrottled(controller, handler)).toBe(true);
    },
  );

  it.each([
    [UsersController, 'profile'],
    [UsersController, 'summaries'],
    [FriendsController, 'list'],
  ] as Array<[Type<unknown>, string]>)(
    '%o.%s is not subject to the social throttler',
    (controller, handler) => {
      expect(sociallyThrottled(controller, handler)).toBe(false);
    },
  );
});

describe('named throttler policy per route', () => {
  const sensitive: Array<[Type<unknown>, string, string]> = [
    [AuthController, 'register', 'auth'],
    [AuthController, 'login', 'auth'],
    [AuthController, 'verifyMfa', 'auth'],
    [AuthController, 'refresh', 'auth'],
    [AuthController, 'changePassword', 'auth'],
    [MfaController, 'enroll', 'auth'],
    [MfaController, 'confirm', 'auth'],
    [MfaController, 'disable', 'auth'],
    [AdminSessionController, 'login', 'auth'],
    [AdminSessionController, 'verifyMfa', 'auth'],
    [AdminSessionController, 'refresh', 'auth'],
    [ChallengesController, 'create', 'matches'],
    [ChallengesController, 'accept', 'matches'],
    [ChallengesController, 'decline', 'matches'],
    [ChallengesController, 'cancel', 'matches'],
    [MatchmakingController, 'join', 'matches'],
    [MatchmakingController, 'leave', 'matches'],
    [MatchesController, 'submitCommand', 'matches'],
    [MatchesController, 'confirmStake', 'matches'],
    [DepositsController, 'create', 'payments'],
    [WithdrawalsController, 'create', 'payments'],
    [WithdrawalsController, 'cancel', 'payments'],
    // Admin finance mutations (Phase 13 PR 1 follow-up).
    [AdminFinanceController, 'adjustWallet', 'adminFinance'],
    [AdminFinanceController, 'approve', 'adminFinance'],
    [AdminFinanceController, 'reject', 'adminFinance'],
    [AdminFinanceController, 'complete', 'adminFinance'],
    [AdminFinanceController, 'fail', 'adminFinance'],
  ];

  it.each(sensitive)(
    '%o.%s keeps its explicit %s limit',
    (controller, handler, name) => {
      expect(limitedBy(controller, handler, name)).toBe(true);
    },
  );

  const unlimited: Array<[Type<unknown>, string]> = [
    [AuthController, 'logout'],
    [MatchesController, 'list'],
    [MatchesController, 'findOne'],
    [MatchesController, 'financial'],
    [ChallengesController, 'list'],
    [DepositsController, 'list'],
    [DepositsController, 'findOne'],
    [WithdrawalsController, 'list'],
    [WithdrawalsController, 'findOne'],
    [MfaController, 'status'],
    [WebhooksController, 'handle'],
    [AdminFinanceController, 'getWallet'],
    [AdminFinanceController, 'listLedger'],
    [AdminFinanceController, 'listDeposits'],
    [AdminFinanceController, 'listWithdrawals'],
  ];

  it.each(unlimited)(
    '%o.%s is not subject to any opt-in named limit',
    (controller, handler) => {
      for (const name of [
        'auth',
        'payments',
        'matches',
        'stakes',
        'adminFinance',
      ]) {
        expect(limitedBy(controller, handler, name)).toBe(false);
      }
    },
  );
});

// A stand-in with the webhook's shape (unauthenticated POST, always 200),
// mounted under production-like limits.
@Controller('hook')
class WebhookLikeController {
  @Post()
  handle(@Req() _req: unknown): { status: string } {
    return { status: 'ok' };
  }
}

describe('webhook-style delivery under production-like limits', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [
            { name: 'default', ttl: 60_000, limit: 100 },
            {
              name: 'auth',
              ttl: 60_000,
              limit: 5,
              skipIf: optInThrottleSkipIf('auth'),
            },
            {
              name: 'payments',
              ttl: 60_000,
              limit: 10,
              skipIf: optInThrottleSkipIf('payments'),
            },
          ],
        }),
      ],
      controllers: [WebhookLikeController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('accepts a retry burst well past the auth and payments limits', async () => {
    for (let i = 0; i < 25; i++) {
      await request(app.getHttpServer()).post('/hook').expect(201);
    }
  });
});

// Stand-ins with the admin finance routes' shape, mounted with the real
// opt-in mechanism and a tiny `adminFinance` limit.
@Controller('finance')
class FinanceLikeController {
  @Post('adjust')
  @Throttle({ adminFinance: {} })
  adjust(): { ok: true } {
    return { ok: true };
  }

  @Post('approve')
  @Throttle({ adminFinance: {} })
  approve(): { ok: true } {
    return { ok: true };
  }

  @Post('read')
  read(): { ok: true } {
    return { ok: true };
  }
}

describe('adminFinance limit', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [
            { name: 'default', ttl: 60_000, limit: 100 },
            {
              name: 'adminFinance',
              ttl: 60_000,
              limit: 2,
              skipIf: optInThrottleSkipIf('adminFinance'),
            },
          ],
        }),
      ],
      controllers: [FinanceLikeController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('limits each finance operation separately, and leaves other routes alone', async () => {
    const server = app.getHttpServer();
    await request(server).post('/finance/adjust').expect(201);
    await request(server).post('/finance/adjust').expect(201);
    await request(server).post('/finance/adjust').expect(429);
    // A different operation has its own budget.
    await request(server).post('/finance/approve').expect(201);
    // An undecorated route is not subject to adminFinance at all.
    for (let i = 0; i < 5; i++) {
      await request(server).post('/finance/read').expect(201);
    }
  });
});

// The real UsersController behind the real `social` opt-in mechanism, with a
// tiny limit, fake services and a stand-in for the JWT guard (Phase 14.7 -
// ADR-037): exact username lookup is rate-limited, the profile is not.
describe('social limit on exact username lookup', () => {
  let app: INestApplication;
  const found = { id: 'target', username: 'tee', status: 'ACTIVE' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          throttlers: [
            { name: 'default', ttl: 60_000, limit: 100 },
            {
              name: 'social',
              ttl: 60_000,
              limit: 2,
              skipIf: socialThrottleSkipIf,
            },
          ],
        }),
      ],
      controllers: [UsersController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        {
          provide: UsersService,
          useValue: { findByUsername: () => Promise.resolve(found) },
        },
        {
          provide: ProfilesService,
          useValue: {
            getProfile: () => Promise.resolve({ id: 'target' }),
            relationshipFor: () =>
              Promise.resolve({ state: 'NONE', requestId: null }),
          },
        },
        {
          provide: BlocksService,
          useValue: {
            relationBetween: () =>
              Promise.resolve({ blockedByViewer: false, blockedViewer: false }),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = { id: 'viewer' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('answers 429 once the social budget is spent, and leaves the profile alone', async () => {
    const server = app.getHttpServer();
    await request(server).get('/users/lookup?username=tee').expect(200);
    await request(server).get('/users/lookup?username=other').expect(200);
    await request(server).get('/users/lookup?username=tee').expect(429);
    // The profile route is not subject to the social throttler.
    for (let i = 0; i < 4; i++) {
      await request(server)
        .get('/users/00000000-0000-4000-8000-000000000001/profile')
        .expect(200);
    }
  });
});
