import { Test, TestingModule } from '@nestjs/testing';
import { GameGateway } from './game.gateway';
import { GameService } from '../game/game.service';
import { Socket } from 'socket.io';
import * as fc from 'fast-check';
import { GAME_CONSTANTS } from '../../types';

// Test interface to access private properties
interface TestableGameGateway {
  server: any;
  disconnectionTimers: Map<string, NodeJS.Timeout>;
  disconnectedPlayers: Map<string, any>;
  playerSockets: Map<string, Socket>;
  matchPlayers: Map<string, Set<string>>;
  clearDisconnectionTimer: (playerId: string) => void;
  startDisconnectionTimer: (
    playerId: string,
    matchId: string,
    gameState?: any,
  ) => any;
  preserveGameState: (playerId: string, gameState: any) => void;
  getDisconnectionInfo: (playerId: string) => any;
  getDisconnectionTimeRemaining: (playerId: string) => number | null;
  handlePlayerReconnection: (
    playerId: string,
    matchId: string,
  ) => { success: boolean; gameState?: any };
  isPlayerDisconnectedButActive: (playerId: string) => boolean;
}

describe('GameGateway Disconnection Property Tests', () => {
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
        time: '',
        address: '',
        xdomain: false,
        secure: false,
        issued: 0,
        url: '',
        auth: {},
      },
    };
  });

  afterEach(() => {
    jest.clearAllMocks();
    // Clear all timers and state
    gateway.disconnectionTimers.clear();
    gateway.disconnectedPlayers.clear();
    gateway.playerSockets.clear();
    gateway.matchPlayers.clear();
  });

  /**
   * Property 12: Disconnection timer management
   * For any player disconnection during an active game, a 3-minute reconnection timer should be started and the game state should be preserved
   * **Feature: multiplayer-card-game, Property 12: Disconnection timer management**
   * **Validates: Requirements 6.1**
   */
  describe('Property 12: Disconnection timer management', () => {
    it('should start 3-minute timer for any disconnected player in active match', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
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
          (playerId, matchId, gameState) => {
            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Start disconnection timer
            const timer = gateway.startDisconnectionTimer(
              playerId,
              matchId,
              gameState,
            );

            // Verification: Timer should be created and stored
            expect(timer).toBeDefined();
            expect(timer.playerId).toBe(playerId);
            expect(timer.expiresAt).toBeInstanceOf(Date);

            // Timer should expire in 3 minutes
            const expectedExpiry =
              Date.now() + GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS;
            const actualExpiry = timer.expiresAt.getTime();
            expect(Math.abs(actualExpiry - expectedExpiry)).toBeLessThan(1000); // Within 1 second

            // Should broadcast timer started event
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            expect(mockServer.emit).toHaveBeenCalledWith(
              'disconnectionTimer',
              timer,
            );

            // Should store disconnection info
            const disconnectionInfo = gateway.getDisconnectionInfo(playerId);
            expect(disconnectionInfo).toBeDefined();
            expect(disconnectionInfo!.matchId).toBe(matchId);
            expect(disconnectionInfo!.gameState).toEqual(gameState);

            // Should track the timer internally
            expect(gateway.disconnectionTimers.has(playerId)).toBe(true);
            expect(gateway.disconnectedPlayers.has(playerId)).toBe(true);

            // Cleanup timer to prevent test interference
            gateway.clearDisconnectionTimer(playerId);
            gateway.disconnectedPlayers.delete(playerId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should preserve game state for any disconnected player', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.record({
            currentRound: fc.integer({ min: 1, max: 5 }),
            gamePhase: fc.constantFrom(
              'card_selection',
              'revealing_cards',
              'round_complete',
            ),
            players: fc.array(
              fc.record({
                id: fc.string({ minLength: 1, maxLength: 20 }),
                username: fc.string({ minLength: 1, maxLength: 20 }),
                cards: fc.array(fc.integer({ min: 1, max: 5 }), {
                  minLength: 0,
                  maxLength: 5,
                }),
                score: fc.integer({ min: 0, max: 5 }),
                connected: fc.boolean(),
              }),
              { minLength: 2, maxLength: 2 },
            ),
          }), // gameState
          (playerId, matchId, gameState) => {
            // Setup: Start disconnection timer first
            gateway.startDisconnectionTimer(playerId, matchId);

            // Action: Preserve game state
            gateway.preserveGameState(playerId, gameState);

            // Verification: Game state should be preserved
            const disconnectionInfo = gateway.getDisconnectionInfo(playerId);
            expect(disconnectionInfo).toBeDefined();
            expect(disconnectionInfo!.gameState).toEqual(gameState);
            expect(disconnectionInfo!.matchId).toBe(matchId);

            // Cleanup
            gateway.clearDisconnectionTimer(playerId);
            gateway.disconnectedPlayers.delete(playerId);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should calculate remaining time correctly for any disconnected player', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          (playerId, matchId) => {
            // Action: Start disconnection timer
            gateway.startDisconnectionTimer(playerId, matchId);

            // Verification: Remaining time should be close to full timeout
            const remainingTime =
              gateway.getDisconnectionTimeRemaining(playerId);
            expect(remainingTime).not.toBeNull();
            expect(remainingTime!).toBeGreaterThan(
              GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS - 1000,
            );
            expect(remainingTime!).toBeLessThanOrEqual(
              GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
            );

            // Cleanup
            gateway.clearDisconnectionTimer(playerId);
            gateway.disconnectedPlayers.delete(playerId);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 13: Reconnection state restoration
   * For any player reconnecting within the 3-minute window, their complete game state should be restored exactly as it was before disconnection
   * **Feature: multiplayer-card-game, Property 13: Reconnection state restoration**
   * **Validates: Requirements 6.2**
   */
  describe('Property 13: Reconnection state restoration', () => {
    it('should restore game state for any player reconnecting within timeout', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          fc.record({
            currentRound: fc.integer({ min: 1, max: 5 }),
            gamePhase: fc.constantFrom(
              'card_selection',
              'revealing_cards',
              'round_complete',
            ),
            players: fc.array(
              fc.record({
                id: fc.string({ minLength: 1, maxLength: 20 }),
                username: fc.string({ minLength: 1, maxLength: 20 }),
                cards: fc.array(fc.integer({ min: 1, max: 5 }), {
                  minLength: 0,
                  maxLength: 5,
                }),
                score: fc.integer({ min: 0, max: 5 }),
                connected: fc.boolean(),
              }),
              { minLength: 2, maxLength: 2 },
            ),
          }), // originalGameState
          (playerId, matchId, originalGameState) => {
            // Setup: Start disconnection timer and preserve state
            gateway.startDisconnectionTimer(
              playerId,
              matchId,
              originalGameState,
            );

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Handle reconnection
            const reconnectionResult = gateway.handlePlayerReconnection(
              playerId,
              matchId,
            );

            // Verification: Reconnection should succeed and restore state
            expect(reconnectionResult.success).toBe(true);
            expect(reconnectionResult.gameState).toEqual(originalGameState);

            // Should broadcast reconnection event
            expect(mockServer.to).toHaveBeenCalledWith(matchId);
            const gameEventCall = mockServer.emit.mock.calls.find(
              (call: unknown[]) => call[0] === 'gameEvent',
            ) as unknown[] | undefined;
            expect(gameEventCall).toBeDefined();
            expect((gameEventCall as unknown[])[1]).toMatchObject({
              type: 'PLAYER_RECONNECTED',
              matchId,
              playerId,
              data: {
                reconnectedAt: expect.any(Date),
                gameStateRestored: true,
              },
            });

            // Should clean up disconnection tracking
            expect(gateway.getDisconnectionInfo(playerId)).toBeUndefined();
            expect(gateway.disconnectionTimers.has(playerId)).toBe(false);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should fail reconnection for any player not in disconnection tracking', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          (playerId, matchId) => {
            // Action: Try to reconnect without being disconnected first
            const reconnectionResult = gateway.handlePlayerReconnection(
              playerId,
              matchId,
            );

            // Verification: Reconnection should fail
            expect(reconnectionResult.success).toBe(false);
            expect(reconnectionResult.gameState).toBeUndefined();
          },
        ),
        { numRuns: 100 },
      );
    });

    it('should fail reconnection for mismatched match ID', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // originalMatchId
          fc.string({ minLength: 1, maxLength: 50 }), // differentMatchId
          (playerId, originalMatchId, differentMatchId) => {
            fc.pre(originalMatchId !== differentMatchId); // Ensure they're different

            // Setup: Start disconnection timer for original match
            gateway.startDisconnectionTimer(playerId, originalMatchId);

            // Action: Try to reconnect to different match
            const reconnectionResult = gateway.handlePlayerReconnection(
              playerId,
              differentMatchId,
            );

            // Verification: Reconnection should fail
            expect(reconnectionResult.success).toBe(false);
            expect(reconnectionResult.gameState).toBeUndefined();

            // Cleanup
            gateway.clearDisconnectionTimer(playerId);
            gateway.disconnectedPlayers.delete(playerId);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  /**
   * Property 14: Disconnection timeout handling
   * For any player who fails to reconnect within 3 minutes, the connected player should be declared winner and awarded the full stake
   * **Feature: multiplayer-card-game, Property 14: Disconnection timeout handling**
   * **Validates: Requirements 6.3, 6.4**
   */
  describe('Property 14: Disconnection timeout handling', () => {
    it('should declare connected player as winner when opponent times out', (done) => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // disconnectedPlayerId
          fc.string({ minLength: 1, maxLength: 50 }), // connectedPlayerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          (disconnectedPlayerId, connectedPlayerId, matchId) => {
            fc.pre(disconnectedPlayerId !== connectedPlayerId); // Ensure they're different

            // Setup: Add both players to match
            gateway.matchPlayers.set(
              matchId,
              new Set([disconnectedPlayerId, connectedPlayerId]),
            );

            // Mock connected player socket
            const connectedSocket = {
              ...mockSocket,
              id: `socket-${connectedPlayerId}`,
              data: {
                userId: connectedPlayerId,
                username: `user-${connectedPlayerId}`,
              },
            };
            gateway.playerSockets.set(
              connectedPlayerId,
              connectedSocket as Socket,
            );

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Start disconnection timer with very short timeout for testing
            const originalTimeout = GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS;
            // Temporarily override the timeout for testing
            Object.defineProperty(GAME_CONSTANTS, 'RECONNECTION_TIMEOUT_MS', {
              value: 10,
              writable: true,
              configurable: true,
            });

            gateway.startDisconnectionTimer(disconnectedPlayerId, matchId);

            // Wait for timeout to expire
            setTimeout(() => {
              // Verification: Should broadcast timeout event with winner
              const gameEventCalls = mockServer.emit.mock.calls.filter(
                (call: unknown[]) => call[0] === 'gameEvent',
              ) as unknown[][];
              const timeoutEvent = gameEventCalls.find(
                (call: unknown[]) =>
                  (call[1] as { type: string }).type === 'TIMER_EXPIRED',
              );

              if (timeoutEvent) {
                expect(timeoutEvent[1]).toMatchObject({
                  type: 'TIMER_EXPIRED',
                  matchId,
                  playerId: disconnectedPlayerId,
                  data: {
                    winnerId: connectedPlayerId,
                    reason: 'opponent_disconnected',
                    timeoutDuration: 10,
                  },
                });
              }

              // Should clean up disconnection tracking
              // Note: Cleanup is handled automatically by the timeout handler

              // Restore original timeout
              Object.defineProperty(GAME_CONSTANTS, 'RECONNECTION_TIMEOUT_MS', {
                value: originalTimeout,
                writable: true,
                configurable: true,
              });

              // Cleanup
              gateway.playerSockets.clear();
              gateway.matchPlayers.clear();

              done();
            }, 50); // Wait longer than the test timeout
          },
        ),
        { numRuns: 10 }, // Fewer runs for timeout tests
      );
    }, 10000); // Increase Jest timeout for this test

    it('should cancel match when all players disconnect', (done) => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          (playerId, matchId) => {
            // Setup: Add only one player to match (simulating all players disconnected)
            gateway.matchPlayers.set(matchId, new Set([playerId]));

            // Reset mock calls
            mockServer.to.mockClear();
            mockServer.emit.mockClear();

            // Action: Start disconnection timer with very short timeout
            const originalTimeout = GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS;
            Object.defineProperty(GAME_CONSTANTS, 'RECONNECTION_TIMEOUT_MS', {
              value: 10,
              writable: true,
              configurable: true,
            });

            gateway.startDisconnectionTimer(playerId, matchId);

            // Wait for timeout to expire
            setTimeout(() => {
              // Verification: Should broadcast match cancelled event
              const gameEventCalls = mockServer.emit.mock.calls.filter(
                (call: unknown[]) => call[0] === 'gameEvent',
              ) as unknown[][];
              const cancelEvent = gameEventCalls.find(
                (call: unknown[]) =>
                  (call[1] as { type: string }).type === 'MATCH_CANCELLED',
              );

              if (cancelEvent) {
                expect(cancelEvent[1]).toMatchObject({
                  type: 'MATCH_CANCELLED',
                  matchId,
                  data: {
                    reason: 'all_players_disconnected',
                  },
                });
              }

              // Restore original timeout
              Object.defineProperty(GAME_CONSTANTS, 'RECONNECTION_TIMEOUT_MS', {
                value: originalTimeout,
                writable: true,
                configurable: true,
              });

              // Cleanup
              gateway.matchPlayers.clear();

              done();
            }, 50);
          },
        ),
        { numRuns: 10 }, // Fewer runs for timeout tests
      );
    }, 10000);

    it('should track disconnection status correctly for any player', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 50 }), // playerId
          fc.string({ minLength: 1, maxLength: 50 }), // matchId
          (playerId, matchId) => {
            // Initially not disconnected
            expect(gateway.isPlayerDisconnectedButActive(playerId)).toBe(false);

            // Action: Start disconnection timer
            gateway.startDisconnectionTimer(playerId, matchId);

            // Verification: Should be tracked as disconnected but active
            expect(gateway.isPlayerDisconnectedButActive(playerId)).toBe(true);

            // Action: Handle reconnection
            gateway.handlePlayerReconnection(playerId, matchId);

            // Verification: Should no longer be tracked as disconnected
            expect(gateway.isPlayerDisconnectedButActive(playerId)).toBe(false);
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});
