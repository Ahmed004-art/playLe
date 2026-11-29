import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Phase 14.5 (ADR-035): player reports. Admin review lives in AdminModule. */
@Module({
  // forwardRef, as in BlocksModule: AuthModule sits in the Users <-> Auth cycle.
  imports: [forwardRef(() => AuthModule)],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
