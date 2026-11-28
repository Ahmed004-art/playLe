import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { AVATAR_PRESETS, DISPLAY_NAME_MAX } from '../profile-rules.js';

/**
 * `PATCH /users/me/profile` (Phase 14.1 - ADR-031). Both fields are optional;
 * an omitted field is left as it is, `null` clears it. The caller is always
 * the authenticated user - there is no user id in the path or the body, and
 * the global `forbidNonWhitelisted` pipe rejects any other field.
 */
export class UpdateProfileDto {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    maxLength: DISPLAY_NAME_MAX,
    description:
      'Shown instead of the username. 2-30 letters, numbers, spaces and ' +
      ". _ - ' ; null or blank clears it.",
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  // A generous raw limit; the exact rules run after normalisation.
  @MaxLength(DISPLAY_NAME_MAX * 4)
  displayName?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    enum: AVATAR_PRESETS,
    description: 'One of the preset avatars; null clears it.',
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsIn(AVATAR_PRESETS)
  avatarKey?: string | null;
}

/** The caller's own identity after an update. */
export class OwnProfileResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() username!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ nullable: true, enum: AVATAR_PRESETS })
  avatarKey!: string | null;
}
