import { GameState, DeviceFingerprint, PaymentMethod } from './index';

// Database types for Supabase operations
// These types represent the actual database schema

export interface DbUser {
  id: string;
  username: string;
  phone_number: string;
  token_balance: number;
  kyc_status: 'pending' | 'approved' | 'rejected';
  kyc_document_url?: string;
  created_at: string;
  updated_at: string;
}

export interface DbUserProfile {
  id: string;
  username: string;
  phone_number: string;
  token_balance: number;
  kyc_status: 'pending' | 'approved' | 'rejected';
  kyc_document_url?: string;
  created_at: string;
  updated_at: string;
}

export interface DbTransaction {
  id: string;
  user_id: string;
  type: 'purchase' | 'stake' | 'winnings' | 'withdrawal';
  amount: number;
  status: 'pending' | 'completed' | 'failed';
  payment_reference?: string;
  created_at: string;
}

export interface DbWithdrawalRequest {
  id: string;
  user_id: string;
  amount: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  payment_method: PaymentMethod;
  created_at: string;
}

export interface DbMatch {
  id: string;
  creator_id: string;
  opponent_id?: string;
  stake_amount: number;
  commission_amount: number;
  status: 'waiting' | 'active' | 'completed' | 'cancelled';
  winner_id?: string;
  game_state: GameState;
  created_at: string;
  completed_at?: string;
}

export interface DbDeviceFingerprint {
  id: string;
  user_id: string;
  fingerprint_hash: string;
  fingerprint_data: DeviceFingerprint;
  is_suspicious: boolean;
  created_at: string;
}

export interface DbGameRound {
  id: string;
  match_id: string;
  round_number: number;
  player1_card: number;
  player2_card: number;
  winner_id?: string;
  created_at: string;
}

// Supabase response types
export interface SupabaseResponse<T> {
  data: T | null;
  error: {
    message: string;
    details?: string;
    hint?: string;
    code?: string;
  } | null;
}

export interface SupabaseQueryBuilder<T> {
  select(columns?: string): SupabaseQueryBuilder<T>;
  insert(values: Partial<T>): SupabaseQueryBuilder<T>;
  update(values: Partial<T>): SupabaseQueryBuilder<T>;
  eq(column: keyof T, value: unknown): SupabaseQueryBuilder<T>;
  single(): Promise<SupabaseResponse<T>>;
  limit(count: number): SupabaseQueryBuilder<T>;
  order(
    column: keyof T,
    options?: { ascending?: boolean },
  ): SupabaseQueryBuilder<T>;
}
