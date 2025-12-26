import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { TokensService } from './tokens.service';
import { SupabaseService } from '../../database/supabase.service';
import { PaymentMethod } from '../../types';
import { GAME_CONSTANTS } from '../../types';

describe('TokensService', () => {
  let service: TokensService;
  let mockSupabaseService: jest.Mocked<SupabaseService>;
  let mockClient: any;

  beforeEach(async () => {
    // Create mock Supabase client
    mockClient = {
      from: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn(),
      raw: jest.fn((sql) => ({ toSQL: () => sql })),
    };

    mockSupabaseService = {
      getClient: jest.fn().mockReturnValue(mockClient),
      getAdminClient: jest.fn().mockReturnValue(mockClient),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokensService,
        {
          provide: SupabaseService,
          useValue: mockSupabaseService,
        },
      ],
    }).compile();

    service = module.get<TokensService>(TokensService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('purchaseTokens', () => {
    const userId = 'user-123';
    const amount = 100;
    const paymentMethod: PaymentMethod = {
      type: 'card',
      details: { last4: '1234' },
    };

    it('should successfully purchase tokens', async () => {
      const mockTransaction = {
        id: 'txn-123',
        user_id: userId,
        type: 'purchase',
        amount: amount,
        status: 'completed',
        payment_reference: 'purchase_123_user-123',
        created_at: new Date().toISOString(),
      };

      // Mock transaction creation
      mockClient.single.mockResolvedValueOnce({
        data: { ...mockTransaction, status: 'pending' },
        error: null,
      });

      // Mock balance update
      mockClient.eq.mockResolvedValueOnce({ error: null });

      // Mock transaction completion
      mockClient.single.mockResolvedValueOnce({
        data: mockTransaction,
        error: null,
      });

      const result = await service.purchaseTokens(userId, amount, paymentMethod);

      expect(result.id).toBe('txn-123');
      expect(result.userId).toBe(userId);
      expect(result.type).toBe('purchase');
      expect(result.amount).toBe(amount);
      expect(result.status).toBe('completed');
    });

    it('should throw BadRequestException for negative amount', async () => {
      await expect(service.purchaseTokens(userId, -10, paymentMethod))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for zero amount', async () => {
      await expect(service.purchaseTokens(userId, 0, paymentMethod))
        .rejects.toThrow(BadRequestException);
    });

    it('should handle transaction creation failure', async () => {
      mockClient.single.mockResolvedValueOnce({
        data: null,
        error: { message: 'Database error' },
      });

      await expect(service.purchaseTokens(userId, amount, paymentMethod))
        .rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('deductStake', () => {
    const userId = 'user-123';
    const amount = 50;

    it('should successfully deduct stake when balance is sufficient', async () => {
      const mockTransaction = {
        id: 'txn-456',
        user_id: userId,
        type: 'stake',
        amount: -amount,
        status: 'completed',
        payment_reference: 'stake_123_user-123',
        created_at: new Date().toISOString(),
      };

      // Mock balance check
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 100 },
        error: null,
      });

      // Mock transaction creation
      mockClient.single.mockResolvedValueOnce({
        data: { ...mockTransaction, status: 'pending' },
        error: null,
      });

      // Mock balance update
      mockClient.eq.mockResolvedValueOnce({ error: null });

      // Mock transaction completion
      mockClient.single.mockResolvedValueOnce({
        data: mockTransaction,
        error: null,
      });

      const result = await service.deductStake(userId, amount);

      expect(result.type).toBe('stake');
      expect(result.amount).toBe(-amount);
      expect(result.status).toBe('completed');
    });

    it('should throw BadRequestException for insufficient balance', async () => {
      // Mock balance check with insufficient funds
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 25 },
        error: null,
      });

      await expect(service.deductStake(userId, amount))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for negative amount', async () => {
      await expect(service.deductStake(userId, -10))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('awardWinnings', () => {
    const userId = 'user-123';
    const totalStake = 200;
    const commissionRate = 0.05;

    it('should successfully award winnings with default commission', async () => {
      const expectedWinnings = totalStake * (1 - GAME_CONSTANTS.DEFAULT_COMMISSION_RATE);
      const mockTransaction = {
        id: 'txn-789',
        user_id: userId,
        type: 'winnings',
        amount: expectedWinnings,
        status: 'completed',
        payment_reference: 'winnings_123_user-123',
        created_at: new Date().toISOString(),
      };

      // Mock transaction creation
      mockClient.single.mockResolvedValueOnce({
        data: { ...mockTransaction, status: 'pending' },
        error: null,
      });

      // Mock balance update
      mockClient.eq.mockResolvedValueOnce({ error: null });

      // Mock transaction completion
      mockClient.single.mockResolvedValueOnce({
        data: mockTransaction,
        error: null,
      });

      const result = await service.awardWinnings(userId, totalStake);

      expect(result.type).toBe('winnings');
      expect(result.amount).toBe(expectedWinnings);
      expect(result.status).toBe('completed');
    });

    it('should successfully award winnings with custom commission rate', async () => {
      const customRate = 0.1;
      const expectedWinnings = totalStake * (1 - customRate);
      const mockTransaction = {
        id: 'txn-789',
        user_id: userId,
        type: 'winnings',
        amount: expectedWinnings,
        status: 'completed',
        payment_reference: 'winnings_123_user-123',
        created_at: new Date().toISOString(),
      };

      // Mock transaction creation
      mockClient.single.mockResolvedValueOnce({
        data: { ...mockTransaction, status: 'pending' },
        error: null,
      });

      // Mock balance update
      mockClient.eq.mockResolvedValueOnce({ error: null });

      // Mock transaction completion
      mockClient.single.mockResolvedValueOnce({
        data: mockTransaction,
        error: null,
      });

      const result = await service.awardWinnings(userId, totalStake, customRate);

      expect(result.amount).toBe(expectedWinnings);
    });

    it('should throw BadRequestException for negative total stake', async () => {
      await expect(service.awardWinnings(userId, -100))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid commission rate', async () => {
      await expect(service.awardWinnings(userId, totalStake, -0.1))
        .rejects.toThrow(BadRequestException);

      await expect(service.awardWinnings(userId, totalStake, 1.5))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('initiateWithdrawal', () => {
    const userId = 'user-123';
    const amount = 75;
    const paymentMethod: PaymentMethod = {
      type: 'bank_transfer',
      details: { accountNumber: '****1234' },
    };

    it('should successfully initiate withdrawal for approved KYC user', async () => {
      const mockWithdrawal = {
        id: 'withdrawal-123',
        user_id: userId,
        amount: amount,
        status: 'pending',
        payment_method: paymentMethod,
        created_at: new Date().toISOString(),
      };

      // Mock user data check
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 100, kyc_status: 'approved' },
        error: null,
      });

      // Mock withdrawal creation
      mockClient.single.mockResolvedValueOnce({
        data: mockWithdrawal,
        error: null,
      });

      // Mock transaction record creation
      mockClient.insert.mockResolvedValueOnce({ error: null });

      const result = await service.initiateWithdrawal(userId, amount, paymentMethod);

      expect(result.id).toBe('withdrawal-123');
      expect(result.amount).toBe(amount);
      expect(result.status).toBe('pending');
    });

    it('should throw BadRequestException for non-approved KYC status', async () => {
      // Mock user data check with pending KYC
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 100, kyc_status: 'pending' },
        error: null,
      });

      await expect(service.initiateWithdrawal(userId, amount, paymentMethod))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for insufficient balance', async () => {
      // Mock user data check with insufficient balance
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 50, kyc_status: 'approved' },
        error: null,
      });

      await expect(service.initiateWithdrawal(userId, amount, paymentMethod))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('getBalance', () => {
    const userId = 'user-123';

    it('should return user balance', async () => {
      const expectedBalance = 150;
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: expectedBalance },
        error: null,
      });

      const balance = await service.getBalance(userId);

      expect(balance).toBe(expectedBalance);
    });

    it('should throw InternalServerErrorException on database error', async () => {
      mockClient.single.mockResolvedValueOnce({
        data: null,
        error: { message: 'User not found' },
      });

      await expect(service.getBalance(userId))
        .rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('calculateCommission', () => {
    it('should calculate commission with default rate', () => {
      const stakeAmount = 100;
      const expectedCommission = stakeAmount * GAME_CONSTANTS.DEFAULT_COMMISSION_RATE;

      const commission = service.calculateCommission(stakeAmount);

      expect(commission).toBe(expectedCommission);
    });

    it('should calculate commission with custom rate', () => {
      const stakeAmount = 100;
      const customRate = 0.1;
      const expectedCommission = stakeAmount * customRate;

      const commission = service.calculateCommission(stakeAmount, customRate);

      expect(commission).toBe(expectedCommission);
    });

    it('should throw BadRequestException for negative stake amount', () => {
      expect(() => service.calculateCommission(-100))
        .toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid commission rate', () => {
      expect(() => service.calculateCommission(100, -0.1))
        .toThrow(BadRequestException);

      expect(() => service.calculateCommission(100, 1.5))
        .toThrow(BadRequestException);
    });
  });

  describe('validateSufficientBalance', () => {
    const userId = 'user-123';

    it('should return true for sufficient balance', async () => {
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 100 },
        error: null,
      });

      const result = await service.validateSufficientBalance(userId, 50);

      expect(result).toBe(true);
    });

    it('should return false for insufficient balance', async () => {
      mockClient.single.mockResolvedValueOnce({
        data: { token_balance: 25 },
        error: null,
      });

      const result = await service.validateSufficientBalance(userId, 50);

      expect(result).toBe(false);
    });

    it('should return false on database error', async () => {
      mockClient.single.mockResolvedValueOnce({
        data: null,
        error: { message: 'Database error' },
      });

      const result = await service.validateSufficientBalance(userId, 50);

      expect(result).toBe(false);
    });
  });
});