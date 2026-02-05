import { Module } from '@nestjs/common';
import { GameService } from './game.service';
import { DatabaseModule } from '../../database/database.module';
import { TokensModule } from '../tokens/tokens.module';

@Module({
  imports: [DatabaseModule, TokensModule],
  providers: [GameService],
  exports: [GameService],
})
export class GameModule {}
