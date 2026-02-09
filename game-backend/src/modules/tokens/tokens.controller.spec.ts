import { Test, TestingModule } from '@nestjs/testing';
import { TokensController } from './tokens.controller';
import { TokensService } from './tokens.service';
import { JwtPayload } from '../../types';

describe('TokensController', () => {
  let controller: TokensController;
  let tokensService: TokensService;

  const mockTokensService = {
    purchaseTokens: jest.fn(),
    getBalance: jest.fn(),
    getTransactionHistory: jest.fn(),
  };

  const mockUser: JwtPayload = {
    sub: 'user-123',
    username: 'testuser',
    phoneNumber: '+1234567890',
    kycStatus: 'approved',
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TokensController],
      providers: [
        {
          provide: TokensService,
          useValue: mockTokensService,
        },
      ],
    }).compile();

    controller = module.get<TokensController>(TokensController);
    tokensService = module.get<TokensService>(TokensService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('purchaseTokens', () => {
    it('should purchase tokens successfully', async () => {
      const purchaseDto = {
        amount: 100,
        paymentMethod: {
          type: 'card' as const,
          details: { simulated: true },
        },
      };

      const mockTransaction = {
        id: 'tx-123',
        userId: mockUser.sub,
        type: 'purchase' as const,
        amount: 100,
        status: 'completed' as const,
        createdAt: new Date(),
      };

      mockTokensService.purchaseTokens.mockResolvedValue(mockTransaction);
      mockTokensService.getBalance.mockResolvedValue(200);

      const result = await controller.purchaseTokens(mockUser, purchaseDto);

      expect(result.success).toBe(true);
      expect(result.transaction.id).toBe('tx-123');
      expect(result.transaction.amount).toBe(100);
      expect(result.newBalance).toBe(200);
      expect(tokensService.purchaseTokens).toHaveBeenCalledWith(
        mockUser.sub,
        100,
        purchaseDto.paymentMethod,
      );
    });
  });

  describe('getBalance', () => {
    it('should return user balance', async () => {
      mockTokensService.getBalance.mockResolvedValue(150);

      const result = await controller.getBalance(mockUser);

      expect(result.balance).toBe(150);
      expect(tokensService.getBalance).toHaveBeenCalledWith(mockUser.sub);
    });
  });

  describe('getTransactions', () => {
    it('should return transaction history', async () => {
      const mockTransactions = [
        {
          id: 'tx-1',
          userId: mockUser.sub,
          type: 'purchase',
          amount: 100,
          status: 'completed',
          createdAt: new Date(),
        },
      ];

      mockTokensService.getTransactionHistory.mockResolvedValue(
        mockTransactions,
      );

      const result = await controller.getTransactions(mockUser);

      expect(result.transactions).toEqual(mockTransactions);
      expect(tokensService.getTransactionHistory).toHaveBeenCalledWith(
        mockUser.sub,
      );
    });
  });
});
