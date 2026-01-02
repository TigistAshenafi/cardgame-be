import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SupabaseService } from './supabase.service';
import { RedisService } from './redis.service';
import { DatabaseService } from './database.service';

@Module({
  imports: [ConfigModule],
  providers: [SupabaseService, RedisService, DatabaseService],
  exports: [SupabaseService, RedisService, DatabaseService],
})
export class DatabaseModule {}
