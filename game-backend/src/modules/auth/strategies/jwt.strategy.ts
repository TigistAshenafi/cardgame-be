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
    // Supabase JWT payload structure
    const userId = payload.sub;

    if (!userId) {
      throw new UnauthorizedException('Invalid token payload');
    }

    // For Supabase tokens, we can extract user info directly from the payload
    // but we should still verify the user exists
    const user = await this.userService.verifyToken(userId);

    if (!user) {
      throw new UnauthorizedException('Invalid token or user not found');
    }

    return user;
  }
}
