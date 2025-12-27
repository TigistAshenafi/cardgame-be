import { Injectable, ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User, DeviceFingerprint, AuthResult } from '../../types';

@Injectable()
export class UserService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async createUser(
    username: string,
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint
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

    // Create user with Supabase Auth - let Supabase handle everything
    const { data: authData, error: authError } = await client.auth.admin.createUser({
      phone: phoneNumber,
      password,
      phone_confirm: true,
      user_metadata: {
        username: username
      }
    });

    if (authError) {
      throw new BadRequestException(`Failed to create user: ${authError.message}`);
    }

    // Create user profile in our custom table
    const { data: profile, error: profileError } = await client
      .from('user_profiles')
      .insert({
        id: authData.user.id,
        username,
        phone_number: phoneNumber,
        token_balance: 0,
        kyc_status: 'pending',
      })
      .select()
      .single();

    if (profileError) {
      // Cleanup: delete the auth user if profile creation fails
      await client.auth.admin.deleteUser(authData.user.id);
      throw new BadRequestException(`Failed to create user profile: ${profileError.message}`);
    }

    // Store device fingerprint
    await this.storeDeviceFingerprint(authData.user.id, deviceFingerprint);

    // For user creation, we'll return success without a token
    // The client should then sign in to get a proper session
    return {
      success: true,
      user: this.mapDatabaseUserToUser(profile),
      token: undefined, // Client needs to sign in after registration
    };
  }

  async signInUser(
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint
  ): Promise<AuthResult> {
    // Use regular client for sign in (not admin)
    const client = this.supabaseService.getClient();

    // Let Supabase handle authentication completely
    const { data: authData, error: authError } = await client.auth.signInWithPassword({
      phone: phoneNumber,
      password,
    });

    if (authError) {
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
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const { data: user, error } = await client
      .from('user_profiles')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    if (error || !user) {
      return null;
    }

    return this.mapDatabaseUserToUser(user);
  }

  async findUserById(id: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const { data: user, error } = await client
      .from('user_profiles')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !user) {
      return null;
    }

    return this.mapDatabaseUserToUser(user);
  }

  async verifyToken(token: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    // Let Supabase verify the JWT token
    const { data: { user: authUser }, error } = await client.auth.getUser(token);

    if (error || !authUser) {
      return null;
    }

    // Get user profile
    return this.findUserById(authUser.id);
  }

  async updateTokenBalance(userId: string, newBalance: number): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const { error } = await client
      .from('user_profiles')
      .update({ token_balance: newBalance })
      .eq('id', userId);

    if (error) {
      throw new BadRequestException(`Failed to update token balance: ${error.message}`);
    }
  }

  async updateKycStatus(userId: string, status: 'pending' | 'approved' | 'rejected', documentUrl?: string): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const updateData: any = { kyc_status: status };
    if (documentUrl) {
      updateData.kyc_document_url = documentUrl;
    }

    const { error } = await client
      .from('user_profiles')
      .update(updateData)
      .eq('id', userId);

    if (error) {
      throw new BadRequestException(`Failed to update KYC status: ${error.message}`);
    }
  }

  private async storeDeviceFingerprint(userId: string, deviceFingerprint: DeviceFingerprint): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const { error } = await client
      .from('device_fingerprints')
      .insert({
        user_id: userId,
        fingerprint_data: deviceFingerprint,
        is_suspicious: false,
      });

    if (error) {
      throw new BadRequestException(`Failed to store device fingerprint: ${error.message}`);
    }
  }

  private mapDatabaseUserToUser(dbUser: any): User {
    return {
      id: dbUser.id,
      username: dbUser.username,
      phoneNumber: dbUser.phone_number,
      tokenBalance: parseFloat(dbUser.token_balance) || 0,
      kycStatus: dbUser.kyc_status,
      kycDocumentUrl: dbUser.kyc_document_url,
      createdAt: new Date(dbUser.created_at),
      updatedAt: new Date(dbUser.updated_at),
    };
  }
}