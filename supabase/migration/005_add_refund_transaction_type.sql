-- Migration: Add 'refund' transaction type
-- Purpose: Support refunding stakes when matches end in a tie

-- Drop the existing CHECK constraint
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;

-- Add new CHECK constraint with 'refund' included
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check 
  CHECK (type IN ('purchase', 'stake', 'winnings', 'withdrawal', 'refund'));

-- Add comment to explain refund type
COMMENT ON COLUMN transactions.type IS 'Transaction type: purchase (buying tokens), stake (match entry fee), winnings (match payout), withdrawal (cash out), refund (tie game stake return)';
