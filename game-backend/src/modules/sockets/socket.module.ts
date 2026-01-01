import { Module } from '@nestjs/common';
import { GameGateway } from './game.gateway';

@Module({
  providers: [GameGateway],
  exports: [GameGateway],
})
// eslint-disable-next-line prettier/prettier
export class SocketModule {}
