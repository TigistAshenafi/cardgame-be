-- Initial database schema for multiplayer card game platform

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  username VARCHAR(50) UNIQUE NOT NULL,
  phone_number VARCHAR(20) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  token_balance DECIMAL(10,2) DEFAULT 0 CHECK (token_balance >= 0),
  kyc_status VARCHAR(20) DEFAULT 'pending' CHECK (kyc_status IN ('pending', 'approved', 'rejected')),
  kyc_document_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Device fingerprints table
CREATE TABLE device_fingerprints (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  fingerprint_hash VARCHAR(255) NOT NULL,
  fingerprint_data JSONB NOT NULL,
  is_suspicious BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Matches table
CREATE TABLE matches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  creator_id UUID REFERENCES users(id) ON DELETE CASCADE,
  opponent_id UUID REFERENCES users(id) ON DELETE CASCADE,
  stake_amount DECIMAL(10,2) NOT NULL CHECK (stake_amount > 0),
  commission_amount DECIMAL(10,2) NOT NULL CHECK (commission_amount >= 0),
  status VARCHAR(20) DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'completed', 'cancelled')),
  winner_id UUID REFERENCES users(id),
  game_state JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  completed_at TIMESTAMP WITH TIME ZONE
);

-- Game rounds table
CREATE TABLE game_rounds (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 5),
  player1_card INTEGER CHECK (player1_card BETWEEN 1 AND 5),
  player2_card INTEGER CHECK (player2_card BETWEEN 1 AND 5),
  winner_id UUID REFERENCES users(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(match_id, round_number)
);

-- Transactions table
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(20) NOT NULL CHECK (type IN ('purchase', 'stake', 'winnings', 'withdrawal')),
  amount DECIMAL(10,2) NOT NULL,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  payment_reference TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_users_phone_number ON users(phone_number);
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_device_fingerprints_user_id ON device_fingerprints(user_id);
CREATE INDEX idx_device_fingerprints_hash ON device_fingerprints(fingerprint_hash);
CREATE INDEX idx_matches_creator_id ON matches(creator_id);
CREATE INDEX idx_matches_opponent_id ON matches(opponent_id);
CREATE INDEX idx_matches_status ON matches(status);
CREATE INDEX idx_game_rounds_match_id ON game_rounds(match_id);
CREATE INDEX idx_transactions_user_id ON transactions(user_id);
CREATE INDEX idx_transactions_type ON transactions(type);
CREATE INDEX idx_transactions_status ON transactions(status);

-- Row Level Security (RLS) policies
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_fingerprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- Users can only see their own data
CREATE POLICY "Users can view own profile" ON users
  FOR SELECT USING (auth.uid()::text = id::text);

CREATE POLICY "Users can update own profile" ON users
  FOR UPDATE USING (auth.uid()::text = id::text);

-- Device fingerprints policies
CREATE POLICY "Users can view own device fingerprints" ON device_fingerprints
  FOR SELECT USING (auth.uid()::text = user_id::text);

CREATE POLICY "Users can insert own device fingerprints" ON device_fingerprints
  FOR INSERT WITH CHECK (auth.uid()::text = user_id::text);

-- Matches policies
CREATE POLICY "Users can view matches they participate in" ON matches
  FOR SELECT USING (
    auth.uid()::text = creator_id::text OR 
    auth.uid()::text = opponent_id::text
  );

CREATE POLICY "Users can create matches" ON matches
  FOR INSERT WITH CHECK (auth.uid()::text = creator_id::text);

CREATE POLICY "Users can update matches they participate in" ON matches
  FOR UPDATE USING (
    auth.uid()::text = creator_id::text OR 
    auth.uid()::text = opponent_id::text
  );

-- Game rounds policies
CREATE POLICY "Users can view rounds of their matches" ON game_rounds
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM matches 
      WHERE matches.id = game_rounds.match_id 
      AND (matches.creator_id::text = auth.uid()::text OR matches.opponent_id::text = auth.uid()::text)
    )
  );

-- Transactions policies
CREATE POLICY "Users can view own transactions" ON transactions
  FOR SELECT USING (auth.uid()::text = user_id::text);

CREATE POLICY "Users can insert own transactions" ON transactions
  FOR INSERT WITH CHECK (auth.uid()::text = user_id::text);

-- Functions for updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger for users table
CREATE TRIGGER update_users_updated_at 
  BEFORE UPDATE ON users 
  FOR EACH ROW 
  EXECUTE FUNCTION update_updated_at_column();

-- Function to validate match constraints
CREATE OR REPLACE FUNCTION validate_match_constraints()
RETURNS TRIGGER AS $$
BEGIN
  -- Ensure creator and opponent are different
  IF NEW.creator_id = NEW.opponent_id THEN
    RAISE EXCEPTION 'Creator and opponent cannot be the same user';
  END IF;
  
  -- Ensure winner is one of the participants
  IF NEW.winner_id IS NOT NULL AND 
     NEW.winner_id != NEW.creator_id AND 
     NEW.winner_id != NEW.opponent_id THEN
    RAISE EXCEPTION 'Winner must be one of the match participants';
  END IF;
  
  RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger for match validation
CREATE TRIGGER validate_match_constraints_trigger
  BEFORE INSERT OR UPDATE ON matches
  FOR EACH ROW
  EXECUTE FUNCTION validate_match_constraints();

-- Function to calculate commission
CREATE OR REPLACE FUNCTION calculate_commission(stake_amount DECIMAL, commission_rate DECIMAL DEFAULT 0.05)
RETURNS DECIMAL AS $$
BEGIN
  RETURN ROUND(stake_amount * 2 * commission_rate, 2);
END;
$$ language 'plpgsql';

-- Enable realtime for game events
ALTER PUBLICATION supabase_realtime ADD TABLE matches;
ALTER PUBLICATION supabase_realtime ADD TABLE game_rounds;
ALTER PUBLICATION supabase_realtime ADD TABLE transactions;