import { Module } from '@nestjs/common';
import { MatchmakingService } from './matchmaking.service';
import { DatabaseModule } from '../../database/database.module';
import { TokensModule } from '../tokens/tokens.module';

@Module({
  imports: [DatabaseModule, TokensModule],
  providers: [MatchmakingService],
  exports: [MatchmakingService],
})
export class MatchmakingModule {}
