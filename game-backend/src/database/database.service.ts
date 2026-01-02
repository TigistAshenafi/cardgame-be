import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from './supabase.service';
import { RedisService } from './redis.service';
import {
  User,
  Match,
  Transaction,
  GameState,
  DeviceFingerprint,
} from '../types';

import * as crypto from 'crypto';

@Injectable()
export class DatabaseService {
  private readonly logger = new Logger(DatabaseService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly redisService: RedisService,
  ) {}

  // User operations
  async createUser(userData: Partial<User>): Promise<User> {
    const response = await this.supabaseService
      .getClient()
      .from('users')
      .insert([userData])
      .select()
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      this.logger.error('Error creating user:', error);
      throw new Error(`Failed to create user: ${(error as Error).message}`);
    }

    return data as User;
  }

  async getUserById(id: string): Promise<User | null> {
    const response = await this.supabaseService
      .getClient()
      .from('users')
      .select('*')
      .eq('id', id)
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { code?: string; message?: string };
      if (errorObj.code === 'PGRST116') {
        return null; // User not found
      }
      this.logger.error('Error fetching user:', error);
      throw new Error(
        `Failed to fetch user: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as User;
  }

  async getUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const response = await this.supabaseService
      .getClient()
      .from('users')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { code?: string; message?: string };
      if (errorObj.code === 'PGRST116') {
        return null; // User not found
      }
      this.logger.error('Error fetching user by phone:', error);
      throw new Error(
        `Failed to fetch user: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as User;
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User> {
    const response = await this.supabaseService
      .getClient()
      .from('users')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error updating user:', error);
      throw new Error(
        `Failed to update user: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as User;
  }

  // Device fingerprint operations
  async createDeviceFingerprint(
    userId: string,
    fingerprint: DeviceFingerprint,
  ): Promise<void> {
    const fingerprintHash = this.generateFingerprintHash(fingerprint);

    const response = await this.supabaseService
      .getClient()
      .from('device_fingerprints')
      .insert([
        {
          user_id: userId,
          fingerprint_hash: fingerprintHash,
          fingerprint_data: fingerprint,
        },
      ]);

    const { error } = response as { error: unknown };

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error creating device fingerprint:', error);
      throw new Error(
        `Failed to create device fingerprint: ${errorObj.message || 'Unknown error'}`,
      );
    }
  }

  async getDeviceFingerprintByHash(fingerprintHash: string): Promise<unknown> {
    const response = await this.supabaseService
      .getClient()
      .from('device_fingerprints')
      .select('*')
      .eq('fingerprint_hash', fingerprintHash)
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { code?: string; message?: string };
      if (errorObj.code === 'PGRST116') {
        return null; // Fingerprint not found
      }
      this.logger.error('Error fetching device fingerprint:', error);
      throw new Error(
        `Failed to fetch device fingerprint: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data;
  }

  // Match operations
  async createMatch(matchData: Partial<Match>): Promise<Match> {
    const response = await this.supabaseService
      .getClient()
      .from('matches')
      .insert([matchData])
      .select()
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error creating match:', error);
      throw new Error(
        `Failed to create match: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as Match;
  }

  async getMatchById(id: string): Promise<Match | null> {
    const response = await this.supabaseService
      .getClient()
      .from('matches')
      .select('*')
      .eq('id', id)
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { code?: string; message?: string };
      if (errorObj.code === 'PGRST116') {
        return null; // Match not found
      }
      this.logger.error('Error fetching match:', error);
      throw new Error(
        `Failed to fetch match: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as Match;
  }

  async updateMatch(id: string, updates: Partial<Match>): Promise<Match> {
    const response = await this.supabaseService
      .getClient()
      .from('matches')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error updating match:', error);
      throw new Error(
        `Failed to update match: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as Match;
  }

  async getOpenMatches(limit: number = 10): Promise<Match[]> {
    const response = await this.supabaseService
      .getClient()
      .from('matches')
      .select('*')
      .eq('status', 'waiting')
      .order('created_at', { ascending: true })
      .limit(limit);

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error fetching open matches:', error);
      throw new Error(
        `Failed to fetch open matches: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return (data as Match[]) || [];
  }

  // Transaction operations
  async createTransaction(
    transactionData: Partial<Transaction>,
  ): Promise<Transaction> {
    const response = await this.supabaseService
      .getClient()
      .from('transactions')
      .insert([transactionData])
      .select()
      .single();

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error creating transaction:', error);
      throw new Error(
        `Failed to create transaction: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return data as Transaction;
  }

  async getUserTransactions(
    userId: string,
    limit: number = 50,
  ): Promise<Transaction[]> {
    const response = await this.supabaseService
      .getClient()
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    const typedResponse = response as { data: unknown; error: unknown };
    const { data, error } = typedResponse;

    if (error) {
      const errorObj = error as { message?: string };
      this.logger.error('Error fetching user transactions:', error);
      throw new Error(
        `Failed to fetch user transactions: ${errorObj.message || 'Unknown error'}`,
      );
    }

    return (data as Transaction[]) || [];
  }

  // Game state operations (Redis-based for real-time performance)
  async setGameState(matchId: string, gameState: GameState): Promise<void> {
    await this.redisService.setGameState(matchId, gameState);
  }

  async getGameState(matchId: string): Promise<GameState | null> {
    return (await this.redisService.getGameState(matchId)) as GameState | null;
  }

  async deleteGameState(matchId: string): Promise<void> {
    await this.redisService.deleteGameState(matchId);
  }

  // Session management
  async setUserSession(sessionId: string, userData: unknown): Promise<void> {
    await this.redisService.setSession(sessionId, userData);
  }

  async getUserSession(sessionId: string): Promise<unknown> {
    return await this.redisService.getSession(sessionId);
  }

  async deleteUserSession(sessionId: string): Promise<void> {
    await this.redisService.deleteSession(sessionId);
  }

  // Matchmaking queue operations
  async addToMatchmakingQueue(
    stakeAmount: number,
    playerId: string,
    playerData: Record<string, any>,
  ): Promise<void> {
    await this.redisService.addToMatchmakingQueue(
      stakeAmount,
      playerId,
      playerData,
    );
  }

  async getFromMatchmakingQueue(stakeAmount: number): Promise<unknown> {
    return await this.redisService.getFromMatchmakingQueue(stakeAmount);
  }

  async removeFromMatchmakingQueue(
    stakeAmount: number,
    playerId: string,
  ): Promise<void> {
    await this.redisService.removeFromMatchmakingQueue(stakeAmount, playerId);
  }

  async getMatchmakingQueueLength(stakeAmount: number): Promise<number> {
    return await this.redisService.getMatchmakingQueueLength(stakeAmount);
  }

  // Player connection tracking
  async setPlayerConnection(
    playerId: string,
    socketId: string,
    matchId?: string,
  ): Promise<void> {
    await this.redisService.setPlayerConnection(playerId, socketId, matchId);
  }

  async getPlayerConnection(playerId: string): Promise<unknown> {
    return await this.redisService.getPlayerConnection(playerId);
  }

  async removePlayerConnection(playerId: string): Promise<void> {
    await this.redisService.removePlayerConnection(playerId);
  }

  // Disconnection timer management
  async setDisconnectionTimer(
    playerId: string,
    matchId: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.redisService.setDisconnectionTimer(playerId, matchId, expiresAt);
  }

  async getDisconnectionTimer(
    playerId: string,
    matchId: string,
  ): Promise<unknown> {
    return await this.redisService.getDisconnectionTimer(playerId, matchId);
  }

  async removeDisconnectionTimer(
    playerId: string,
    matchId: string,
  ): Promise<void> {
    await this.redisService.removeDisconnectionTimer(playerId, matchId);
  }

  // Health checks
  async checkDatabaseHealth(): Promise<{ supabase: boolean; redis: boolean }> {
    const supabaseHealth = await this.checkSupabaseHealth();
    const redisHealth = await this.checkRedisHealth();

    return {
      supabase: supabaseHealth,
      redis: redisHealth,
    };
  }

  private async checkSupabaseHealth(): Promise<boolean> {
    try {
      const response = await this.supabaseService
        .getClient()
        .from('users')
        .select('id')
        .limit(1);

      const { error } = response as { error: unknown };
      return !error;
    } catch (error) {
      this.logger.error('Supabase health check failed:', error);
      return false;
    }
  }

  private async checkRedisHealth(): Promise<boolean> {
    try {
      await this.redisService.ping();
      return true;
    } catch (error) {
      this.logger.error('Redis health check failed:', error);
      return false;
    }
  }

  // Utility methods
  private generateFingerprintHash(fingerprint: DeviceFingerprint): string {
    const fingerprintString = JSON.stringify(fingerprint);
    return crypto.createHash('sha256').update(fingerprintString).digest('hex');
  }
}
