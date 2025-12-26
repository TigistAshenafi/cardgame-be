import { Test, TestingModule } from '@nestjs/testing';
import { UserService } from './user.service';
import { SupabaseService } from '../../database/supabase.service';
import { ConflictException } from '@nestjs/common';
import * as fc from 'fast-check';
import { createPropertyTestTag } from '../../test-setup';
import type { DeviceFingerprint } from '../../types';

describe('UserService', () => {
  let service: UserService;

  const mockSupabaseService = {
    getAdminClient: jest.fn(),
  };

  beforeEach(async () => {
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

  describe('User Registration Properties', () => {
    it(createPropertyTestTag('multiplayer-card-game', 3, 'Duplicate phone rejection'), () => {
      fc.assert(
        fc.property(
          fc.record({
            phoneNumber: fc.string().map(() => {
              // Generate a valid phone number format
              const countryCode = fc.sample(fc.constantFrom('+1', '+44', '+91', '+86'), 1)[0];
              const number = fc.sample(fc.integer({ min: 1000000000, max: 9999999999 }), 1)[0];
              return `${countryCode}${number}`;
            }),
            username1: fc.string({ minLength: 3, maxLength: 20 }).filter(s => /^[a-zA-Z0-9_]+$/.test(s)),
            username2: fc.string({ minLength: 3, maxLength: 20 }).filter(s => /^[a-zA-Z0-9_]+$/.test(s)),
            password1: fc.string({ minLength: 8, maxLength: 50 }),
            password2: fc.string({ minLength: 8, maxLength: 50 }),
          }).filter(data => data.username1 !== data.username2), // Ensure different usernames
          async (data) => {
            // Property: When attempting to register two users with the same phone number,
            // the second registration should be rejected with ConflictException

            const deviceFingerprint: DeviceFingerprint = {
              userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
              screenResolution: '1920x1080',
              timezone: 'UTC',
              language: 'en-US',
              platform: 'Win32',
              webglRenderer: 'ANGLE (Intel, Intel(R) HD Graphics)',
              canvasFingerprint: 'canvas_fp_12345',
              audioFingerprint: 'audio_fp_67890',
            };

            // Mock the first registration to succeed
            const mockClient1 = {
              from: jest.fn()
                .mockReturnValueOnce({
                  select: jest.fn().mockReturnThis(),
                  eq: jest.fn().mockReturnThis(),
                  single: jest.fn().mockResolvedValue({ data: null, error: null }), // No existing username
                })
                .mockReturnValueOnce({
                  select: jest.fn().mockReturnThis(),
                  eq: jest.fn().mockReturnThis(),
                  single: jest.fn().mockResolvedValue({ data: null, error: null }), // No existing phone
                })
                .mockReturnValueOnce({
                  insert: jest.fn().mockReturnThis(),
                  select: jest.fn().mockReturnThis(),
                  single: jest.fn().mockResolvedValue({
                    data: {
                      id: 'user-1-id',
                      username: data.username1,
                      phone_number: data.phoneNumber,
                      token_balance: 0,
                      kyc_status: 'pending',
                      created_at: new Date().toISOString(),
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                })
                .mockReturnValueOnce({
                  insert: jest.fn().mockResolvedValue({ error: null }), // Fingerprint insert
                }),
            };

            mockSupabaseService.getAdminClient.mockReturnValue(mockClient1);

            // First registration should succeed
            const firstUser = await service.createUser(
              data.username1,
              data.phoneNumber,
              data.password1,
              deviceFingerprint
            );

            expect(firstUser).toBeDefined();
            expect(firstUser.phoneNumber).toBe(data.phoneNumber);

            // Mock the second registration to fail due to duplicate phone
            const mockClient2 = {
              from: jest.fn()
                .mockReturnValueOnce({
                  select: jest.fn().mockReturnThis(),
                  eq: jest.fn().mockReturnThis(),
                  single: jest.fn().mockResolvedValue({ data: null, error: null }), // No existing username
                })
                .mockReturnValueOnce({
                  select: jest.fn().mockReturnThis(),
                  eq: jest.fn().mockReturnThis(),
                  single: jest.fn().mockResolvedValue({
                    data: { id: 'user-1-id' }, // Phone already exists
                    error: null,
                  }),
                }),
            };

            mockSupabaseService.getAdminClient.mockReturnValue(mockClient2);

            // Second registration should fail with ConflictException
            await expect(
              service.createUser(
                data.username2,
                data.phoneNumber, // Same phone number
                data.password2,
                deviceFingerprint
              )
            ).rejects.toThrow(ConflictException);

            // Verify the specific error message
            try {
              await service.createUser(
                data.username2,
                data.phoneNumber,
                data.password2,
                deviceFingerprint
              );
              // Should not reach here
              expect(true).toBe(false);
            } catch (error) {
              expect(error).toBeInstanceOf(ConflictException);
              expect(error.message).toBe('Phone number already registered');
            }
          }
        ),
        { numRuns: 5 } // Reduced runs due to complexity
      );
    });
  });

  describe('User Registration Unit Tests', () => {
    it('should reject duplicate phone number', async () => {
      const testData = {
        username: 'newuser',
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          screenResolution: '1920x1080',
          timezone: 'UTC',
          language: 'en-US',
          platform: 'Win32',
          webglRenderer: 'ANGLE (Intel, Intel(R) HD Graphics)',
          canvasFingerprint: 'canvas_fp_12345',
          audioFingerprint: 'audio_fp_67890',
        } as DeviceFingerprint,
      };

      const mockClient = {
        from: jest.fn()
          .mockReturnValueOnce({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            single: jest.fn().mockResolvedValue({ data: null, error: null }), // No existing username
          })
          .mockReturnValueOnce({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            single: jest.fn().mockResolvedValue({
              data: { id: 'existing-user-id' }, // Phone already exists
              error: null,
            }),
          }),
      };

      mockSupabaseService.getAdminClient.mockReturnValue(mockClient);

      await expect(
        service.createUser(
          testData.username,
          testData.phoneNumber,
          testData.password,
          testData.deviceFingerprint
        )
      ).rejects.toThrow(ConflictException);

      try {
        await service.createUser(
          testData.username,
          testData.phoneNumber,
          testData.password,
          testData.deviceFingerprint
        );
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.message).toBe('Phone number already registered');
      }
    });

    it('should reject duplicate username', async () => {
      const testData = {
        username: 'existinguser',
        phoneNumber: '+1234567890',
        password: 'password123',
        deviceFingerprint: {} as DeviceFingerprint,
      };

      const mockClient = {
        from: jest.fn().mockReturnValueOnce({
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          single: jest.fn().mockResolvedValue({
            data: { id: 'existing-user-id' }, // Username already exists
            error: null,
          }),
        }),
      };

      mockSupabaseService.getAdminClient.mockReturnValue(mockClient);

      await expect(
        service.createUser(
          testData.username,
          testData.phoneNumber,
          testData.password,
          testData.deviceFingerprint
        )
      ).rejects.toThrow(ConflictException);
    });

    it('should find user by phone number', async () => {
      const phoneNumber = '+1234567890';
      const mockUser = {
        id: 'test-user-id',
        username: 'testuser',
        phone_number: phoneNumber,
        token_balance: 100,
        kyc_status: 'approved',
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

      mockSupabaseService.getAdminClient.mockReturnValue(mockClient);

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
          single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
        }),
      };

      mockSupabaseService.getAdminClient.mockReturnValue(mockClient);

      const result = await service.findUserByPhoneNumber(phoneNumber);

      expect(result).toBeNull();
    });
  });
});