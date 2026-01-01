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
import {
  RegisterDto,
  LoginDto,
} from './dto/auth.dto';
import { Public } from './decorators/public.decorator';
import { GetUser } from './decorators/user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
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
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() registerDto: RegisterDto,
    @Req() req: Request,
  ): Promise<ApiResponse<AuthResult>> {
    const remoteIp = req.ip || req.connection.remoteAddress;
    const result = await this.authService.register(registerDto, remoteIp);

    return {
      success: result.success,
      data: result,
      message: result.success ? 'Registration successful' : undefined,
      error: result.error,
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
  ): Promise<ApiResponse<AuthResult>> {
    const remoteIp = req.ip || req.connection.remoteAddress;
    const result = await this.authService.login(loginDto, remoteIp);

    return {
      success: result.success,
      data: result,
      message: result.success ? 'Login successful' : undefined,
      error: result.error,
    };
  }

  @Public()
  @Get('cloudflare/challenge')
  async getCloudflareChallenge(): Promise<ApiResponse<{ siteKey: string }>> {
    try {
      const challenge = this.authService.initializeCloudflareChallenge();

      return {
        success: true,
        data: challenge,
        message: 'Cloudflare challenge initialized',
      };
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      return {
        success: false,
        error: errorMessage,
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
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      return {
        success: false,
        error: errorMessage,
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
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refreshToken(
    @GetUser() user: User,
  ): ApiResponse<{ token: string }> {
    // Generate a new token with the current user data
    const newToken = this.authService.refreshUserToken(user);

    return {
      success: true,
      data: { token: newToken },
      message: 'Token refreshed successfully',
    };
  }
}
