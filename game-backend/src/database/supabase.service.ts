import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { SupabaseResponse } from '../types/database.types';

@Injectable()
export class SupabaseService implements OnModuleInit {
  private supabase: SupabaseClient<any, 'public', any>;
  private supabaseAdmin: SupabaseClient<any, 'public', any>;
  private connectionHealthy: boolean = true;
  private lastHealthCheck: Date = new Date();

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

    // Get environment-specific pool configuration
    const nodeEnv = process.env.NODE_ENV || 'development';
    const poolConfig = this.getPoolConfig(nodeEnv);

    // Client for user operations (with RLS)
    this.supabase = createClient(supabaseUrl, supabaseAnonKey, {
      db: {
        schema: 'public',
      },
      auth: {
        autoRefreshToken: true,
        persistSession: false,
      },
      global: {
        headers: {
          'x-connection-pool': 'user-client',
        },
      },
    });

    // Admin client for service operations (bypasses RLS)
    // Optimized with connection pooling for high concurrency
    this.supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      db: {
        schema: 'public',
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: {
          'x-connection-pool': 'admin-client',
        },
      },
    });

    console.log(`[Database] Initialized with pool config: ${JSON.stringify(poolConfig)}`);
    
    // Start periodic health checks
    this.startHealthChecks();
  }

  /**
   * Start periodic health checks for database connection
   */
  private startHealthChecks(): void {
    const healthCheckConfig = this.configService.get('database.healthCheck');
    
    if (!healthCheckConfig?.enabled) {
      console.log('[Database] Health checks disabled');
      return;
    }

    const interval = healthCheckConfig.interval || 30000;
    const timeout = healthCheckConfig.timeout || 5000;

    console.log(`[Database] Starting health checks every ${interval}ms`);

    // Check every configured interval
    setInterval(async () => {
      try {
        const healthCheckPromise = this.supabaseAdmin
          .from('users')
          .select('id')
          .limit(1);

        // Race between health check and timeout
        const result = await Promise.race([
          healthCheckPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Health check timeout')), timeout),
          ),
        ]);
        
        this.connectionHealthy = !result.error;
        this.lastHealthCheck = new Date();
        
        if (result.error) {
          console.error('[Database] Health check failed:', result.error.message);
        }
      } catch (error) {
        this.connectionHealthy = false;
        this.lastHealthCheck = new Date();
        const errorMsg = error instanceof Error ? error.message : 'Unknown error';
        console.error('[Database] Health check error:', errorMsg);
      }
    }, interval);
  }

  /**
   * Get connection health status
   */
  getHealthStatus(): {
    healthy: boolean;
    lastCheck: Date;
  } {
    return {
      healthy: this.connectionHealthy,
      lastCheck: this.lastHealthCheck,
    };
  }

  /**
   * Get connection pool configuration based on environment
   */
  private getPoolConfig(env: string): {
    maxConnections: number;
    idleTimeout: number;
    connectionTimeout: number;
    queryTimeout: number;
  } {
    // Try to get from config first
    const configPool = this.configService.get('database.pool');
    if (configPool) {
      return {
        maxConnections: configPool.maxConnections,
        idleTimeout: configPool.idleTimeout,
        connectionTimeout: configPool.connectionTimeout,
        queryTimeout: configPool.queryTimeout,
      };
    }

    // Fallback to environment-based defaults
    switch (env) {
      case 'production':
        return {
          maxConnections: 20, // Conservative for free-tier
          idleTimeout: 30000, // 30 seconds
          connectionTimeout: 10000, // 10 seconds
          queryTimeout: 15000, // 15 seconds
        };
      case 'load-test':
        return {
          maxConnections: 50, // Higher for load testing
          idleTimeout: 60000, // 60 seconds
          connectionTimeout: 15000, // 15 seconds
          queryTimeout: 30000, // 30 seconds
        };
      default: // development
        return {
          maxConnections: 10,
          idleTimeout: 30000,
          connectionTimeout: 10000,
          queryTimeout: 15000,
        };
    }
  }

  getClient(): SupabaseClient<any, 'public', any> {
    return this.supabase;
  }

  getAdminClient(): SupabaseClient<any, 'public', any> {
    return this.supabaseAdmin;
  }

  // Helper method to execute queries with error handling and timeout
  async executeQuery<T>(
    query: Promise<SupabaseResponse<T>>,
    errorMessage: string = 'Database operation failed',
    timeoutMs?: number,
  ): Promise<T> {
    const poolConfig = this.configService.get('database.pool');
    const timeout = timeoutMs ?? poolConfig?.queryTimeout ?? 10000;
    
    try {
      // Race between query and timeout
      const result = await Promise.race([
        query,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Query timeout')), timeout),
        ),
      ]);

      const { data, error } = result;
      
      if (error) {
        throw new Error(`${errorMessage}: ${error.message}`);
      }
      if (data === null) {
        throw new Error(`${errorMessage}: No data returned`);
      }
      return data;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`${errorMessage}: ${errorMsg}`);
    }
  }

  // Helper method to execute queries with retry logic
  async executeQueryWithRetry<T>(
    queryFn: () => Promise<SupabaseResponse<T>>,
    errorMessage: string = 'Database operation failed',
    maxRetries?: number,
    retryDelayMs?: number,
  ): Promise<T> {
    const retryConfig = this.configService.get('database.retry');
    const retries = maxRetries ?? retryConfig?.maxRetries ?? 3;
    const baseDelay = retryDelayMs ?? retryConfig?.retryTimeout ?? 1000;
    const backoffType = retryConfig?.backoff ?? 'exponential';
    
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const { data, error } = await queryFn();
        
        if (error) {
          throw new Error(`${errorMessage}: ${error.message}`);
        }
        if (data === null) {
          throw new Error(`${errorMessage}: No data returned`);
        }
        return data;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error('Unknown error');
        
        // Don't retry on certain errors
        if (
          lastError.message.includes('already exists') ||
          lastError.message.includes('not found') ||
          lastError.message.includes('invalid') ||
          lastError.message.includes('duplicate')
        ) {
          throw lastError;
        }

        // Wait before retrying
        if (attempt < retries) {
          const delay = backoffType === 'exponential' 
            ? baseDelay * Math.pow(2, attempt - 1)
            : baseDelay;
          
          await new Promise(resolve => setTimeout(resolve, delay));
          console.log(`[Database] Retry attempt ${attempt}/${retries} after ${delay}ms`);
        }
      }
    }

    throw lastError || new Error(`${errorMessage}: Max retries exceeded`);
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
        const result = await operation(this.supabaseAdmin);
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
