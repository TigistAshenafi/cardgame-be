import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User, DeviceFingerprint, AuthResult } from '../../types';
import { DbUserProfile } from '../../types/database.types';

@Injectable()
export class UserService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async createUser(
    username: string,
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<AuthResult> {
    const client = this.supabaseService.getAdminClient();

    // Check if username already exists in our custom users table
    const { data: existingUsername } = await client
      .from('user_profiles')
      .select('id')
      .eq('username', username)
      .single();

    if (existingUsername) {
      throw new ConflictException('Username already exists');
    }

    try {
      // Create user with Supabase Auth - let Supabase handle everything
      const { data: authData, error: authError } =
        await client.auth.admin.createUser({
          phone: phoneNumber,
          password,
          phone_confirm: true,
          user_metadata: {
            username: username,
          },
        });

      if (authError || !authData?.user) {
        throw new BadRequestException(
          `Failed to create user: ${authError?.message || 'No user returned'}`,
        );
      }

      // Create user profile in our custom table
      const profileResult = await client
        .from('user_profiles')
        .insert({
          id: authData.user.id,
          username,
          phone_number: phoneNumber,
          token_balance: 0,
          kyc_status: 'pending' as const,
        })
        .select()
        .single();

      if (profileResult.error || !profileResult.data) {
        // Cleanup: delete the auth user if profile creation fails
        await client.auth.admin.deleteUser(authData.user.id);
        throw new BadRequestException(
          `Failed to create user profile: ${profileResult.error?.message || 'No profile returned'}`,
        );
      }

      // Store device fingerprint
      await this.storeDeviceFingerprint(authData.user.id, deviceFingerprint);

      // For user creation, we'll return success without a token
      // The client should then sign in to get a proper session
      return {
        success: true,
        user: this.mapDatabaseUserToUser(profileResult.data as DbUserProfile),
        token: undefined, // Client needs to sign in after registration
      };
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      throw new BadRequestException('Failed to create user account');
    }
  }

  async signInUser(
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<AuthResult> {
    // Use regular client for sign in (not admin)
    const client = this.supabaseService.getClient();

    try {
      // Let Supabase handle authentication completely
      const { data: authData, error: authError } =
        await client.auth.signInWithPassword({
          phone: phoneNumber,
          password,
        });

      if (authError || !authData?.user || !authData?.session) {
        return {
          success: false,
          error: 'Invalid credentials',
        };
      }

      // Get user profile
      const user = await this.findUserById(authData.user.id);
      if (!user) {
        return {
          success: false,
          error: 'User profile not found',
        };
      }

      // Store/update device fingerprint
      await this.storeDeviceFingerprint(authData.user.id, deviceFingerprint);

      return {
        success: true,
        user,
        token: authData.session.access_token,
      };
    } catch {
      return {
        success: false,
        error: 'Login failed',
      };
    }
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const userResult = await client
      .from('user_profiles')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    if (userResult.error || !userResult.data) {
      return null;
    }

    return this.mapDatabaseUserToUser(userResult.data as DbUserProfile);
  }

  async findUserById(id: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const userResult = await client
      .from('user_profiles')
      .select('*')
      .eq('id', id)
      .single();

    if (userResult.error || !userResult.data) {
      return null;
    }

    return this.mapDatabaseUserToUser(userResult.data as DbUserProfile);
  }

  async verifyToken(token: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    try {
      // Let Supabase verify the JWT token
      const { data, error } = await client.auth.getUser(token);

      if (error || !data?.user) {
        return null;
      }

      // Get user profile
      return this.findUserById(data.user.id);
    } catch {
      return null;
    }
  }

  async updateTokenBalance(userId: string, newBalance: number): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const { error } = await client
      .from('user_profiles')
      .update({ token_balance: newBalance })
      .eq('id', userId);

    if (error) {
      throw new BadRequestException(
        `Failed to update token balance: ${error.message}`,
      );
    }
  }

  async updateKycStatus(
    userId: string,
    status: 'pending' | 'approved' | 'rejected',
    documentUrl?: string,
  ): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const updateData: Partial<DbUserProfile> = { kyc_status: status };
    if (documentUrl) {
      updateData.kyc_document_url = documentUrl;
    }

    const { error } = await client
      .from('user_profiles')
      .update(updateData)
      .eq('id', userId);

    if (error) {
      throw new BadRequestException(
        `Failed to update KYC status: ${error.message}`,
      );
    }
  }

  private async storeDeviceFingerprint(
    userId: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const { error } = await client.from('device_fingerprints').insert({
      user_id: userId,
      fingerprint_data: deviceFingerprint,
      is_suspicious: false,
    });

    if (error) {
      throw new BadRequestException(
        `Failed to store device fingerprint: ${error.message}`,
      );
    }
  }

  private mapDatabaseUserToUser(dbUser: DbUserProfile): User {
    return {
      id: dbUser.id,
      username: dbUser.username,
      phoneNumber: dbUser.phone_number,
      tokenBalance: parseFloat(dbUser.token_balance.toString()) || 0,
      kycStatus: dbUser.kyc_status,
      kycDocumentUrl: dbUser.kyc_document_url,
      createdAt: new Date(dbUser.created_at),
      updatedAt: new Date(dbUser.updated_at),
    };
  }
}
