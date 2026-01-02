import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserService } from './user.service';
import { DeviceRecognitionService } from './device-recognition.service';
import { CloudflareService } from './cloudflare.service';
import { SupabaseService } from '../../database/supabase.service';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    ConfigModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('database.jwtSecret'),
        signOptions: {
          expiresIn: '24h', // This won't be used since Supabase handles token expiration
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    UserService,
    DeviceRecognitionService,
    CloudflareService,
    SupabaseService,
    JwtStrategy,
  ],
  exports: [AuthService, UserService, DeviceRecognitionService, JwtModule],
})
export class AuthModule {}
