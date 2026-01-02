import { plainToInstance, Transform } from 'class-transformer';
import { IsString, IsNumber, IsOptional, validateSync } from 'class-validator';

class EnvironmentVariables {
  // Supabase Configuration
  @IsString()
  SUPABASE_URL: string;

  @IsString()
  SUPABASE_ANON_KEY: string;

  @IsString()
  SUPABASE_SERVICE_ROLE_KEY: string;

  // JWT Configuration
  @IsString()
  @IsOptional()
  JWT_SECRET: string = 'your-jwt-secret-key';

  // Redis Configuration
  @IsString()
  @IsOptional()
  REDIS_HOST: string = 'localhost';

  @IsNumber()
  @IsOptional()
  @Transform(({ value }) => parseInt(String(value), 10))
  REDIS_PORT: number = 6379;

  @IsString()
  @IsOptional()
  REDIS_PASSWORD?: string;

  @IsNumber()
  @IsOptional()
  @Transform(({ value }) => parseInt(String(value), 10))
  REDIS_DB: number = 0;

  // Session Configuration
  @IsNumber()
  @IsOptional()
  @Transform(({ value }) => parseInt(String(value), 10))
  SESSION_TTL: number = 86400; // 24 hours

  // Matchmaking Configuration
  @IsNumber()
  @IsOptional()
  @Transform(({ value }) => parseInt(String(value), 10))
  MATCHMAKING_TTL: number = 300; // 5 minutes

  // Cloudflare Configuration
  @IsString()
  @IsOptional()
  CLOUDFLARE_TURNSTILE_SECRET_KEY?: string;

  // Server Configuration
  @IsNumber()
  @IsOptional()
  @Transform(({ value }) => parseInt(String(value), 10))
  PORT: number = 3000;

  @IsString()
  @IsOptional()
  NODE_ENV: string = 'development';
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(errors.toString());
  }

  return validatedConfig;
}
