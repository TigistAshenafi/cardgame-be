import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminGuard } from './admin.guard';
import { DatabaseModule } from '../../database/database.module';
import { KycModule } from '../kyc/kyc.module';

@Module({
  imports: [DatabaseModule, KycModule],
  controllers: [AdminController],
  providers: [AdminService, AdminGuard],
})
export class AdminModule {}
