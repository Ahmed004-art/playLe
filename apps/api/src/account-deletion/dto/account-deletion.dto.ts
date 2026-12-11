import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ACCOUNT_DELETION_BLOCKERS } from '../account-deletion.service.js';
import type { AccountDeletionBlocker } from '../account-deletion.service.js';

/** `POST /me/account-deletion`: the player confirms who they are. */
export class DeleteAccountDto {
  @ApiProperty({ description: "The account's current password." })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;

  @ApiPropertyOptional({
    description:
      'A current six-digit code from the authenticator app. Required when ' +
      'two-step verification is on.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\s*\d{6}\s*$/, { message: 'mfaCode must be a six-digit code' })
  mfaCode?: string;
}

/** What still prevents deleting the account, if anything. */
export class AccountDeletionEligibilityDto {
  @ApiProperty({
    description: 'Whether the account can be deleted right now.',
  })
  eligible!: boolean;

  @ApiProperty({
    enum: ACCOUNT_DELETION_BLOCKERS,
    isArray: true,
    description:
      'Everything that must be resolved first: WALLET_BALANCE (withdraw ' +
      'your balance first), PENDING_DEPOSIT, WITHDRAWAL_IN_PROGRESS, ' +
      'OPEN_MATCH, OPEN_STAKE, OPEN_DISPUTE, RESPONSIBLE_GAMING_RESTRICTION ' +
      '(an active self-exclusion or cooling-off: wait for it to end, or ' +
      'contact support).',
  })
  blockers!: AccountDeletionBlocker[];

  @ApiProperty({
    description:
      'Whether the confirmation must include a code from the authenticator app.',
  })
  mfaRequired!: boolean;
}
