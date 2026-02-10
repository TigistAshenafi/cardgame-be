-- Add payment_method column to transactions table for better tracking

ALTER TABLE transactions 
ADD COLUMN payment_method JSONB;

-- Add comment to explain the column
COMMENT ON COLUMN transactions.payment_method IS 'Payment method details for purchase and withdrawal transactions. Supported types: bank_transfer, digital_wallet';

-- Create index for querying by payment method type
CREATE INDEX idx_transactions_payment_method_type ON transactions ((payment_method->>'type'));
