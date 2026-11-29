import { InboxModule } from '../inbox/inbox.module.js';
import { Module } from '@nestjs/common';
import { MatchmakingService } from './matchmaking.service.js';
import { MatchmakingController } from './matchmaking.controller.js';
import { GamesModule } from '../games/games.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MatchStakesModule } from '../match-stakes/match-stakes.module.js';

@Module({
  imports: [
    InboxModule,
    AuthModule,
    GamesModule,
    MatchesModule,
    RealtimeModule,
    RedisModule,
    MatchStakesModule,
  ],
  controllers: [MatchmakingController],
  providers: [MatchmakingService],
  // Admin suspension takes a player out of the queue (ADR-032).
  exports: [MatchmakingService],
})
export class MatchmakingModule {}
