import { Injectable, ConflictException, Logger } from '@nestjs/common';
import { UserService } from './user.service';
import { DeviceRecognitionService } from './device-recognition.service';
import { CloudflareService } from './cloudflare.service';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import { AuthResult, User, DeviceFingerprint } from '../../types';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly userService: UserService,
    private readonly deviceRecognitionService: DeviceRecognitionService,
    private readonly cloudflareService: CloudflareService,
  ) {}

  async register(
    registerDto: RegisterDto,
    remoteIp?: string,
  ): Promise<AuthResult> {
    try {
      // Step 1: Verify Cloudflare Turnstile token (if provided)
      if (registerDto.cloudflareToken) {
        const isCloudflareValid =
          await this.cloudflareService.verifyTurnstileToken(
            registerDto.cloudflareToken,
            remoteIp,
          );

        if (!isCloudflareValid) {
          return {
            success: false,
            error: 'Bot verification failed. Please try again.',
          };
        }
      }

      // Step 2: Validate device fingerprint (if provided)
      if (registerDto.deviceFingerprint) {
        const deviceValidation =
          await this.deviceRecognitionService.validateDevice(
            registerDto.deviceFingerprint,
          );

        if (!deviceValidation.isValid) {
          // Flag suspicious activity if device is already associated with another account
          if (deviceValidation.isSuspicious) {
            await this.deviceRecognitionService.flagSuspiciousActivity(
              registerDto.deviceFingerprint,
              'Attempted registration with existing device fingerprint',
            );
          }

          return {
            success: false,
            error:
              deviceValidation.reason ||
              'Device validation failed. Multiple accounts from the same device are not allowed.',
          };
        }

        // Step 3: Analyze device risk
        const riskAnalysis =
          await this.deviceRecognitionService.analyzeDeviceRisk(
            registerDto.deviceFingerprint,
          );

        // If risk score is too high, reject registration
        if (riskAnalysis.riskScore > 80) {
          await this.deviceRecognitionService.flagSuspiciousActivity(
            registerDto.deviceFingerprint,
            `High risk score: ${riskAnalysis.riskScore}. Factors: ${riskAnalysis.riskFactors.join(', ')}`,
          );

          return {
            success: false,
            error:
              'Registration blocked due to security concerns. Please contact support if you believe this is an error.',
          };
        }

        // If risk score is moderately high, flag but allow registration
        if (riskAnalysis.riskScore > 60) {
          await this.deviceRecognitionService.flagSuspiciousActivity(
            registerDto.deviceFingerprint,
            `Moderate risk score: ${riskAnalysis.riskScore}. Factors: ${riskAnalysis.riskFactors.join(', ')}`,
          );
        }
      }

      // Step 4: Create user account
      const createUserResult = await this.userService.createUser(
        registerDto.username,
        registerDto.phoneNumber,
        registerDto.password,
        registerDto.deviceFingerprint,
      );

      if (!createUserResult.user) {
        return {
          success: false,
          error: 'Failed to create user account',
        };
      }

      // Step 5: Generate a session token for the newly created user
      // Instead of signing in again, we'll create a session directly
      const sessionResult = await this.userService.createSessionForUser(
        createUserResult.user.id,
        registerDto.deviceFingerprint,
      );

      return {
        success: true,
        user: createUserResult.user,
        token: sessionResult.token,
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        return {
          success: false,
          error: error.message,
        };
      }

      this.logger.error('Registration error:', error);
      return {
        success: false,
        error: 'Registration failed. Please try again.',
      };
    }
  }

  async login(loginDto: LoginDto, remoteIp?: string): Promise<AuthResult> {
    try {
      // Step 1: Verify Cloudflare Turnstile token (if provided)
      if (loginDto.cloudflareToken) {
        const isCloudflareValid =
          await this.cloudflareService.verifyTurnstileToken(
            loginDto.cloudflareToken,
            remoteIp,
          );

        if (!isCloudflareValid) {
          return {
            success: false,
            error: 'Bot verification failed. Please try again.',
          };
        }
      }

      // Step 2: Find user by phone number
      const user = await this.userService.findUserByPhoneNumber(
        loginDto.phoneNumber,
      );
      if (!user) {
        return {
          success: false,
          error: 'Invalid phone number or password.',
        };
      }

      // Step 3: Validate password using sign-in
      const signInResult = await this.userService.signInUser(
        loginDto.phoneNumber,
        loginDto.password,
        loginDto.deviceFingerprint,
      );

      // Step 4: Validate device fingerprint (if provided)
      if (loginDto.deviceFingerprint) {
        const deviceValidation =
          await this.deviceRecognitionService.validateDevice(
            loginDto.deviceFingerprint,
            signInResult.user.id,
          );

        // If device is not recognized, flag for review but allow login
        if (!deviceValidation.isValid) {
          await this.deviceRecognitionService.flagSuspiciousActivity(
            loginDto.deviceFingerprint,
            `Login from unrecognized device for user ${signInResult.user.id}`,
          );

          // In a production system, you might want to require additional verification here
          this.logger.warn(
            `Unrecognized device login for user ${signInResult.user.id}`,
          );
        }
      }

      // Step 5: Return success with user and session token
      const sessionToken = (signInResult.session as { access_token: string })
        .access_token;
      return {
        success: true,
        user: signInResult.user,
        token: sessionToken,
      };
    } catch (error) {
      this.logger.error('Login error:', error);
      // Pass through specific error messages (e.g. "Incorrect password")
      // rather than swallowing them with a generic message
      const message = error instanceof Error ? error.message : '';
      return {
        success: false,
        error: message || 'Login failed. Please try again.',
      };
    }
  }

  async logout(userId: string): Promise<void> {
    try {
      await this.userService.signOutUser(userId);
      this.logger.log(`User ${userId} logged out successfully`);
    } catch (error) {
      this.logger.error('Logout error:', error);
      throw error;
    }
  }

  async validateUser(userId: string): Promise<User | null> {
    return this.userService.findUserById(userId);
  }

  async verifyDevice(
    deviceFingerprint: DeviceFingerprint,
    userId?: string,
  ): Promise<{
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

  initializeCloudflareChallenge(): { siteKey: string } {
    return this.cloudflareService.initializeChallenge();
  }

  async getUserById(userId: string): Promise<User | null> {
    return this.userService.findUserById(userId);
  }

  async getGameStats(userId: string): Promise<any> {
    return this.userService.getGameStats(userId);
  }
}
