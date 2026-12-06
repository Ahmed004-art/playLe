import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BlocksModule } from '../blocks/blocks.module.js';
import { GamesModule } from '../games/games.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { MatchChatController } from './match-chat.controller.js';
import { MatchChatService } from './match-chat.service.js';

/** Phase 14.6 (ADR-036): in-game quick chat. */
@Module({
  // forwardRef, as in BlocksModule and ReportsModule: AuthModule and
  // BlocksModule sit in the Users <-> Auth <-> Realtime import cycle.
  imports: [
    forwardRef(() => AuthModule),
    forwardRef(() => BlocksModule),
    forwardRef(() => RealtimeModule),
    GamesModule,
  ],
  controllers: [MatchChatController],
  providers: [MatchChatService],
})
export class MatchChatModule {}
