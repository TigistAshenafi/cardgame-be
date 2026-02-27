import {
  Injectable,
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { TokensService } from '../tokens/tokens.service';
import {
  Match,
  GameState,
  GamePhase,
  GameRound,
  GAME_CONSTANTS,
} from '../../types';

@Injectable()
export class MatchmakingService {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly tokensService: TokensService,
  ) {}

  /**
   * Create a new match with stake setting
   * @param creatorId - The user ID creating the match
   * @param stakeAmount - The stake amount for the match
   * @returns Created match
   */
  async createMatch(creatorId: string, stakeAmount: number): Promise<Match> {
    // Validate stake amount
    if (stakeAmount < GAME_CONSTANTS.MIN_STAKE_AMOUNT) {
      throw new BadRequestException(
        `Stake amount must be at least ${GAME_CONSTANTS.MIN_STAKE_AMOUNT}`,
      );
    }

    if (stakeAmount > GAME_CONSTANTS.MAX_STAKE_AMOUNT) {
      throw new BadRequestException(
        `Stake amount cannot exceed ${GAME_CONSTANTS.MAX_STAKE_AMOUNT}`,
      );
    }

    // Check if user has sufficient balance
    console.log(`[MatchmakingService] Checking balance for user: ${creatorId}, stake: ${stakeAmount}`);
    const currentBalance = await this.tokensService.getBalance(creatorId);
    console.log(`[MatchmakingService] Current balance: ${currentBalance}`);
    
    const hasSufficientBalance =
      await this.tokensService.validateSufficientBalance(
        creatorId,
        stakeAmount,
      );

    console.log(`[MatchmakingService] Has sufficient balance: ${hasSufficientBalance}`);
    
    if (!hasSufficientBalance) {
      throw new BadRequestException(`Insufficient token balance for stake. Required: ${stakeAmount}, Available: ${currentBalance}`);
    }

    const client = this.supabaseService.getAdminClient();

    try {
      // Deduct stake from creator's balance
      await this.tokensService.deductStake(creatorId, stakeAmount);

      // Calculate commission amount
      const commissionAmount =
        this.tokensService.calculateCommission(stakeAmount);

      // Create initial game state
      const gameState: GameState = {
        matchId: '', // Will be set after match creation
        players: [],
        currentRound: 0,
        gamePhase: 'waiting_for_players',
        rounds: [],
      };

      // Create match record
      const response = await client
        .from('matches')
        .insert({
          creator_id: creatorId,
          stake_amount: stakeAmount,
          commission_amount: commissionAmount,
          status: 'waiting',
          game_state: gameState,
        })
        .select()
        .single();

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: match, error: matchError } = typedResponse;

      if (matchError) {
        // Refund the stake if match creation fails
        await this.tokensService.awardWinnings(creatorId, stakeAmount, 0); // No commission for refund
        throw new InternalServerErrorException(
          `Failed to create match: ${(matchError as Error).message}`,
        );
      }

      // Update game state with match ID
      const matchData = match as { id: string };
      gameState.matchId = matchData.id;
      const { error: updateError } = await client
        .from('matches')
        .update({ game_state: gameState })
        .eq('id', matchData.id);

      if (updateError) {
        throw new InternalServerErrorException(
          `Failed to update match game state: ${(updateError as Error).message}`,
        );
      }

      return this.mapMatchFromDb(match);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Match creation failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Join an existing match with stake validation
   * @param matchId - The match ID to join
   * @param playerId - The user ID joining the match
   * @returns Updated match
   */
  async joinMatch(matchId: string, playerId: string): Promise<Match> {
    const client = this.supabaseService.getAdminClient();

    try {
      // Get the match
      const response = await client
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: match, error: fetchError } = typedResponse;

      if (fetchError || !match) {
        throw new NotFoundException('Match not found');
      }

      // Cast match to proper type for safe access
      const matchData = match as {
        status: string;
        creator_id: string;
        opponent_id?: string;
        stake_amount: number;
      };

      // Validate match state
      if (matchData.status !== 'waiting') {
        throw new BadRequestException('Match is not available for joining');
      }

      if (matchData.creator_id === playerId) {
        throw new BadRequestException('Cannot join your own match');
      }

      if (matchData.opponent_id) {
        throw new BadRequestException('Match is already full');
      }

      // Check if user has sufficient balance for the stake
      const hasSufficientBalance =
        await this.tokensService.validateSufficientBalance(
          playerId,
          matchData.stake_amount,
        );

      if (!hasSufficientBalance) {
        throw new BadRequestException('Insufficient token balance for stake');
      }

      // Deduct stake from joining player's balance
      await this.tokensService.deductStake(playerId, matchData.stake_amount);

      // Update match with opponent and automatically start the game
      const updatedMatch = await this.startGameAutomatically(
        matchId,
        matchData.creator_id,
        playerId,
      );

      return updatedMatch;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Match joining failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Get available matches for joining (excludes user's own matches)
   * @param userId - Optional user ID to exclude their own matches
   * @param limit - Maximum number of matches to return
   * @returns Array of available matches
   */
  async getAvailableMatches(
    limit: number = 20,
    userId?: string,
  ): Promise<Match[]> {
    const client = this.supabaseService.getAdminClient();

    try {
      let query = client
        .from('matches')
        .select('*')
        .eq('status', 'waiting')
        .is('opponent_id', null)
        .order('created_at', { ascending: false })
        .limit(limit);

      // Exclude user's own matches if userId is provided
      if (userId) {
        query = query.neq('creator_id', userId);
      }

      const { data: matches, error } = await query;

      if (error) {
        throw new InternalServerErrorException(
          `Failed to fetch available matches: ${(error as Error).message}`,
        );
      }

      // Fetch creator usernames for all matches
      if (matches && matches.length > 0) {
        const creatorIds = matches.map((m: any) => m.creator_id);
        const { data: users } = await client
          .from('users')
          .select('id, username')
          .in('id', creatorIds);

        const userMap = new Map(
          (users || []).map((u: any) => [u.id, u.username]),
        );

        // Enrich matches with creator usernames
        return matches.map((match) => {
          const mappedMatch = this.mapMatchFromDb(match);
          const creatorUsername = userMap.get(
            (match as any).creator_id,
          ) as string;
          if (
            creatorUsername &&
            mappedMatch.gameState.players.length === 0
          ) {
            mappedMatch.gameState.players = [
              {
                id: mappedMatch.creatorId,
                username: creatorUsername,
                cards: [],
                score: 0,
                connected: false,
              },
            ];
          }
          return mappedMatch;
        });
      }

      return matches.map(this.mapMatchFromDb);
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Available matches retrieval failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Get match by ID
   * @param matchId - The match ID
   * @returns Match details
   */
  async getMatch(matchId: string): Promise<Match> {
    const client = this.supabaseService.getAdminClient();

    try {
      const response = await client
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: match, error } = typedResponse;

      if (error || !match) {
        throw new NotFoundException('Match not found');
      }

      return this.mapMatchFromDb(match);
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Match retrieval failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Get matches for a specific user
   * @param userId - The user ID
   * @param limit - Maximum number of matches to return
   * @returns Array of user's matches
   */
  async getUserMatches(userId: string, limit: number = 50): Promise<Match[]> {
    const client = this.supabaseService.getAdminClient();

    try {
      const { data: matches, error } = await client
        .from('matches')
        .select('*')
        .or(`creator_id.eq.${userId},opponent_id.eq.${userId}`)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        throw new InternalServerErrorException(
          `Failed to fetch user matches: ${(error as Error).message}`,
        );
      }

      return matches.map(this.mapMatchFromDb);
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `User matches retrieval failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Cancel a match (only if waiting for opponent)
   * @param matchId - The match ID to cancel
   * @param userId - The user ID requesting cancellation
   * @returns Cancelled match
   */
  async cancelMatch(matchId: string, userId: string): Promise<Match> {
    const client = this.supabaseService.getAdminClient();

    try {
      // Get the match
      const response = await client
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: match, error: fetchError } = typedResponse;

      if (fetchError || !match) {
        throw new NotFoundException('Match not found');
      }

      // Cast match to proper type for safe access
      const matchData = match as {
        creator_id: string;
        status: string;
        stake_amount: number;
      };

      // Validate cancellation permissions
      if (matchData.creator_id !== userId) {
        throw new BadRequestException(
          'Only match creator can cancel the match',
        );
      }

      if (matchData.status !== 'waiting') {
        throw new BadRequestException(
          'Can only cancel matches waiting for opponent',
        );
      }

      // Update match status to cancelled
      const updateResponse = await client
        .from('matches')
        .update({
          status: 'cancelled',
        })
        .eq('id', matchId)
        .select()
        .single();

      const typedUpdateResponse = updateResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: cancelledMatch, error: updateError } = typedUpdateResponse;

      if (updateError) {
        throw new InternalServerErrorException(
          `Failed to cancel match: ${(updateError as Error).message}`,
        );
      }

      // Refund the stake to the creator
      await this.tokensService.awardWinnings(userId, matchData.stake_amount, 0); // No commission for refund

      return this.mapMatchFromDb(cancelledMatch);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Match cancellation failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Automatically start a game when two players join a match
   * @param matchId - The match ID
   * @param creatorId - The creator's user ID
   * @param opponentId - The opponent's user ID
   * @returns Updated match with game initialized
   */
  private async startGameAutomatically(
    matchId: string,
    creatorId: string,
    opponentId: string,
  ): Promise<Match> {
    const client = this.supabaseService.getAdminClient();

    try {
      // Get user details for both players
      const response = await client
        .from('users')
        .select('id, username')
        .in('id', [creatorId, opponentId]);

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: users, error: usersError } = typedResponse;

      if (usersError || !users || (users as unknown[]).length !== 2) {
        throw new InternalServerErrorException(
          'Failed to fetch player details',
        );
      }

      const usersArray = users as { id: string; username: string }[];

      const creatorUser = usersArray.find((u) => u.id === creatorId) as {
        id: string;
        username: string;
      };
      const opponentUser = usersArray.find((u) => u.id === opponentId) as {
        id: string;
        username: string;
      };

      if (!creatorUser || !opponentUser) {
        throw new InternalServerErrorException('Player details not found');
      }

      // Get the match to retrieve stake_amount
      const matchResponse = await client
        .from('matches')
        .select('stake_amount')
        .eq('id', matchId)
        .single();

      const typedMatchResponse = matchResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: matchData, error: matchError } = typedMatchResponse;

      if (matchError || !matchData) {
        throw new InternalServerErrorException('Failed to fetch match details');
      }

      const match = matchData as { stake_amount: number };

      // Calculate total pot and commission (both players' stakes)
      const totalPot = match.stake_amount * 2;
      const commissionAmount =
        this.tokensService.calculateCommission(totalPot);

      // Initialize game state with both players
      const gameState: GameState = {
        matchId: matchId,
        players: [
          {
            id: creatorId,
            username: creatorUser.username,
            cards: this.dealCards(),
            score: 0,
            connected: true,
            acknowledgedRules: false,
          },
          {
            id: opponentId,
            username: opponentUser.username,
            cards: this.dealCards(),
            score: 0,
            connected: true,
            acknowledgedRules: false,
          },
        ],
        currentRound: 1,
        gamePhase: 'card_selection',
        rounds: this.initializeRounds(),
        rulesAcknowledged: [], // No timer starts until both players acknowledge rules
      };

      // Update match with opponent, active status, total pot, corrected commission, and initialize game
      const updateResponse = await client
        .from('matches')
        .update({
          opponent_id: opponentId,
          status: 'active',
          stake_amount: totalPot,
          commission_amount: commissionAmount,
          game_state: gameState,
        })
        .eq('id', matchId)
        .select()
        .single();

      const typedUpdateResponse = updateResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: updatedMatch, error: updateError } = typedUpdateResponse;

      if (updateError) {
        // Refund the stake if game initialization fails
        await this.tokensService.awardWinnings(opponentId, 0, 0); // This will be handled by the calling method
        throw new InternalServerErrorException(
          `Failed to start game automatically: ${(updateError as Error).message}`,
        );
      }

      return this.mapMatchFromDb(updatedMatch);
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Automatic game start failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Deal 5 cards (numbered 1-5) to a player
   * @returns Array of card numbers [1, 2, 3, 4, 5]
   */
  private dealCards(): number[] {
    return Array.from({ length: GAME_CONSTANTS.MAX_ROUNDS }, (_, i) => i + 1);
  }

  /**
   * Initialize empty rounds for the game
   * @returns Array of empty game rounds
   */
  private initializeRounds(): GameRound[] {
    return Array.from({ length: GAME_CONSTANTS.MAX_ROUNDS }, (_, i) => ({
      roundNumber: i + 1,
      player1Card: undefined,
      player2Card: undefined,
      winnerId: undefined,
      completed: false,
      prizeValue: GAME_CONSTANTS.PRIZE_DECK[i],
      isTie: false,
    }));
  }

  /**
   * Map database match record to Match interface
   */
  private mapMatchFromDb(dbMatch: unknown): Match {
    const match = dbMatch as {
      id: string;
      creator_id: string;
      opponent_id?: string;
      stake_amount: number;
      commission_amount: number;
      status: string;
      winner_id?: string;
      game_state?: unknown;
      created_at: string;
      completed_at?: string;
    };

    return {
      id: match.id,
      creatorId: match.creator_id,
      opponentId: match.opponent_id,
      stakeAmount: match.stake_amount,
      commissionAmount: match.commission_amount,
      status: match.status as 'waiting' | 'active' | 'completed' | 'cancelled',
      winnerId: match.winner_id,
      gameState: (match.game_state as GameState) || {
        matchId: match.id,
        players: [],
        currentRound: 0,
        gamePhase: 'waiting_for_players' as GamePhase,
        rounds: [],
      },
      createdAt: new Date(match.created_at),
      completedAt: match.completed_at
        ? new Date(match.completed_at)
        : undefined,
    };
  }

  /**
   * Clean up expired waiting matches (older than 30 minutes)
   * Automatically cancels and refunds stakes
   */
  async cleanupExpiredMatches(): Promise<number> {
    const client = this.supabaseService.getAdminClient();
    
    try {
      // Calculate cutoff time (30 minutes ago)
      const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
      
      console.log(`[MatchmakingService] Cleaning up matches older than ${thirtyMinutesAgo.toISOString()}`);
      
      // Find all waiting matches older than 30 minutes
      const { data: expiredMatches, error: fetchError } = await client
        .from('matches')
        .select('*')
        .eq('status', 'waiting')
        .is('opponent_id', null)
        .lt('created_at', thirtyMinutesAgo.toISOString());

      if (fetchError) {
        console.error('[MatchmakingService] Error fetching expired matches:', fetchError);
        return 0;
      }

      if (!expiredMatches || expiredMatches.length === 0) {
        console.log('[MatchmakingService] No expired matches found');
        return 0;
      }

      console.log(`[MatchmakingService] Found ${expiredMatches.length} expired matches to clean up`);

      let cleanedCount = 0;

      // Cancel each expired match and refund stake
      for (const match of expiredMatches) {
        try {
          const matchData = match as {
            id: string;
            creator_id: string;
            stake_amount: number;
          };

          console.log(`[MatchmakingService] Cancelling expired match ${matchData.id}, refunding ${matchData.stake_amount} tokens to ${matchData.creator_id}`);

          // Update match status to cancelled
          const { error: updateError } = await client
            .from('matches')
            .update({ 
              status: 'cancelled',
              completed_at: new Date().toISOString()
            })
            .eq('id', matchData.id);

          if (updateError) {
            console.error(`[MatchmakingService] Error cancelling match ${matchData.id}:`, updateError);
            continue;
          }

          // Refund stake to creator (no commission for expired matches)
          await this.tokensService.awardWinnings(
            matchData.creator_id,
            matchData.stake_amount,
            0, // No commission for refund
          );

          cleanedCount++;
          console.log(`[MatchmakingService] Successfully cleaned up match ${matchData.id}`);
        } catch (error) {
          console.error(`[MatchmakingService] Error processing expired match:`, error);
        }
      }

      console.log(`[MatchmakingService] Cleanup complete: ${cleanedCount} matches cancelled and refunded`);
      return cleanedCount;
    } catch (error) {
      console.error('[MatchmakingService] Error in cleanupExpiredMatches:', error);
      return 0;
    }
  }
}
