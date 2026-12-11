import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  BadRequestException,
  type PipeTransform,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { CursorPage } from '../common/dto/pagination.dto.js';
import {
  AdminModerationService,
  type RequestOrigin,
} from './admin-moderation.service.js';
import { AccountDeletionService } from '../account-deletion/account-deletion.service.js';
import {
  AdminAuditLogEntryDto,
  AdminAuditLogQueryDto,
  AdminGameDto,
  AdminUserDetailDto,
  AdminUserSummaryDto,
  AdminUsersQueryDto,
  ModerationReasonDto,
} from './dto/admin-moderation.dto.js';

/**
 * The stricter admin-mutation rate limit already used for finance actions
 * (ADR-019): moderation actions are just as consequential.
 */
const ADMIN_MUTATION_THROTTLE = { adminFinance: {} };

/**
 * A user id in the path: user ids are UUIDs, except the seeded platform
 * system account (`system-platform-account`), which must still reach the
 * "protected" answer rather than a generic 400.
 */
class UserIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(value)) {
      throw new BadRequestException('Invalid user id');
    }
    return value;
  }
}

function originOf(req: Request): RequestOrigin {
  // The same typing as AdminSessionController.requestMeta.
  const header = req.headers['user-agent'] as string | string[] | undefined;
  return {
    ipAddress: req.ip,
    userAgent: Array.isArray(header) ? header[0] : header,
  };
}

/**
 * Admin user management (Phase 14.2 - ADR-032). Every route requires the
 * ADMIN role on the server; mutations also pass the global admin CSRF guard
 * for cookie sessions, and need a recorded reason.
 */
@ApiTags('admin-users')
@Controller({ path: 'admin/users', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminUsersController {
  constructor(
    private readonly moderation: AdminModerationService,
    private readonly deletion: AccountDeletionService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Search users by name, email, phone or id.' })
  search(
    @Query() query: AdminUsersQueryDto,
  ): Promise<CursorPage<AdminUserSummaryDto>> {
    return this.moderation.searchUsers(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One user, with balances (read-only) and history.' })
  @ApiResponse({ status: 200, type: AdminUserDetailDto })
  detail(
    @CurrentUser() admin: User,
    @Param('id', UserIdPipe) id: string,
  ): Promise<AdminUserDetailDto> {
    return this.moderation.getUserDetail(admin.id, id);
  }

  @Post(':id/suspend')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Suspend an active player. Never touches balances, financial records or ' +
      'match results; revokes their sessions, removes them from matchmaking and ' +
      'cancels their pending challenges.',
  })
  @ApiResponse({ status: 200, type: AdminUserDetailDto })
  @ApiResponse({
    status: 403,
    description: 'Your own account, an admin, or the system account.',
  })
  @ApiResponse({ status: 409, description: 'Not an active player.' })
  suspend(
    @CurrentUser() admin: User,
    @Param('id', UserIdPipe) id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ): Promise<AdminUserDetailDto> {
    return this.moderation.suspendUser(admin, id, dto.reason, originOf(req));
  }

  @Post(':id/delete')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Delete a player's account on their request (ADR-038): personal data is " +
      'erased or replaced and the account is closed for good; financial and ' +
      'match records are kept. Refused while the player has a balance, a ' +
      'deposit or withdrawal in progress, or an open match, stake or dispute.',
  })
  @ApiResponse({ status: 200, type: AdminUserDetailDto })
  @ApiResponse({
    status: 403,
    description: 'Your own account, an admin, or the system account.',
  })
  @ApiResponse({
    status: 409,
    description: 'Already deleted, or something must be resolved first.',
  })
  async delete(
    @CurrentUser() admin: User,
    @Param('id', UserIdPipe) id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ): Promise<AdminUserDetailDto> {
    await this.deletion.deleteByAdmin(admin, id, dto.reason, originOf(req));
    return this.moderation.getUserDetail(admin.id, id);
  }

  @Post(':id/reinstate')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reinstate a suspended user.' })
  @ApiResponse({ status: 200, type: AdminUserDetailDto })
  @ApiResponse({ status: 409, description: 'Not suspended.' })
  reinstate(
    @CurrentUser() admin: User,
    @Param('id', UserIdPipe) id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ): Promise<AdminUserDetailDto> {
    return this.moderation.reinstateUser(admin, id, dto.reason, originOf(req));
  }
}

/** Game availability (Phase 14.2 - ADR-032), through `Game.enabled`. */
@ApiTags('admin-games')
@Controller({ path: 'admin/games', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminGamesController {
  constructor(private readonly moderation: AdminModerationService) {}

  @Get()
  @ApiOperation({ summary: 'Every game, enabled or not.' })
  @ApiResponse({ status: 200, type: [AdminGameDto] })
  list(): Promise<AdminGameDto[]> {
    return this.moderation.listGames();
  }

  @Post(':id/enable')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Make a game available for new matches.' })
  @ApiResponse({ status: 200, type: AdminGameDto })
  enable(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ): Promise<AdminGameDto> {
    return this.moderation.setGameEnabled(
      admin,
      id,
      true,
      dto.reason,
      originOf(req),
    );
  }

  @Post(':id/disable')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Stop new matches of a game. Matches already in play finish normally.',
  })
  @ApiResponse({ status: 200, type: AdminGameDto })
  disable(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ): Promise<AdminGameDto> {
    return this.moderation.setGameEnabled(
      admin,
      id,
      false,
      dto.reason,
      originOf(req),
    );
  }
}

/** The audit-log viewer (Phase 14.2 - ADR-032). Read-only. */
@ApiTags('admin-audit')
@Controller({ path: 'admin/audit-logs', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminAuditLogController {
  constructor(private readonly moderation: AdminModerationService) {}

  @Get()
  @ApiOperation({
    summary: 'Admin audit entries, newest first, filterable.',
  })
  list(
    @Query() query: AdminAuditLogQueryDto,
  ): Promise<CursorPage<AdminAuditLogEntryDto>> {
    return this.moderation.listAuditLog(query);
  }
}
