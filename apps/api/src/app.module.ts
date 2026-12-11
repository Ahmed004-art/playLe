import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import configuration, { AppConfiguration } from './config/configuration.js';
import { validate } from './config/env.validation.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { HealthModule } from './health/health.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { UsersModule } from './users/users.module.js';
import { AuthModule } from './auth/auth.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { WalletModule } from './wallet/wallet.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { DepositsModule } from './deposits/deposits.module.js';
import { WithdrawalsModule } from './withdrawals/withdrawals.module.js';
import { PaymentRecoveryModule } from './payments/recovery/payment-recovery.module.js';
import { AdminModule } from './admin/admin.module.js';
import { GamesModule } from './games/games.module.js';
import { MatchesModule } from './matches/matches.module.js';
import { MatchmakingModule } from './matchmaking/matchmaking.module.js';
import { ChallengesModule } from './challenges/challenges.module.js';
import { SystemAccountModule } from './system-account/system-account.module.js';
import { SettlementModule } from './settlement/settlement.module.js';
import { MatchStakesModule } from './match-stakes/match-stakes.module.js';
import { DisputesModule } from './disputes/disputes.module.js';
import { AdminAuthModule } from './admin-auth/admin-auth.module.js';
import { CsrfGuard } from './admin-auth/csrf.guard.js';
import { AuditModule } from './audit/audit.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PasswordResetModule } from './password-reset/password-reset.module.js';
import { VerificationModule } from './verification/verification.module.js';
import { EligibilityModule } from './eligibility/eligibility.module.js';
import { NotificationOutboxModule } from './notification-outbox/notification-outbox.module.js';
import { BlocksModule } from './blocks/blocks.module.js';
import { FriendsModule } from './friends/friends.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { MatchChatModule } from './match-chat/match-chat.module.js';
import { AccountDeletionModule } from './account-deletion/account-deletion.module.js';
import { optInThrottleSkipIf } from './common/opt-in-throttle.js';
import { socialThrottleSkipIf } from './common/social-throttle.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate,
      load: [configuration],
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AppConfiguration, true>) => ({
        throttlers: [
          {
            name: 'default',
            ttl: configService.get('throttle.ttlMs', { infer: true }),
            limit: configService.get('throttle.limit', { infer: true }),
          },
          {
            // Stricter, separately-configurable limit for credential-guessing-sensitive
            // routes (register/login) — see docs/decisions/ADR-011-authentication.md.
            name: 'auth',
            ttl: configService.get('auth.throttleTtlMs', { infer: true }),
            limit: configService.get('auth.throttleLimit', { infer: true }),
            skipIf: optInThrottleSkipIf('auth'),
          },
          {
            // Separately-configurable limit for deposit/withdrawal creation —
            // see docs/decisions/ADR-012-financial-architecture.md.
            name: 'payments',
            ttl: configService.get('payments.throttleTtlMs', { infer: true }),
            limit: configService.get('payments.throttleLimit', { infer: true }),
            skipIf: optInThrottleSkipIf('payments'),
          },
          {
            // Separately-configurable limit for matchmaking/challenge/
            // command endpoints — see
            // docs/decisions/ADR-015-game-module-architecture.md.
            name: 'matches',
            ttl: configService.get('matches.throttleTtlMs', { infer: true }),
            limit: configService.get('matches.throttleLimit', { infer: true }),
            skipIf: optInThrottleSkipIf('matches'),
          },
          {
            // Limit for block/unblock (and later friend-request) endpoints
            // — see docs/decisions/ADR-026-social-foundation.md. Opt-in
            // per route: ThrottlerGuard applies every named throttler to
            // every route, so `social` skips anything not marked
            // @SocialThrottle() and no existing route is affected.
            name: 'social',
            ttl: configService.get('social.throttleTtlMs', { infer: true }),
            limit: configService.get('social.throttleLimit', { infer: true }),
            skipIf: socialThrottleSkipIf,
          },
          {
            // Separately-configurable limit for stake/dispute endpoints —
            // see docs/decisions/ADR-016-match-financial-architecture.md.
            name: 'stakes',
            ttl: configService.get('stakes.throttleTtlMs', { infer: true }),
            limit: configService.get('stakes.throttleLimit', { infer: true }),
            skipIf: optInThrottleSkipIf('stakes'),
          },
          {
            // Stricter limit for admin finance mutations (wallet adjustments,
            // withdrawal approve/reject/complete/fail) - Phase 13 PR 1
            // follow-up. Opt-in per route; counted per route.
            name: 'adminFinance',
            ttl: configService.get('adminFinance.throttleTtlMs', {
              infer: true,
            }),
            limit: configService.get('adminFinance.throttleLimit', {
              infer: true,
            }),
            skipIf: optInThrottleSkipIf('adminFinance'),
          },
        ],
      }),
    }),
    PrismaModule,
    RedisModule,
    HealthModule,
    RealtimeModule,
    UsersModule,
    AuthModule,
    LedgerModule,
    WalletModule,
    PaymentsModule,
    DepositsModule,
    WithdrawalsModule,
    PaymentRecoveryModule,
    AdminModule,
    GamesModule,
    MatchesModule,
    MatchmakingModule,
    ChallengesModule,
    SystemAccountModule,
    SettlementModule,
    MatchStakesModule,
    DisputesModule,
    AdminAuthModule,
    AuditModule,
    NotificationsModule,
    PasswordResetModule,
    VerificationModule,
    EligibilityModule,
    NotificationOutboxModule,
    BlocksModule,
    FriendsModule,
    InboxModule,
    ReportsModule,
    MatchChatModule,
    AccountDeletionModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
  ],
})
export class AppModule {}
