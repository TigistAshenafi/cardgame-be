import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import { Public } from './decorators/public.decorator';
import { GetUser } from './decorators/user.decorator';
import { RateLimit } from './decorators/rate-limit.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RateLimitGuard } from './guards/rate-limit.guard';
import type {
  AuthResult,
  User,
  ApiResponse,
  DeviceFingerprint,
} from '../../types';
import type { Request } from 'express';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000, // Increased for load testing - TODO: revert to 5 for production
    message: 'Too many registration attempts. Please try again in 15 minutes.',
  })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() registerDto: RegisterDto,
    @Req() req: Request,
  ): Promise<ApiResponse<AuthResult>> {
    const remoteIp = req.ip || req.socket.remoteAddress;
    const result = await this.authService.register(registerDto, remoteIp);

    return {
      success: result.success,
      data: result,
      message: result.success ? 'Registration successful' : undefined,
      error: result.error,
    };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10000, // Increased for load testing - TODO: revert to 10 for production
    message: 'Too many login attempts. Please try again in 15 minutes.',
  })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
  ): Promise<ApiResponse<AuthResult>> {
    const remoteIp = req.ip || req.socket.remoteAddress;
    const result = await this.authService.login(loginDto, remoteIp);

    return {
      success: result.success,
      data: result,
      message: result.success ? 'Login successful' : undefined,
      error: result.error,
    };
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @GetUser() user: User,
  ): Promise<ApiResponse<{ success: boolean }>> {
    try {
      await this.authService.logout(user.id);

      return {
        success: true,
        data: { success: true },
        message: 'Logout successful',
      };
    } catch (err) {
      return {
        success: false,
        error: this.getErrorMessage(err),
      };
    }
  }

  @Public()
  @Get('cloudflare/challenge')
  getCloudflareChallenge(): ApiResponse<{ siteKey: string }> {
    try {
      const challenge = this.authService.initializeCloudflareChallenge();

      return {
        success: true,
        data: challenge,
        message: 'Cloudflare challenge initialized',
      };
    } catch (err) {
      return {
        success: false,
        error: this.getErrorMessage(err),
      };
    }
  }

  @Public()
  @Post('device/verify')
  @HttpCode(HttpStatus.OK)
  async verifyDevice(
    @Body() body: { deviceFingerprint: DeviceFingerprint; userId?: string },
  ): Promise<
    ApiResponse<{
      isValid: boolean;
      isSuspicious: boolean;
      riskScore: number;
      riskFactors: string[];
    }>
  > {
    try {
      const result = await this.authService.verifyDevice(
        body.deviceFingerprint,
        body.userId,
      );

      return {
        success: true,
        data: result,
        message: 'Device verification completed',
      };
    } catch (err) {
      return {
        success: false,
        error: this.getErrorMessage(err),
      };
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  getProfile(@GetUser() user: User): ApiResponse<User> {
    return {
      success: true,
      data: user,
      message: 'Profile retrieved successfully',
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile/fresh')
  async getFreshProfile(@GetUser() user: User): Promise<ApiResponse<User>> {
    // Fetch fresh user data from database instead of using cached JWT data
    const freshUser = await this.authService.getUserById(user.id);

    if (!freshUser) {
      return {
        success: false,
        error: 'User not found',
      };
    }

    return {
      success: true,
      data: freshUser,
      message: 'Fresh profile retrieved successfully',
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get('stats')
  async getGameStats(@GetUser() user: User): Promise<ApiResponse<any>> {
    try {
      const stats = await this.authService.getGameStats(user.id);

      return {
        success: true,
        data: stats,
        message: 'Game statistics retrieved successfully',
      };
    } catch (err) {
      return {
        success: false,
        error: this.getErrorMessage(err),
      };
    }
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    return 'Unknown error occurred';
  }
}
