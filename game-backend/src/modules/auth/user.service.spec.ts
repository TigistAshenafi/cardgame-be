import { Test, TestingModule } from '@nestjs/testing';
import { UserService } from './user.service';
import { SupabaseService } from '../../database/supabase.service';
import { ConflictException } from '@nestjs/common';
import type { DeviceFingerprint } from '../../types';

describe('UserService', () => {
  let service: UserService;
  let mockSupabaseService: {
    getClient: jest.Mock;
  };

  beforeEach(async () => {
    // Create a comprehensive mock for SupabaseService
    mockSupabaseService = {
      getClient: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: SupabaseService,
          useValue: mockSupabaseService,
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('User Registration', () => {
    const mockDeviceFingerprint: DeviceFingerprint = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      screenResolution: '1920x1080',
      timezone: 'UTC',
      language: 'en-US',
      platform: 'Win32',
      webglRenderer: 'ANGLE (Intel, Intel(R) HD Graphics)',
      canvasFingerprint: 'canvas_fp_12345',
      audioFingerprint: 'audio_fp_67890',
    };

    it('should reject duplicate username', async () => {
      const mockClient = {
        auth: {
          admin: {
            listUsers: jest.fn().mockResolvedValue({
              data: {
                users: [
                  {
                    user_metadata: { username: 'existinguser' },
                  },
                ],
              },
            }),
            createUser: jest.fn(),
          },
        },
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      await expect(
        service.createUser(
          'existinguser',
          '+1234567890',
          'password123',
          mockDeviceFingerprint,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('should create user successfully with valid data', async () => {
      const mockAuthUser = {
        id: 'new-user-id',
        phone: '+1234567890',
        user_metadata: {
          username: 'newuser',
          token_balance: 0,
          kyc_status: 'pending',
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const mockClient = {
        auth: {
          admin: {
            listUsers: jest.fn().mockResolvedValue({
              data: {
                users: [], // No existing users with this username
              },
            }),
            createUser: jest.fn().mockResolvedValue({
              data: {
                user: mockAuthUser,
              },
              error: null,
            }),
          },
        },
        from: jest.fn().mockReturnValue({
          insert: jest.fn().mockResolvedValue({ error: null }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.createUser(
        'newuser',
        '+1234567890',
        'password123',
        mockDeviceFingerprint,
      );

      expect(result.user).toBeDefined();
      expect(result.user.username).toBe('newuser');
      expect(result.user.phoneNumber).toBe('+1234567890');
    });
  });

  describe('User Lookup', () => {
    it('should find user by phone number', async () => {
      const phoneNumber = '+1234567890';
      const mockAuthUser = {
        id: 'test-user-id',
        phone: phoneNumber,
        user_metadata: {
          username: 'testuser',
          token_balance: 100,
          kyc_status: 'approved',
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const mockClient = {
        auth: {
          admin: {
            listUsers: jest.fn().mockResolvedValue({
              data: {
                users: [mockAuthUser],
              },
            }),
          },
        },
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.findUserByPhoneNumber(phoneNumber);

      expect(result).toBeDefined();
      expect(result?.phoneNumber).toBe(phoneNumber);
      expect(result?.username).toBe('testuser');
      expect(result?.tokenBalance).toBe(100);
    });

    it('should return null for non-existent phone number', async () => {
      const phoneNumber = '+9999999999';

      const mockClient = {
        from: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          single: jest
            .fn()
            .mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.findUserByPhoneNumber(phoneNumber);

      expect(result).toBeNull();
    });

    it('should find user by ID', async () => {
      const userId = 'test-user-id';
      const mockUser = {
        id: userId,
        username: 'testuser',
        phone_number: '+1234567890',
        token_balance: 50,
        kyc_status: 'pending',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const mockClient = {
        from: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          single: jest.fn().mockResolvedValue({ data: mockUser, error: null }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.findUserById(userId);

      expect(result).toBeDefined();
      expect(result?.id).toBe(userId);
      expect(result?.username).toBe('testuser');
    });
  });

  describe('Token Verification', () => {
    it('should verify valid token and return user', async () => {
      const token = 'valid-jwt-token';
      const mockAuthUser = { id: 'user-id' };
      const mockUser = {
        id: 'user-id',
        username: 'testuser',
        phone_number: '+1234567890',
        token_balance: 100,
        kyc_status: 'approved',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const mockClient = {
        auth: {
          getUser: jest.fn().mockResolvedValue({
            data: { user: mockAuthUser },
            error: null,
          }),
        },
        from: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          single: jest.fn().mockResolvedValue({ data: mockUser, error: null }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.verifyToken(token);

      expect(result).toBeDefined();
      expect(result?.id).toBe('user-id');
      expect(result?.username).toBe('testuser');
    });

    it('should return null for invalid token', async () => {
      const token = 'invalid-token';

      const mockClient = {
        auth: {
          getUser: jest.fn().mockResolvedValue({
            data: { user: null },
            error: { message: 'Invalid token' },
          }),
        },
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      const result = await service.verifyToken(token);

      expect(result).toBeNull();
    });
  });

  describe('User Updates', () => {
    it('should update token balance successfully', async () => {
      const userId = 'user-id';
      const newBalance = 150;

      const mockClient = {
        from: jest.fn().mockReturnValue({
          update: jest.fn().mockReturnThis(),
          eq: jest.fn().mockResolvedValue({ error: null }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      await expect(
        service.updateTokenBalance(userId, newBalance),
      ).resolves.not.toThrow();

      expect(mockClient.from).toHaveBeenCalledWith('user_profiles');
    });

    it('should update KYC status successfully', async () => {
      const userId = 'user-id';
      const status = 'approved' as const;
      const documentUrl = 'https://example.com/doc.pdf';

      const mockClient = {
        from: jest.fn().mockReturnValue({
          update: jest.fn().mockReturnThis(),
          eq: jest.fn().mockResolvedValue({ error: null }),
        }),
      };

      mockSupabaseService.getClient.mockReturnValue(mockClient);

      await expect(
        service.updateKycStatus(userId, status, documentUrl),
      ).resolves.not.toThrow();

      expect(mockClient.from).toHaveBeenCalledWith('user_profiles');
    });
  });
});
