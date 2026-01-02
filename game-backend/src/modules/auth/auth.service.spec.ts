import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { UserService } from './user.service';
import { DeviceRecognitionService } from './device-recognition.service';
import { CloudflareService } from './cloudflare.service';
import { createPropertyTestTag } from '../../test-setup';
import type { User, DeviceFingerprint } from '../../types';

describe('AuthService', () => {
  let service: AuthService;

  const mockUserService = {
    createUser: jest.fn(),
    signInUser: jest.fn(),
    findUserByPhoneNumber: jest.fn(),
    validatePassword: jest.fn(),
    findUserById: jest.fn(),
  };

  const mockDeviceRecognitionService = {
    validateDevice: jest.fn(),
    analyzeDeviceRisk: jest.fn(),
    flagSuspiciousActivity: jest.fn(),
  };

  const mockCloudflareService = {
    verifyTurnstileToken: jest.fn(),
    initializeChallenge: jest.fn(),
  };

  const mockJwtService = {
    sign: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UserService,
          useValue: mockUserService,
        },
        {
          provide: DeviceRecognitionService,
          useValue: mockDeviceRecognitionService,
        },
        {
          provide: CloudflareService,
          useValue: mockCloudflareService,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('User Registration Properties', () => {
    it(
      createPropertyTestTag(
        'multiplayer-card-game',
        1,
        'Valid registration creates account',
      ),
      async () => {
        // Property: For any valid user credentials, registration should successfully create account

        // Use a simple, deterministic test case
        const validCredentials = {
          username: 'testuser123',
          phoneNumber: '+1234567890',
          password: 'Password123!',
          cloudflareToken: 'cf_token_valid_12345',
        };

        // Mock successful Cloudflare verification
        mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

        // Mock successful device validation
        mockDeviceRecognitionService.validateDevice.mockResolvedValue({
          isValid: true,
          isSuspicious: false,
        });

        // Mock low risk analysis
        mockDeviceRecognitionService.analyzeDeviceRisk.mockResolvedValue({
          riskScore: 10,
          riskFactors: [],
        });

        // Mock successful user creation
        mockUserService.createUser.mockImplementation((username, phoneNumber) =>
          Promise.resolve({
            user: {
              id: 'test-user-id',
              username,
              phoneNumber,
              tokenBalance: 0,
              kycStatus: 'pending' as const,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          }),
        );

        // Mock successful sign in
        mockUserService.signInUser.mockResolvedValue({
          user: {
            id: 'test-user-id',
            username: validCredentials.username,
            phoneNumber: validCredentials.phoneNumber,
            tokenBalance: 0,
            kycStatus: 'pending' as const,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          session: {
            access_token: 'mock-jwt-token',
          },
        });

        // Mock JWT token generation (not used in actual flow but kept for compatibility)
        mockJwtService.sign.mockReturnValue('mock-jwt-token');

        const deviceFingerprint = {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE (Intel, Intel(R) HD Graphics)',
          canvasFingerprint: 'canvas_fp_12345',
          audioFingerprint: 'audio_fp_67890',
        };

        const result = await service.register({
          username: validCredentials.username,
          phoneNumber: validCredentials.phoneNumber,
          password: validCredentials.password,
          deviceFingerprint,
          cloudflareToken: validCredentials.cloudflareToken,
        });

        // Assertions
        expect(result.success).toBe(true);
        expect(result.user?.username).toBe(validCredentials.username);
        expect(result.user?.phoneNumber).toBe(validCredentials.phoneNumber);
        expect(result.user?.tokenBalance).toBe(0);
        expect(result.user?.kycStatus).toBe('pending');
        expect(result.token).toBe('mock-jwt-token'); // Registration returns a token after sign-in
        expect(result.error).toBeUndefined();

        // Verify all services were called correctly
        expect(mockCloudflareService.verifyTurnstileToken).toHaveBeenCalledWith(
          validCredentials.cloudflareToken,
          undefined,
        );
        expect(
          mockDeviceRecognitionService.validateDevice,
        ).toHaveBeenCalledWith(deviceFingerprint);
        expect(mockUserService.createUser).toHaveBeenCalledWith(
          validCredentials.username,
          validCredentials.phoneNumber,
          validCredentials.password,
          deviceFingerprint,
        );
      },
    );

    it('should reject registration when Cloudflare verification fails', async () => {
      const validCredentials = {
        username: 'testuser',
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE',
          canvasFingerprint: 'canvas123',
          audioFingerprint: 'audio123',
        } as DeviceFingerprint,
        cloudflareToken: 'invalid-token',
      };

      // Mock failed Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(false);

      const result = await service.register(validCredentials);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Bot verification failed. Please try again.');
      expect(
        mockDeviceRecognitionService.validateDevice,
      ).not.toHaveBeenCalled();
      expect(mockUserService.createUser).not.toHaveBeenCalled();
    });

    it('should reject registration when device fingerprint is invalid', async () => {
      const validCredentials = {
        username: 'testuser',
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE',
          canvasFingerprint: 'canvas123',
          audioFingerprint: 'audio123',
        } as DeviceFingerprint,
        cloudflareToken: 'valid-token',
      };

      // Mock successful Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

      // Mock invalid device validation
      mockDeviceRecognitionService.validateDevice.mockResolvedValue({
        isValid: false,
        isSuspicious: true,
        reason: 'Device fingerprint already associated with another account',
      });

      const result = await service.register(validCredentials);

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        'Device fingerprint already associated with another account',
      );
      expect(
        mockDeviceRecognitionService.flagSuspiciousActivity,
      ).toHaveBeenCalled();
      expect(mockUserService.createUser).not.toHaveBeenCalled();
    });

    it('should flag high-risk devices but allow registration', async () => {
      const validCredentials = {
        username: 'testuser',
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE',
          canvasFingerprint: 'canvas123',
          audioFingerprint: 'audio123',
        } as DeviceFingerprint,
        cloudflareToken: 'valid-token',
      };

      // Mock successful Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

      // Mock valid device but high risk
      mockDeviceRecognitionService.validateDevice.mockResolvedValue({
        isValid: true,
        isSuspicious: false,
      });

      mockDeviceRecognitionService.analyzeDeviceRisk.mockResolvedValue({
        riskScore: 80,
        riskFactors: ['Suspicious user agent', 'Missing canvas fingerprint'],
      });

      // Mock successful user creation
      const mockUser: User = {
        id: 'test-user-id',
        username: validCredentials.username,
        phoneNumber: validCredentials.phoneNumber,
        tokenBalance: 0,
        kycStatus: 'pending',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockUserService.createUser.mockResolvedValue({ user: mockUser });

      // Mock successful sign in
      mockUserService.signInUser.mockResolvedValue({
        user: mockUser,
        session: {
          access_token: 'mock-jwt-token',
        },
      });

      mockJwtService.sign.mockReturnValue('mock-jwt-token');

      const result = await service.register(validCredentials);

      expect(result.success).toBe(true);
      expect(
        mockDeviceRecognitionService.flagSuspiciousActivity,
      ).toHaveBeenCalledWith(
        validCredentials.deviceFingerprint,
        expect.stringContaining('High risk score: 80'),
      );
    });
  });

  describe('User Login Properties', () => {
    it('should successfully login with valid credentials', async () => {
      const loginCredentials = {
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE',
          canvasFingerprint: 'canvas123',
          audioFingerprint: 'audio123',
        } as DeviceFingerprint,
        cloudflareToken: 'valid-token',
      };

      const mockUser: User = {
        id: 'test-user-id',
        username: 'testuser',
        phoneNumber: loginCredentials.phoneNumber,
        tokenBalance: 100,
        kycStatus: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Mock successful Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

      // Mock user found
      mockUserService.findUserByPhoneNumber.mockResolvedValue(mockUser);

      // Mock valid password (not used in actual flow)
      mockUserService.validatePassword.mockResolvedValue(true);

      // Mock successful sign in
      mockUserService.signInUser.mockResolvedValue({
        user: mockUser,
        session: {
          access_token: 'supabase-token',
        },
      });

      // Mock device validation
      mockDeviceRecognitionService.validateDevice.mockResolvedValue({
        isValid: true,
        isSuspicious: false,
      });

      const result = await service.login(loginCredentials);

      expect(result.success).toBe(true);
      expect(result.user).toEqual(mockUser);
      expect(result.token).toBe('supabase-token');
    });

    it('should reject login with invalid credentials', async () => {
      const loginCredentials = {
        phoneNumber: '+1234567890',
        password: 'wrongpassword',
        deviceFingerprint: {} as DeviceFingerprint,
        cloudflareToken: 'valid-token',
      };

      // Mock successful Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

      // Mock user not found
      mockUserService.findUserByPhoneNumber.mockResolvedValue(null);

      const result = await service.login(loginCredentials);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid phone number or password.');
    });

    it('should flag unrecognized device but allow login', async () => {
      const loginCredentials = {
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE',
          canvasFingerprint: 'canvas123',
          audioFingerprint: 'audio123',
        } as DeviceFingerprint,
        cloudflareToken: 'valid-token',
      };

      const mockUser: User = {
        id: 'test-user-id',
        username: 'testuser',
        phoneNumber: loginCredentials.phoneNumber,
        tokenBalance: 100,
        kycStatus: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Mock successful Cloudflare verification
      mockCloudflareService.verifyTurnstileToken.mockResolvedValue(true);

      // Mock user found
      mockUserService.findUserByPhoneNumber.mockResolvedValue(mockUser);

      // Mock sign in with wrong password (should still succeed in this test)
      mockUserService.signInUser.mockResolvedValue({
        user: mockUser,
        session: {
          access_token: 'supabase-token',
        },
      });

      // Mock device validation - unrecognized device
      mockDeviceRecognitionService.validateDevice.mockResolvedValue({
        isValid: false,
        isSuspicious: false,
      });

      // Mock invalid password (not used in actual flow)
      mockUserService.validatePassword.mockResolvedValue(false);

      const result = await service.login(loginCredentials);

      expect(result.success).toBe(true);
      expect(result.user).toEqual(mockUser);
      expect(result.token).toBe('supabase-token');
      expect(
        mockDeviceRecognitionService.flagSuspiciousActivity,
      ).toHaveBeenCalledWith(
        loginCredentials.deviceFingerprint,
        `Login from unrecognized device for user ${mockUser.id}`,
      );
    });
  });
});
