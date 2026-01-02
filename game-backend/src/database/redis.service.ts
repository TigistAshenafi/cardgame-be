import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, RedisClientType } from 'redis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: RedisClientType;
  private isConnected = false;

  constructor(private configService: ConfigService) {
    void this.initializeClient();
  }

  private async initializeClient() {
    const redisConfig = this.configService.get('redis') as {
      host: string;
      port: number;
      password: string;
      db: number;
    };

    this.client = createClient({
      socket: {
        host: redisConfig.host,
        port: redisConfig.port,
        reconnectStrategy: false, // Disable automatic reconnection
      },
      password: redisConfig.password,
      database: redisConfig.db,
    });

    this.client.on('error', (err) => {
      this.logger.error('Redis Client Error:', err);
      this.isConnected = false;
    });

    this.client.on('connect', () => {
      this.logger.log('Redis Client Connected');
      this.isConnected = true;
    });

    this.client.on('disconnect', () => {
      this.logger.warn('Redis Client Disconnected');
      this.isConnected = false;
    });

    try {
      await this.client.connect();
    } catch (error) {
      this.logger.error('Failed to connect to Redis:', error);
      this.logger.warn(
        'Continuing without Redis - some features may be limited',
      );
      // Don't throw error, just continue without Redis
    }
  }

  async onModuleDestroy() {
    if (this.client && this.isConnected) {
      await this.client.disconnect();
    }
  }

  // Session management methods
  async setSession(
    sessionId: string,
    data: unknown,
    ttl?: number,
  ): Promise<void> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, skipping session storage');
      return;
    }

    const sessionTtl =
      ttl || (this.configService.get('redis.sessionTtl') as number) || 86400;
    await this.client.setEx(
      `session:${sessionId}`,
      sessionTtl,
      JSON.stringify(data),
    );
  }

  async getSession(sessionId: string): Promise<unknown> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, returning null for session');
      return null;
    }

    const data = await this.client.get(`session:${sessionId}`);
    return data ? JSON.parse(data) : null;
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, skipping session deletion');
      return;
    }

    await this.client.del(`session:${sessionId}`);
  }

  // Matchmaking queue methods
  async addToMatchmakingQueue(
    stakeAmount: number,
    playerId: string,
    playerData: Record<string, any>,
  ): Promise<void> {
    if (!this.isConnected) {
      this.logger.warn(
        'Redis not connected, skipping matchmaking queue addition',
      );
      return;
    }

    const queueKey = `matchmaking:${stakeAmount}`;
    const playerEntry = JSON.stringify({
      playerId,
      ...playerData,
      timestamp: Date.now(),
    });

    await this.client.lPush(queueKey, playerEntry);

    // Set TTL for the queue entry
    const matchmakingTtl = this.configService.get(
      'redis.matchmakingTtl',
    ) as number;
    await this.client.expire(queueKey, matchmakingTtl);
  }

  async getFromMatchmakingQueue(stakeAmount: number): Promise<unknown> {
    if (!this.isConnected) {
      this.logger.warn(
        'Redis not connected, returning null for matchmaking queue',
      );
      return null;
    }

    const queueKey = `matchmaking:${stakeAmount}`;
    const playerEntry = await this.client.rPop(queueKey);

    return playerEntry ? JSON.parse(playerEntry) : null;
  }

  async removeFromMatchmakingQueue(
    stakeAmount: number,
    playerId: string,
  ): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const queueKey = `matchmaking:${stakeAmount}`;
    const queueLength = await this.client.lLen(queueKey);

    // Get all entries and filter out the specific player
    const entries = await this.client.lRange(queueKey, 0, queueLength - 1);
    const filteredEntries = entries.filter((entry) => {
      const parsed = JSON.parse(entry) as { playerId: string };
      return parsed.playerId !== playerId;
    });

    // Clear the queue and repopulate with filtered entries
    await this.client.del(queueKey);
    if (filteredEntries.length > 0) {
      await this.client.lPush(queueKey, filteredEntries);
    }
  }

  async getMatchmakingQueueLength(stakeAmount: number): Promise<number> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const queueKey = `matchmaking:${stakeAmount}`;
    return await this.client.lLen(queueKey);
  }

  // Game state caching methods
  async setGameState(
    matchId: string,
    gameState: unknown,
    ttl?: number,
  ): Promise<void> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, skipping game state storage');
      return;
    }

    const key = `game:${matchId}`;
    const gameTtl = ttl || 3600; // 1 hour default
    await this.client.setEx(key, gameTtl, JSON.stringify(gameState));
  }

  async getGameState(matchId: string): Promise<unknown> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, returning null for game state');
      return null;
    }

    const key = `game:${matchId}`;
    const data = await this.client.get(key);
    return data ? JSON.parse(data) : null;
  }

  async deleteGameState(matchId: string): Promise<void> {
    if (!this.isConnected) {
      this.logger.warn('Redis not connected, skipping game state deletion');
      return;
    }

    const key = `game:${matchId}`;
    await this.client.del(key);
  }

  // Player connection tracking
  async setPlayerConnection(
    playerId: string,
    socketId: string,
    matchId?: string,
  ): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const connectionData = {
      socketId,
      matchId,
      connectedAt: Date.now(),
    };

    await this.client.setEx(
      `player:${playerId}`,
      3600,
      JSON.stringify(connectionData),
    );
  }

  async getPlayerConnection(playerId: string): Promise<unknown> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const data = await this.client.get(`player:${playerId}`);
    return data ? JSON.parse(data) : null;
  }

  async removePlayerConnection(playerId: string): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    await this.client.del(`player:${playerId}`);
  }

  // Disconnection timer management
  async setDisconnectionTimer(
    playerId: string,
    matchId: string,
    expiresAt: Date,
  ): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const timerData = {
      playerId,
      matchId,
      expiresAt: expiresAt.toISOString(),
    };

    const ttl = Math.ceil((expiresAt.getTime() - Date.now()) / 1000);
    await this.client.setEx(
      `timer:${playerId}:${matchId}`,
      ttl,
      JSON.stringify(timerData),
    );
  }

  async getDisconnectionTimer(
    playerId: string,
    matchId: string,
  ): Promise<unknown> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const data = await this.client.get(`timer:${playerId}:${matchId}`);
    return data ? JSON.parse(data) : null;
  }

  async removeDisconnectionTimer(
    playerId: string,
    matchId: string,
  ): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    await this.client.del(`timer:${playerId}:${matchId}`);
  }

  // Generic Redis operations
  async set(key: string, value: unknown, ttl?: number): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const serializedValue =
      typeof value === 'string' ? value : JSON.stringify(value);

    if (ttl) {
      await this.client.setEx(key, ttl, serializedValue);
    } else {
      await this.client.set(key, serializedValue);
    }
  }

  async get(key: string): Promise<unknown> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const data = await this.client.get(key);
    if (!data) return null;

    try {
      return JSON.parse(data);
    } catch {
      return data; // Return as string if not valid JSON
    }
  }

  async del(key: string): Promise<void> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    await this.client.del(key);
  }

  async exists(key: string): Promise<boolean> {
    if (!this.isConnected) {
      throw new Error('Redis client is not connected');
    }

    const result = await this.client.exists(key);
    return result === 1;
  }

  // Health check
  async ping(): Promise<string> {
    if (!this.isConnected) {
      return 'Redis not connected';
    }

    return await this.client.ping();
  }

  get connected(): boolean {
    return this.isConnected;
  }
}
