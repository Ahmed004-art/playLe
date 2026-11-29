import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SocialThrottle } from '../common/social-throttle.js';
import { ReportsService } from './reports.service.js';
import {
  CreateReportDto,
  ReportReceiptDto,
  toReportReceipt,
} from './dto/report.dto.js';

/**
 * Phase 14.5 (ADR-035). Submitting only: players cannot list or read
 * reports, so nobody - least of all the reported player - can see who
 * reported whom.
 */
@ApiTags('reports')
@Controller({ path: 'reports', version: '1' })
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
@SocialThrottle()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Report a player, optionally about a match you both played. Goes to ' +
      'the admin review queue; nothing happens to the player automatically.',
  })
  @ApiResponse({ status: 201, type: ReportReceiptDto })
  @ApiResponse({ status: 400, description: 'Invalid input, or yourself.' })
  @ApiResponse({
    status: 404,
    description: 'No such player, or a match you did not both play.',
  })
  @ApiResponse({
    status: 409,
    description: 'You already have an open report on them here.',
  })
  @ApiResponse({ status: 429, description: 'Too many reports today.' })
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateReportDto,
  ): Promise<ReportReceiptDto> {
    return toReportReceipt(await this.reports.create(user, dto));
  }
}
