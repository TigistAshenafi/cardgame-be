import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';
import {
  ServerToClientEvents,
  ClientToServerEvents,
  InterServerEvents,
  SocketData,
  Match,
  Player,
  GameRound,
  DisconnectionTimer,
  GAME_CONSTANTS,
} from '../../types';
import { GameService } from '../game/game.service';
import { TokensService } from '../tokens/tokens.service';

@Injectable()
@WebSocketGateway({
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  namespace: '/game',
})
export class GameGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >;

  private readonly logger = new Logger(GameGateway.name);

  constructor(
    private readonly gameService: GameService,
    private readonly tokensService: TokensService,
  ) {}

  // Player-to-socket mapping for connection management
  private playerSockets = new Map<string, Socket>();

  // Track admin socket IDs for free match notifications
  private adminSockets = new Set<string>();

  // Match-to-players mapping for room management
  private matchPlayers = new Map<string, Set<string>>();

  // Disconnection timers for handling reconnections
  // Requirements: 6.1, 6.2, 6.3, 6.4 - 3-minute reconnection timer management
  private disconnectionTimers = new Map<string, NodeJS.Timeout>();
  private disconnectedPlayers = new Map<
    string,
    { matchId: string; disconnectedAt: Date; gameState?: any }
  >();

  // Server-side round selection timers — auto-select lowest card when time runs out
  private roundTimers = new Map<string, NodeJS.Timeout>();

  /**
   * Handles new client connections
   * Requirements: 9.1 - Connection event handling
   */
  handleConnection(client: Socket): void {
    this.logger.log(`Client connected: ${client.id}`);

    // Extract user information from authentication token or handshake
    const userId = this.extractUserIdFromSocket(client);
    const username = this.extractUsernameFromSocket(client);

    if (!userId || !username) {
      this.logger.warn(`Connection rejected - missing user info: ${client.id}`);
      client.emit('error', 'Authentication required');
      client.disconnect();
      return;
    }

    // Store socket data
    client.data = {
      userId,
      username,
    };

    // Map player to socket for easy lookup
    this.playerSockets.set(userId, client);

    // Track admin sockets for free match notifications
    const isAdmin = client.handshake?.query?.isAdmin === 'true';
    if (isAdmin) {
      this.adminSockets.add(userId);
      this.logger.log(`Admin ${username} (${userId}) connected`);
    }

    this.logger.log(
      `Player ${username} (${userId}) connected with socket ${client.id}`,
    );
  }

  /**
   * Enhanced disconnection handler that starts timer and preserves state
   * Requirements: 6.1 - Start timer and preserve state on disconnection
   */
  handleDisconnect(client: Socket): void {
    const socketData = client.data as
      | { userId?: string; username?: string; matchId?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;
    const matchId = socketData?.matchId;

    this.logger.log(`Client disconnected: ${client.id} (User: ${username})`);

    if (userId) {
      // Remove from player-socket mapping
      this.playerSockets.delete(userId);
      // Remove from admin tracking
      this.adminSockets.delete(userId);

      // If player was in an active match, start the 3-minute reconnection timer
      // Requirement 1: start timer on disconnection during a match
      if (matchId) {
        this.logger.log(
          `Player ${username} disconnected from match ${matchId} - starting 3-minute reconnection timer`,
        );

        // Preserve current game state for restoration on reconnect
        this.gameService.getMatch(matchId).then((match) => {
          const gameState = match?.gameState ?? undefined;
          this.startDisconnectionTimer(userId, matchId, gameState);
        });

        // Notify the opponent immediately
        this.broadcastToMatch(matchId, 'gameEvent', {
          type: 'PLAYER_DISCONNECTED',
          matchId,
          playerId: userId,
          data: {
            username,
            timerStarted: true,
            timeoutMs: GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
          },
          timestamp: new Date(),
        });
      }
    }
  }

  /**
   * Handles player joining a match
   * Requirements: 9.1 - Player-to-socket mapping
   */
  @SubscribeMessage('joinMatch')
  async handleJoinMatch(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;

    if (!userId || !username) {
      client.emit('error', 'User not authenticated');
      return;
    }

    this.logger.log(`Player ${username} joining match ${matchId}`);

    // Call GameService to join the match
    const match = await this.gameService.joinMatch(matchId, userId);
    if (!match) {
      client.emit('error', 'Match not found');
      return;
    }

    // Add player to match room
    await client.join(matchId);
    if (client.data) {
      const socketData = client.data as { matchId?: string };
      socketData.matchId = matchId;
    }

    // Track match players
    if (!this.matchPlayers.has(matchId)) {
      this.matchPlayers.set(matchId, new Set());
    }
    this.matchPlayers.get(matchId)!.add(userId);

    // Send match data to the joining player
    client.emit('matchUpdate', match);

    // Notify other players in the match
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'PLAYER_JOINED',
      matchId,
      playerId: userId,
      data: { username },
      timestamp: new Date(),
    });

    // Also broadcast the updated match state to all players in the room
    this.broadcastToMatch(matchId, 'matchUpdate', match);

    this.logger.log(`Player ${username} successfully joined match ${matchId}`);
  }

  /**
   * Handles player leaving a match
   */
  @SubscribeMessage('leaveMatch')
  async handleLeaveMatch(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;

    if (!userId || !username) {
      client.emit('error', 'User not authenticated');
      return;
    }

    this.logger.log(`Player ${username} leaving match ${matchId}`);

    // Remove from match room
    await client.leave(matchId);
    if (client.data) {
      const socketData = client.data as { matchId?: string };
      socketData.matchId = undefined;
    }

    // Remove from match tracking
    this.removePlayerFromMatch(matchId, userId);

    // Notify other players
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'PLAYER_LEFT',
      matchId,
      playerId: userId,
      data: { username },
      timestamp: new Date(),
    });

    this.logger.log(`Player ${username} left match ${matchId}`);
  }

  /**
   * Handles rules acknowledgment from players
   */
  @SubscribeMessage('acknowledgeRules')
  async handleAcknowledgeRules(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;

    if (!userId || !username) {
      this.logger.error('User not authenticated for acknowledgeRules');
      return;
    }

    this.logger.log(`[acknowledgeRules] Player ${username} acknowledged rules in match ${matchId}`);

    const match = await this.gameService.getMatch(matchId);
    if (!match) {
      this.logger.error(`Match ${matchId} not found`);
      return;
    }

    // Initialize rulesAcknowledged array if it doesn't exist
    if (!match.gameState.rulesAcknowledged) {
      match.gameState.rulesAcknowledged = [];
    }

    // Add player to acknowledged list if not already there
    if (!match.gameState.rulesAcknowledged.includes(userId)) {
      match.gameState.rulesAcknowledged.push(userId);
      
      // Update player's acknowledgedRules flag
      const player = match.gameState.players.find(p => p.id === userId);
      if (player) {
        player.acknowledgedRules = true;
      }

      await this.gameService.storeMatch(match);
      this.logger.log(`[acknowledgeRules] Player ${username} added to acknowledged list. Total: ${match.gameState.rulesAcknowledged.length}/2`);
    }

    // Check if both players have acknowledged
    if (match.gameState.rulesAcknowledged.length === 2 && 
        match.gameState.currentRound === 1 && 
        match.gameState.gamePhase === 'card_selection' &&
        !match.gameState.roundStartTime) {
      
      // Start the timer for round 1
      match.gameState.roundStartTime = new Date();
      await this.gameService.storeMatch(match);
      
      this.logger.log(`[acknowledgeRules] Both players acknowledged! Starting round 1 timer at ${match.gameState.roundStartTime}`);

      // Start server-side auto-selection timer for round 1
      this.startRoundTimer(matchId, match.gameState.currentRound);
    }

    // Broadcast updated match state
    this.broadcastGameStateUpdate(matchId, match);
  }

  /**
   * Handles card selection from players
   */
  @SubscribeMessage('selectCard')
  async handleSelectCard(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { matchId: string; cardId: number },
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;

    if (!userId || !username) {
      client.emit('error', 'User not authenticated');
      return;
    }

    const { matchId, cardId } = data;
    this.logger.log(
      `[handleSelectCard] Player ${username} selected card ${cardId} in match ${matchId}`,
    );

    // Call GameService to handle card selection
    const result = await this.gameService.selectCardForMatch(matchId, userId, cardId);
    this.logger.log(`[handleSelectCard] Selection result - bothPlayersSelected: ${result.bothPlayersSelected}`);

    // Broadcast card selection event (without revealing the card)
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'CARD_SELECTED',
      matchId,
      playerId: userId,
      data: { cardSelected: true }, // Don't reveal the actual card
      timestamp: new Date(),
    });

    // Also broadcast the cardSelected event for compatibility
    this.broadcastToMatch(matchId, 'cardSelected', userId);

    // If both players have selected, reveal cards and process round
    if (result.bothPlayersSelected) {
      this.logger.log(`[handleSelectCard] Both players selected cards in match ${matchId}, starting processRound...`);
      
      // Cancel the server-side round timer — both players selected in time
      this.clearRoundTimer(matchId);
      
      // Immediately get and broadcast the updated match state
      const updatedMatch = await this.gameService.getMatch(matchId);
      if (updatedMatch) {
        this.logger.log(`[handleSelectCard] Broadcasting immediate match update - phase: ${updatedMatch.gameState.gamePhase}, round: ${updatedMatch.gameState.currentRound}`);
        this.broadcastGameStateUpdate(matchId, updatedMatch);
      }
      
      try {
        // Process round - this will handle reveals, delays, and advancement
        await this.processRound(matchId);
        this.logger.log(`[handleSelectCard] processRound completed for match ${matchId}`);
      } catch (error) {
        this.logger.error(`[handleSelectCard] Error in processRound for match ${matchId}:`, error);
        this.broadcastToMatch(matchId, 'error', 'Failed to process round');
      }
    } else {
      // Wait for the other player to select their card
      this.logger.log(`[handleSelectCard] Waiting for other player to select their card in match ${matchId}`);
    }
  }

  /**
   * Process round after both players have selected cards
   */
  private async processRound(matchId: string): Promise<void> {
    let match = await this.gameService.getMatch(matchId);
    if (!match) {
      this.logger.error(`Cannot process round - match ${matchId} not found`);
      return;
    }

    this.logger.log(`[processRound] Match ${matchId} - Round ${match.gameState.currentRound} - Processing...`);
    this.logger.log(`[processRound] Match ${matchId} - Current phase: ${match.gameState.gamePhase}`);

    const currentRound = match.gameState.rounds[match.gameState.currentRound - 1];
    
    // Change phase to revealing_cards and broadcast
    match.gameState.gamePhase = 'revealing_cards';
    await this.gameService.storeMatch(match);
    this.logger.log(`[processRound] Match ${matchId} - Phase changed to revealing_cards, broadcasting...`);
    this.broadcastGameStateUpdate(matchId, match);
    
    // Broadcast cards revealed
    this.logger.log(`[processRound] Match ${matchId} - Revealing cards: P1=${currentRound.player1Card}, P2=${currentRound.player2Card}`);
    this.broadcastCardsRevealed(matchId, currentRound);

    // Wait 800ms to show the revealed cards
    await new Promise(resolve => setTimeout(resolve, 800));

    // Refresh match state in case it was updated
    match = await this.gameService.getMatch(matchId);
    if (!match) {
      this.logger.error(`Match ${matchId} disappeared during processing`);
      return;
    }

    // Change phase to round_complete and broadcast
    match.gameState.gamePhase = 'round_complete';
    await this.gameService.storeMatch(match);
    this.logger.log(`[processRound] Match ${matchId} - Phase changed to round_complete, broadcasting...`);
    this.broadcastGameStateUpdate(matchId, match);

    // Broadcast round complete
    const gameStats = this.gameService.getGameStats(match.gameState);
    this.logger.log(`[processRound] Match ${matchId} - Round complete. Scores: P1=${gameStats.player1Score}, P2=${gameStats.player2Score}`);
    this.broadcastRoundComplete(matchId, match.gameState.rounds[match.gameState.currentRound - 1], gameStats);

    // Check if game is complete
    if (this.gameService.isGameComplete(match.gameState)) {
      this.logger.log(`[processRound] Game is complete after round ${match.gameState.currentRound}`);
      
      // Wait 1.5 seconds to show the final round results before showing match completion
      this.logger.log(`[processRound] Waiting 1.5 seconds to display final round results...`);
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      this.logger.log(`[processRound] Now processing match completion...`);
      await this.completeMatch(matchId, match);
    } else {
      // Wait 1 second before starting next round
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Advance to next round
      this.logger.log(`[processRound] Match ${matchId} - Advancing from round ${match.gameState.currentRound}...`);
      const advanceResult = this.gameService.advanceToNextRound(match.gameState);
      
      if (advanceResult.success) {
        match.gameState = advanceResult.gameState;
        
        this.logger.log(`[processRound] Match ${matchId} - Advanced to round ${match.gameState.currentRound}, phase: ${match.gameState.gamePhase}`);
        
        // Check if advancing set the phase to match_complete (happens when at MAX_ROUNDS)
        if (match.gameState.gamePhase === 'match_complete') {
          this.logger.log(`[processRound] Phase changed to match_complete after advancing, processing completion...`);
          await this.completeMatch(matchId, match);
        } else {
          this.logger.log(`[processRound] Match ${matchId} - Player 1 cards: ${match.gameState.players[0].cards.join(',')}, selected: ${match.gameState.players[0].selectedCard}`);
          this.logger.log(`[processRound] Match ${matchId} - Player 2 cards: ${match.gameState.players[1].cards.join(',')}, selected: ${match.gameState.players[1].selectedCard}`);
          
          // Store updated match
          await this.gameService.storeMatch(match);
          
          // Broadcast updated match state for next round
          this.broadcastGameStateUpdate(matchId, match);
          
          this.logger.log(`[processRound] Match ${matchId} - Broadcasted new round state to all players`);

          // Start server-side auto-selection timer for the new round
          this.startRoundTimer(matchId, match.gameState.currentRound);
        }
      } else {
        this.logger.error(`[processRound] Match ${matchId} - Failed to advance to next round`);
      }
    }
  }

  /**
   * Complete a match and process payout
   */
  private async completeMatch(matchId: string, match: Match): Promise<void> {
    // Wait 1 second before showing final results
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const result = this.gameService.determineGameWinner(match.gameState);
    match.winnerId = result.winnerId;
    match.status = 'completed';
    match.gameState.gamePhase = 'match_complete';
    
    this.logger.log(`[completeMatch] ========== MATCH COMPLETE ==========`);
    this.logger.log(`[completeMatch] Match ID: ${matchId}`);
    this.logger.log(`[completeMatch] Winner ID: ${result.winnerId || 'TIE'}`);
    this.logger.log(`[completeMatch] Is Tie: ${result.isTie}`);
    this.logger.log(`[completeMatch] Total pot: ${match.stakeAmount}`);
    
    // Update match in storage first
    await this.gameService.storeMatch(match);
    
    // Broadcast match state update to trigger UI refresh
    this.logger.log(`[completeMatch] Broadcasting match_complete phase to all players...`);
    this.broadcastGameStateUpdate(matchId, match);
    
    // Broadcast match completion event
    this.broadcastMatchComplete(matchId, match, result.winnerId);
    
    // Process payout based on result
    if (result.isTie) {
      // Handle tie - refund both players their stakes
      try {
        const refundPerPlayer = match.stakeAmount / 2; // Each player gets half of total pot
        this.logger.log(`[completeMatch] ========== PROCESSING TIE REFUNDS ==========`);
        this.logger.log(`[completeMatch] Refunding ${refundPerPlayer} tokens to each player`);
        
        const [player1, player2] = match.gameState.players;
        
        // Refund player 1
        await this.tokensService.refundStake(player1.id, refundPerPlayer, match.id);
        this.logger.log(`[completeMatch] Refunded ${refundPerPlayer} tokens to player 1: ${player1.id}`);
        
        // Refund player 2
        await this.tokensService.refundStake(player2.id, refundPerPlayer, match.id);
        this.logger.log(`[completeMatch] Refunded ${refundPerPlayer} tokens to player 2: ${player2.id}`);
        
        this.logger.log(`[completeMatch] ========== TIE REFUNDS SUCCESSFUL ==========`);
      } catch (error) {
        this.logger.error(`[completeMatch] ========== TIE REFUND FAILED ==========`);
        this.logger.error(`[completeMatch] Error:`, error);
        // Continue with match completion even if refund fails
      }
    } else if (match.winnerId) {
      // Handle winner - process normal payout
      try {
        const totalStake = match.stakeAmount; // Already represents total pot (both players' stakes)
        this.logger.log(`[completeMatch] ========== PROCESSING PAYOUT ==========`);
        this.logger.log(`[completeMatch] Total stake: ${totalStake} tokens`);
        this.logger.log(`[completeMatch] Calling tokensService.processMatchConclusion...`);
        
        const payoutResult = await this.tokensService.processMatchConclusion(
          match.winnerId,
          totalStake,
          match.id,
        );
        
        this.logger.log(`[completeMatch] ========== PAYOUT SUCCESSFUL ==========`);
        this.logger.log(`[completeMatch] Commission: ${payoutResult.commission} tokens`);
        this.logger.log(`[completeMatch] Winner received: ${payoutResult.winnings} tokens`);
        this.logger.log(`[completeMatch] Transaction ID: ${payoutResult.transaction.id}`);
      } catch (error) {
        this.logger.error(`[completeMatch] ========== PAYOUT FAILED ==========`);
        this.logger.error(`[completeMatch] Error:`, error);
        // Continue with match completion even if payout fails
      }
    } else {
      this.logger.warn(`[completeMatch] No winner ID and not a tie - unexpected state`);
    }
    
    // Final broadcast to ensure all clients see the match_complete phase
    this.broadcastGameStateUpdate(matchId, match);
    
    this.logger.log(`[completeMatch] Match ${matchId} completed, winner: ${result.winnerId || 'TIE'}`);
    this.logger.log(`[completeMatch] ========================================`);
  }

  /**
   * Enhanced reconnection handler
   * Requirements: 6.2 - Restore game state on successful reconnection
   */
  @SubscribeMessage('reconnect')
  async handleReconnect(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;
    const username = socketData?.username;

    if (!userId || !username) {
      client.emit('error', 'User not authenticated');
      return;
    }

    this.logger.log(
      `Player ${username} attempting to reconnect to match ${matchId}`,
    );

    // Handle the reconnection
    const reconnectionResult = this.handlePlayerReconnection(userId, matchId);

    if (!reconnectionResult.success) {
      client.emit('error', 'Reconnection failed - timer may have expired');
      return;
    }

    // Rejoin the match room
    await client.join(matchId);
    if (client.data) {
      const socketData = client.data as { matchId?: string };
      socketData.matchId = matchId;
    }

    // Update socket mapping
    this.playerSockets.set(userId, client);

    // Update match tracking
    if (!this.matchPlayers.has(matchId)) {
      this.matchPlayers.set(matchId, new Set());
    }
    this.matchPlayers.get(matchId)!.add(userId);

    // Requirement 2: restore the live game state from the source of truth
    const liveMatch = await this.gameService.getMatch(matchId);
    if (liveMatch) {
      // Mark the player as connected in the game state
      const player = liveMatch.gameState.players.find((p) => p.id === userId);
      if (player) {
        player.connected = true;
      }
      client.emit('matchUpdate', liveMatch);
    } else if (reconnectionResult.gameState) {
      // Fall back to preserved state if live match not available
      client.emit('matchUpdate', reconnectionResult.gameState);
    }

    this.logger.log(
      `Player ${username} successfully reconnected to match ${matchId}`,
    );
  }

  /**
   * Start a server-side 30-second timer for a round.
   * When it fires, any player who hasn't selected a card gets their lowest card auto-selected.
   */
  private startRoundTimer(matchId: string, roundNumber: number): void {
    // Clear any existing timer for this match
    this.clearRoundTimer(matchId);

    const ROUND_TIMEOUT_MS = 30_000;

    const timer = setTimeout(async () => {
      this.roundTimers.delete(matchId);
      this.logger.log(`[RoundTimer] Timer expired for match ${matchId} round ${roundNumber} — auto-selecting cards`);

      try {
        const match = await this.gameService.getMatch(matchId);
        if (!match) return;

        // Only act if still in card_selection phase for the same round
        if (match.gameState.gamePhase !== 'card_selection' || match.gameState.currentRound !== roundNumber) {
          this.logger.log(`[RoundTimer] Match ${matchId} already advanced, skipping auto-select`);
          return;
        }

        let anyAutoSelected = false;

        for (const player of match.gameState.players) {
          if (player.selectedCard === undefined && player.cards.length > 0) {
            const lowestCard = Math.min(...player.cards);
            this.logger.log(`[RoundTimer] Auto-selecting card ${lowestCard} for player ${player.username}`);

            const result = await this.gameService.selectCardForMatch(matchId, player.id, lowestCard);
            anyAutoSelected = true;

            // Broadcast that this player's card was auto-selected
            this.broadcastToMatch(matchId, 'gameEvent', {
              type: 'CARD_SELECTED',
              matchId,
              playerId: player.id,
              data: { cardSelected: true, autoSelected: true },
              timestamp: new Date(),
            });
            this.broadcastToMatch(matchId, 'cardSelected', player.id);

            if (result.bothPlayersSelected) {
              // Both selected — process the round
              const updatedMatch = await this.gameService.getMatch(matchId);
              if (updatedMatch) this.broadcastGameStateUpdate(matchId, updatedMatch);
              await this.processRound(matchId);
              return;
            }
          }
        }

        if (anyAutoSelected) {
          // Re-check: maybe the second player was already selected before we looped
          const refreshed = await this.gameService.getMatch(matchId);
          if (refreshed) {
            const allSelected = refreshed.gameState.players.every(p => p.selectedCard !== undefined);
            if (allSelected) {
              this.broadcastGameStateUpdate(matchId, refreshed);
              await this.processRound(matchId);
            }
          }
        }
      } catch (err) {
        this.logger.error(`[RoundTimer] Error during auto-select for match ${matchId}:`, err);
      }
    }, ROUND_TIMEOUT_MS);

    this.roundTimers.set(matchId, timer);
    this.logger.log(`[RoundTimer] Started ${ROUND_TIMEOUT_MS / 1000}s timer for match ${matchId} round ${roundNumber}`);
  }

  /**
   * Clear the round timer for a match (called when both players select before timeout)
   */
  private clearRoundTimer(matchId: string): void {
    const existing = this.roundTimers.get(matchId);
    if (existing) {
      clearTimeout(existing);
      this.roundTimers.delete(matchId);
    }
  }

  /**
   * Broadcasts a game event to all players in a match
   * Requirements: 9.1, 9.2 - Real-time notifications and event broadcasting
   */
  broadcastToMatch<K extends keyof ServerToClientEvents>(
    matchId: string,
    event: K,
    data: Parameters<ServerToClientEvents[K]>[0],
  ): void {
    this.server
      .to(matchId)
      .emit(event, ...([data] as Parameters<ServerToClientEvents[K]>));
    this.logger.debug(`Broadcasted ${event} to match ${matchId}`);
  }

  /**
   * Sends an event to a specific player
   */
  sendToPlayer<K extends keyof ServerToClientEvents>(
    playerId: string,
    event: K,
    data: Parameters<ServerToClientEvents[K]>[0],
  ): void {
    const socket = this.playerSockets.get(playerId);
    if (socket) {
      socket.emit(event, ...([data] as Parameters<ServerToClientEvents[K]>));
      this.logger.debug(`Sent ${event} to player ${playerId}`);
    } else {
      this.logger.warn(
        `Player ${playerId} not connected - cannot send ${event}`,
      );
    }
  }

  /**
   * Notifies all connected admin users about a new free match
   */
  notifyAdminsOfFreeMatch(matchId: string, creatorUsername: string): void {
    const payload = { matchId, creatorUsername, createdAt: new Date() };
    let notified = 0;
    for (const adminId of this.adminSockets) {
      const socket = this.playerSockets.get(adminId);
      if (socket) {
        socket.emit('freeMatchCreated', payload);
        notified++;
      }
    }
    this.logger.log(
      `Notified ${notified} admin(s) of free match ${matchId} by ${creatorUsername}`,
    );
  }

  /**
   * Gets all connected players in a match
   */
  getMatchPlayers(matchId: string): string[] {
    return Array.from(this.matchPlayers.get(matchId) || []);
  }

  /**
   * Checks if a player is connected
   */
  isPlayerConnected(playerId: string): boolean {
    return this.playerSockets.has(playerId);
  }

  /**
   * Gets the socket for a specific player
   */
  getPlayerSocket(playerId: string): Socket | undefined {
    return this.playerSockets.get(playerId);
  }

  /**
   * Removes a player from match tracking
   */
  private removePlayerFromMatch(matchId: string, playerId: string): void {
    const players = this.matchPlayers.get(matchId);
    if (players) {
      players.delete(playerId);
      if (players.size === 0) {
        this.matchPlayers.delete(matchId);
      }
    }
  }

  /**
   * Extracts user ID from socket connection
   * This would typically come from JWT token validation
   */
  private extractUserIdFromSocket(socket: Socket): string | null {
    // In a real implementation, this would validate JWT token from handshake
    // For testing, we'll also check socket.data which is set by tests
    const socketData = socket.data as { userId?: string } | undefined;
    if (socketData?.userId) {
      return socketData.userId;
    }

    // Try to get from handshake query parameters
    const userId = socket.handshake?.query?.userId as string;
    return userId || null;
  }

  /**
   * Extracts username from socket connection
   */
  private extractUsernameFromSocket(socket: Socket): string | null {
    // In a real implementation, this would come from validated JWT token
    // For testing, we'll also check socket.data which is set by tests
    const socketData = socket.data as { username?: string } | undefined;
    if (socketData?.username) {
      return socketData.username;
    }

    // Try to get from handshake query parameters
    const username = socket.handshake?.query?.username as string;
    return username || null;
  }

  // ===== GAME EVENT BROADCASTING METHODS =====
  // Requirements: 9.1, 9.2 - Real-time notifications for card selections, round completion, and game end

  /**
   * Broadcasts when a player selects a card (without revealing the card)
   * Requirements: 9.2 - Real-time notifications for card selections
   */
  broadcastCardSelected(
    matchId: string,
    playerId: string,
    username: string,
  ): void {
    this.broadcastToMatch(matchId, 'cardSelected', playerId);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'CARD_SELECTED',
      matchId,
      playerId,
      data: { username, cardSelected: true },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted card selection for player ${username} in match ${matchId}`,
    );
  }

  /**
   * Broadcasts when both cards are revealed
   * Requirements: 9.2 - Real-time notifications for card selections
   */
  broadcastCardsRevealed(matchId: string, round: GameRound): void {
    this.broadcastToMatch(matchId, 'cardsRevealed', round);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'CARDS_REVEALED',
      matchId,
      data: {
        roundNumber: round.roundNumber,
        player1Card: round.player1Card,
        player2Card: round.player2Card,
        winnerId: round.winnerId,
      },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted cards revealed for round ${round.roundNumber} in match ${matchId}`,
    );
  }

  /**
   * Broadcasts when a round is completed
   * Requirements: 9.2 - Round completion event broadcasting
   */
  broadcastRoundComplete(
    matchId: string,
    round: GameRound,
    gameStats: unknown,
  ): void {
    this.broadcastToMatch(matchId, 'roundComplete', round);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'ROUND_COMPLETE',
      matchId,
      data: {
        round,
        gameStats,
        nextRound: round.roundNumber + 1,
      },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted round ${round.roundNumber} completion in match ${matchId}`,
    );
  }

  /**
   * Broadcasts when the entire match is completed
   * Requirements: 9.2 - Game end event broadcasting
   */
  broadcastMatchComplete(
    matchId: string,
    match: Match,
    winnerId?: string,
  ): void {
    this.broadcastToMatch(matchId, 'matchComplete', match);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'MATCH_COMPLETE',
      matchId,
      data: {
        winnerId,
        finalScore: {
          player1Score: match.gameState.players[0].score,
          player2Score: match.gameState.players[1].score,
        },
        stakeAmount: match.stakeAmount,
        commissionAmount: match.commissionAmount,
      },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted match completion for match ${matchId}, winner: ${winnerId}`,
    );
  }

  /**
   * Broadcasts game state updates to all players in a match
   * Requirements: 9.2 - Real-time game state synchronization
   */
  broadcastGameStateUpdate(matchId: string, gameState: Match): void {
    this.broadcastToMatch(matchId, 'matchUpdate', gameState);
    this.logger.debug(`Broadcasted game state update for match ${matchId}`);
  }

  /**
   * Broadcasts when a player joins the match
   * Requirements: 9.2 - Real-time notifications
   */
  broadcastPlayerJoined(matchId: string, player: Player): void {
    this.broadcastToMatch(matchId, 'playerJoined', player);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'PLAYER_JOINED',
      matchId,
      playerId: player.id,
      data: {
        username: player.username,
        playerCount: this.getMatchPlayers(matchId).length,
      },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted player joined: ${player.username} in match ${matchId}`,
    );
  }

  /**
   * Broadcasts when a player leaves the match
   * Requirements: 9.2 - Real-time notifications
   */
  broadcastPlayerLeft(matchId: string, playerId: string, username: string) {
    this.broadcastToMatch(matchId, 'playerLeft', playerId);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'PLAYER_LEFT',
      matchId,
      playerId,
      data: {
        username,
        playerCount: this.getMatchPlayers(matchId).length,
      },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted player left: ${username} from match ${matchId}`,
    );
  }

  /**
   * Broadcasts error messages to specific players or entire match
   * Requirements: 9.2 - Real-time error notifications
   */
  broadcastError(matchId: string, error: string, playerId?: string): void {
    if (playerId) {
      this.sendToPlayer(playerId, 'error', error);
    } else {
      this.broadcastToMatch(matchId, 'error', error);
    }
    this.logger.warn(`Broadcasted error to match ${matchId}: ${error}`);
  }

  /**
   * Broadcasts match status updates (waiting, active, completed)
   * Requirements: 9.2 - Real-time status notifications
   */
  broadcastMatchStatusUpdate(
    matchId: string,
    status: string,
    data?: Record<string, unknown>,
  ): void {
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'MATCH_UPDATE',
      matchId,
      data: { status, ...(data || {}) },
      timestamp: new Date(),
    });
    this.logger.log(
      `Broadcasted match status update: ${status} for match ${matchId}`,
    );
  }

  // ===== DISCONNECTION HANDLING METHODS =====
  // Requirements: 6.1, 6.2, 6.3, 6.4 - Disconnection timer management and state preservation

  /**
   * Starts a 3-minute disconnection timer for a player
   * Requirements: 6.1 - Start 3-minute reconnection timer on disconnection
   */
  startDisconnectionTimer(
    playerId: string,
    matchId: string,
    gameState?: unknown,
  ): DisconnectionTimer {
    // Clear any existing timer for this player
    this.clearDisconnectionTimer(playerId);

    const disconnectedAt = new Date();
    const expiresAt = new Date(
      disconnectedAt.getTime() + GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
    );

    // Store disconnection info
    this.disconnectedPlayers.set(playerId, {
      matchId,
      disconnectedAt,
      gameState,
    });

    // Create the timer
    const timer = setTimeout(() => {
      this.handleDisconnectionTimeout(playerId, matchId);
    }, GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS);

    this.disconnectionTimers.set(playerId, timer);

    // Create disconnection timer object
    const disconnectionTimer: DisconnectionTimer = {
      playerId,
      expiresAt,
    };

    // Broadcast timer started event
    this.broadcastToMatch(matchId, 'disconnectionTimer', disconnectionTimer);
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'TIMER_STARTED',
      matchId,
      playerId,
      data: {
        expiresAt,
        timeoutMs: GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
      },
      timestamp: new Date(),
    });

    this.logger.log(
      `Started 3-minute disconnection timer for player ${playerId} in match ${matchId}`,
    );
    return disconnectionTimer;
  }

  /**
   * Handles what happens when disconnection timer expires
   * Requirements: 6.3, 6.4 - Declare connected player as winner on timeout
   */
  private handleDisconnectionTimeout(playerId: string, matchId: string): void {
    const disconnectionInfo = this.disconnectedPlayers.get(playerId);
    if (!disconnectionInfo) {
      this.logger.warn(`No disconnection info found for player ${playerId}`);
      return;
    }

    this.logger.log(
      `Disconnection timeout expired for player ${playerId} in match ${matchId}`,
    );

    // Clean up disconnection tracking
    this.clearDisconnectionTimer(playerId);
    this.disconnectedPlayers.delete(playerId);

    // Find the other player in the match to declare as winner
    const matchPlayers = this.getMatchPlayers(matchId);
    const connectedPlayer = matchPlayers.find(
      (id) => id !== playerId && this.isPlayerConnected(id),
    );

    if (connectedPlayer) {
      this.logger.log(
        `Declaring player ${connectedPlayer} as winner due to opponent ${playerId} timeout in match ${matchId}`,
      );

      // Requirement 3 & 4: award full stake to the connected player
      this.gameService.getMatch(matchId).then(async (match) => {
        if (match && match.status === 'active') {
          try {
            // Award the full stake (no commission deduction for disconnection wins)
            const totalStake = match.stakeAmount;
            await this.tokensService.processMatchConclusion(
              connectedPlayer,
              totalStake,
              matchId,
            );

            // Mark match as completed in storage
            match.winnerId = connectedPlayer;
            match.status = 'completed';
            match.gameState.gamePhase = 'match_complete';
            await this.gameService.storeMatch(match);

            this.logger.log(
              `Awarded ${totalStake} tokens to player ${connectedPlayer} (disconnection win)`,
            );
          } catch (error) {
            this.logger.error(
              `Failed to process disconnection payout for match ${matchId}:`,
              error,
            );
          }
        }
      });

      // Broadcast timeout event and declare winner
      this.broadcastToMatch(matchId, 'gameEvent', {
        type: 'TIMER_EXPIRED',
        matchId,
        playerId,
        data: {
          winnerId: connectedPlayer,
          reason: 'opponent_disconnected',
          timeoutDuration: GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS,
        },
        timestamp: new Date(),
      });

      this.broadcastMatchComplete(matchId, { winnerId: connectedPlayer } as any, connectedPlayer);
    } else {
      // No connected players - match should be cancelled
      this.broadcastToMatch(matchId, 'gameEvent', {
        type: 'MATCH_CANCELLED',
        matchId,
        data: { reason: 'all_players_disconnected' },
        timestamp: new Date(),
      });

      this.logger.log(`Match ${matchId} cancelled - all players disconnected`);
    }

    // Remove the match from tracking if no players remain
    this.removePlayerFromMatch(matchId, playerId);
  }

  /**
   * Handles player reconnection within the timeout window
   * Requirements: 6.2 - Restore game state on reconnection within 3 minutes
   */
  handlePlayerReconnection(
    playerId: string,
    matchId: string,
  ): { success: boolean; gameState?: unknown } {
    const disconnectionInfo = this.disconnectedPlayers.get(playerId);

    if (!disconnectionInfo) {
      this.logger.warn(
        `No disconnection info found for reconnecting player ${playerId}`,
      );
      return { success: false };
    }

    if (disconnectionInfo.matchId !== matchId) {
      this.logger.warn(`Match ID mismatch for reconnecting player ${playerId}`);
      return { success: false };
    }

    // Clear the disconnection timer
    this.clearDisconnectionTimer(playerId);

    // Get preserved game state
    const gameState = disconnectionInfo.gameState as unknown;

    // Clean up disconnection tracking
    this.disconnectedPlayers.delete(playerId);

    // Broadcast successful reconnection
    this.broadcastToMatch(matchId, 'gameEvent', {
      type: 'PLAYER_RECONNECTED',
      matchId,
      playerId,
      data: {
        reconnectedAt: new Date(),
        gameStateRestored: !!gameState,
      },
      timestamp: new Date(),
    });

    this.logger.log(
      `Player ${playerId} successfully reconnected to match ${matchId}`,
    );

    return { success: true, gameState };
  }

  /**
   * Clears a disconnection timer for a player
   */
  private clearDisconnectionTimer(playerId: string): void {
    const timer = this.disconnectionTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectionTimers.delete(playerId);
      this.logger.debug(`Cleared disconnection timer for player ${playerId}`);
    }
  }

  /**
   * Preserves game state for a disconnected player
   * Requirements: 6.1, 6.2 - Game state preservation during disconnections
   */
  preserveGameState(playerId: string, gameState: unknown): void {
    const disconnectionInfo = this.disconnectedPlayers.get(playerId);
    if (disconnectionInfo) {
      disconnectionInfo.gameState = gameState;
      this.logger.debug(
        `Preserved game state for disconnected player ${playerId}`,
      );
    }
  }

  /**
   * Checks if a player is currently disconnected but within timeout window
   */
  isPlayerDisconnectedButActive(playerId: string): boolean {
    return this.disconnectedPlayers.has(playerId);
  }

  /**
   * Gets disconnection info for a player
   */
  getDisconnectionInfo(
    playerId: string,
  ):
    | { matchId: string; disconnectedAt: Date; gameState?: unknown }
    | undefined {
    return this.disconnectedPlayers.get(playerId);
  }

  /**
   * Gets remaining time for disconnection timer
   */
  getDisconnectionTimeRemaining(playerId: string): number | null {
    const disconnectionInfo = this.disconnectedPlayers.get(playerId);
    if (!disconnectionInfo) {
      return null;
    }

    const elapsed = Date.now() - disconnectionInfo.disconnectedAt.getTime();
    const remaining = GAME_CONSTANTS.RECONNECTION_TIMEOUT_MS - elapsed;

    return Math.max(0, remaining);
  }

  // ===== ADDITIONAL METHODS FOR TESTING =====

  /**
   * Broadcasts a game event to all players in a match
   * This is an alias for broadcastToMatch with 'gameEvent'
   */
  broadcastGameEvent(matchId: string, event: any): void {
    this.broadcastToMatch(matchId, 'gameEvent', event);
  }

  /**
   * Broadcasts match updates to all players in a match
   * This is an alias for broadcastToMatch with 'matchUpdate'
   */
  broadcastMatchUpdate(matchId: string, match: Match): void {
    this.broadcastToMatch(matchId, 'matchUpdate', match);
  }

  /**
   * Notifies players about a move
   * This is an alias for broadcastToMatch with 'cardSelected'
   */
  notifyPlayerMove(matchId: string, playerId: string): void {
    this.broadcastToMatch(matchId, 'cardSelected', playerId);
  }

  /**
   * Checks if a user is connected
   * This is an alias for isPlayerConnected
   */
  isUserConnected(userId: string): boolean {
    return this.isPlayerConnected(userId);
  }

  /**
   * Gets all connected users
   */
  getConnectedUsers(): Map<string, Socket> {
    return this.playerSockets;
  }

  /**
   * Handles game state synchronization
   */
  @SubscribeMessage('gameStateSync')
  async handleGameStateSync(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;

    if (!userId) {
      client.emit('error', 'User not authenticated');
      return;
    }

    // Get the match from GameService
    const match = await this.gameService.getMatch(matchId);
    if (!match) {
      client.emit('error', 'Match not found');
      return;
    }

    // Check if user is authorized to view this match
    const isAuthorized = match.gameState.players.some((p) => p.id === userId);
    if (!isAuthorized) {
      client.emit('error', 'Not authorized to view this match');
      return;
    }

    client.emit('gameStateSync', {
      match,
      syncReason: 'requested',
    });
  }

  /**
   * DEBUG: Manually trigger round processing
   */
  @SubscribeMessage('debugProcessRound')
  async handleDebugProcessRound(
    @ConnectedSocket() client: Socket,
    @MessageBody() matchId: string,
  ): Promise<void> {
    const socketData = client.data as
      | { userId?: string; username?: string }
      | undefined;
    const userId = socketData?.userId;

    if (!userId) {
      client.emit('error', 'User not authenticated');
      return;
    }

    this.logger.log(`[DEBUG] Manually triggering processRound for match ${matchId}`);
    
    try {
      await this.processRound(matchId);
      this.logger.log(`[DEBUG] processRound completed successfully`);
      client.emit('gameEvent', {
        type: 'MATCH_UPDATE',
        matchId,
        data: { message: 'Round processed manually' },
        timestamp: new Date(),
      });
    } catch (error) {
      this.logger.error(`[DEBUG] Error in processRound:`, error);
      client.emit('error', `Failed to process round: ${error.message}`);
    }
  }

  /**
   * Joins a match - this is an alias for handleJoinMatch for testing
   */
  async joinMatch(matchId: string, userId: string): Promise<void> {
    // This method is for testing compatibility
    // The actual join logic is in handleJoinMatch
    const socket = this.playerSockets.get(userId);
    if (socket) {
      await this.handleJoinMatch(socket, matchId);
    }
  }
}
