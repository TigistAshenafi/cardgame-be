import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MatchmakingService } from './modules/matchmaking/matchmaking.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Configure CORS - Use environment variable for production
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const nodeEnv = process.env.NODE_ENV || 'development';

  // Build allowed origins list — always include FRONTEND_URL plus any
  // extra origins from CORS_ORIGIN (comma-separated)
  const extraOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

  const baseOrigins: (string | RegExp)[] = [
    frontendUrl,
    'http://localhost:3000',
    'http://localhost:3001',
    /\.vercel\.app$/,       // all Vercel preview/prod deployments
    /\.pages\.dev$/,        // all Cloudflare Pages deployments
    ...extraOrigins,
  ];

  const allowedOrigins = nodeEnv === 'production' ? baseOrigins : [
    ...baseOrigins,
    'http://localhost:3000',
    'http://localhost:3001',
  ];

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);
      
      // Check if origin is in allowed list or matches regex
      const isAllowed = allowedOrigins.some(allowed => {
        if (typeof allowed === 'string') {
          return origin === allowed;
        }
        return allowed.test(origin);
      });
      
      if (isAllowed) {
        callback(null, true);
      } else {
        console.warn(`CORS blocked origin: ${origin}`);
        callback(new Error('Not allowed by CORS'), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  const port = process.env.PORT || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(`Application is running on port: ${port}`);
  console.log(`Environment: ${nodeEnv}`);
  console.log(`CORS allowed origins:`, allowedOrigins);

  // Set up periodic cleanup of expired matches (every 5 minutes)
  const matchmakingService = app.get(MatchmakingService);
  
  // Run cleanup immediately on startup
  console.log('[Cleanup] Running initial expired matches cleanup...');
  await matchmakingService.cleanupExpiredMatches();
  
  // Schedule cleanup every 5 minutes
  setInterval(async () => {
    console.log('[Cleanup] Running scheduled expired matches cleanup...');
    try {
      await matchmakingService.cleanupExpiredMatches();
    } catch (error) {
      console.error('[Cleanup] Error during scheduled cleanup:', error);
    }
  }, 5 * 60 * 1000); // 5 minutes
  
  console.log('[Cleanup] Scheduled cleanup task registered (runs every 5 minutes)');
}
void bootstrap();

