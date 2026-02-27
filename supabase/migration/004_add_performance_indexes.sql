-- Performance indexes for load testing
-- Run this in your Supabase SQL editor

-- Index on phone_number for faster lookups during registration
CREATE INDEX IF NOT EXISTS idx_users_phone_number ON users(phone_number);

-- Index on username for faster lookups
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- Index on created_at for sorting and filtering
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);

-- Composite index for common queries
CREATE INDEX IF NOT EXISTS idx_users_phone_kyc ON users(phone_number, kyc_status);

-- Analyze tables to update statistics
ANALYZE users;
