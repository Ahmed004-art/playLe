import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { PaginationQueryDto } from '../common/dto/pagination.dto.js';
import { SocialThrottle } from '../common/social-throttle.js';
import { InboxService } from './inbox.service.js';
import {
  InboxPageDto,
  MarkAllReadDto,
  UnreadCountDto,
} from './dto/inbox.dto.js';

/**
 * The signed-in user's own notification inbox (Phase 14.3 - ADR-033). There
 * is no user id anywhere in these routes: every one of them acts only on the
 * authenticated caller's notifications.
 */
@ApiTags('notifications')
@Controller({ path: 'notifications', version: '1' })
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  @ApiOperation({ summary: 'Your notifications, newest first.' })
  @ApiResponse({ status: 200, type: InboxPageDto })
  list(
    @CurrentUser() user: User,
    @Query() query: PaginationQueryDto,
  ): Promise<InboxPageDto> {
    return this.inbox.list(user.id, query);
  }

  // Declared before `:id/read` so `unread-count` is never read as an id.
  @Get('unread-count')
  @ApiOperation({ summary: 'How many of your notifications are unread.' })
  @ApiResponse({ status: 200, type: UnreadCountDto })
  async unreadCount(@CurrentUser() user: User): Promise<UnreadCountDto> {
    return { count: await this.inbox.unreadCount(user.id) };
  }

  @Post('read-all')
  @SocialThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all of your notifications read.' })
  @ApiResponse({ status: 200, type: MarkAllReadDto })
  async markAllRead(@CurrentUser() user: User): Promise<MarkAllReadDto> {
    return { updated: await this.inbox.markAllRead(user.id) };
  }

  @Post(':id/read')
  @SocialThrottle()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark one of your notifications read (idempotent).',
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'Not one of your notifications.' })
  async markRead(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.inbox.markRead(user.id, id);
  }
}
