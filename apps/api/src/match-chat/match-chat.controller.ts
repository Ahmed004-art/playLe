import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { MatchChatService } from './match-chat.service.js';
import {
  QuickChatMessageDto,
  QuickChatViewDto,
  SendQuickChatDto,
} from './dto/match-chat.dto.js';

/**
 * Phase 14.6 (ADR-036): in-game quick chat. Sending is REST, like every other
 * match command (ADR-014); delivery is a `match:chat` push. `JwtAuthGuard`
 * re-reads the account on every request, so a suspended player is refused.
 */
@ApiTags('matches')
@Controller({ path: 'matches', version: '1' })
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class MatchChatController {
  constructor(private readonly chat: MatchChatService) {}

  @Get(':id/chat')
  @ApiOperation({
    summary:
      'The quick-chat catalog, whether you may chat, and recent messages. ' +
      'Call it when opening a match and after reconnecting.',
  })
  @ApiResponse({ status: 200, type: QuickChatViewDto })
  @ApiResponse({ status: 404, description: 'Not found, or not a participant.' })
  view(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<QuickChatViewDto> {
    return this.chat.view(user.id, id);
  }

  @Post(':id/chat')
  @Throttle({ matches: {} })
  @ApiOperation({
    summary:
      'Send a quick-chat message from the catalog, by id. No free text. ' +
      'Idempotent on clientMessageId.',
  })
  @ApiResponse({ status: 201, type: QuickChatMessageDto })
  @ApiResponse({ status: 400, description: 'Not a catalog message.' })
  @ApiResponse({
    status: 403,
    description: 'You are no longer playing in this match (eliminated).',
  })
  @ApiResponse({ status: 404, description: 'Not found, or not a participant.' })
  @ApiResponse({ status: 409, description: 'The match is not in progress.' })
  @ApiResponse({ status: 429, description: 'Too many messages.' })
  send(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendQuickChatDto,
  ): Promise<QuickChatMessageDto> {
    return this.chat.send(user.id, id, dto.messageId, dto.clientMessageId);
  }
}
