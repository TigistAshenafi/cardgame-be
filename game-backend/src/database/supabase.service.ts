/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

@Injectable()
export class SupabaseService implements OnModuleInit {
  private supabase: SupabaseClient;
  private adminSupabase: SupabaseClient;

  constructor(private configService: ConfigService) {}

  onModuleInit() {
    const supabaseUrl = this.configService.get<string>('database.supabaseUrl');
    const supabaseAnonKey = this.configService.get<string>(
      'database.supabaseAnonKey',
    );
    const supabaseServiceKey = this.configService.get<string>(
      'database.supabaseServiceKey',
    );

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      throw new Error(
        'Supabase configuration is missing. Please check your environment variables.',
      );
    }

    // Client for user operations (with RLS)
    this.supabase = createClient(supabaseUrl, supabaseAnonKey);

    // Admin client for service operations (bypasses RLS)
    this.adminSupabase = createClient(supabaseUrl, supabaseServiceKey);
  }

  getClient(): SupabaseClient {
    return this.supabase;
  }

  getAdminClient(): SupabaseClient {
    return this.adminSupabase;
  }

  // Helper method to execute queries with error handling
  async executeQuery<T>(
    query: Promise<{ data: T | null; error: any }>,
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
    operations: ((client: SupabaseClient) => Promise<any>)[],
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
        throw new Error(`Transaction failed: ${error.message}`);
      }
    }

    return results;
  }
}
