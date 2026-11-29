import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { InboxService } from './inbox.service.js';
import { InboxController } from './inbox.controller.js';

/**
 * The in-app notification inbox (Phase 14.3 - ADR-033). Imports the same
 * modules FriendsModule does (AuthModule re-exports UsersModule, which
 * provides ProfilesService), so it adds no new dependency cycle.
 */
@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [InboxController],
  providers: [InboxService],
  exports: [InboxService],
})
export class InboxModule {}
