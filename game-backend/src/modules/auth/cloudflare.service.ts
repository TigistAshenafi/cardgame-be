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

  constructor(private readonly configService: ConfigService) {
    this.secretKey =
      this.configService.get<string>('CLOUDFLARE_SECRET_KEY') || '';

    // Check if the secret key is a placeholder or empty
    if (!this.secretKey || this.secretKey === 'your_cloudflare_secret_key') {
      this.logger.warn(
        'Cloudflare secret key not configured. Turnstile verification will be skipped in development.',
      );
      this.secretKey = ''; // Ensure it's empty for proper detection
    }
  }

  async verifyTurnstileToken(
    token: string,
    remoteIp?: string,
  ): Promise<boolean> {
    // Skip verification in development if no secret key is configured or if using placeholder values
    if (!this.secretKey || this.secretKey === 'your_cloudflare_secret_key') {
      this.logger.warn(
        'Skipping Cloudflare Turnstile verification - no valid secret key configured (development mode)',
      );
      return true;
    }

    try {
      this.logger.debug(`Verifying Turnstile token with Cloudflare API`);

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
        this.logger.error(`Cloudflare API returned status: ${response.status}`);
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

      this.logger.debug('Cloudflare Turnstile verification successful');
      return true;
    } catch (error) {
      this.logger.error('Error verifying Cloudflare Turnstile token:', error);

      // In development mode with placeholder credentials, don't throw errors
      if (this.secretKey === 'your_cloudflare_secret_key') {
        this.logger.warn(
          'Allowing request to proceed due to development configuration',
        );
        return true;
      }

      throw new BadRequestException('Failed to verify Cloudflare token');
    }
  }

  initializeChallenge(): { siteKey: string } {
    const siteKey = this.configService.get<string>('CLOUDFLARE_SITE_KEY') || '';

    // Check if the site key is a placeholder or empty
    if (!siteKey || siteKey === 'your_cloudflare_site_key') {
      if (this.isDevelopmentMode()) {
        this.logger.warn(
          'Cloudflare site key not configured - returning placeholder for development',
        );
        return { siteKey: 'development-placeholder' };
      }
      throw new BadRequestException('Cloudflare site key not configured');
    }

    return { siteKey };
  }

  isConfigured(): boolean {
    const siteKey = this.configService.get<string>('CLOUDFLARE_SITE_KEY') || '';
    return !!(
      this.secretKey &&
      this.secretKey !== 'your_cloudflare_secret_key' &&
      siteKey &&
      siteKey !== 'your_cloudflare_site_key'
    );
  }

  private isDevelopmentMode(): boolean {
    return (
      !this.secretKey ||
      this.secretKey === 'your_cloudflare_secret_key' ||
      this.configService.get<string>('NODE_ENV') === 'development'
    );
  }
}
