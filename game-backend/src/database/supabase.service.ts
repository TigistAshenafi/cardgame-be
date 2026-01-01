import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { SupabaseResponse } from '../types/database.types';

@Injectable()
export class SupabaseService implements OnModuleInit {
  private supabase: SupabaseClient<any>;
  private adminSupabase: SupabaseClient<any>;

  constructor(private configService: ConfigService) {}

  onModuleInit() {
    const supabaseUrl = this.configService.getOrThrow<string>(
      'database.supabaseUrl',
    );
    const supabaseAnonKey = this.configService.getOrThrow<string>(
      'database.supabaseAnonKey',
    );
    const supabaseServiceKey = this.configService.getOrThrow<string>(
      'database.supabaseServiceKey',
    );

    // Client for user operations (with RLS)
    this.supabase = createClient(
      supabaseUrl,
      supabaseAnonKey,
    ) as SupabaseClient<any>;

    // Admin client for service operations (bypasses RLS)
    this.adminSupabase = createClient(
      supabaseUrl,
      supabaseServiceKey,
    ) as SupabaseClient<any>;
  }

  getClient(): SupabaseClient<any> {
    return this.supabase;
  }

  getAdminClient(): SupabaseClient<any> {
    return this.adminSupabase;
  }

  // Helper method to execute queries with error handling
  async executeQuery<T>(
    query: Promise<SupabaseResponse<T>>,
    errorMessage: string = 'Database operation failed',
  ): Promise<T> {
    const { data, error } = await query;
    if (error) {
      throw new Error(`${errorMessage}: ${error.message}`);
    }
    if (data === null) {
      throw new Error(`${errorMessage}: No data returned`);
    }
    return data;
  }

  // Helper method for transactions
  async executeTransaction<T>(
    operations: ((client: SupabaseClient<any>) => Promise<T>)[],
  ): Promise<T[]> {
    const results: T[] = [];
    // Note: Supabase doesn't have native transaction support
    // This is a simplified implementation - in production, consider using database functions
    for (const operation of operations) {
      try {
        const result = await operation(this.adminSupabase);
        results.push(result);
      } catch (error) {
        // In a real transaction, we would rollback here
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        throw new Error(`Transaction failed: ${errorMessage}`);
      }
    }

    return results;
  }
}
