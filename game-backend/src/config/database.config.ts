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
  };
});
