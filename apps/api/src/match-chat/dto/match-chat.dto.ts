import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';
import {
  QUICK_CHAT_CATEGORIES,
  QUICK_CHAT_ID_PATTERN,
  type QuickChatCategory,
  type QuickChatMessage,
} from '../quick-chat-catalog.js';

/**
 * `POST /v1/matches/:id/chat` (Phase 14.6 - ADR-036). Only a catalog id and
 * an idempotency key: there is no field for text, and the global
 * `forbidNonWhitelisted` validation pipe answers 400 to any extra field.
 */
export class SendQuickChatDto {
  @ApiProperty({
    description: 'The id of a message from the quick-chat catalog.',
    example: 'good_luck',
  })
  @IsString()
  @Matches(QUICK_CHAT_ID_PATTERN)
  messageId!: string;

  @ApiProperty({
    description:
      'A UUID the app generates per send. Retrying with the same value ' +
      'returns the original message instead of sending it twice.',
  })
  @IsUUID()
  clientMessageId!: string;
}

export class QuickChatCatalogEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: QUICK_CHAT_CATEGORIES }) category!: QuickChatCategory;
  @ApiProperty() text!: string;
}

export class QuickChatMessageDto {
  @ApiProperty({ description: 'Server-assigned id; use it to de-duplicate.' })
  id!: string;
  @ApiProperty() matchId!: string;
  @ApiProperty() senderId!: string;
  @ApiProperty({ description: 'The catalog id.' }) messageId!: string;
  @ApiProperty({ enum: QUICK_CHAT_CATEGORIES }) category!: QuickChatCategory;
  @ApiProperty({ description: 'The catalog text, from the server.' })
  text!: string;
  @ApiProperty() createdAt!: string;
}

export class QuickChatViewDto {
  @ApiProperty() matchId!: string;
  @ApiProperty({
    description:
      'Whether you may send now: the match is in progress and you are ' +
      'still playing in it.',
  })
  canChat!: boolean;
  @ApiProperty({ type: [QuickChatCatalogEntryDto] })
  catalog!: QuickChatCatalogEntryDto[];
  @ApiProperty({
    type: [QuickChatMessageDto],
    description:
      'Recent messages, oldest first (empty unless canChat). Messages from ' +
      'players with a block either way, or whose account is not active, ' +
      'are left out.',
  })
  messages!: QuickChatMessageDto[];
}

export function toQuickChatMessage(
  row: {
    id: string;
    matchId: string;
    senderId: string;
    createdAt: Date;
  },
  entry: QuickChatMessage,
): QuickChatMessageDto {
  return {
    id: row.id,
    matchId: row.matchId,
    senderId: row.senderId,
    messageId: entry.id,
    category: entry.category,
    text: entry.text,
    createdAt: row.createdAt.toISOString(),
  };
}
