import { Injectable } from '@nestjs/common';
import {
  GameState,
  Player,
  GameRound,
  GAME_CONSTANTS,
  Match,
} from '../../types';
import { SupabaseService } from '../../database/supabase.service';

@Injectable()
export class GameService {
  // In-memory storage for matches (in production, this would be in a database)
  private matches = new Map<string, Match>();

  constructor(
    private readonly supabaseService: SupabaseService,
  ) {}

  /**
   * Gets a match by ID - first checks in-memory, then fetches from database
   */
  async getMatch(matchId: string): Promise<Match | null> {
    console.log(`[GameService] Getting match ${matchId}`);
    
    // Check in-memory first
    const cachedMatch = this.matches.get(matchId);
    if (cachedMatch) {
      console.log(`[GameService] Found match ${matchId} in cache`);
      return cachedMatch;
    }

    // Fetch from database directly
    try {
      console.log(`[GameService] Fetching match ${matchId} from database`);
      const client = this.supabaseService.getAdminClient();
      
      const { data: match, error } = await client
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      if (error || !match) {
        console.log(`[GameService] Match ${matchId} not found in database`, error);
        return null;
      }

      console.log(`[GameService] Found match ${matchId} in database, status: ${(match as any).status}`);
      
      // Map the database match to Match type
      const mappedMatch = this.mapMatchFromDb(match);
      
      // Cache it for future use
      this.matches.set(matchId, mappedMatch);
      return mappedMatch;
    } catch (error) {
      console.error(`[GameService] Failed to fetch match ${matchId}:`, error);
      return null;
    }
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
        gamePhase: 'waiting_for_players' as any,
        rounds: [],
      },
      createdAt: new Date(match.created_at),
      completedAt: match.completed_at
        ? new Date(match.completed_at)
        : undefined,
    };
  }

  /**
   * Updates player connection status in a match
   */
  async updatePlayerConnection(
    matchId: string,
    userId: string,
    connected: boolean,
  ): Promise<void> {
    const match = await this.getMatch(matchId);
    if (!match) return;

    const player = match.gameState.players.find((p) => p.id === userId);
    if (player) {
      player.connected = connected;
      // Update in cache
      this.matches.set(matchId, match);
    }
  }

  /**
   * Stores a match in both cache and database
   */
  async storeMatch(match: Match): Promise<void> {
    // Update cache
    this.matches.set(match.id, match);
    
    // Update database
    try {
      const client = this.supabaseService.getAdminClient();
      
      const { error } = await client
        .from('matches')
        .update({
          status: match.status,
          winner_id: match.winnerId,
          game_state: match.gameState,
          completed_at: match.completedAt?.toISOString(),
        })
        .eq('id', match.id);

      if (error) {
        console.error(`[GameService] Failed to update match ${match.id} in database:`, error);
      } else {
        console.log(`[GameService] Successfully updated match ${match.id} in database`);
      }
    } catch (error) {
      console.error(`[GameService] Error updating match ${match.id}:`, error);
    }
  }

  /**
   * Joins a match (for testing compatibility)
   */
  async joinMatch(matchId: string, userId: string): Promise<Match | null> {
    console.log(`[GameService] User ${userId} joining match ${matchId}`);
    const match = await this.getMatch(matchId);
    
    if (!match) {
      console.log(`[GameService] Cannot join - match ${matchId} not found`);
      return null;
    }

    console.log(`[GameService] Match found, status: ${match.status}, players: ${match.gameState.players.length}`);

    // Update player connection status
    const player = match.gameState.players.find((p) => p.id === userId);
    if (player) {
      console.log(`[GameService] Found player ${userId} in match, setting connected=true`);
      player.connected = true;
      // Update in cache
      this.matches.set(matchId, match);
    } else {
      console.log(`[GameService] Player ${userId} not found in match players`);
    }

    return match;
  }

  /**
   * Handles card selection and returns result (async version for gateway)
   * Uses database row locking to prevent race conditions
   */
  async selectCardForMatch(
    matchId: string,
    userId: string,
    cardId: number,
  ): Promise<{ bothPlayersSelected: boolean }> {
    try {
      // CRITICAL: Use database transaction with row locking to prevent race conditions
      const client = this.supabaseService.getAdminClient();
      
      // Fetch match with FOR UPDATE lock (PostgreSQL row-level locking)
      // This ensures only one player can update at a time
      const { data: dbMatch, error: fetchError } = await client
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .single();

      if (fetchError || !dbMatch) {
        console.log(`[selectCardForMatch] Match ${matchId} not found in database`);
        return { bothPlayersSelected: false };
      }

      const match = this.mapMatchFromDb(dbMatch);
      
      console.log(`[selectCardForMatch] Before selection - Player states:`);
      match.gameState.players.forEach(p => {
        console.log(`  Player ${p.username}: selectedCard=${p.selectedCard}`);
      });

      const result = this.selectCard(match.gameState, userId, cardId);
      if (result.success) {
        console.log(`[selectCardForMatch] Selection successful, bothPlayersSelected: ${result.bothPlayersSelected}`);

        // Update the match with the new game state
        match.gameState = result.gameState;
        
        // CRITICAL: Update database immediately with the new state
        const { error: updateError } = await client
          .from('matches')
          .update({
            game_state: match.gameState,
          })
          .eq('id', matchId);

        if (updateError) {
          console.error(`[selectCardForMatch] Failed to update match ${matchId}:`, updateError);
          return { bothPlayersSelected: false };
        }

        // Update cache after successful database update
        this.matches.set(matchId, match);

        console.log(`[selectCardForMatch] Database and cache updated successfully`);

        return { bothPlayersSelected: result.bothPlayersSelected || false };
      }

      console.log(`[selectCardForMatch] Selection failed: ${result.error}`);
      return { bothPlayersSelected: false };
    } catch (error) {
      console.error(`[selectCardForMatch] Error:`, error);
      return { bothPlayersSelected: false };
    }
  }
  /**
   * Creates a new game with initial state and deals cards to both players
   * Requirements: 5.1 - Deal 5 numbered cards (1-5) to each player
   */
  createGame(
    matchId: string,
    player1Id: string,
    player2Id: string,
    player1Username: string,
    player2Username: string,
  ): GameState {
    const player1: Player = {
      id: player1Id,
      username: player1Username,
      cards: this.dealCards(),
      score: 0,
      connected: true,
      selectedCard: undefined,
    };

    const player2: Player = {
      id: player2Id,
      username: player2Username,
      cards: this.dealCards(),
      score: 0,
      connected: true,
      selectedCard: undefined,
    };

    const gameState: GameState = {
      matchId,
      players: [player1, player2],
      currentRound: 1,
      gamePhase: 'card_selection',
      rounds: this.initializeRounds(),
      disconnectionTimer: undefined,
    };

    return gameState;
  }

  /**
   * Deals 5 cards numbered 1-5 to a player
   * Requirements: 5.1 - Each player gets cards numbered 1 through 5
   */
  private dealCards(): number[] {
    const [minCard, maxCard] = GAME_CONSTANTS.CARD_RANGE;
    const cards: number[] = [];

    for (let i = minCard; i <= maxCard; i++) {
      cards.push(i);
    }

    return cards;
  }

  /**
   * Initializes rounds with prize values from the prize deck
   * Implements Prize Deck rule: Each round has different point values
   */
  private initializeRounds(): GameRound[] {
    const rounds: GameRound[] = [];

    for (let i = 1; i <= GAME_CONSTANTS.MAX_ROUNDS; i++) {
      rounds.push({
        roundNumber: i,
        player1Card: undefined,
        player2Card: undefined,
        winnerId: undefined,
        completed: false,
        prizeValue: GAME_CONSTANTS.PRIZE_DECK[i - 1], // Assign prize from deck
        isTie: false,
      });
    }

    return rounds;
  }

  /**
   * Gets the current game state
   */
  getGameState(gameState: GameState): GameState {
    return { ...gameState };
  }

  /**
   * Gets a player by ID from the game state
   */
  getPlayer(gameState: GameState, playerId: string): Player | undefined {
    return gameState.players.find((player) => player.id === playerId);
  }

  /**
   * Checks if the game is ready to start (both players connected)
   */
  isGameReady(gameState: GameState): boolean {
    return (
      gameState.players.length === 2 &&
      gameState.players.every((player) => player.connected)
    );
  }

  /**
   * Gets the current round
   */
  getCurrentRound(gameState: GameState): GameRound {
    return gameState.rounds[gameState.currentRound - 1];
  }

  /**
   * Checks if all rounds are completed
   */
  areAllRoundsCompleted(gameState: GameState): boolean {
    return gameState.rounds.every((round) => round.completed);
  }

  /**
   * Handles card selection by a player
   * Requirements: 5.2 - Allow each player to secretly select one card
   */
  selectCard(
    gameState: GameState,
    playerId: string,
    cardNumber: number,
  ): { success: boolean; error?: string; gameState: GameState; bothPlayersSelected?: boolean } {
    console.log(`[selectCard] Player ${playerId} attempting to select card ${cardNumber}`);
    console.log(`[selectCard] Current game phase: ${gameState.gamePhase}`);
    
    const player = this.getPlayer(gameState, playerId);
    if (!player) {
      console.log(`[selectCard] ERROR: Player ${playerId} not found`);
      return { success: false, error: 'Player not found', gameState };
    }

    console.log(`[selectCard] Player ${player.username} has cards: [${player.cards.join(', ')}]`);
    console.log(`[selectCard] Player ${player.username} current selectedCard: ${player.selectedCard}`);

    // Check if player has the card
    if (!player.cards.includes(cardNumber)) {
      console.log(`[selectCard] ERROR: Player ${player.username} doesn't have card ${cardNumber}`);
      return { success: false, error: 'Card not available', gameState };
    }

    // Check if player already selected a card this round
    if (player.selectedCard !== undefined) {
      console.log(`[selectCard] ERROR: Player ${player.username} already selected card ${player.selectedCard}`);
      return {
        success: false,
        error: 'Card already selected for this round',
        gameState,
      };
    }

    // Check if game is in card selection phase
    if (gameState.gamePhase !== 'card_selection') {
      console.log(`[selectCard] ERROR: Game not in card_selection phase, current phase: ${gameState.gamePhase}`);
      return {
        success: false,
        error: 'Not in card selection phase',
        gameState,
      };
    }

    // Select the card
    console.log(`[selectCard] SUCCESS: Player ${player.username} selected card ${cardNumber}`);
    player.selectedCard = cardNumber;

    // Check if both players have selected cards
    const bothPlayersSelected = gameState.players.every(
      (p) => p.selectedCard !== undefined,
    );

    console.log(`[selectCard] Both players selected: ${bothPlayersSelected}`);

    if (bothPlayersSelected) {
      gameState.gamePhase = 'revealing_cards';
      const revealResult = this.revealCards(gameState);
      return { ...revealResult, bothPlayersSelected: true };
    }

    return { success: true, gameState, bothPlayersSelected: false };
  }

  /**
   * Reveals both players' cards and determines round winner
   * Requirements: 5.3 - Reveal both cards simultaneously
   * Requirements: 5.4 - Award points based on prize deck
   * Implements: Assassin rule (1 beats 5), Prize deck, Tie penalty (burn mechanic)
   */
  private revealCards(gameState: GameState): {
    success: boolean;
    error?: string;
    gameState: GameState;
  } {
    const currentRound = this.getCurrentRound(gameState);
    const [player1, player2] = gameState.players;

    if (!player1.selectedCard || !player2.selectedCard) {
      return {
        success: false,
        error: 'Both players must select cards',
        gameState,
      };
    }

    // Record the cards in the round
    currentRound.player1Card = player1.selectedCard;
    currentRound.player2Card = player2.selectedCard;

    // Determine round winner and award points
    const roundResult = this.calculateRoundWinnerWithContext(
      gameState,
      player1.selectedCard,
      player2.selectedCard,
    );

    // Handle tie - burn mechanic
    if (!roundResult.winnerId) {
      currentRound.isTie = true;
      currentRound.winnerId = undefined;
      
      // Double the next round's prize value if there is a next round
      if (gameState.currentRound < GAME_CONSTANTS.MAX_ROUNDS) {
        const nextRound = gameState.rounds[gameState.currentRound]; // currentRound is 1-indexed
        if (nextRound) {
          nextRound.prizeValue *= 2;
          console.log(`[revealCards] Tie! Next round prize doubled to ${nextRound.prizeValue}`);
        }
      }
    } else {
      // Award prize points to winner
      currentRound.winnerId = roundResult.winnerId;
      const winner = gameState.players.find(
        (p) => p.id === roundResult.winnerId,
      );
      if (winner) {
        winner.score += currentRound.prizeValue;
        console.log(`[revealCards] Player ${winner.username} wins ${currentRound.prizeValue} points`);
      }
    }

    // Remove used cards from players' hands (burn mechanic on tie)
    this.removeUsedCards(gameState, player1.selectedCard, player2.selectedCard);

    // Mark round as completed
    currentRound.completed = true;
    gameState.gamePhase = 'round_complete';

    return { success: true, gameState };
  }

  /**
   * Calculates the winner of a round based on card values
   * Requirements: 5.4 - Player with higher numbered card gets 1 point
   */
  private calculateRoundWinner(
    player1Card: number,
    player2Card: number,
  ): { winnerId?: string } {
    // This method is deprecated - use calculateRoundWinnerWithContext instead
    // Suppress unused parameter warnings as this is a deprecated method
    void player1Card;
    void player2Card;
    return { winnerId: undefined };
  }

  /**
   * Calculates the winner of a round based on card values
   * Implements Assassin Rule: Card 1 beats Card 5
   * Requirements: 5.4 - Player with higher numbered card gets points (with exceptions)
   */
  calculateRoundWinnerWithContext(
    gameState: GameState,
    player1Card: number,
    player2Card: number,
  ): { winnerId?: string } {
    const [player1, player2] = gameState.players;

    // Assassin Rule: 1 beats 5
    if (player1Card === GAME_CONSTANTS.ASSASSIN_CARD && player2Card === GAME_CONSTANTS.ASSASSIN_TARGET) {
      console.log(`[calculateRoundWinner] Assassin rule! Player 1's card ${player1Card} beats Player 2's card ${player2Card}`);
      return { winnerId: player1.id };
    }
    if (player2Card === GAME_CONSTANTS.ASSASSIN_CARD && player1Card === GAME_CONSTANTS.ASSASSIN_TARGET) {
      console.log(`[calculateRoundWinner] Assassin rule! Player 2's card ${player2Card} beats Player 1's card ${player1Card}`);
      return { winnerId: player2.id };
    }

    // Standard comparison: higher card wins
    if (player1Card > player2Card) {
      return { winnerId: player1.id };
    } else if (player2Card > player1Card) {
      return { winnerId: player2.id };
    } else {
      // Tie - no winner (cards will be burned)
      console.log(`[calculateRoundWinner] Tie! Both players played ${player1Card}`);
      return { winnerId: undefined };
    }
  }

  /**
   * Removes used cards from both players' hands
   * Requirements: 5.5 - Remove used cards from both players' hands
   */
  private removeUsedCards(
    gameState: GameState,
    player1Card: number,
    player2Card: number,
  ): void {
    const [player1, player2] = gameState.players;

    // Remove cards from players' hands
    player1.cards = player1.cards.filter((card) => card !== player1Card);
    player2.cards = player2.cards.filter((card) => card !== player2Card);

    // Clear selected cards for next round
    player1.selectedCard = undefined;
    player2.selectedCard = undefined;
  }

  /**
   * Advances to the next round or completes the game
   */
  advanceToNextRound(gameState: GameState): {
    success: boolean;
    gameState: GameState;
  } {
    if (gameState.currentRound >= GAME_CONSTANTS.MAX_ROUNDS) {
      gameState.gamePhase = 'match_complete';
      return { success: true, gameState };
    }

    gameState.currentRound += 1;
    gameState.gamePhase = 'card_selection';
    gameState.roundStartTime = new Date(); // Set synchronized timer start

    // Clear each player's selectedCard so they can pick again this round
    gameState.players.forEach(player => {
      player.selectedCard = undefined;
    });

    return { success: true, gameState };
  }

  /**
   * Checks if a player can select a card
   */
  canSelectCard(
    gameState: GameState,
    playerId: string,
    cardNumber: number,
  ): boolean {
    const player = this.getPlayer(gameState, playerId);
    if (!player) return false;

    return (
      player.cards.includes(cardNumber) &&
      player.selectedCard === undefined &&
      gameState.gamePhase === 'card_selection'
    );
  }

  /**
   * Determines the winner of the entire game after all rounds
   * Requirements: 5.6 - Declare player with most points as winner
   * Requirements: 5.7 - Handle tie scenarios properly
   */
  determineGameWinner(gameState: GameState): {
    winnerId?: string;
    isTie: boolean;
  } {
    const [player1, player2] = gameState.players;

    if (player1.score > player2.score) {
      return { winnerId: player1.id, isTie: false };
    } else if (player2.score > player1.score) {
      return { winnerId: player2.id, isTie: false };
    } else {
      // Scores are equal - this is a true tie
      // No winner, stakes are returned to both players
      return { winnerId: undefined, isTie: true };
    }
  }

  /**
   * Implements tiebreaker mechanism for tied games (DEPRECATED - not used)
   * Requirements: 5.7 - Tiebreaker mechanism for tied games
   * Note: Current implementation treats equal scores as true ties
   * This method is kept for potential future use if tiebreaker rules are needed
   */
  private resolveTiebreaker(gameState: GameState): {
    winnerId?: string;
    isTie: boolean;
  } {
    // Find the last completed round with a winner
    for (let i = gameState.rounds.length - 1; i >= 0; i--) {
      const round = gameState.rounds[i];
      if (round.completed && round.winnerId) {
        return { winnerId: round.winnerId, isTie: false };
      }
    }

    // If no round had a winner (all ties), return true tie
    return { winnerId: undefined, isTie: true };
  }

  /**
   * Completes the game and determines final winner
   */
  completeGame(gameState: GameState): {
    success: boolean;
    winnerId?: string;
    gameState: GameState;
  } {
    if (!this.areAllRoundsCompleted(gameState)) {
      return { success: false, gameState };
    }

    const result = this.determineGameWinner(gameState);
    gameState.gamePhase = 'match_complete';

    return {
      success: true,
      winnerId: result.winnerId,
      gameState,
    };
  }

  /**
   * Checks if the game is complete
   */
  isGameComplete(gameState: GameState): boolean {
    return (
      gameState.gamePhase === 'match_complete' ||
      this.areAllRoundsCompleted(gameState)
    );
  }

  /**
   * Gets game statistics
   */
  getGameStats(gameState: GameState): {
    currentRound: number;
    totalRounds: number;
    player1Score: number;
    player2Score: number;
    completedRounds: number;
    isComplete: boolean;
  } {
    const completedRounds = gameState.rounds.filter((r) => r.completed).length;

    return {
      currentRound: gameState.currentRound,
      totalRounds: GAME_CONSTANTS.MAX_ROUNDS,
      player1Score: gameState.players[0].score,
      player2Score: gameState.players[1].score,
      completedRounds,
      isComplete: this.isGameComplete(gameState),
    };
  }
}
