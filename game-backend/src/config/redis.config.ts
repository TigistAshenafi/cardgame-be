import { registerAs } from '@nestjs/config';

export default registerAs('redis', () => ({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD,
  db: parseInt(process.env.REDIS_DB || '0', 10),
  retryDelayOnFailover: 100,
  enableReadyCheck: false,
  maxRetriesPerRequest: null,
  lazyConnect: true,
  // Session management configuration
  sessionTtl: parseInt(process.env.SESSION_TTL || '86400', 10), // 24 hours in seconds
  // Matchmaking queue configuration
  matchmakingTtl: parseInt(process.env.MATCHMAKING_TTL || '300', 10), // 5 minutes in seconds
}));
