import { Module } from '@nestjs/common';
import { MatchmakingService } from './matchmaking.service';
import { MatchmakingController } from './matchmaking.controller';
import { DatabaseModule } from '../../database/database.module';
import { TokensModule } from '../tokens/tokens.module';
import { GameModule } from '../game/game.module';
import { SocketModule } from '../sockets/socket.module';

@Module({
  imports: [DatabaseModule, TokensModule, GameModule, SocketModule],
  controllers: [MatchmakingController],
  providers: [MatchmakingService],
  exports: [MatchmakingService],
})
export class MatchmakingModule {}
