import { Injectable } from '@nestjs/common';
import {
  GameState,
  Player,
  GameRound,
  GAME_CONSTANTS,
  Match,
} from '../../types';

@Injectable()
export class GameService {
  // In-memory storage for matches (in production, this would be in a database)
  private matches = new Map<string, Match>();

  /**
   * Gets a match by ID
   */
  getMatch(matchId: string): Promise<Match | null> {
    return Promise.resolve(this.matches.get(matchId) || null);
  }

  /**
   * Updates player connection status in a match
   */
  updatePlayerConnection(
    matchId: string,
    userId: string,
    connected: boolean,
  ): Promise<void> {
    const match = this.matches.get(matchId);
    if (!match) return Promise.resolve();

    const player = match.gameState.players.find((p) => p.id === userId);
    if (player) {
      player.connected = connected;
    }
    return Promise.resolve();
  }

  /**
   * Stores a match
   */
  storeMatch(match: Match): Promise<void> {
    this.matches.set(match.id, match);
    return Promise.resolve();
  }

  /**
   * Joins a match (for testing compatibility)
   */
  joinMatch(matchId: string, userId: string): Promise<Match | null> {
    const match = this.matches.get(matchId);
    if (!match) return Promise.resolve(null);

    // Update player connection status
    const player = match.gameState.players.find((p) => p.id === userId);
    if (player) {
      player.connected = true;
    }

    return Promise.resolve(match);
  }

  /**
   * Handles card selection and returns result (async version for gateway)
   */
  selectCardForMatch(
    matchId: string,
    userId: string,
    cardId: number,
  ): Promise<{ bothPlayersSelected: boolean }> {
    const match = this.matches.get(matchId);
    if (!match) {
      return Promise.resolve({ bothPlayersSelected: false });
    }

    const result = this.selectCard(match.gameState, userId, cardId);
    if (result.success) {
      // Update the stored match
      this.matches.set(matchId, { ...match, gameState: result.gameState });

      // Check if both players have selected cards
      const bothPlayersSelected = result.gameState.players.every(
        (p) => p.selectedCard !== undefined,
      );

      return Promise.resolve({ bothPlayersSelected });
    }

    return Promise.resolve({ bothPlayersSelected: false });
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
   * Initializes empty rounds for the game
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
  ): { success: boolean; error?: string; gameState: GameState } {
    const player = this.getPlayer(gameState, playerId);
    if (!player) {
      return { success: false, error: 'Player not found', gameState };
    }

    // Check if player has the card
    if (!player.cards.includes(cardNumber)) {
      return { success: false, error: 'Card not available', gameState };
    }

    // Check if player already selected a card this round
    if (player.selectedCard !== undefined) {
      return {
        success: false,
        error: 'Card already selected for this round',
        gameState,
      };
    }

    // Check if game is in card selection phase
    if (gameState.gamePhase !== 'card_selection') {
      return {
        success: false,
        error: 'Not in card selection phase',
        gameState,
      };
    }

    // Select the card
    player.selectedCard = cardNumber;

    // Check if both players have selected cards
    const bothPlayersSelected = gameState.players.every(
      (p) => p.selectedCard !== undefined,
    );

    if (bothPlayersSelected) {
      gameState.gamePhase = 'revealing_cards';
      return this.revealCards(gameState);
    }

    return { success: true, gameState };
  }

  /**
   * Reveals both players' cards and determines round winner
   * Requirements: 5.3 - Reveal both cards simultaneously
   * Requirements: 5.4 - Award 1 point to player with higher card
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

    if (roundResult.winnerId) {
      currentRound.winnerId = roundResult.winnerId;
      const winner = gameState.players.find(
        (p) => p.id === roundResult.winnerId,
      );
      if (winner) {
        winner.score += 1;
      }
    }

    // Remove used cards from players' hands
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
   * Calculates round winner with game state context
   */
  calculateRoundWinnerWithContext(
    gameState: GameState,
    player1Card: number,
    player2Card: number,
  ): { winnerId?: string } {
    const [player1, player2] = gameState.players;

    if (player1Card > player2Card) {
      return { winnerId: player1.id };
    } else if (player2Card > player1Card) {
      return { winnerId: player2.id };
    } else {
      // Tie - no winner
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
   * Requirements: 5.7 - Implement tiebreaker mechanism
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
      // Tie - implement tiebreaker mechanism
      const tiebreakerResult = this.resolveTiebreaker(gameState);
      return tiebreakerResult;
    }
  }

  /**
   * Implements tiebreaker mechanism for tied games
   * Requirements: 5.7 - Tiebreaker mechanism for tied games
   * Tiebreaker rule: Player who won the last round wins the game
   * If no clear last round winner, player who won the most recent round wins
   * If still tied, player1 wins (arbitrary but consistent)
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

    // If no round had a winner (all ties), player1 wins by default
    return { winnerId: gameState.players[0].id, isTie: false };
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
