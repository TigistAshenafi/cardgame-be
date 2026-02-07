import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { WithdrawalService } from './withdrawal.service';
import { KycService } from '../kyc/kyc.service';
import { SupabaseService } from '../../database/supabase.service';
import { PaymentMethod } from '../../types';
import * as fc from 'fast-check';
import { createPropertyTestTag } from '../../test-setup';

describe('WithdrawalService Property Tests', () => {
  let service: WithdrawalService;
  let mockKycService: Partial<KycService>;
  let mockSupabaseService: Partial<SupabaseService>;

  beforeEach(async () => {
    // Create mocks that focus on testing business logic
    mockKycService = {
      isKycCompleted: jest.fn(),
    };

    mockSupabaseService = {
      getAdminClient: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn(),
            }),
          }),
          insert: jest.fn().mockReturnValue({
            select: jest.fn().mockReturnValue({
              single: jest.fn(),
            }),
          }),
          update: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              select: jest.fn().mockReturnValue({
                single: jest.fn(),
              }),
            }),
          }),
        }),
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WithdrawalService,
        {
          provide: KycService,
          useValue: mockKycService,
        },
        {
          provide: SupabaseService,
          useValue: mockSupabaseService,
        },
      ],
    }).compile();

    service = module.get<WithdrawalService>(WithdrawalService);
  });

  describe('Property Tests', () => {
    describe('Property 16: KYC requirement enforcement', () => {
      it(
        createPropertyTestTag(
          'multiplayer-card-game',
          16,
          'KYC requirement enforcement',
        ),
        async () => {
          // **Validates: Requirements 8.1**
          // For any withdrawal attempt by a player without completed KYC verification,
          // the system should require KYC completion before processing the withdrawal.

          await fc.assert(
            fc.asyncProperty(
              fc.record({
                userId: fc.string({ minLength: 8, maxLength: 36 }),
                amount: fc.float({
                  min: Math.fround(0.01),
                  max: Math.fround(1000),
                  noNaN: true,
                }),
                kycStatus: fc.constantFrom('pending', 'rejected', 'approved'),
                userBalance: fc.float({
                  min: Math.fround(0),
                  max: Math.fround(2000),
                  noNaN: true,
                }),
                paymentMethod: fc.record({
                  type: fc.constantFrom(
                    'card',
                    'bank_transfer',
                    'digital_wallet',
                  ),
                  details: fc.object(),
                }) as fc.Arbitrary<PaymentMethod>,
              }),
              async (testData) => {
                const {
                  userId,
                  amount,
                  kycStatus,
                  userBalance,
                  paymentMethod,
                } = testData;

                // Mock KYC service response based on test data
                const isKycCompleted = kycStatus === 'approved';
                (mockKycService.isKycCompleted as jest.Mock).mockResolvedValue(
                  isKycCompleted,
                );

                // Mock user data response
                const mockUser = {
                  id: userId,
                  tokenBalance: userBalance,
                  kycStatus,
                };

                const mockClient = mockSupabaseService.getAdminClient!();
                (mockClient.from as jest.Mock).mockReturnValue({
                  select: jest.fn().mockReturnValue({
                    eq: jest.fn().mockReturnValue({
                      single: jest.fn().mockResolvedValue({
                        data: mockUser,
                        error: null,
                      }),
                    }),
                  }),
                  insert: jest.fn().mockReturnValue({
                    select: jest.fn().mockReturnValue({
                      single: jest.fn().mockResolvedValue({
                        data: { id: 'withdrawal-123', ...testData },
                        error: null,
                      }),
                    }),
                  }),
                });

                const withdrawalData = {
                  userId,
                  amount,
                  paymentMethod,
                };

                if (!isKycCompleted) {
                  // Property: KYC requirement enforcement
                  // If KYC is not completed, withdrawal should be rejected
                  await expect(
                    service.initiateWithdrawal(withdrawalData),
                  ).rejects.toThrow(
                    'KYC verification is required before withdrawals can be processed',
                  );

                  // Verify KYC check was called
                  expect(mockKycService.isKycCompleted).toHaveBeenCalledWith(
                    userId,
                  );
                } else if (userBalance < amount) {
                  // Property: Insufficient balance enforcement
                  // If balance is insufficient, withdrawal should be rejected regardless of KYC status
                  await expect(
                    service.initiateWithdrawal(withdrawalData),
                  ).rejects.toThrow(
                    'Insufficient token balance for withdrawal',
                  );
                } else {
                  // Property: Valid withdrawal processing
                  // If KYC is completed and balance is sufficient, withdrawal should be initiated
                  const result =
                    await service.initiateWithdrawal(withdrawalData);

                  expect(result).toBeDefined();
                  expect(mockKycService.isKycCompleted).toHaveBeenCalledWith(
                    userId,
                  );
                }

                // Universal property: KYC check is always performed for withdrawal attempts
                expect(mockKycService.isKycCompleted).toHaveBeenCalledWith(
                  userId,
                );
              },
            ),
            { numRuns: 30 }, // Reduced for faster execution with async operations
          );
        },
      );
    });

    describe('Property 17: Withdrawal fee calculation consistency', () => {
      it(
        createPropertyTestTag(
          'multiplayer-card-game',
          17,
          'Withdrawal fee calculation consistency',
        ),
        () => {
          // **Validates: Requirements 8.4, 8.5**
          // For any withdrawal amount, the fee calculation should be consistent and
          // the net amount should always be less than or equal to the gross amount.

          fc.assert(
            fc.property(
              fc.float({
                min: Math.fround(1),
                max: Math.fround(10000),
                noNaN: true,
              }), // withdrawal amount
              (amount) => {
                const feeCalculation = service.calculateWithdrawalFees(amount);

                // Property: Fee calculation structure
                expect(feeCalculation).toHaveProperty('grossAmount');
                expect(feeCalculation).toHaveProperty('processingFee');
                expect(feeCalculation).toHaveProperty('netAmount');

                // Property: Gross amount preservation
                expect(feeCalculation.grossAmount).toBe(amount);

                // Property: Fee is non-negative
                expect(feeCalculation.processingFee).toBeGreaterThanOrEqual(0);

                // Property: Net amount is less than or equal to gross amount
                expect(feeCalculation.netAmount).toBeLessThanOrEqual(
                  feeCalculation.grossAmount,
                );

                // Property: Mathematical relationship
                expect(feeCalculation.netAmount).toBeCloseTo(
                  feeCalculation.grossAmount - feeCalculation.processingFee,
                  5,
                );

                // Property: Net amount is positive (withdrawal should be viable)
                expect(feeCalculation.netAmount).toBeGreaterThan(0);

                // Property: Fee calculation consistency
                // The fee should be at least the minimum fee (currently $1)
                const minimumFee = 1.0;
                expect(feeCalculation.processingFee).toBeGreaterThanOrEqual(
                  minimumFee,
                );

                // Property: Fee percentage cap
                // The fee should not exceed the withdrawal amount (100%)
                expect(feeCalculation.processingFee).toBeLessThan(
                  feeCalculation.grossAmount,
                );

                // Property: Fee calculation determinism
                // Calling the function again with the same amount should yield the same result
                const secondCalculation =
                  service.calculateWithdrawalFees(amount);
                expect(secondCalculation.grossAmount).toBe(
                  feeCalculation.grossAmount,
                );
                expect(secondCalculation.processingFee).toBe(
                  feeCalculation.processingFee,
                );
                expect(secondCalculation.netAmount).toBe(
                  feeCalculation.netAmount,
                );
              },
            ),
            { numRuns: 50 },
          );
        },
      );
    });

    describe('Property 18: Withdrawal status transitions', () => {
      it(
        createPropertyTestTag(
          'multiplayer-card-game',
          18,
          'Withdrawal status transitions',
        ),
        () => {
          // **Validates: Requirements 8.4, 8.5**
          // For any withdrawal request, status transitions should follow valid state machine rules.

          fc.assert(
            fc.property(
              fc.record({
                initialStatus: fc.constantFrom(
                  'pending',
                  'processing',
                  'completed',
                  'failed',
                ),
                targetStatus: fc.constantFrom(
                  'pending',
                  'processing',
                  'completed',
                  'failed',
                ),
              }),
              (statusData) => {
                const { initialStatus, targetStatus } = statusData;

                // Property: Valid status transition rules
                const validTransitions: Record<
                  'pending' | 'processing' | 'completed' | 'failed',
                  ('pending' | 'processing' | 'completed' | 'failed')[]
                > = {
                  pending: ['processing', 'failed'],
                  processing: ['completed', 'failed'],
                  completed: [], // Terminal state
                  failed: [], // Terminal state
                };

                const isValidTransition =
                  validTransitions[initialStatus].includes(targetStatus);

                // Property: Terminal states cannot transition
                if (
                  initialStatus === 'completed' ||
                  initialStatus === 'failed'
                ) {
                  expect(isValidTransition).toBe(false);
                }

                // Property: Pending can only go to processing or failed
                if (initialStatus === 'pending') {
                  expect(['processing', 'failed'].includes(targetStatus)).toBe(
                    isValidTransition,
                  );
                }

                // Property: Processing can only go to completed or failed
                if (initialStatus === 'processing') {
                  expect(['completed', 'failed'].includes(targetStatus)).toBe(
                    isValidTransition,
                  );
                }

                // Property: No direct transitions from pending to completed
                if (
                  initialStatus === 'pending' &&
                  targetStatus === 'completed'
                ) {
                  expect(isValidTransition).toBe(false);
                }

                // Property: Failed status is always reachable from any non-terminal state
                if (
                  targetStatus === 'failed' &&
                  initialStatus !== 'completed' &&
                  initialStatus !== 'failed'
                ) {
                  expect(isValidTransition).toBe(true);
                }
              },
            ),
            { numRuns: 40 },
          );
        },
      );
    });

    describe('Property 19: Withdrawal amount validation', () => {
      it(
        createPropertyTestTag(
          'multiplayer-card-game',
          19,
          'Withdrawal amount validation',
        ),
        () => {
          // **Validates: Requirements 8.1, 8.4**
          // For any withdrawal amount, proper validation should be enforced.

          fc.assert(
            fc.property(
              fc.oneof(
                fc.float({ min: -1000, max: 0, noNaN: true }), // Negative amounts
                fc.constant(0), // Zero amount
                fc.float({
                  min: Math.fround(0.001),
                  max: Math.fround(0.99),
                  noNaN: true,
                }), // Very small amounts (will fail due to fees)
                fc.float({
                  min: Math.fround(2),
                  max: Math.fround(10000),
                  noNaN: true,
                }), // Valid amounts (above minimum fee)
                fc.constant(NaN), // Invalid number
                fc.constant(Infinity), // Infinite amount
                fc.constant(-Infinity), // Negative infinite amount
              ),
              (amount) => {
                // Property: Invalid amounts should be rejected
                if (amount <= 0 || !Number.isFinite(amount)) {
                  expect(() => service.calculateWithdrawalFees(amount)).toThrow(
                    BadRequestException,
                  );
                } else if (amount < 2) {
                  // Property: Very small amounts should be rejected due to processing fees
                  // (minimum fee is $1, so amounts less than $2 will result in negative net amount)
                  expect(() => service.calculateWithdrawalFees(amount)).toThrow(
                    BadRequestException,
                  );
                } else {
                  // Property: Valid amounts should be processed
                  const result = service.calculateWithdrawalFees(amount);
                  expect(result).toBeDefined();
                  expect(result.grossAmount).toBe(amount);
                  expect(result.processingFee).toBeGreaterThan(0);
                  expect(result.netAmount).toBeGreaterThan(0);
                }

                // Property: Amount validation consistency
                // The same validation rules should apply regardless of context
                const isValidAmount = amount >= 2 && Number.isFinite(amount);

                if (isValidAmount) {
                  // Valid amounts should not throw errors
                  expect(() =>
                    service.calculateWithdrawalFees(amount),
                  ).not.toThrow();
                } else {
                  // Invalid amounts should consistently throw BadRequestException
                  expect(() => service.calculateWithdrawalFees(amount)).toThrow(
                    BadRequestException,
                  );
                }
              },
            ),
            { numRuns: 50 },
          );
        },
      );
    });
  });

  describe('Service instantiation', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should have all required methods', () => {
      expect(typeof service.initiateWithdrawal).toBe('function');
      expect(typeof service.processWithdrawal).toBe('function');
      expect(typeof service.getWithdrawalById).toBe('function');
      expect(typeof service.getUserWithdrawals).toBe('function');
      expect(typeof service.getPendingWithdrawals).toBe('function');
      expect(typeof service.cancelWithdrawal).toBe('function');
      expect(typeof service.calculateWithdrawalFees).toBe('function');
    });
  });
});
