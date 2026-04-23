-- Add free_matches_remaining to users table
-- New users get 3 free matches to play against admin users
ALTER TABLE users ADD COLUMN IF NOT EXISTS free_matches_remaining INTEGER DEFAULT 3 CHECK (free_matches_remaining >= 0);

-- Mark matches that were played as free (stake_amount = 0 and is_free = true)
ALTER TABLE matches ADD COLUMN IF NOT EXISTS is_free BOOLEAN DEFAULT FALSE;

-- Allow stake_amount = 0 for free matches (original constraint was stake_amount > 0)
ALTER TABLE matches DROP CONSTRAINT IF EXISTS matches_stake_amount_check;
ALTER TABLE matches ADD CONSTRAINT matches_stake_amount_check CHECK (stake_amount >= 0);
