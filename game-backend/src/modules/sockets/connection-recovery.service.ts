import { Injectable, Logger } from '@nestjs/common';
import { GameService } from '../game/game.service';
import { GameState } from '../../types';

interface ConnectionHealth {
  userId: string;
  lastPing: Date;
  consecutiveFailures: number;
  isHealthy: boolean;
}

interface ReconnectionAttempt {
  userId: string;
  matchId: string;
  attemptCount: number;
  lastAttempt: Date;
  maxAttempts: number;
}

interface GameGatewayInterface {
  isUserConnected(userId: string): boolean;
}

@Injectable()
export class ConnectionRecoveryService {
  private readonly logger = new Logger(ConnectionRecoveryService.name);
  private connectionHealth = new Map<string, ConnectionHealth>();
  private reconnectionAttempts = new Map<string, ReconnectionAttempt>();
  private healthCheckInterval: NodeJS.Timeout;
  private readonly PING_INTERVAL_MS = 30000; // 30 seconds
  private readonly MAX_CONSECUTIVE_FAILURES = 3;
  private readonly MAX_RECONNECTION_ATTEMPTS = 5;
  private readonly RECONNECTION_DELAY_MS = 2000; // 2 seconds
  private gameGateway: GameGatewayInterface | null = null;

  constructor(private readonly gameService: GameService) {
    this.startHealthMonitoring();
  }

  // Setter to avoid circular dependency
  setGameGateway(gameGateway: GameGatewayInterface): void {
    this.gameGateway = gameGateway;
  }

  /**
   * Initialize connection health monitoring for a user
   */
  initializeConnectionHealth(userId: string): void {
    this.connectionHealth.set(userId, {
      userId,
      lastPing: new Date(),
      consecutiveFailures: 0,
      isHealthy: true,
    });

    this.logger.log(
      `Initialized connection health monitoring for user ${userId}`,
    );
  }

  /**
   * Update connection health when receiving a ping/pong
   */
  updateConnectionHealth(userId: string): void {
    const health = this.connectionHealth.get(userId);
    if (health) {
      health.lastPing = new Date();
      health.consecutiveFailures = 0;
      health.isHealthy = true;
      this.logger.debug(`Updated connection health for user ${userId}`);
    }
  }

  /**
   * Handle connection failure detection
   */
  handleConnectionFailure(userId: string, matchId?: string): void {
    const health = this.connectionHealth.get(userId);
    if (health) {
      health.consecutiveFailures += 1;
      health.isHealthy =
        health.consecutiveFailures < this.MAX_CONSECUTIVE_FAILURES;

      this.logger.warn(
        `Connection failure detected for user ${userId}, failures: ${health.consecutiveFailures}`,
      );

      if (!health.isHealthy && matchId) {
        this.initiateReconnectionProcess(userId, matchId);
      }
    }
  }

  /**
   * Initiate automatic reconnection process
   */
  initiateReconnectionProcess(userId: string, matchId: string): void {
    const existingAttempt = this.reconnectionAttempts.get(userId);

    if (
      existingAttempt &&
      existingAttempt.attemptCount >= this.MAX_RECONNECTION_ATTEMPTS
    ) {
      this.logger.warn(`Max reconnection attempts reached for user ${userId}`);
      this.handleReconnectionFailure(userId, matchId);
      return;
    }

    const attempt: ReconnectionAttempt = existingAttempt || {
      userId,
      matchId,
      attemptCount: 0,
      lastAttempt: new Date(),
      maxAttempts: this.MAX_RECONNECTION_ATTEMPTS,
    };

    attempt.attemptCount += 1;
    attempt.lastAttempt = new Date();
    this.reconnectionAttempts.set(userId, attempt);

    this.logger.log(
      `Initiating reconnection attempt ${attempt.attemptCount}/${this.MAX_RECONNECTION_ATTEMPTS} for user ${userId}`,
    );

    // Delay before attempting reconnection
    setTimeout(() => {
      void this.attemptReconnection(userId, matchId, attempt.attemptCount);
    }, this.RECONNECTION_DELAY_MS * attempt.attemptCount); // Exponential backoff
  }

  /**
   * Attempt to reconnect a user to their match
   */
  async attemptReconnection(
    userId: string,
    matchId: string,
    attemptNumber: number,
  ): Promise<void> {
    try {
      // Check if user is already connected
      if (this.gameGateway?.isUserConnected(userId)) {
        this.logger.log(
          `User ${userId} already reconnected, cancelling attempt ${attemptNumber}`,
        );
        this.reconnectionAttempts.delete(userId);
        return;
      }

      // Verify match still exists and is active
      const match = await this.gameService.getMatch(matchId);
      if (!match || match.status === 'completed') {
        this.logger.log(
          `Match ${matchId} no longer active, cancelling reconnection for user ${userId}`,
        );
        this.reconnectionAttempts.delete(userId);
        return;
      }

      // Check if reconnection window is still open
      const disconnectionTimer = match.gameState.disconnectionTimer;
      if (disconnectionTimer && disconnectionTimer.playerId === userId) {
        const timeRemaining =
          disconnectionTimer.expiresAt.getTime() - Date.now();

        if (timeRemaining <= 0) {
          this.logger.log(`Reconnection window expired for user ${userId}`);
          this.handleReconnectionFailure(userId, matchId);
          return;
        }

        this.logger.log(
          `Reconnection window still open for user ${userId}, ${Math.round(timeRemaining / 1000)}s remaining`,
        );
      }

      // Attempt to restore game state for reconnection
      await this.prepareGameStateForReconnection(userId, matchId);

      this.logger.log(
        `Reconnection attempt ${attemptNumber} prepared for user ${userId}`,
      );
    } catch (error) {
      this.logger.error(
        `Reconnection attempt ${attemptNumber} failed for user ${userId}:`,
        error,
      );

      const attempt = this.reconnectionAttempts.get(userId);
      if (attempt && attempt.attemptCount < this.MAX_RECONNECTION_ATTEMPTS) {
        // Schedule next attempt
        setTimeout(
          () => {
            this.initiateReconnectionProcess(userId, matchId);
          },
          this.RECONNECTION_DELAY_MS * (attemptNumber + 1),
        );
      } else {
        this.handleReconnectionFailure(userId, matchId);
      }
    }
  }

