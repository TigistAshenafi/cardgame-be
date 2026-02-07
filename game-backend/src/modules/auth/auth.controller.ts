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
