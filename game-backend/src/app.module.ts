import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { GameModule } from './modules/game/game.module';
import { SocketModule } from './modules/sockets/socket.module';
import { KycModule } from './modules/kyc/kyc.module';
import { TokensModule } from './modules/tokens/tokens.module';
import { MatchmakingModule } from './modules/matchmaking/matchmaking.module';
import { AdminModule } from './modules/admin/admin.module';
import databaseConfig from './config/database.config';
import redisConfig from './config/redis.config';
import socketConfig from './config/socket.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, redisConfig, socketConfig],
      envFilePath: '.env',
    }),
    DatabaseModule,
    AuthModule,
    GameModule,
    SocketModule,
    KycModule,
    TokensModule,
    MatchmakingModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
