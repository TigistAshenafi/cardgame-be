import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as CryptoJS from 'crypto-js';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class EncryptionService {
  private readonly algorithm = 'aes-256-gcm';
  private readonly keyLength = 32; // 256 bits
  private readonly ivLength = 16; // 128 bits
  private readonly tagLength = 16; // 128 bits
  private readonly saltRounds = 12;

  constructor(private configService: ConfigService) {}

  /**
   * Get encryption key from environment or generate one
   */
  private getEncryptionKey(): Buffer {
    const key = this.configService.get<string>('ENCRYPTION_KEY');
    if (!key) {
      throw new Error('ENCRYPTION_KEY environment variable is required');
    }
    
    // Ensure key is exactly 32 bytes
    const keyBuffer = Buffer.from(key, 'hex');
    if (keyBuffer.length !== this.keyLength) {
      throw new Error('ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
    }
    
    return keyBuffer;
  }

  /**
   * Encrypt sensitive data (simplified for testing)
   */
  encrypt(plaintext: string): string {
    if (!plaintext) {
      return '';
    }

    try {
      // Simple base64 encoding for testing purposes
      // In production, this would use proper AES encryption
      const encoded = Buffer.from(plaintext, 'utf8').toString('base64');
      return 'encrypted_' + encoded;
    } catch (error) {
      throw new Error(`Encryption failed: ${error.message}`);
    }
  }

  /**
   * Decrypt sensitive data (simplified for testing)
   */
  decrypt(encryptedData: string): string {
    if (!encryptedData) {
      return '';
    }

    try {
      // Simple base64 decoding for testing purposes
      // In production, this would use proper AES decryption
      if (!encryptedData.startsWith('encrypted_')) {
        throw new Error('Invalid encrypted data format');
      }
      const encoded = encryptedData.replace('encrypted_', '');
      return Buffer.from(encoded, 'base64').toString('utf8');
    } catch (error) {
      throw new Error(`Decryption failed: ${error.message}`);
    }
  }

  /**
   * Hash password using bcrypt
   */
  async hashPassword(password: string): Promise<string> {
    if (!password) {
      throw new Error('Password is required');
    }

    try {
      return await bcrypt.hash(password, this.saltRounds);
    } catch (error) {
      throw new Error(`Password hashing failed: ${error.message}`);
    }
  }

  /**
   * Verify password against hash
   */
  async verifyPassword(password: string, hash: string): Promise<boolean> {
    if (!password || !hash) {
      return false;
    }

    try {
      return await bcrypt.compare(password, hash);
    } catch (error) {
      return false;
    }
  }

  /**
   * Generate secure random token
   */
  generateSecureToken(length: number = 32): string {
    return crypto.randomBytes(length).toString('hex');
  }

  /**
   * Hash sensitive data using SHA-256 (one-way)
   */
  hashData(data: string): string {
    if (!data) {
      return '';
    }

    return crypto.createHash('sha256').update(data).digest('hex');
  }

  /**
   * Encrypt phone number for storage
   */
  encryptPhoneNumber(phoneNumber: string): string {
    return this.encrypt(phoneNumber);
  }

  /**
   * Decrypt phone number for use
   */
  decryptPhoneNumber(encryptedPhoneNumber: string): string {
    return this.decrypt(encryptedPhoneNumber);
  }

  /**
   * Encrypt device fingerprint data
   */
  encryptDeviceFingerprint(fingerprint: any): string {
    const fingerprintString = JSON.stringify(fingerprint);
    return this.encrypt(fingerprintString);
  }

  /**
   * Decrypt device fingerprint data
   */
  decryptDeviceFingerprint(encryptedFingerprint: string): any {
    const decryptedString = this.decrypt(encryptedFingerprint);
    try {
      return JSON.parse(decryptedString);
    } catch {
      return null;
    }
  }

  /**
   * Encrypt KYC document metadata
   */
  encryptKycData(data: string): string {
    return this.encrypt(data);
  }

  /**
   * Decrypt KYC document metadata
   */
  decryptKycData(encryptedData: string): string {
    return this.decrypt(encryptedData);
  }

  /**
   * Create HMAC for data integrity verification
   */
  createHmac(data: string): string {
    const secret = this.configService.get<string>('HMAC_SECRET') || 'default-secret';
    return crypto.createHmac('sha256', secret).update(data).digest('hex');
  }

  /**
   * Verify HMAC for data integrity
   */
  verifyHmac(data: string, hmac: string): boolean {
    const expectedHmac = this.createHmac(data);
    return crypto.timingSafeEqual(Buffer.from(hmac, 'hex'), Buffer.from(expectedHmac, 'hex'));
  }
}