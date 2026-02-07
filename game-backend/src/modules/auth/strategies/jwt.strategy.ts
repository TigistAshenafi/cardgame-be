import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { UserService } from '../user.service';
import type { User } from '../../../types';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly userService: UserService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Use Supabase JWT secret for token verification
      secretOrKey: configService.getOrThrow<string>('database.jwtSecret'),
    });
  }

  async validate(payload: { 
    sub?: string; 
    aud?: string; 
    role?: string;
    user_metadata?: any;
    phone?: string;
  }): Promise<User> {
    // JWT payload structure - payload.sub contains the user ID
    const userId = payload.sub;

    if (!userId) {
      throw new UnauthorizedException('Invalid token payload');
    }

    // Token has already been verified by Passport, just fetch the user
    const user = await this.userService.findUserById(userId);

    if (!user) {
      throw new UnauthorizedException('Invalid token or user not found');
    }

    return user;
  }
}
