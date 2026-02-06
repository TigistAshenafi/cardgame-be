import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MatchmakingService } from './modules/matchmaking/matchmaking.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Configure CORS for production - Allow all origins for now
  app.enableCors({
    origin: true, // Allow all origins temporarily
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  const port = process.env.PORT || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(`Application is running on port: ${port}`);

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

