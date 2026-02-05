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
    const client = this.supabaseService.getAdminClient();

    // Check if phone number already exists in our custom users table
    const { data: existingUser } = await client
      .from('users')
      .select('phone_number')
      .eq('phone_number', phoneNumber)
      .single();

    if (existingUser) {
      throw new ConflictException('Phone number already exists');
    }

    // Hash the password for storage
    const bcrypt = require('bcrypt');
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Generate a unique user ID
    const { v4: uuidv4 } = require('uuid');
    const userId = uuidv4();

    // Insert user into our custom users table
    const { data: userData, error: insertError } = await client
      .from('users')
      .insert({
        id: userId,
        username: username,
        phone_number: phoneNumber,
        password_hash: hashedPassword,
        token_balance: 0,
        kyc_status: 'pending',
      })
      .select()
      .single();

    if (insertError) {
      throw new BadRequestException(
        `Failed to create user: ${insertError.message}`,
      );
    }

    // Store device fingerprint
    await this.storeDeviceFingerprint(userId, deviceFingerprint);

    // Map the database user to our User type
    const user: User = {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };

    return { user };
  }

  async createSessionForUser(
    userId: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<{ token: string }> {
    // For now, let's create a simple JWT token using the user ID
    // In a production environment, you'd want to use proper JWT signing
    const jwt = require('jsonwebtoken');
    const jwtSecret = process.env.JWT_SECRET || 'your_jwt_secret_key_here';
    
    const token = jwt.sign(
      { 
        sub: userId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60), // 24 hours
      },
      jwtSecret
    );

    // Store/update device fingerprint
    await this.storeDeviceFingerprint(userId, deviceFingerprint);

    return { token };
  }

  async signInUser(
    phoneNumber: string,
    password: string,
    deviceFingerprint: DeviceFingerprint,
  ): Promise<{ user: User; session: any }> {
    const client = this.supabaseService.getAdminClient();

    // Find user by phone number in our custom users table
    const { data: userData, error: findError } = await client
      .from('users')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    if (findError || !userData) {
      throw new BadRequestException('Invalid credentials');
    }

    // Verify password
    const bcrypt = require('bcrypt');
    const isPasswordValid = await bcrypt.compare(password, userData.password_hash);

    if (!isPasswordValid) {
      throw new BadRequestException('Invalid credentials');
    }

    // Create JWT token
    const jwt = require('jsonwebtoken');
    const jwtSecret = process.env.JWT_SECRET || 'your_jwt_secret_key_here';
    
    const token = jwt.sign(
      { 
        sub: userData.id,
        phoneNumber: userData.phone_number,
        username: userData.username,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60), // 24 hours
      },
      jwtSecret
    );

    // Store/update device fingerprint
    await this.storeDeviceFingerprint(userData.id, deviceFingerprint);

    // Map the database user to our User type
    const user: User = {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };

    return {
      user,
      session: { access_token: token },
    };
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    // Search users by phone number in our custom users table
    const { data: userData, error } = await client
      .from('users')
      .select('*')
      .eq('phone_number', phoneNumber)
      .single();

    if (error || !userData) {
      return null;
    }

    // Map the database user to our User type
    return {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };
  }

  async findUserById(id: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    const { data: userData, error } = await client
      .from('users')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !userData) {
      return null;
    }

    // Map the database user to our User type
    return {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };
  }

  async verifyToken(token: string): Promise<User | null> {
    try {
      const jwt = require('jsonwebtoken');
      const jwtSecret = process.env.JWT_SECRET || 'your_jwt_secret_key_here';
      
      // Verify and decode the JWT token
      const decoded = jwt.verify(token, jwtSecret) as { sub: string };
      
      // Find the user by ID
      return await this.findUserById(decoded.sub);
    } catch (error) {
      return null;
    }
  }

  async updateTokenBalance(userId: string, newBalance: number): Promise<void> {
    const client = this.supabaseService.getAdminClient();

    // Update token balance in our custom users table
    const { error } = await client
      .from('users')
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

    const updateData: { kyc_status: string; kyc_document_url?: string } = {
      kyc_status: status,
    };
    if (documentUrl) {
      updateData.kyc_document_url = documentUrl;
    }

    const { error } = await client
      .from('users')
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

}