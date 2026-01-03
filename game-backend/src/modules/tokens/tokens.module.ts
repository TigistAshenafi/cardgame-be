import { Module } from '@nestjs/common';
import { TokensService } from './tokens.service';
import { WithdrawalService } from './withdrawal.service';
import { WithdrawalController } from './withdrawal.controller';
import { DatabaseModule } from '../../database/database.module';
import { KycModule } from '../kyc/kyc.module';

@Module({
  imports: [DatabaseModule, KycModule],
  controllers: [WithdrawalController],
  providers: [TokensService, WithdrawalService],
  exports: [TokensService, WithdrawalService],
})
export class TokensModule {}
