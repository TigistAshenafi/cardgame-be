import { Injectable, ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User, DeviceFingerprint, AuthResult } from '../../types';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';

@Injectable()
export class UserService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async createUser(
    username: string,
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint
  ): Promise<User> {
    const client = this.supabaseService.getAdminClient();

    // Check if username already exists
    const { data: existingUsername } = await client
      .from('users')
      .select('id')
      .eq('username', username)
      .single();

    if (existingUsername) {
      throw new ConflictException('Username already exists');
    }

    // Check if phone number already exists
    const { data: existingPhone } = await client
      .from('users')
      .select('id')
      .eq('phone_number', phoneNumber)
      .single();

    if (existingPhone) {
      throw new ConflictException('Phone number already registered');
    }

    // Hash password
    const saltRounds = 12;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    // Create user
    const userId = randomUUID();
    const { data: user, error: userError } = await client
      .from('users')
      .insert({
        id: userId,
        username,
        phone_number: phoneNumber,
        password_hash: passwordHash,
        token_balance: 0,
        kyc_status: 'pending',
      })
      .select()
      .single();

    if (userError) {
      throw new BadRequestException(`Failed to create user: ${userError.message}`);
    }

    // Store device fingerprint
    await this.storeDeviceFingerprint(userId, deviceFingerprint);

    return this.mapDatabaseUserToUser(user);
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const { data: user, error } = await client
      .from('users')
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
      .from('users')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !user) {
      return null;
    }

    return this.mapDatabaseUserToUser(user);
  }

  async validatePassword(user: User, password: string): Promise<boolean> {
    const client = this.supabaseService.getAdminClient();

    const { data: userData, error } = await client
      .from('users')
      .select('password_hash')
      .eq('id', user.id)
      .single();

    if (error || !userData) {
      return false;
    }

    return bcrypt.compare(password, userData.password_hash);
  }

  async updateTokenBalance(userId: string, newBalance: number): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    const { error } = await client
      .from('users')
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
      .from('users')
      .update(updateData)
      .eq('id', userId);

    if (error) {
      throw new BadRequestException(`Failed to update KYC status: ${error.message}`);
    }
  }

  private async storeDeviceFingerprint(userId: string, deviceFingerprint: DeviceFingerprint): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    // Create a hash of the fingerprint for quick lookups
    const fingerprintString = JSON.stringify(deviceFingerprint);
    const fingerprintHash = await bcrypt.hash(fingerprintString, 10);

    const { error } = await client
      .from('device_fingerprints')
      .insert({
        user_id: userId,
        fingerprint_hash: fingerprintHash,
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