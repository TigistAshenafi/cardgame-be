import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from './supabase.service';
import * as fc from 'fast-check';
import { createPropertyTestTag } from '../test-setup';

describe('SupabaseService', () => {
  let service: SupabaseService;
  let configService: ConfigService;

  const mockConfigService = {
    get: jest.fn(),
    getOrThrow: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupabaseService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<SupabaseService>(SupabaseService);
    configService = module.get<ConfigService>(ConfigService);
  });

  describe('Database Connection Properties', () => {
    beforeEach(() => {
      // Mock valid configuration
      mockConfigService.getOrThrow.mockImplementation((key: string) => {
        switch (key) {
          case 'database.supabaseUrl':
            return 'https://test.supabase.co';
          case 'database.supabaseAnonKey':
            return 'test-anon-key';
          case 'database.supabaseServiceKey':
            return 'test-service-key';
          default:
            throw new Error(`Configuration key ${key} not found`);
        }
      });
    });

    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should initialize clients on module init', () => {
      expect(() => service.onModuleInit()).not.toThrow();
      expect(service.getClient()).toBeDefined();
      expect(service.getAdminClient()).toBeDefined();
    });

    it(
      createPropertyTestTag(
        'multiplayer-card-game',
        24,
        'Data storage consistency',
      ),
      () => {
        fc.assert(
          fc.property(
            fc.record({
              supabaseUrl: fc.webUrl(),
              supabaseAnonKey: fc.string({ minLength: 10, maxLength: 100 }),
              supabaseServiceKey: fc.string({ minLength: 10, maxLength: 100 }),
            }),
            (config) => {
              // Property: For any valid Supabase configuration, the service should initialize successfully
              mockConfigService.getOrThrow.mockImplementation((key: string) => {
                switch (key) {
                  case 'database.supabaseUrl':
                    return config.supabaseUrl;
                  case 'database.supabaseAnonKey':
                    return config.supabaseAnonKey;
                  case 'database.supabaseServiceKey':
                    return config.supabaseServiceKey;
                  default:
                    throw new Error(`Configuration key ${key} not found`);
                }
              });

              const testService = new SupabaseService(configService);

              // Should not throw when initializing with valid config
              expect(() => testService.onModuleInit()).not.toThrow();

              // Should provide both client types
              expect(testService.getClient()).toBeDefined();
              expect(testService.getAdminClient()).toBeDefined();

              // Clients should be different instances (one for user ops, one for admin ops)
              expect(testService.getClient()).not.toBe(
                testService.getAdminClient(),
              );
            },
          ),
          { numRuns: 100 },
        );
      },
    );

    it('should throw error when configuration is missing', () => {
      fc.assert(
        fc.property(
          fc.record({
            supabaseUrl: fc.oneof(
              fc.constant(undefined),
              fc.constant(null),
              fc.constant(''),
            ),
            supabaseAnonKey: fc.oneof(
              fc.constant(undefined),
              fc.constant(null),
              fc.constant(''),
            ),
            supabaseServiceKey: fc.oneof(
              fc.constant(undefined),
              fc.constant(null),
              fc.constant(''),
            ),
          }),
          (invalidConfig) => {
            // Property: For any invalid configuration, initialization should fail
            mockConfigService.getOrThrow.mockImplementation((key: string) => {
              switch (key) {
                case 'database.supabaseUrl':
                  if (!invalidConfig.supabaseUrl)
                    throw new Error(
                      'SUPABASE_URL environment variable is required',
                    );
                  return invalidConfig.supabaseUrl;
                case 'database.supabaseAnonKey':
                  if (!invalidConfig.supabaseAnonKey)
                    throw new Error(
                      'SUPABASE_ANON_KEY environment variable is required',
                    );
                  return invalidConfig.supabaseAnonKey;
                case 'database.supabaseServiceKey':
                  if (!invalidConfig.supabaseServiceKey)
                    throw new Error(
                      'SUPABASE_SERVICE_ROLE_KEY environment variable is required',
                    );
                  return invalidConfig.supabaseServiceKey;
                default:
                  throw new Error(`Configuration key ${key} not found`);
              }
            });

            const testService = new SupabaseService(configService);

            // Should throw when any required config is missing
            expect(() => testService.onModuleInit()).toThrow();
          },
        ),
        { numRuns: 50 },
      );
    });

    describe('Query Execution', () => {
      beforeEach(() => {
        service.onModuleInit();
      });

      it('should handle successful queries', async () => {
        const mockData = { id: '123', name: 'test' };
        const mockQuery = Promise.resolve({ data: mockData, error: null });

        const result = await service.executeQuery(mockQuery, 'Test query');
        expect(result).toEqual(mockData);
      });

      it('should handle query errors', async () => {
        const mockError = { message: 'Database error' };
        const mockQuery = Promise.resolve({ data: null, error: mockError });

        await expect(
          service.executeQuery(mockQuery, 'Test query'),
        ).rejects.toThrow('Test query: Database error');
      });

      it('should handle null data', async () => {
        const mockQuery = Promise.resolve({ data: null, error: null });

        await expect(
          service.executeQuery(mockQuery, 'Test query'),
        ).rejects.toThrow('Test query: No data returned');
      });
    });

    describe('Transaction Execution', () => {
      beforeEach(() => {
        service.onModuleInit();
      });

      it('should execute multiple operations in sequence', async () => {
        const operations = [
          jest.fn().mockResolvedValue('result1'),
          jest.fn().mockResolvedValue('result2'),
          jest.fn().mockResolvedValue('result3'),
        ];

        const results = await service.executeTransaction(operations);

        expect(results).toEqual(['result1', 'result2', 'result3']);
        expect(operations[0]).toHaveBeenCalledWith(service.getAdminClient());
        expect(operations[1]).toHaveBeenCalledWith(service.getAdminClient());
        expect(operations[2]).toHaveBeenCalledWith(service.getAdminClient());
      });

      it('should fail transaction if any operation fails', async () => {
        const operations = [
          jest.fn().mockResolvedValue('result1'),
          jest.fn().mockRejectedValue(new Error('Operation failed')),
          jest.fn().mockResolvedValue('result3'),
        ];

        await expect(service.executeTransaction(operations)).rejects.toThrow(
          'Transaction failed: Operation failed',
        );

        // Should have called first two operations
        expect(operations[0]).toHaveBeenCalled();
        expect(operations[1]).toHaveBeenCalled();
        // Should not have called third operation due to failure
        expect(operations[2]).not.toHaveBeenCalled();
      });
    });
  });
});
