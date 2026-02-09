import { Module } from '@nestjs/common';
import { TokensService } from './tokens.service';
import { WithdrawalService } from './withdrawal.service';
import { TokensController } from './tokens.controller';
import { WithdrawalController } from './withdrawal.controller';
import { DatabaseModule } from '../../database/database.module';
import { KycModule } from '../kyc/kyc.module';

@Module({
  imports: [DatabaseModule, KycModule],
  controllers: [TokensController, WithdrawalController],
  providers: [TokensService, WithdrawalService],
  exports: [TokensService, WithdrawalService],
})
export class TokensModule {}
