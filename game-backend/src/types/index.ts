/* eslint-disable @typescript-eslint/no-empty-object-type */
// Core shared types for the multiplayer card game platform

export interface User {
  id: string;
  username: string;
  phoneNumber: string;
  tokenBalance: number;
  kycStatus: 'pending' | 'approved' | 'rejected';
  kycDocumentUrl?: string;
  isAdmin?: boolean;
  freeMatchesRemaining?: number;
  createdAt: Date;
  updatedAt: Date;
}

// Re-export database types for convenience
export * from './database.types';

export interface DeviceFingerprint {
  userAgent: string;
  screenResolution: string;
  timezone: string;
  language: string;
  platform: string;
  webglRenderer: string;
  canvasFingerprint: string;
  audioFingerprint: string;
}

export interface Match {
  id: string;
  creatorId: string;
  opponentId?: string;
  stakeAmount: number;
  commissionAmount: number;
  status: 'waiting' | 'active' | 'completed' | 'cancelled';
  winnerId?: string;
  gameState: GameState;
  isFree?: boolean;
  createdAt: Date;
  completedAt?: Date;
}

export interface GameState {
  matchId: string;
  players: Player[];
  currentRound: number;
  gamePhase: GamePhase;
  rounds: GameRound[];
  disconnectionTimer?: DisconnectionTimer;
  roundStartTime?: Date; // Timestamp when current round started (for synchronized timer)
  rulesAcknowledged?: string[]; // Array of player IDs who have acknowledged the rules
}

export interface Player {
  id: string;
  username: string;
  cards: number[];
  score: number;
  connected: boolean;
  selectedCard?: number;
  acknowledgedRules?: boolean; // Track if player has seen and acknowledged rules
}

export interface GameRound {
  roundNumber: number;
  player1Card?: number;
  player2Card?: number;
  winnerId?: string;
  completed: boolean;
  prizeValue: number; // Points awarded to winner of this round
  isTie?: boolean; // Track if round ended in a tie
}

export interface DisconnectionTimer {
  playerId: string;
  expiresAt: Date;
}

export type GamePhase =
  | 'waiting_for_players'
  | 'dealing_cards'
  | 'card_selection'
  | 'revealing_cards'
  | 'round_complete'
  | 'match_complete';

export interface Transaction {
  id: string;
  userId: string;
  type: 'purchase' | 'stake' | 'winnings' | 'withdrawal';
  amount: number;
  status: 'pending' | 'completed' | 'failed';
  paymentReference?: string;
  createdAt: Date;
}

export interface GameEvent {
  type: GameEventType;
  matchId: string;
  playerId?: string;
  data: any;
  timestamp: Date;
}

export type GameEventType =
  | 'PLAYER_JOINED'
  | 'PLAYER_LEFT'
  | 'CARD_SELECTED'
  | 'CARDS_REVEALED'
  | 'ROUND_COMPLETE'
  | 'MATCH_COMPLETE'
  | 'MATCH_UPDATE'
  | 'MATCH_CANCELLED'
  | 'PLAYER_DISCONNECTED'
  | 'PLAYER_RECONNECTED'
  | 'TIMER_STARTED'
  | 'TIMER_EXPIRED';

// Authentication types
export interface UserCredentials {
  username: string;
  phoneNumber: string;
  password: string;
  deviceFingerprint: DeviceFingerprint;
  cloudflareToken?: string;
}

export interface LoginCredentials {
  phoneNumber: string;
  password: string;
  deviceFingerprint: DeviceFingerprint;
  cloudflareToken?: string;
}

export interface AuthResult {
  success: boolean;
  user?: User;
  token?: string;
  error?: string;
}

export interface JwtPayload {
  sub: string; // user ID
  username: string;
  phoneNumber: string;
  kycStatus: 'pending' | 'approved' | 'rejected';
  iat?: number; // issued at
  exp?: number; // expires at
}

export interface DeviceVerification {
  isValid: boolean;
  isSuspicious: boolean;
  reason?: string;
}

export interface ChallengeToken {
  token: string;
  expiresAt: Date;
}

// Payment types
export interface PaymentMethod {
  type: 'bank_transfer' | 'digital_wallet';
  details: any;
}

export interface WithdrawalRequest {
  id: string;
  userId: string;
  amount: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  paymentMethod: PaymentMethod;
  createdAt: Date;
}

// API Response types
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

// Socket.IO event types
export interface ServerToClientEvents {
  gameEvent: (event: GameEvent) => void;
  matchUpdate: (match: Match) => void;
  playerJoined: (player: Player) => void;
  playerLeft: (playerId: string) => void;
  cardSelected: (playerId: string) => void;
  cardsRevealed: (round: GameRound) => void;
  roundComplete: (round: GameRound) => void;
  matchComplete: (match: Match) => void;
  disconnectionTimer: (timer: DisconnectionTimer) => void;
  reconnectionPrompt: (data: {
    userId: string;
    matchId: string;
    attempt: number;
    maxAttempts: number;
  }) => void;
  error: (error: string) => void;
  connected: (data: { userId: string; username: string }) => void;
  gameStateSync: (data: {
    match: Match;
    timestamp: number;
    syncReason: string;
  }) => void;
  gameStateSynchronization: (data: {
    match: Match;
    timestamp: Date;
    syncReason: string;
  }) => void;
  ping: (data: { timestamp: number }) => void;
  pong: (data?: { timestamp: number }) => void;
  freeMatchCreated: (data: { matchId: string; creatorUsername: string; createdAt: Date }) => void;
}

export interface ClientToServerEvents {
  joinMatch: (matchId: string) => void;
  leaveMatch: (matchId: string) => void;
  selectCard: (data: { matchId: string; cardId: number }) => void;
  acknowledgeRules: (matchId: string) => void;
  reconnect: (matchId: string) => void;
  ping: () => void;
  pong: () => void;
  requestGameStateSync: (matchId: string) => void;
}

export interface InterServerEvents {
  // Events between server instances (for scaling)
  ping: () => void;
}

export interface SocketData {
  userId: string;
  username: string;
  matchId?: string;
}

// Validation types
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

// Configuration types
export interface GameConfig {
  maxRounds: number;
  cardRange: [number, number]; // [min, max] card values
  reconnectionTimeoutMs: number;
  commissionRate: number; // percentage for game matches
}

// Constants
export const GAME_CONSTANTS = {
  MAX_ROUNDS: 5,
  CARD_RANGE: [1, 5] as [number, number],
  RECONNECTION_TIMEOUT_MS: 3 * 60 * 1000, // 3 minutes
  DEFAULT_COMMISSION_RATE: 0.10, // 10% game commission
  WITHDRAWAL_COMMISSION_RATE: 0.05, // 5% withdrawal commission
  MIN_STAKE_AMOUNT: 2,
  MAX_STAKE_AMOUNT: 1000,
  PRIZE_DECK: [2, 3, 3, 4, 5] as const, // Points for rounds 1-5
  ASSASSIN_CARD: 1, // Card 1 beats card 5 (Assassin rule)
  ASSASSIN_TARGET: 5, // Card 5 is beaten by card 1
} as const;
