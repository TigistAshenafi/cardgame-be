import { Test, TestingModule } from '@nestjs/testing';
import { GameGateway } from './game.gateway';
import { GameService } from '../game/game.service';
import { Socket } from 'socket.io';
import * as fc from 'fast-check';
import {
  GameEvent,
  Match,
  Player,
  GameRound,
  GameState,
  GAME_CONSTANTS,
} from '../../types';

// Test interface to access private properties
interface TestableGameGateway {
  server: any;
  // Use bracket notation to access private properties in tests
  playerSockets: Map<string, Socket>;
  matchPlayers: Map<string, Set<string>>;
  // Include the public methods we need to test
  broadcastToMatch: GameGateway['broadcastToMatch'];
  broadcastCardSelected: GameGateway['broadcastCardSelected'];
  broadcastRoundComplete: GameGateway['broadcastRoundComplete'];
  broadcastGameStateUpdate: GameGateway['broadcastGameStateUpdate'];
  broadcastPlayerJoined: GameGateway['broadcastPlayerJoined'];
  broadcastMatchComplete: GameGateway['broadcastMatchComplete'];
}

describe('GameGateway Property Tests', () => {
  let gateway: TestableGameGateway;
  let mockSocket: Partial<Socket>;
  let mockServer: {
    to: jest.Mock;
    emit: jest.Mock;
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GameGateway,
        {
          provide: GameService,
          useValue: {
            joinMatch: jest.fn(),
            getMatch: jest.fn(),
            selectCardForMatch: jest.fn(),
            updatePlayerConnection: jest.fn(),
            storeMatch: jest.fn(),
          },
        },
      ],
    }).compile();

    gateway = module.get<GameGateway>(
      GameGateway,
    ) as unknown as TestableGameGateway;

    // Access private properties using the TestableGameGateway interface
    gateway.playerSockets = new Map<string, Socket>();
    gateway.matchPlayers = new Map<string, Set<string>>();

    // Mock Socket.io server
    mockServer = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
    };
    gateway.server = mockServer;

    // Mock socket
    mockSocket = {
      id: 'test-socket-id',
      data: {},
      emit: jest.fn(),
      join: jest.fn(),
      leave: jest.fn(),
      disconnect: jest.fn(),
      handshake: {
        query: {},
        headers: {},
        time: new Date().toISOString(),
        address: '127.0.0.1',
        xdomain: false,
        secure: false,
        issued: Date.now(),
        url: '/game',
        auth: {},
      },
    };
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /**
   * Property 17: Game event broadcasting
   * For any game event, all connected players in that match should receive immediate WebSocket notifications
   * **Feature: multiplayer-card-game, Property 17: Game event broadcasting**
   * **Validates: Requirements 9.1, 9.2**
   */
  describe('Property 17: Game event broadcasting', () => {
    it('should broadcast game events to all players in a match', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.array(fc.string({ minLength: 1, maxLength: 20 }), {
            minLength: 1,
            maxLength: 10,
          }), // playerIds
          fc.constantFrom(
            'CARD_SELECTED',
            'CARDS_REVEALED',
            'ROUND_COMPLETE',
            'MATCH_COMPLETE',
          ), // eventType
          fc.record({
            username: fc.string({ minLength: 1, maxLength: 20 }),
            cardSelected: fc.boolean(),
            roundNumber: fc.integer({ min: 1, max: 5 }),
          }), // eventData
          (matchId, playerIds, eventType, eventData) => {
            // Setup: Add players to match
            playerIds.forEach((playerId) => {
              const mockPlayerSocket = {
                ...mockSocket,
                id: `socket-${playerId}`,
                data: { userId: playerId, username: `user-${playerId}` },
              };
              gateway.playerSockets.set(playerId, mockPlayerSocket as Socket);

              if (!gateway.matchPlayers.has(matchId)) {
                gateway.matchPlayers.set(matchId, new Set());
              }
              gateway.matchPlayers.get(matchId)!.add(playerId);
            });

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast game event
            const gameEvent: GameEvent = {
              type: eventType as any,
              matchId,
              playerId: playerIds[0],
              data: eventData,
              timestamp: new Date(),
            };

            gateway.broadcastToMatch(matchId, 'gameEvent', gameEvent);

            // Verification: Event should be broadcasted to the match room
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'gameEvent',
              gameEvent,
            );

            // Cleanup
            gateway.playerSockets.clear();
            gateway.matchPlayers.clear();
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should broadcast card selection events without revealing the card', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.string({ minLength: 1, maxLength: 20 }), // playerId
          fc.string({ minLength: 1, maxLength: 20 }), // username
          (matchId, playerId, username) => {
            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast card selected
            gateway.broadcastCardSelected(matchId, playerId, username);

            // Verification: Should broadcast both cardSelected and gameEvent
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'cardSelected',
              playerId,
            );

            const gameEventCall = mockServer.emit.mock.calls.find(
              (call: unknown[]) => call[0] === 'gameEvent',
            ) as unknown[] | undefined;
            expect(gameEventCall).toBeDefined();
            expect((gameEventCall as unknown[])[1]).toMatchObject({
              type: 'CARD_SELECTED',
              matchId,
              playerId,
              data: { username, cardSelected: true },
            });
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should broadcast round completion with correct data', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.integer({ min: 1, max: 5 }), // roundNumber
          fc.integer({ min: 1, max: 5 }), // player1Card
          fc.integer({ min: 1, max: 5 }), // player2Card
          fc.string({ minLength: 1, maxLength: 20 }), // winnerId
          (matchId, roundNumber, player1Card, player2Card, winnerId) => {
            const round: GameRound = {
              roundNumber,
              player1Card,
              player2Card,
              winnerId,
              completed: true,
            };

            const gameStats = {
              currentRound: roundNumber,
              totalRounds: GAME_CONSTANTS.MAX_ROUNDS,
              player1Score: 2,
              player2Score: 1,
              completedRounds: roundNumber,
              isComplete: false,
            };

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast round complete
            gateway.broadcastRoundComplete(matchId, round, gameStats);

            // Verification: Should broadcast roundComplete and gameEvent
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'roundComplete',
              round,
            );

            const gameEventCall = mockServer.emit.mock.calls.find(
              (call: unknown[]) => call[0] === 'gameEvent',
            ) as unknown[] | undefined;
            expect(gameEventCall).toBeDefined();
            expect((gameEventCall as unknown[])[1]).toMatchObject({
              type: 'ROUND_COMPLETE',
              matchId,
              data: {
                round,
                gameStats,
                nextRound: roundNumber + 1,
              },
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 18: Game state synchronization
   * For any game operation, all connected clients should maintain identical game state after the operation completes
   * **Feature: multiplayer-card-game, Property 18: Game state synchronization**
   * **Validates: Requirements 9.4**
   */
  describe('Property 18: Game state synchronization', () => {
    it('should synchronize game state updates across all players in a match', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.array(fc.string({ minLength: 1, maxLength: 20 }), {
            minLength: 2,
            maxLength: 2,
          }), // exactly 2 players
          fc.record({
            currentRound: fc.integer({ min: 1, max: 5 }),
            gamePhase: fc.constantFrom(
              'card_selection',
              'revealing_cards',
              'round_complete',
            ),
            player1Score: fc.integer({ min: 0, max: 5 }),
            player2Score: fc.integer({ min: 0, max: 5 }),
          }), // gameState
          (matchId, playerIds, gameStateData) => {
            // Setup: Create game state
            const players: Player[] = playerIds.map((id, index) => ({
              id,
              username: `player${index + 1}`,
              cards: [1, 2, 3, 4, 5],
              score:
                index === 0
                  ? gameStateData.player1Score
                  : gameStateData.player2Score,
              connected: true,
              selectedCard: undefined,
            }));

            const gameState: Partial<GameState> = {
              matchId,
              players,
              currentRound: gameStateData.currentRound,
              gamePhase: gameStateData.gamePhase as any,
            };

            // Setup: Add players to match tracking
            playerIds.forEach((playerId) => {
              const mockPlayerSocket = {
                ...mockSocket,
                id: `socket-${playerId}`,
                data: { userId: playerId, username: `user-${playerId}` },
              };
              (gateway as any).playerSockets.set(
                playerId,
                mockPlayerSocket as Socket,
              );

              if (!(gateway as any).matchPlayers.has(matchId)) {
                (gateway as any).matchPlayers.set(matchId, new Set());
              }
              (gateway as any).matchPlayers.get(matchId)!.add(playerId);
            });

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast game state update
            const matchData: Match = {
              id: matchId,
              creatorId: playerIds[0],
              opponentId: playerIds[1],
              stakeAmount: 100,
              commissionAmount: 5,
              status: 'active',
              winnerId: undefined,
              gameState: gameState as GameState,
              createdAt: new Date(),
              completedAt: undefined,
            };

            gateway.broadcastGameStateUpdate(matchId, matchData);

            // Verification: All players should receive the same game state
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'matchUpdate',
              matchData,
            );

            // Verify that the game state contains consistent data
            const emittedMatch = (
              mockServer.emit.mock.calls[0] as unknown[]
            )[1] as Match;
            expect(emittedMatch.id).toBe(matchId);
            expect(emittedMatch.gameState.players).toHaveLength(2);
            expect(emittedMatch.gameState.currentRound).toBe(
              gameStateData.currentRound,
            );
            expect(emittedMatch.gameState.gamePhase).toBe(
              gameStateData.gamePhase,
            );

            // Cleanup
            (gateway as any).playerSockets.clear();
            (gateway as any).matchPlayers.clear();
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should maintain consistent player state across all clients', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.string({ minLength: 1, maxLength: 20 }), // playerId
          fc.string({ minLength: 1, maxLength: 20 }), // username
          fc.array(fc.integer({ min: 1, max: 5 }), {
            minLength: 1,
            maxLength: 5,
          }), // cards
          fc.integer({ min: 0, max: 5 }), // score
          fc.boolean(), // connected
          (matchId, playerId, username, cards, score, connected) => {
            const player: Player = {
              id: playerId,
              username,
              cards,
              score,
              connected,
              selectedCard: undefined,
            };

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast player joined
            gateway.broadcastPlayerJoined(matchId, player);

            // Verification: Player data should be consistent
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'playerJoined',
              player,
            );

            const gameEventCall = mockServer.emit.mock.calls.find(
              (call: unknown[]) => call[0] === 'gameEvent',
            ) as unknown[] | undefined;
            expect(gameEventCall).toBeDefined();
            expect((gameEventCall as unknown[])[1]).toMatchObject({
              type: 'PLAYER_JOINED',
              matchId,
              playerId,
              data: {
                username,
                playerCount: expect.any(Number),
              },
            });

            // Verify player object integrity
            const emittedPlayer = (
              mockServer.emit.mock.calls[0] as unknown[]
            )[1] as {
              id: string;
              username: string;
              cards: number[];
              score: number;
              connected: boolean;
            };
            expect(emittedPlayer.id).toBe(playerId);
            expect(emittedPlayer.username).toBe(username);
            expect(emittedPlayer.cards).toEqual(cards);
            expect(emittedPlayer.score).toBe(score);
            expect(emittedPlayer.connected).toBe(connected);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should broadcast match completion with consistent final state', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.string({ minLength: 1, maxLength: 20 }), // winnerId
          fc.integer({ min: 1, max: 1000 }), // stakeAmount
          fc.float({ min: Math.fround(0.01), max: Math.fround(0.1) }), // commissionRate
          fc.integer({ min: 0, max: 5 }), // player1Score
          fc.integer({ min: 0, max: 5 }), // player2Score
          (
            matchId,
            winnerId,
            stakeAmount,
            commissionRate,
            player1Score,
            player2Score,
          ) => {
            const commissionAmount = Math.floor(stakeAmount * commissionRate);

            const match: Partial<Match> = {
              id: matchId,
              stakeAmount,
              commissionAmount,
              winnerId,
              gameState: {
                matchId,
                players: [
                  {
                    id: 'player1',
                    username: 'player1',
                    cards: [],
                    score: player1Score,
                    connected: true,
                  },
                  {
                    id: 'player2',
                    username: 'player2',
                    cards: [],
                    score: player2Score,
                    connected: true,
                  },
                ],
                currentRound: 6,
                gamePhase: 'match_complete',
                rounds: [],
              } as GameState,
            };

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Broadcast match complete
            gateway.broadcastMatchComplete(matchId, match as Match, winnerId);

            // Verification: Match completion should be consistent
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'matchComplete',
              match,
            );

            const gameEventCall = mockServer.emit.mock.calls.find(
              (call: unknown[]) => call[0] === 'gameEvent',
            ) as unknown[] | undefined;
            expect(gameEventCall).toBeDefined();
            expect((gameEventCall as unknown[])[1]).toMatchObject({
              type: 'MATCH_COMPLETE',
              matchId,
              data: {
                winnerId,
                finalScore: {
                  player1Score,
                  player2Score,
                },
                stakeAmount,
                commissionAmount,
              },
            });
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});
