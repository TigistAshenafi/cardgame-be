import { Injectable, BadRequestException } from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { DeviceFingerprint, DeviceVerification } from '../../types';
import { DbDeviceFingerprint } from '../../types/database.types';
import * as crypto from 'crypto';

@Injectable()
export class DeviceRecognitionService {
  constructor(private readonly supabaseService: SupabaseService) {}

  generateFingerprint(
    browserData: Partial<DeviceFingerprint>,
  ): DeviceFingerprint {
    return {
      userAgent: browserData.userAgent || '',
      screenResolution: browserData.screenResolution || '',
      timezone: browserData.timezone || '',
      language: browserData.language || '',
      platform: browserData.platform || '',
      webglRenderer: browserData.webglRenderer || '',
      canvasFingerprint: browserData.canvasFingerprint || '',
      audioFingerprint: browserData.audioFingerprint || '',
    };
  }

  async validateDevice(
    fingerprint: DeviceFingerprint,
    userId?: string,
  ): Promise<DeviceVerification> {
    const client = this.supabaseService.getAdminClient();

    // Create a consistent hash of the fingerprint
    const fingerprintHash = this.createFingerprintHash(fingerprint);

    // Check if this fingerprint is already associated with another user
    const { data: existingFingerprints, error } = await client
      .from('device_fingerprints')
      .select('user_id, is_suspicious')
      .eq('fingerprint_hash', fingerprintHash);

    if (error) {
      throw new BadRequestException(
        `Failed to validate device: ${error.message}`,
      );
    }

    // If no existing fingerprints, device is valid
    if (!existingFingerprints || existingFingerprints.length === 0) {
      return {
        isValid: true,
        isSuspicious: false,
      };
    }

    const typedFingerprints = existingFingerprints as Pick<
      DbDeviceFingerprint,
      'user_id' | 'is_suspicious'
    >[];

    // If userId is provided, check if fingerprint belongs to this user
    if (userId) {
      const userFingerprint = typedFingerprints.find(
        (fp) => fp.user_id === userId,
      );
      if (userFingerprint) {
        return {
          isValid: true,
          isSuspicious: userFingerprint.is_suspicious,
        };
      }
    }

    // Check for suspicious activity (multiple users with same fingerprint)
    const uniqueUsers = new Set(typedFingerprints.map((fp) => fp.user_id));
    const isSuspicious =
      uniqueUsers.size > 1 || typedFingerprints.some((fp) => fp.is_suspicious);

    // If fingerprint is associated with different user(s), it's invalid for new registration
    if (!userId && typedFingerprints.length > 0) {
      return {
        isValid: false,
        isSuspicious: true,
        reason: 'Device fingerprint already associated with another account',
      };
    }

    return {
      isValid: false,
      isSuspicious,
      reason: 'Device fingerprint validation failed',
    };
  }

  async flagSuspiciousActivity(
    fingerprint: DeviceFingerprint,
    reason?: string,
  ): Promise<void> {
    const client = this.supabaseService.getAdminClient();
    const fingerprintHash = this.createFingerprintHash(fingerprint);

    // Mark all fingerprints with this hash as suspicious
    const { error } = await client
      .from('device_fingerprints')
      .update({ is_suspicious: true })
      .eq('fingerprint_hash', fingerprintHash);

    if (error) {
      throw new BadRequestException(
        `Failed to flag suspicious activity: ${error.message}`,
      );
    }

    // Log the suspicious activity (in a real app, you might want a separate audit log table)
    console.warn(
      `Suspicious device activity flagged: ${reason || 'Unknown reason'}`,
      {
        fingerprintHash,
        timestamp: new Date().toISOString(),
      },
    );
  }

  async getDeviceFingerprintsByUser(
    userId: string,
  ): Promise<DeviceFingerprint[]> {
    const client = this.supabaseService.getAdminClient();

    const { data: fingerprints, error } = await client
      .from('device_fingerprints')
      .select('fingerprint_data')
      .eq('user_id', userId);

    if (error) {
      throw new BadRequestException(
        `Failed to get device fingerprints: ${error.message}`,
      );
    }

    if (!fingerprints) {
      return [];
    }

    return fingerprints.map(
      (fp: Pick<DbDeviceFingerprint, 'fingerprint_data'>) =>
        fp.fingerprint_data,
    );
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

  async analyzeDeviceRisk(fingerprint: DeviceFingerprint): Promise<{
    riskScore: number;
    riskFactors: string[];
  }> {
    let riskScore = 0;
    const riskFactors: string[] = [];

    // Check for common bot/automation indicators
    if (
      !fingerprint.userAgent ||
      fingerprint.userAgent.trim() === '' ||
      fingerprint.userAgent.includes('bot') ||
      fingerprint.userAgent.includes('crawler')
    ) {
      riskScore += 30;
      riskFactors.push('Suspicious user agent');
    }

    // Check for missing or suspicious canvas fingerprint
    if (
      !fingerprint.canvasFingerprint ||
      fingerprint.canvasFingerprint.trim() === '' ||
      fingerprint.canvasFingerprint.trim().length < 10
    ) {
      riskScore += 20;
      riskFactors.push('Missing or invalid canvas fingerprint');
    }

    // Check for missing WebGL renderer
    if (!fingerprint.webglRenderer || fingerprint.webglRenderer.trim() === '') {
      riskScore += 15;
      riskFactors.push('Missing WebGL renderer information');
    }

    // Check for suspicious screen resolution
    if (
      !fingerprint.screenResolution ||
      fingerprint.screenResolution.trim() === '' ||
      fingerprint.screenResolution === '0x0'
    ) {
      riskScore += 10;
      riskFactors.push('Invalid screen resolution');
    }

    // Check for missing timezone
    if (!fingerprint.timezone || fingerprint.timezone.trim() === '') {
      riskScore += 10;
      riskFactors.push('Missing timezone information');
    }

    // Check if device is already flagged as suspicious
    const validation = await this.validateDevice(fingerprint);
    if (validation.isSuspicious) {
      riskScore += 50;
      riskFactors.push('Device previously flagged as suspicious');
    }

    return {
      riskScore: Math.min(riskScore, 100), // Cap at 100
      riskFactors,
    };
  }
}
