import { GamesModule } from '../games/games.module.js';
import { Module } from '@nestjs/common';
import { MatchStakesService } from './match-stakes.service.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { EligibilityModule } from '../eligibility/eligibility.module.js';

@Module({
  imports: [
    LedgerModule,
    WalletModule,
    RealtimeModule,
    EligibilityModule,
    GamesModule,
  ],
  providers: [MatchStakesService],
  exports: [MatchStakesService],
})
export class MatchStakesModule {}
