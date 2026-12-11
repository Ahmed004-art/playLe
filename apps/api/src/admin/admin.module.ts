import { Module } from '@nestjs/common';
import { AdminFinanceController } from './admin-finance.controller.js';
import { AdminFinanceService } from './admin-finance.service.js';
import { AdminMatchesController } from './admin-matches.controller.js';
import { AdminDisputesController } from './admin-disputes.controller.js';
import { AdminReconciliationController } from './admin-reconciliation.controller.js';
import { AdminPaymentReconciliationController } from './admin-payment-reconciliation.controller.js';
import { AuthModule } from '../auth/auth.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { DepositsModule } from '../deposits/deposits.module.js';
import { WithdrawalsModule } from '../withdrawals/withdrawals.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { MatchStakesModule } from '../match-stakes/match-stakes.module.js';
import { GamesModule } from '../games/games.module.js';
import { DisputesModule } from '../disputes/disputes.module.js';
import { SettlementModule } from '../settlement/settlement.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { MatchmakingModule } from '../matchmaking/matchmaking.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import {
  AdminAuditLogController,
  AdminGamesController,
  AdminUsersController,
} from './admin-moderation.controller.js';
import { AdminModerationService } from './admin-moderation.service.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { AdminReportsService } from './admin-reports.service.js';

import { AccountDeletionModule } from '../account-deletion/account-deletion.module.js';

@Module({
  imports: [
    AuthModule,
    WalletModule,
    LedgerModule,
    DepositsModule,
    WithdrawalsModule,
    MatchesModule,
    MatchStakesModule,
    GamesModule,
    DisputesModule,
    SettlementModule,
    PaymentsModule,
    AuditModule,
    MatchmakingModule,
    RealtimeModule,
    AccountDeletionModule,
  ],
  controllers: [
    AdminFinanceController,
    AdminMatchesController,
    AdminDisputesController,
    AdminReconciliationController,
    AdminPaymentReconciliationController,
    AdminUsersController,
    AdminGamesController,
    AdminAuditLogController,
    AdminReportsController,
  ],
  providers: [AdminFinanceService, AdminModerationService, AdminReportsService],
})
export class AdminModule {}
