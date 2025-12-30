import { Injectable, UnauthorizedException, BadRequestException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserService } from './user.service';
import { DeviceRecognitionService } from './device-recognition.service';
import { CloudflareService } from './cloudflare.service';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import { AuthResult, User, DeviceFingerprint } from '../../types';

@Injectable()
export class AuthService {
  constructor(
    private readonly userService: UserService,
    private readonly deviceRecognitionService: DeviceRecognitionService,
    private readonly cloudflareService: CloudflareService,
    private readonly jwtService: JwtService,
  ) {}

  async register(registerDto: RegisterDto, remoteIp?: string): Promise<AuthResult> {
    try {
      // Step 1: Verify Cloudflare Turnstile token
      const isCloudflareValid = await this.cloudflareService.verifyTurnstileToken(
        registerDto.cloudflareToken,
        remoteIp
      );

      if (!isCloudflareValid) {
        return {
          success: false,
          error: 'Bot verification failed. Please try again.',
        };
      }

      // Step 2: Validate device fingerprint
      const deviceValidation = await this.deviceRecognitionService.validateDevice(
        registerDto.deviceFingerprint
      );

      if (!deviceValidation.isValid) {
        // Flag suspicious activity if device is already associated with another account
        if (deviceValidation.isSuspicious) {
          await this.deviceRecognitionService.flagSuspiciousActivity(
            registerDto.deviceFingerprint,
            'Attempted registration with existing device fingerprint'
          );
        }

        return {
          success: false,
          error: deviceValidation.reason || 'Device validation failed. Multiple accounts from the same device are not allowed.',
        };
      }

      // Step 3: Analyze device risk
      const riskAnalysis = await this.deviceRecognitionService.analyzeDeviceRisk(
        registerDto.deviceFingerprint
      );

      // If risk score is too high, flag as suspicious but allow registration with monitoring
      if (riskAnalysis.riskScore > 70) {
        await this.deviceRecognitionService.flagSuspiciousActivity(
          registerDto.deviceFingerprint,
          `High risk score: ${riskAnalysis.riskScore}. Factors: ${riskAnalysis.riskFactors.join(', ')}`
        );
      }

      // Step 4: Create user account
      const user = await this.userService.createUser(
        registerDto.username,
        registerDto.phoneNumber,
        registerDto.password,
        registerDto.deviceFingerprint
      );

      // Step 5: Generate JWT token
      const token = this.generateJwtToken(user);

      return {
        success: true,
        user,
        token,
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        return {
          success: false,
          error: error.message,
        };
      }

      console.error('Registration error:', error);
      return {
        success: false,
        error: 'Registration failed. Please try again.',
      };
    }
  }

  async login(loginDto: LoginDto, remoteIp?: string): Promise<AuthResult> {
    try {
      // Step 1: Verify Cloudflare Turnstile token
      const isCloudflareValid = await this.cloudflareService.verifyTurnstileToken(
        loginDto.cloudflareToken,
        remoteIp
      );

      if (!isCloudflareValid) {
        return {
          success: false,
          error: 'Bot verification failed. Please try again.',
        };
      }

      // Step 2: Find user by phone number
      const user = await this.userService.findUserByPhoneNumber(loginDto.phoneNumber);
      if (!user) {
        return {
          success: false,
          error: 'Invalid phone number or password.',
        };
      }

      // Step 3: Validate password
      const isPasswordValid = await this.userService.validatePassword(user, loginDto.password);
      if (!isPasswordValid) {
        return {
          success: false,
          error: 'Invalid phone number or password.',
        };
      }

      // Step 4: Validate device fingerprint
      const deviceValidation = await this.deviceRecognitionService.validateDevice(
        loginDto.deviceFingerprint,
        user.id
      );

      // If device is not recognized, flag for review but allow login
      if (!deviceValidation.isValid) {
        await this.deviceRecognitionService.flagSuspiciousActivity(
          loginDto.deviceFingerprint,
          `Login from unrecognized device for user ${user.id}`
        );

        // In a production system, you might want to require additional verification here
        console.warn(`Unrecognized device login for user ${user.id}`);
      }

      // Step 5: Generate JWT token
      const token = this.generateJwtToken(user);

      return {
        success: true,
        user,
        token,
      };
    } catch (error) {
      console.error('Login error:', error);
      return {
        success: false,
        error: 'Login failed. Please try again.',
      };
    }
  }

  async validateUser(userId: string): Promise<User | null> {
    return this.userService.findUserById(userId);
  }

  async verifyDevice(deviceFingerprint: DeviceFingerprint, userId?: string): Promise<{
    isValid: boolean;
    isSuspicious: boolean;
    riskScore: number;
    riskFactors: string[];
  }> {
    const [deviceValidation, riskAnalysis] = await Promise.all([
      this.deviceRecognitionService.validateDevice(deviceFingerprint, userId),
      this.deviceRecognitionService.analyzeDeviceRisk(deviceFingerprint),
    ]);

    return {
      isValid: deviceValidation.isValid,
      isSuspicious: deviceValidation.isSuspicious,
      riskScore: riskAnalysis.riskScore,
      riskFactors: riskAnalysis.riskFactors,
    };
  }

  async initializeCloudflareChallenge(): Promise<{ siteKey: string }> {
    return this.cloudflareService.initializeChallenge();
  }

  private generateJwtToken(user: User): string {
    const payload = {
      sub: user.id,
      username: user.username,
      phoneNumber: user.phoneNumber,
      kycStatus: user.kycStatus,
    };

    return this.jwtService.sign(payload);
  }
}