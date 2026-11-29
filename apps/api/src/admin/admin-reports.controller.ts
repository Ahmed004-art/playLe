import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { AdminReportsService } from './admin-reports.service.js';
import {
  AdminReportDetailDto,
  AdminReportDto,
  AdminReportsQueryDto,
  ReportDecisionDto,
} from './dto/admin-reports.dto.js';

/** The same stricter limit as the other admin moderation mutations. */
const ADMIN_MUTATION_THROTTLE = { adminFinance: {} };

/**
 * The player-report queue (Phase 14.5 - ADR-035). Every route requires the
 * ADMIN role on the server; the decision also passes the global admin CSRF
 * guard for cookie sessions and needs a recorded reason.
 */
@ApiTags('admin-reports')
@Controller({ path: 'admin/reports', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class AdminReportsController {
  constructor(private readonly reports: AdminReportsService) {}

  @Get()
  @ApiOperation({ summary: 'Player reports, newest first, filterable.' })
  list(
    @Query() query: AdminReportsQueryDto,
  ): Promise<CursorPage<AdminReportDto>> {
    return this.reports.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One report, with the reporter and the match.' })
  @ApiResponse({ status: 200, type: AdminReportDetailDto })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<AdminReportDetailDto> {
    return this.reports.get(id);
  }

  @Post(':id/decision')
  @Throttle(ADMIN_MUTATION_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mark an open report reviewed, dismissed or actioned, with a reason. ' +
      'Audited. Changes nothing else - no suspension, money or match result.',
  })
  @ApiResponse({ status: 200, type: AdminReportDetailDto })
  @ApiResponse({ status: 409, description: 'Already decided.' })
  decide(
    @CurrentUser() admin: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReportDecisionDto,
    @Req() req: Request,
  ): Promise<AdminReportDetailDto> {
    const header = req.headers['user-agent'] as string | string[] | undefined;
    return this.reports.decide(admin, id, dto.decision, dto.reason, {
      ipAddress: req.ip,
      userAgent: Array.isArray(header) ? header[0] : header,
    });
  }
}
