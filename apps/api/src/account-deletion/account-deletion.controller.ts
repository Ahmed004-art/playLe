import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { AccountDeletionService } from './account-deletion.service.js';
import {
  AccountDeletionEligibilityDto,
  DeleteAccountDto,
} from './dto/account-deletion.dto.js';

/** Credential-checking, so it shares the `auth` limit (opt-in). */
const AUTH_THROTTLE = { auth: {} };

/**
 * Self-service account deletion (Phase 15 - ADR-038). The account is
 * anonymized and closed, never removed: financial and match records stay.
 */
@ApiTags('account')
@Controller({ path: 'me/account-deletion', version: '1' })
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Get()
  @ApiOperation({
    summary:
      'Whether your account can be deleted now, what must be resolved first, ' +
      'and whether an authenticator code is needed.',
  })
  @ApiResponse({ status: 200, type: AccountDeletionEligibilityDto })
  eligibility(
    @CurrentUser() user: User,
  ): Promise<AccountDeletionEligibilityDto> {
    return this.deletion.eligibility(user);
  }

  @Post()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Delete your account. Personal data is erased or replaced, every ' +
      'session ends, and the username is retired. Financial and match ' +
      'records are kept under an anonymous id.',
  })
  @ApiResponse({ status: 204, description: 'Deleted; you are signed out.' })
  @ApiResponse({
    status: 403,
    description: 'Wrong password, or a missing or wrong authenticator code.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Something must be resolved first (a balance, a deposit or withdrawal ' +
      'in progress, an open match, stake or dispute).',
  })
  async delete(
    @CurrentUser() user: User,
    @Body() dto: DeleteAccountDto,
    @Req() req: Request,
  ): Promise<void> {
    const header = req.headers['user-agent'] as string | string[] | undefined;
    await this.deletion.deleteOwnAccount(user, dto.password, dto.mfaCode, {
      ipAddress: req.ip,
      userAgent: Array.isArray(header) ? header[0] : header,
    });
  }
}
