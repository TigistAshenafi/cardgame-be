import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User, DeviceFingerprint } from '../../types';
import * as crypto from 'crypto';

@Injectable()
export class UserService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async createUser(
    username: string,
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<{ user: User }> {
    const client = this.supabaseService.getClient();

    // Check if username already exists using Supabase Auth user metadata
    const { data: existingUsers } = await client.auth.admin.listUsers();
    const usernameExists = existingUsers.users.some(
      (user: { user_metadata?: { username?: string } }) =>
        user.user_metadata?.username === username,
    );

    if (usernameExists) {
      throw new ConflictException('Username already exists');
    }

    // Create user with Supabase Auth - store everything in user_metadata
    const { data: authData, error: authError } =
      await client.auth.admin.createUser({
        phone: phoneNumber,
        password,
        phone_confirm: true,
        user_metadata: {
          username: username,
          token_balance: 0,
          kyc_status: 'pending',
        },
      });

    if (authError) {
      throw new BadRequestException(
        `Failed to create user: ${authError.message}`,
      );
    }

    // Store device fingerprint
    await this.storeDeviceFingerprint(authData.user.id, deviceFingerprint);

    return {
      user: this.mapSupabaseUserToUser(authData.user),
    };
  }

  async signInUser(
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<{ user: User; session: any }> {
    const client = this.supabaseService.getClient();

    // Let Supabase handle authentication completely
    const { data: authData, error: authError } =
      await client.auth.signInWithPassword({
        phone: phoneNumber,
        password,
      });

    if (authError) {
      throw new BadRequestException('Invalid credentials');
    }

    // Store/update device fingerprint
    await this.storeDeviceFingerprint(authData.user.id, deviceFingerprint);

    return {
      user: this.mapSupabaseUserToUser(authData.user),
      session: authData.session, // Return the full session object
    };
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getClient();

    // Search users by phone number in Supabase Auth
    const { data: users } = await client.auth.admin.listUsers();
    const user = users.users.find(
      (u: { phone?: string }) => u.phone === phoneNumber,
    );

    if (!user) {
      return null;
    }

    return this.mapSupabaseUserToUser(user);
  }

  async findUserById(id: string): Promise<User | null> {
    const client = this.supabaseService.getClient();

    const { data: user, error } = await client.auth.admin.getUserById(id);

    if (error || !user.user) {
      return null;
    }

    return this.mapSupabaseUserToUser(user.user);
  }

  async verifyToken(token: string): Promise<User | null> {
    const client = this.supabaseService.getClient();

    // Let Supabase verify the JWT token
    const {
      data: { user: authUser },
      error,
    } = await client.auth.getUser(token);

    if (error || !data?.user) {
      return null;
    }

    return this.mapSupabaseUserToUser(authUser);
  }

  async updateTokenBalance(userId: string, newBalance: number): Promise<void> {
    const client = this.supabaseService.getClient();

    // Update user metadata in Supabase Auth
    const { error } = await client.auth.admin.updateUserById(userId, {
      user_metadata: {
        token_balance: newBalance,
      },
    });

    if (error) {
      throw new BadRequestException(
        `Failed to update token balance: ${error.message}`,
      );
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
    const client = this.supabaseService.getClient();

    const updateData: { kyc_status: string; kyc_document_url?: string } = {
      kyc_status: status,
    };
    if (documentUrl) {
      updateData.kyc_document_url = documentUrl;
    }

    const { error } = await client.auth.admin.updateUserById(userId, {
      user_metadata: updateData,
    });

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
    const client = this.supabaseService.getClient();

    // Create a consistent hash of the fingerprint
    const fingerprintHash = this.createFingerprintHash(deviceFingerprint);

    const { error } = await client.from('device_fingerprints').insert({
      user_id: userId,
      fingerprint_data: deviceFingerprint,
      fingerprint_hash: fingerprintHash,
      is_suspicious: false,
    });

    if (error) {
      throw new BadRequestException(
        `Failed to store device fingerprint: ${error.message}`,
      );
    }
  }

  private createFingerprintHash(fingerprint: DeviceFingerprint): string {
    // Create a consistent hash from the fingerprint data
    const fingerprintString = [
      fingerprint.userAgent,
      fingerprint.screenResolution,
      fingerprint.timezone,
      fingerprint.language,
      fingerprint.platform,
      fingerprint.webglRenderer,
      fingerprint.canvasFingerprint,
      fingerprint.audioFingerprint,
    ].join('|');

    return crypto.createHash('sha256').update(fingerprintString).digest('hex');
  }

  private mapSupabaseUserToUser(supabaseUser: {
    id: string;
    user_metadata?: {
      username?: string;
      token_balance?: string | number;
      kyc_status?: string;
      kyc_document_url?: string;
    };
    phone?: string;
    created_at: string;
    updated_at?: string;
  }): User {
    const metadata = supabaseUser.user_metadata || {};
    const kycStatus = metadata.kyc_status as
      | 'pending'
      | 'approved'
      | 'rejected'
      | undefined;

    return {
      id: supabaseUser.id,
      username: metadata.username || '',
      phoneNumber: supabaseUser.phone || '',
      tokenBalance: parseFloat(String(metadata.token_balance)) || 0,
      kycStatus: kycStatus || 'pending',
      kycDocumentUrl: metadata.kyc_document_url,
      createdAt: new Date(supabaseUser.created_at),
      updatedAt: new Date(supabaseUser.updated_at || supabaseUser.created_at),
    };
  }
}
