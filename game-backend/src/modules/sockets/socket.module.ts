import { Module } from '@nestjs/common';
import { GameGateway } from './game.gateway';
import { GameModule } from '../game/game.module';
import { TokensModule } from '../tokens/tokens.module';

@Module({
  imports: [GameModule, TokensModule],
  providers: [GameGateway],
  exports: [GameGateway],
})
export class SocketModule {}
