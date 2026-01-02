import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import * as fc from 'fast-check';
import { MatchmakingService } from './matchmaking.service';
import { SupabaseService } from '../../database/supabase.service';
import { TokensService } from '../tokens/tokens.service';
import { GAME_CONSTANTS } from '../../types';
import { createPropertyTestTag } from '../../test-setup';

describe('MatchmakingService Property Tests', () => {
  let service: MatchmakingService;
  let tokensService: TokensService;

  // Mock data generators
  const userIdArb = fc.uuid();
  const stakeAmountArb = fc.integer({
    min: GAME_CONSTANTS.MIN_STAKE_AMOUNT,
    max: GAME_CONSTANTS.MAX_STAKE_AMOUNT,
  });
  const matchIdArb = fc.uuid();
  const usernameArb = fc
    .string({ minLength: 3, maxLength: 20 })
    .filter((s) => s.trim().length >= 3);
  const tokenBalanceArb = fc.integer({ min: 0, max: 10000 });

  // Generator for two different user IDs
  const differentUserIdsArb = fc
    .tuple(fc.uuid(), fc.uuid())
    .filter(([id1, id2]) => id1 !== id2);

  // Mock Supabase client
  const mockSupabaseClient = {
    from: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn(),
    or: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn(),
    in: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchmakingService,
        {
          provide: SupabaseService,
          useValue: {
            getClient: jest.fn(() => mockSupabaseClient),
          },
        },
        {
          provide: TokensService,
          useValue: {
            validateSufficientBalance: jest.fn(),
            deductStake: jest.fn(),
            calculateCommission: jest.fn(),
            awardWinnings: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<MatchmakingService>(MatchmakingService);
    supabaseService = module.get<SupabaseService>(SupabaseService);
    tokensService = module.get<TokensService>(TokensService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    // Reset all mock implementations
    mockSupabaseClient.single.mockReset();
    mockSupabaseClient.limit.mockReset();
    mockSupabaseClient.in.mockReset();
  });

  describe(
    createPropertyTestTag(
      'multiplayer-card-game',
      5,
      'Stake deduction during match operations',
    ),
    () => {
      it('should deduct stake from player balance for any valid match creation', async () => {
        await fc.assert(
          fc.asyncProperty(
            userIdArb,
            stakeAmountArb,
            usernameArb,
            tokenBalanceArb,
            async (userId, stakeAmount, username, initialBalance) => {
              // Reset mocks for each iteration
              jest.clearAllMocks();
              mockSupabaseClient.single.mockReset();

              // Arrange
              const sufficientBalance = initialBalance >= stakeAmount;
              jest
                .spyOn(tokensService, 'validateSufficientBalance')
                .mockResolvedValue(sufficientBalance);
              jest.spyOn(tokensService, 'deductStake').mockResolvedValue({
                id: 'tx-id',
                userId,
                type: 'stake',
                amount: -stakeAmount,
                status: 'completed',
                createdAt: new Date(),
              });
              jest
                .spyOn(tokensService, 'calculateCommission')
                .mockReturnValue(stakeAmount * 0.05);

              if (sufficientBalance) {
                mockSupabaseClient.single.mockResolvedValue({
                  data: {
                    id: 'match-id',
                    creator_id: userId,
                    stake_amount: stakeAmount,
                    commission_amount: stakeAmount * 0.05,
                    status: 'waiting',
                    game_state: {},
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                });

                // Act
                await service.createMatch(userId, stakeAmount);

                // Assert - Stake should be deducted for any valid match creation
                const mockTokensService =
                  tokensService as jest.Mocked<TokensService>;
                expect(mockTokensService.deductStake).toHaveBeenCalledWith(
                  userId,
                  stakeAmount,
                );
              } else {
                // Act & Assert - Should throw error for insufficient balance
                await expect(
                  service.createMatch(userId, stakeAmount),
                ).rejects.toThrow(BadRequestException);
                const mockTokensService =
                  tokensService as jest.Mocked<TokensService>;
                expect(mockTokensService.deductStake).not.toHaveBeenCalled();
              }
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should deduct stake from joining player balance for any valid match join', async () => {
        await fc.assert(
          fc.asyncProperty(
            matchIdArb,
            differentUserIdsArb,
            stakeAmountArb,
            tokenBalanceArb,
            async (
              matchId,
              [creatorId, joinerId],
              stakeAmount,
              joinerBalance,
            ) => {
              // Reset mocks for each iteration
              jest.clearAllMocks();
              mockSupabaseClient.single.mockReset();

              // Arrange
              const sufficientBalance = joinerBalance >= stakeAmount;
              jest
                .spyOn(tokensService, 'validateSufficientBalance')
                .mockResolvedValue(sufficientBalance);
              jest.spyOn(tokensService, 'deductStake').mockResolvedValue({
                id: 'tx-id',
                userId: joinerId,
                type: 'stake',
                amount: -stakeAmount,
                status: 'completed',
                createdAt: new Date(),
              });

              if (sufficientBalance) {
                // Mock existing match
                mockSupabaseClient.single.mockResolvedValueOnce({
                  data: {
                    id: matchId,
                    creator_id: creatorId,
                    opponent_id: null,
                    stake_amount: stakeAmount,
                    status: 'waiting',
                  },
                  error: null,
                });

                // Mock user fetching (this doesn't use .single())
                mockSupabaseClient.in.mockResolvedValueOnce({
                  data: [
                    { id: creatorId, username: 'creator' },
                    { id: joinerId, username: 'joiner' },
                  ],
                  error: null,
                });

                // Mock final match update
                mockSupabaseClient.single.mockResolvedValueOnce({
                  data: {
                    id: matchId,
                    creator_id: creatorId,
                    opponent_id: joinerId,
                    stake_amount: stakeAmount,
                    status: 'active',
                    game_state: {},
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                });

                // Act
                await service.joinMatch(matchId, joinerId);

                // Assert - Stake should be deducted for any valid match join
                const mockTokensService =
                  tokensService as jest.Mocked<TokensService>;
                expect(mockTokensService.deductStake).toHaveBeenCalledWith(
                  joinerId,
                  stakeAmount,
                );
              } else {
                // Mock existing match for insufficient balance case
                mockSupabaseClient.single.mockResolvedValueOnce({
                  data: {
                    id: matchId,
                    creator_id: creatorId,
                    opponent_id: null,
                    stake_amount: stakeAmount,
                    status: 'waiting',
                  },
                  error: null,
                });

                // Act & Assert - Should throw error for insufficient balance
                await expect(
                  service.joinMatch(matchId, joinerId),
                ).rejects.toThrow(BadRequestException);
                const mockTokensService =
                  tokensService as jest.Mocked<TokensService>;
                expect(mockTokensService.deductStake).not.toHaveBeenCalled();
              }
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );

  describe(
    createPropertyTestTag(
      'multiplayer-card-game',
      6,
      'Automatic game initiation',
    ),
    () => {
      it('should automatically start game when two players join any match', async () => {
        await fc.assert(
          fc.asyncProperty(
            matchIdArb,
            differentUserIdsArb,
            stakeAmountArb,
            usernameArb,
            usernameArb,
            async (
              matchId,
              [creatorId, joinerId],
              stakeAmount,
              creatorUsername,
              joinerUsername,
            ) => {
              // Ensure different usernames
              fc.pre(creatorUsername !== joinerUsername);

              // Reset mocks for each iteration
              jest.clearAllMocks();
              mockSupabaseClient.single.mockReset();

              // Arrange
              jest
                .spyOn(tokensService, 'validateSufficientBalance')
                .mockResolvedValue(true);
              jest.spyOn(tokensService, 'deductStake').mockResolvedValue({
                id: 'tx-id',
                userId: joinerId,
                type: 'stake',
                amount: -stakeAmount,
                status: 'completed',
                createdAt: new Date(),
              });

              // Mock existing match
              mockSupabaseClient.single.mockResolvedValueOnce({
                data: {
                  id: matchId,
                  creator_id: creatorId,
                  opponent_id: null,
                  stake_amount: stakeAmount,
                  status: 'waiting',
                },
                error: null,
              });

              // Mock user fetching (this doesn't use .single())
              mockSupabaseClient.in.mockResolvedValueOnce({
                data: [
                  { id: creatorId, username: creatorUsername },
                  { id: joinerId, username: joinerUsername },
                ],
                error: null,
              });

              // Mock final match update
              mockSupabaseClient.single.mockResolvedValueOnce({
                data: {
                  id: matchId,
                  creator_id: creatorId,
                  opponent_id: joinerId,
                  stake_amount: stakeAmount,
                  status: 'active',
                  game_state: {
                    matchId: matchId,
                    players: [
                      {
                        id: creatorId,
                        username: creatorUsername,
                        cards: [1, 2, 3, 4, 5],
                        score: 0,
                        connected: true,
                      },
                      {
                        id: joinerId,
                        username: joinerUsername,
                        cards: [1, 2, 3, 4, 5],
                        score: 0,
                        connected: true,
                      },
                    ],
                    currentRound: 1,
                    gamePhase: 'card_selection',
                    rounds: Array.from({ length: 5 }, (_, i) => ({
                      roundNumber: i + 1,
                      player1Card: undefined,
                      player2Card: undefined,
                      winnerId: undefined,
                      completed: false,
                    })),
                  },
                  created_at: new Date().toISOString(),
                },
                error: null,
              });

              // Act
              const result = await service.joinMatch(matchId, joinerId);

              // Assert - Game should be automatically started with proper initialization
              expect(result.status).toBe('active');
              expect(result.opponentId).toBe(joinerId);
              expect(result.gameState.players).toHaveLength(2);
              expect(result.gameState.gamePhase).toBe('card_selection');
              expect(result.gameState.currentRound).toBe(1);

              // Each player should have exactly 5 cards numbered 1-5
              result.gameState.players.forEach((player) => {
                expect(player.cards).toEqual([1, 2, 3, 4, 5]);
                expect(player.score).toBe(0);
                expect(player.connected).toBe(true);
              });

              // Should have 5 initialized rounds
              expect(result.gameState.rounds).toHaveLength(5);
              result.gameState.rounds.forEach((round, index) => {
                expect(round.roundNumber).toBe(index + 1);
                expect(round.completed).toBe(false);
              });
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should transition match status from waiting to active for any two-player match', async () => {
        await fc.assert(
          fc.asyncProperty(
            matchIdArb,
            differentUserIdsArb,
            stakeAmountArb,
            async (matchId, [creatorId, joinerId], stakeAmount) => {
              // Reset mocks for each iteration
              jest.clearAllMocks();
              mockSupabaseClient.single.mockReset();

              // Arrange
              jest
                .spyOn(tokensService, 'validateSufficientBalance')
                .mockResolvedValue(true);
              jest.spyOn(tokensService, 'deductStake').mockResolvedValue({
                id: 'tx-id',
                userId: joinerId,
                type: 'stake',
                amount: -stakeAmount,
                status: 'completed',
                createdAt: new Date(),
              });

              // Mock existing waiting match
              mockSupabaseClient.single.mockResolvedValueOnce({
                data: {
                  id: matchId,
                  creator_id: creatorId,
                  opponent_id: null,
                  stake_amount: stakeAmount,
                  status: 'waiting',
                },
                error: null,
              });

              // Mock user fetching (this doesn't use .single())
              mockSupabaseClient.in.mockResolvedValueOnce({
                data: [
                  { id: creatorId, username: 'creator' },
                  { id: joinerId, username: 'joiner' },
                ],
                error: null,
              });

              // Mock final match update
              mockSupabaseClient.single.mockResolvedValueOnce({
                data: {
                  id: matchId,
                  creator_id: creatorId,
                  opponent_id: joinerId,
                  stake_amount: stakeAmount,
                  status: 'active',
                  game_state: {},
                  created_at: new Date().toISOString(),
                },
                error: null,
              });

              // Act
              const result = await service.joinMatch(matchId, joinerId);

              // Assert - Status should transition from waiting to active
              expect(result.status).toBe('active');
              expect(result.opponentId).toBe(joinerId);
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );
});
