import { Test, TestingModule } from '@nestjs/testing';
import { ConnectionRecoveryService } from './connection-recovery.service';
import { GameService } from '../game/game.service';
import { SupabaseService } from '../../database/supabase.service';
import * as fc from 'fast-check';
import { Match, GameState, Player, GAME_CONSTANTS } from '../../types';

describe('ConnectionRecoveryService Property Tests', () => {
  let service: ConnectionRecoveryService;
  let gameService: GameService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConnectionRecoveryService,
        {
          provide: GameService,
          useValue: {
            getMatch: jest.fn(),
            updatePlayerConnection: jest.fn(),
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: jest.fn(),
            },
          },
        },
      ],
    }).compile();

    service = module.get<ConnectionRecoveryService>(ConnectionRecoveryService);
    gameService = module.get<GameService>(GameService);

    // Mock the gateway reference
    service.setGameGateway({
      isUserConnected: jest.fn().mockReturnValue(false),
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Property 23: Reconnection attempt behavior', () => {
    /**
     * Feature: multiplayer-card-game, Property 23: Reconnection attempt behavior
     * **Validates: Requirements 9.3**
     *
     * For any connection loss, the system should attempt automatic reconnection.
     */
    it('should initiate reconnection attempts for any connection failure', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter(
                (s) => s.trim().length > 0 && /^[a-zA-Z0-9_-]+$/.test(s.trim()),
              ),
            matchId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter(
                (s) => s.trim().length > 0 && /^[a-zA-Z0-9_-]+$/.test(s.trim()),
              ),
          }),
          async ({ userId, matchId }) => {
            // Arrange
            const mockMatch: Match = {
              id: matchId,
              creatorId: 'creator-id',
              opponentId: userId,
              stakeAmount: 10,
              commissionAmount: 0.5,
              status: 'active',
              gameState: {
                matchId,
                players: [
                  {
                    id: 'creator-id',
                    username: 'creator',
                    cards: [1, 2, 3, 4, 5],
                    score: 0,
                    connected: true,
                  },
                  {
                    id: userId,
                    username: 'player',
                    cards: [1, 2, 3, 4, 5],
                    score: 0,
                    connected: false,
                  },
                ],
                currentRound: 1,
                gamePhase: 'card_selection',
                rounds: [],
                disconnectionTimer: {
                  playerId: userId,
                  expiresAt: new Date(
                    Date.now() + GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
                  ),
                },
              },
              createdAt: new Date(),
            };

            jest.spyOn(gameService, 'getMatch').mockResolvedValue(mockMatch);

            // Initialize connection health for the user (required for reconnection attempts)
            service.initializeConnectionHealth(userId);

            // Simulate multiple connection failures to trigger unhealthy state
            await service.handleConnectionFailure(userId, matchId);
            await service.handleConnectionFailure(userId, matchId);
            await service.handleConnectionFailure(userId, matchId); // This should trigger reconnection

            // Act - final connection failure that should initiate reconnection
            await service.handleConnectionFailure(userId, matchId);

            // Assert - reconnection attempt should be tracked
            const attempt = service.getReconnectionAttempt(userId);
            expect(attempt).toBeDefined();
            expect(attempt?.userId).toBe(userId);
            expect(attempt?.matchId).toBe(matchId);
            expect(attempt?.attemptCount).toBeGreaterThan(0);
          },
        ),
        { numRuns: 20 },
      );
    });

    it('should respect maximum reconnection attempts', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            matchId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            initialAttempts: fc.integer({ min: 0, max: 10 }),
          }),
          async ({ userId, matchId, initialAttempts }) => {
            // Arrange
            const mockMatch: Match = {
              id: matchId,
              creatorId: 'creator-id',
              opponentId: userId,
              stakeAmount: 10,
              commissionAmount: 0.5,
              status: 'active',
              gameState: {
                matchId,
                players: [
                  {
                    id: 'creator-id',
                    username: 'creator',
                    cards: [1, 2, 3, 4, 5],
                    score: 0,
                    connected: true,
                  },
                  {
                    id: userId,
                    username: 'player',
                    cards: [1, 2, 3, 4, 5],
                    score: 0,
                    connected: false,
                  },
                ],
                currentRound: 1,
                gamePhase: 'card_selection',
                rounds: [],
                disconnectionTimer: {
                  playerId: userId,
                  expiresAt: new Date(
                    Date.now() + GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
                  ),
                },
              },
              createdAt: new Date(),
            };

            jest.spyOn(gameService, 'getMatch').mockResolvedValue(mockMatch);

            // Simulate multiple connection failures
            for (let i = 0; i < Math.min(initialAttempts + 1, 6); i++) {
              await service.handleConnectionFailure(userId, matchId);
            }

            // Assert - attempt count should not exceed maximum
            const attempt = service.getReconnectionAttempt(userId);
            if (attempt) {
              expect(attempt.attemptCount).toBeLessThanOrEqual(5); // MAX_RECONNECTION_ATTEMPTS
            }
          },
        ),
        { numRuns: 20 },
      );
    });
  });

  describe('Property 17: Game state round-trip consistency', () => {
    /**
     * Feature: multiplayer-card-game, Property 17: Game state round-trip consistency
     * **Validates: Requirements 9.4**
     *
     * For any game state, serializing then deserializing the state should produce an equivalent game state.
     */
    it('should maintain game state integrity during reconnection preparation', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            matchId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            gameState: fc.record({
              matchId: fc
                .string({ minLength: 1, maxLength: 50 })
                .filter((s) => s.trim().length > 0),
              players: fc.array(
                fc.record({
                  id: fc
                    .string({ minLength: 1, maxLength: 50 })
                    .filter((s) => s.trim().length > 0),
                  username: fc
                    .string({ minLength: 1, maxLength: 20 })
                    .filter((s) => s.trim().length > 0),
                  cards: fc.array(fc.integer({ min: 1, max: 5 }), {
                    minLength: 0,
                    maxLength: 5,
                  }),
                  score: fc.integer({ min: 0, max: 5 }),
                  connected: fc.boolean(),
                  selectedCard: fc.option(fc.integer({ min: 1, max: 5 }), {
                    nil: undefined,
                  }),
                }),
                { minLength: 2, maxLength: 2 },
              ),
              currentRound: fc.integer({ min: 1, max: 5 }),
              gamePhase: fc.constantFrom(
                'waiting_for_players',
                'dealing_cards',
                'card_selection',
                'revealing_cards',
                'round_complete',
                'match_complete',
              ),
              rounds: fc.array(
                fc.record({
                  roundNumber: fc.integer({ min: 1, max: 5 }),
                  player1Card: fc.option(fc.integer({ min: 1, max: 5 }), {
                    nil: undefined,
                  }),
                  player2Card: fc.option(fc.integer({ min: 1, max: 5 }), {
                    nil: undefined,
                  }),
                  winnerId: fc.option(
                    fc.string().filter((s) => s.trim().length > 0),
                    { nil: undefined },
                  ),
                  completed: fc.boolean(),
                }),
                { maxLength: 5 },
              ),
            }) as fc.Arbitrary<GameState>,
          }),
          async ({ matchId, userId, gameState }) => {
            // Arrange
            const mockMatch: Match = {
              id: matchId,
              creatorId: 'creator-id',
              opponentId: userId,
              stakeAmount: 10,
              commissionAmount: 0.5,
              status: 'active',
              gameState,
              createdAt: new Date(),
            };

            jest.spyOn(gameService, 'getMatch').mockResolvedValue(mockMatch);

            // Act
            const preparedGameState =
              await service.prepareGameStateForReconnection(userId, matchId);

            // Assert - game state structure should be preserved
            expect(preparedGameState.matchId).toBeDefined();
            expect(Array.isArray(preparedGameState.players)).toBe(true);
            expect(Array.isArray(preparedGameState.rounds)).toBe(true);
            expect(typeof preparedGameState.currentRound).toBe('number');
            expect(typeof preparedGameState.gamePhase).toBe('string');

            // Assert - all players should have required properties
            preparedGameState.players.forEach((player) => {
              expect(typeof player.id).toBe('string');
              expect(Array.isArray(player.cards)).toBe(true);
              expect(typeof player.score).toBe('number');
              expect(typeof player.connected).toBe('boolean');
            });

            // Assert - all rounds should have required properties
            preparedGameState.rounds.forEach((round) => {
              expect(typeof round.roundNumber).toBe('number');
              expect(typeof round.completed).toBe('boolean');
            });
          },
        ),
        { numRuns: 20 },
      );
    });

    it('should preserve game state data types during preparation', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            matchId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            currentRound: fc.integer({ min: 1, max: 5 }),
            playerScore: fc.integer({ min: 0, max: 5 }),
            playerCards: fc.array(fc.integer({ min: 1, max: 5 }), {
              minLength: 0,
              maxLength: 5,
            }),
          }),
          async ({
            matchId,
            userId,
            currentRound,
            playerScore,
            playerCards,
          }) => {
            // Arrange
            const gameState: GameState = {
              matchId,
              players: [
                {
                  id: userId,
                  username: 'test-player',
                  cards: playerCards,
                  score: playerScore,
                  connected: false,
                },
                {
                  id: 'other-player',
                  username: 'other',
                  cards: [1, 2, 3],
                  score: 2,
                  connected: true,
                },
              ],
              currentRound,
              gamePhase: 'card_selection',
              rounds: [],
            };

            const mockMatch: Match = {
              id: matchId,
              creatorId: 'creator-id',
              opponentId: userId,
              stakeAmount: 10,
              commissionAmount: 0.5,
              status: 'active',
              gameState,
              createdAt: new Date(),
            };

            jest.spyOn(gameService, 'getMatch').mockResolvedValue(mockMatch);

            // Act
            const preparedGameState =
              await service.prepareGameStateForReconnection(userId, matchId);

            // Assert - data types should be preserved
            expect(preparedGameState.currentRound).toBe(currentRound);

            const targetPlayer = preparedGameState.players.find(
              (p) => p.id === userId,
            );
            expect(targetPlayer).toBeDefined();
            expect(targetPlayer!.score).toBe(playerScore);
            expect(targetPlayer!.cards).toEqual(playerCards);
          },
        ),
        { numRuns: 20 },
      );
    });
  });

  describe('Connection Health Management Properties', () => {
    it('should maintain consistent connection health state', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
          }),
          async ({ userId }) => {
            // Act - initialize connection health
            service.initializeConnectionHealth(userId);

            // Assert - health should be tracked
            const health = service.getConnectionHealth(userId);
            expect(health).toBeDefined();
            expect(health!.userId).toBe(userId);
            expect(health!.isHealthy).toBe(true);
            expect(health!.consecutiveFailures).toBe(0);

            // Act - update health
            service.updateConnectionHealth(userId);

            // Assert - health should be updated
            const updatedHealth = service.getConnectionHealth(userId);
            expect(updatedHealth!.isHealthy).toBe(true);
            expect(updatedHealth!.consecutiveFailures).toBe(0);
          },
        ),
        { numRuns: 20 },
      );
    });

    it('should handle successful reconnection consistently', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            userId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
            matchId: fc
              .string({ minLength: 1, maxLength: 50 })
              .filter((s) => s.trim().length > 0),
          }),
          async ({ userId, matchId }) => {
            // Arrange
            service.initializeConnectionHealth(userId);

            // Simulate some connection failures
            await service.handleConnectionFailure(userId, matchId);

            // Act - handle successful reconnection
            await service.handleSuccessfulReconnection(userId, matchId);

            // Assert - reconnection attempts should be cleared
            const attempt = service.getReconnectionAttempt(userId);
            expect(attempt).toBeUndefined();

            // Assert - connection health should be reset
            const health = service.getConnectionHealth(userId);
            expect(health!.isHealthy).toBe(true);
            expect(health!.consecutiveFailures).toBe(0);
          },
        ),
        { numRuns: 20 },
      );
    });
  });
});
