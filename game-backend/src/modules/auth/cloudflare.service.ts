import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface CloudflareVerificationResponse {
  success: boolean;
  'error-codes'?: string[];
  challenge_ts?: string;
  hostname?: string;
}

@Injectable()
export class CloudflareService {
  private readonly logger = new Logger(CloudflareService.name);
  private readonly secretKey: string;
  private readonly verifyUrl =
    'https://challenges.cloudflare.com/turnstile/v0/siteverify';
  private readonly verifyUrl =
    'https://challenges.cloudflare.com/turnstile/v0/siteverify';

  constructor(private readonly configService: ConfigService) {
    this.secretKey =
      this.configService.get<string>('CLOUDFLARE_SECRET_KEY') || '';

    if (!this.secretKey) {
      this.logger.warn(
        'Cloudflare secret key not configured. Turnstile verification will be skipped in development.',
      );
    }
  }

  async verifyTurnstileToken(
    token: string,
    remoteIp?: string,
  ): Promise<boolean> {
    // Skip verification in development if no secret key is configured
    if (!this.secretKey) {
      this.logger.warn(
        'Skipping Cloudflare Turnstile verification - no secret key configured',
      );
      return true;
    }

    try {
      const formData = new URLSearchParams();
      formData.append('secret', this.secretKey);
      formData.append('response', token);

      if (remoteIp) {
        formData.append('remoteip', remoteIp);
      }

      const response = await fetch(this.verifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const result = (await response.json()) as CloudflareVerificationResponse;

      if (!result.success) {
        this.logger.error(
          'Cloudflare Turnstile verification failed:',
          result['error-codes'],
        );
        return false;
      }

      return true;
    } catch (error) {
      this.logger.error('Error verifying Cloudflare Turnstile token:', error);
      throw new BadRequestException('Failed to verify Cloudflare token');
    }
  }

  initializeChallenge(): { siteKey: string } {
    const siteKey = this.configService.get<string>('CLOUDFLARE_SITE_KEY') || '';

    if (!siteKey) {
      throw new BadRequestException('Cloudflare site key not configured');
    }

    return { siteKey };
  }

  isConfigured(): boolean {
    return !!(
      this.secretKey && this.configService.get<string>('CLOUDFLARE_SITE_KEY')
    );
  }
}
