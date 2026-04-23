import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User, DeviceFingerprint } from '../../types';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import * as jwt from 'jsonwebtoken';

@Injectable()
export class UserService {
  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * Normalize phone number to E.164 format for Ethiopia (+251)
   * Converts: 0983250692 -> +251983250692
   * Keeps: +251983250692 -> +251983250692
   */
  private normalizePhoneNumber(phoneNumber: string): string {
    // Remove all spaces, dashes, and parentheses
    let normalized = phoneNumber.replace(/[\s\-\(\)]/g, '');

    // If it starts with 0, replace with +251 (Ethiopia country code)
    if (normalized.startsWith('0')) {
      normalized = '+251' + normalized.substring(1);
    }

    // If it doesn't start with +, assume it's Ethiopian and add +251
    if (!normalized.startsWith('+')) {
      normalized = '+251' + normalized;
    }

    return normalized;
  }

  async createUser(
    username: string,
    phoneNumber: string,
    password: string,
    deviceFingerprint?: DeviceFingerprint,
  ): Promise<{ user: User }> {
    const client = this.supabaseService.getAdminClient();

    // Normalize the phone number before checking/storing
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

    // Check if phone number already exists in our custom users table
    const { data: existingUser } = await client
      .from('users')
      .select('phone_number')
      .eq('phone_number', normalizedPhone)
      .single();

    if (existingUser) {
      throw new ConflictException('Phone number already exists');
    }

    // Hash the password for storage
    // Production: 4 rounds (optimized for free-tier), Load-test: 1 round (fast testing only)
    const saltRounds = process.env.NODE_ENV === 'load-test' ? 1 : 4;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Generate a unique user ID
    const userId = uuidv4();

    let userData;
    try {
      // Insert user into our custom users table with normalized phone
      const { data, error: insertError } = await client
        .from('users')
        .insert({
          id: userId,
          username: username,
          phone_number: normalizedPhone, // Store normalized phone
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

      userData = data;

      // Store device fingerprint if provided
      if (deviceFingerprint) {
        try {
          await this.storeDeviceFingerprint(userId, deviceFingerprint);
        } catch (fingerprintError) {
          // Rollback: delete the user if fingerprint storage fails
          await client.from('users').delete().eq('id', userId);
          throw new BadRequestException(
            `Failed to store device fingerprint: ${fingerprintError.message}`,
          );
        }
      }
    } catch (error) {
      // Re-throw the error after any cleanup
      throw error;
    }

    // Map the database user to our User type
    const user: User = {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      isAdmin: userData.is_admin ?? false,
      freeMatchesRemaining: userData.free_matches_remaining ?? 3,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };

    return { user };
  }

  async createSessionForUser(
    userId: string,
    deviceFingerprint?: DeviceFingerprint,
  ): Promise<{ token: string }> {
    // Create JWT token for session
    const jwtSecret = process.env.JWT_SECRET;

    if (!jwtSecret) {
      throw new BadRequestException('JWT_SECRET is not configured');
    }

    const token = jwt.sign(
      {
        sub: userId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 24 * 60 * 60, // 24 hours
      },
      jwtSecret,
    );

    // Store/update device fingerprint only if provided
    if (deviceFingerprint) {
      await this.storeDeviceFingerprint(userId, deviceFingerprint);
    }

    return { token };
  }

  async signInUser(
    phoneNumber: string,
    password: string,
    deviceFingerprint?: DeviceFingerprint,
  ): Promise<{ user: User; session: any }> {
    const client = this.supabaseService.getAdminClient();

    // Normalize the phone number before searching
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

    // Find user by phone number in our custom users table
    const { data: userData, error: findError } = await client
      .from('users')
      .select('*')
      .eq('phone_number', normalizedPhone)
      .single();

    if (findError || !userData) {
      throw new BadRequestException('Invalid credentials');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(
      password,
      userData.password_hash,
    );

    if (!isPasswordValid) {
      throw new BadRequestException('Invalid credentials');
    }

    // Create JWT token
    const jwtSecret = process.env.JWT_SECRET;

    if (!jwtSecret) {
      throw new BadRequestException('JWT_SECRET is not configured');
    }

    const token = jwt.sign(
      {
        sub: userData.id,
        phoneNumber: userData.phone_number,
        username: userData.username,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 24 * 60 * 60, // 24 hours
      },
      jwtSecret,
    );

    // Store/update device fingerprint if provided
    if (deviceFingerprint) {
      await this.storeDeviceFingerprint(userData.id, deviceFingerprint);
    }

    // Map the database user to our User type
    const user: User = {
      id: userData.id,
      username: userData.username,
      phoneNumber: userData.phone_number,
      tokenBalance: userData.token_balance,
      kycStatus: userData.kyc_status,
      kycDocumentUrl: userData.kyc_document_url,
      isAdmin: userData.is_admin ?? false,
      freeMatchesRemaining: userData.free_matches_remaining ?? 3,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };

    return {
      user,
      session: { access_token: token },
    };
  }

  async signOutUser(userId: string): Promise<void> {
    const adminClient = this.supabaseService.getAdminClient();

    // Sign out all sessions for the user
    const { error } = await adminClient.auth.admin.signOut(userId, 'global');

    if (error) {
      throw new BadRequestException(
        `Failed to sign out user: ${error.message}`,
      );
    }
  }

  async findUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const client = this.supabaseService.getAdminClient();

    // Normalize the phone number before searching
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

    // Search users by phone number in our custom users table
    const { data: userData, error } = await client
      .from('users')
      .select('*')
      .eq('phone_number', normalizedPhone)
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
      isAdmin: userData.is_admin ?? false,
      freeMatchesRemaining: userData.free_matches_remaining ?? 3,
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
      isAdmin: userData.is_admin ?? false,
      freeMatchesRemaining: userData.free_matches_remaining ?? 3,
      createdAt: new Date(userData.created_at),
      updatedAt: new Date(userData.updated_at),
    };
  }

  async verifyToken(token: string): Promise<User | null> {
    try {
      const jwtSecret = process.env.JWT_SECRET;

      if (!jwtSecret) {
        return null;
      }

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

  async getGameStats(userId: string): Promise<{
    totalMatches: number;
    matchesWon: number;
    matchesLost: number;
    winRate: number;
    totalTokensWon: number;
    totalTokensLost: number;
    currentStreak: number;
    bestStreak: number;
  }> {
    const client = this.supabaseService.getAdminClient();

    // Get all completed matches where user participated
    const { data: matches, error: matchesError } = await client
      .from('matches')
      .select(
        'id, creator_id, opponent_id, winner_id, stake_amount, commission_amount, completed_at',
      )
      .or(`creator_id.eq.${userId},opponent_id.eq.${userId}`)
      .eq('status', 'completed')
      .order('completed_at', { ascending: true });

    if (matchesError) {
      throw new BadRequestException(
        `Failed to fetch match statistics: ${matchesError.message}`,
      );
    }

    // Calculate match statistics
    const totalMatches = matches?.length || 0;
    let matchesWon = 0;
    let matchesLost = 0;
    let currentStreak = 0;
    let bestStreak = 0;
    let tempStreak = 0;

    if (matches && matches.length > 0) {
      for (const match of matches) {
        if (match.winner_id === userId) {
          matchesWon++;
          tempStreak++;
          if (tempStreak > bestStreak) {
            bestStreak = tempStreak;
          }
        } else {
          matchesLost++;
          tempStreak = 0;
        }
      }

      // Current streak is the last consecutive wins
      for (let i = matches.length - 1; i >= 0; i--) {
        if (matches[i].winner_id === userId) {
          currentStreak++;
        } else {
          break;
        }
      }
    }

    const winRate =
      totalMatches > 0 ? Math.round((matchesWon / totalMatches) * 100) : 0;

    // Get token transactions
    const { data: winningsTransactions, error: winningsError } = await client
      .from('transactions')
      .select('amount')
      .eq('user_id', userId)
      .eq('type', 'winnings')
      .eq('status', 'completed');

    if (winningsError) {
      throw new BadRequestException(
        `Failed to fetch winnings: ${winningsError.message}`,
      );
    }

    const { data: stakeTransactions, error: stakeError } = await client
      .from('transactions')
      .select('amount')
      .eq('user_id', userId)
      .eq('type', 'stake')
      .eq('status', 'completed');

    if (stakeError) {
      throw new BadRequestException(
        `Failed to fetch stakes: ${stakeError.message}`,
      );
    }

    // Calculate token statistics
    const totalTokensWon =
      winningsTransactions?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
    const totalTokensLost =
      stakeTransactions?.reduce(
        (sum, t) => sum + Math.abs(Number(t.amount)),
        0,
      ) || 0;

    return {
      totalMatches,
      matchesWon,
      matchesLost,
      winRate,
      totalTokensWon,
      totalTokensLost,
      currentStreak,
      bestStreak,
    };
  }
}