  /**
   * Prepare game state for successful reconnection
   */
  async prepareGameStateForReconnection(
    userId: string,
    matchId: string,
  ): Promise<GameState> {
    try {
      const match = await this.gameService.getMatch(matchId);
      if (!match) {
        throw new Error('Match not found');
      }

      // Ensure game state is consistent and up-to-date
      const gameState = match.gameState;

      // Update player connection status
      const player = gameState.players.find((p) => p.id === userId);
      if (player) {
        player.connected = false; // Will be set to true when actually reconnected
      }

      // Clear any stale disconnection timers for this user
      if (gameState.disconnectionTimer?.playerId === userId) {
        // Keep the timer but prepare for potential cancellation
        this.logger.log(`Disconnection timer still active for user ${userId}`);
      }

      // Validate game state integrity
      this.validateGameStateIntegrity(gameState);

      return gameState;
    } catch (error) {
      this.logger.error(`Error preparing game state for reconnection:`, error);
      throw error;
    }
  }

  /**
   * Handle successful reconnection
   */
  async handleSuccessfulReconnection(
    userId: string,
    matchId: string,
  ): Promise<void> {
    this.logger.log(
      `Successful reconnection for user ${userId} to match ${matchId}`,
    );

    // Clear reconnection attempts
    this.reconnectionAttempts.delete(userId);

    // Reset connection health
    const health = this.connectionHealth.get(userId);
    if (health) {
      health.consecutiveFailures = 0;
      health.isHealthy = true;
      health.lastPing = new Date();
    }

    // Update game state
    await this.gameService.updatePlayerConnection(matchId, userId, true);

    // Cancel disconnection timer if it exists
    const match = await this.gameService.getMatch(matchId);
    if (match?.gameState.disconnectionTimer?.playerId === userId) {
      // Clear the timer by updating game state
      match.gameState.disconnectionTimer = undefined;
      // This would be saved by the game service
    }
  }

  /**
   * Handle reconnection failure (max attempts reached or timeout)
   */
  handleReconnectionFailure(userId: string, matchId: string): void {
    this.logger.warn(
      `Reconnection failed for user ${userId} in match ${matchId}`,
    );

    // Clean up
    this.reconnectionAttempts.delete(userId);
    this.connectionHealth.delete(userId);

    // Let the game service handle the disconnection timeout
    // This will typically result in the other player being declared winner
  }

  /**
   * Validate game state integrity for reconnection
   */
  private validateGameStateIntegrity(gameState: GameState): void {
    // Check that all required fields are present
    if (
      !gameState.matchId ||
      !gameState.players ||
      !Array.isArray(gameState.rounds)
    ) {
      throw new Error('Invalid game state structure');
    }

    // Validate player data
    for (const player of gameState.players) {
      if (
        !player.id ||
        !Array.isArray(player.cards) ||
        typeof player.score !== 'number'
      ) {
        throw new Error(`Invalid player data for player ${player.id}`);
      }
    }

    // Validate round data
    for (const round of gameState.rounds) {
      if (
        typeof round.roundNumber !== 'number' ||
        typeof round.completed !== 'boolean'
      ) {
        throw new Error(`Invalid round data for round ${round.roundNumber}`);
      }
    }

    this.logger.debug('Game state integrity validation passed');
  }

  /**
   * Start periodic health monitoring
   */
  private startHealthMonitoring(): void {
    this.healthCheckInterval = setInterval(() => {
      this.performHealthCheck();
    }, this.PING_INTERVAL_MS);

    this.logger.log('Started connection health monitoring');
  }

  /**
   * Perform periodic health check on all connections
   */
  private performHealthCheck(): void {
    const now = new Date();
    const staleThreshold = this.PING_INTERVAL_MS * 2; // 2x ping interval

    for (const [userId, health] of this.connectionHealth.entries()) {
      const timeSinceLastPing = now.getTime() - health.lastPing.getTime();

      if (timeSinceLastPing > staleThreshold) {
        this.logger.debug(`Stale connection detected for user ${userId}`);
        health.consecutiveFailures += 1;

        if (health.consecutiveFailures >= this.MAX_CONSECUTIVE_FAILURES) {
          health.isHealthy = false;
          this.logger.warn(`Connection marked unhealthy for user ${userId}`);
        }
      }
    }
  }

  /**
   * Clean up resources
   */
  onModuleDestroy(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
    this.connectionHealth.clear();
    this.reconnectionAttempts.clear();
  }

  // Public getters for testing and monitoring

  getConnectionHealth(userId: string): ConnectionHealth | undefined {
    return this.connectionHealth.get(userId);
  }

  getReconnectionAttempt(userId: string): ReconnectionAttempt | undefined {
    return this.reconnectionAttempts.get(userId);
  }

  getAllHealthyConnections(): ConnectionHealth[] {
    return Array.from(this.connectionHealth.values()).filter(
      (h) => h.isHealthy,
    );
  }

  getAllUnhealthyConnections(): ConnectionHealth[] {
    return Array.from(this.connectionHealth.values()).filter(
      (h) => !h.isHealthy,
    );
  }
}
