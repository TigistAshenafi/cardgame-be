import { registerAs } from '@nestjs/config';

export default registerAs('database', () => {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL environment variable is required');
  }

  if (!supabaseAnonKey) {
    throw new Error('SUPABASE_ANON_KEY environment variable is required');
  }

  if (!supabaseServiceKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY environment variable is required',
    );
  }

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceKey,
    jwtSecret: process.env.JWT_SECRET || 'your-jwt-secret-key',
    
    // Connection pool configuration
    pool: {
      maxConnections: parseInt(process.env.DB_MAX_CONNECTIONS || '20', 10),
      minConnections: parseInt(process.env.DB_MIN_CONNECTIONS || '5', 10),
      connectionTimeout: parseInt(process.env.DB_CONNECTION_TIMEOUT || '10000', 10),
      idleTimeout: parseInt(process.env.DB_IDLE_TIMEOUT || '30000', 10),
      queryTimeout: parseInt(process.env.DB_QUERY_TIMEOUT || '15000', 10),
    },
    
    // Retry configuration
    retry: {
      maxRetries: parseInt(process.env.DB_RETRY_MAX || '3', 10),
      retryTimeout: parseInt(process.env.DB_RETRY_TIMEOUT || '5000', 10),
      backoff: process.env.DB_RETRY_BACKOFF || 'exponential',
    },
    
    // Health check configuration
    healthCheck: {
      enabled: process.env.DB_HEALTH_CHECK_ENABLED === 'true',
      interval: parseInt(process.env.DB_HEALTH_CHECK_INTERVAL || '30000', 10),
      timeout: parseInt(process.env.DB_HEALTH_CHECK_TIMEOUT || '5000', 10),
    },
  };
});
