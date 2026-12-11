import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MfaModule } from '../mfa/mfa.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { MatchmakingModule } from '../matchmaking/matchmaking.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountDeletionController } from './account-deletion.controller.js';

/** Account deletion by anonymization (Phase 15 - ADR-038). */
@Module({
  imports: [
    AuthModule,
    MfaModule,
    AuditModule,
    MatchmakingModule,
    RealtimeModule,
  ],
  controllers: [AccountDeletionController],
  providers: [AccountDeletionService],
  // The admin "delete on request" action uses the same service.
  exports: [AccountDeletionService],
})
export class AccountDeletionModule {}
