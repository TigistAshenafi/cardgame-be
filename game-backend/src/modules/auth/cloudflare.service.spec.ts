import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { CloudflareService } from './cloudflare.service';

// Mock fetch globally
global.fetch = jest.fn();

describe('CloudflareService', () => {
  let service: CloudflareService;

  const mockConfigService = {
    get: jest.fn(),
  };

  beforeEach(async () => {
    // Reset mocks before each test
    jest.clearAllMocks();
    (fetch as jest.Mock).mockClear();

    // Set default config values for service instantiation
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'CLOUDFLARE_SECRET_KEY') return 'test-secret-key';
      if (key === 'CLOUDFLARE_SITE_KEY') return 'test-site-key';
      return '';
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CloudflareService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<CloudflareService>(CloudflareService);
  });

  describe('verifyTurnstileToken', () => {
    it('should return true when Cloudflare verification succeeds', async () => {
      // Arrange
      const mockResponse = {
        ok: true,
        json: jest.fn().mockResolvedValue({
          success: true,
          challenge_ts: '2023-01-01T00:00:00.000Z',
          hostname: 'example.com',
        }),
      };
      (fetch as jest.Mock).mockResolvedValue(mockResponse);

      // Act
      const result = await service.verifyTurnstileToken(
        'valid-token',
        '192.168.1.1',
      );

      // Assert
      expect(result).toBe(true);
      expect(fetch).toHaveBeenCalledWith(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: expect.any(URLSearchParams),
        },
      );

      // Verify the form data contains correct values
      const callArgs = (fetch as jest.Mock).mock.calls[0];
      const formData = callArgs[1].body as URLSearchParams;
      expect(formData.get('secret')).toBe('test-secret-key');
      expect(formData.get('response')).toBe('valid-token');
      expect(formData.get('remoteip')).toBe('192.168.1.1');
    });

    it('should return false when Cloudflare verification fails', async () => {
      // Arrange
      const mockResponse = {
        ok: true,
        json: jest.fn().mockResolvedValue({
          success: false,
          'error-codes': ['invalid-input-response'],
        }),
      };
      (fetch as jest.Mock).mockResolvedValue(mockResponse);

      // Act
      const result = await service.verifyTurnstileToken('invalid-token');

      // Assert
      expect(result).toBe(false);
      expect(fetch).toHaveBeenCalled();
    });

    it('should return true in development when no secret key is configured', async () => {
      // Arrange - Create a new service instance with empty secret key
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CLOUDFLARE_SECRET_KEY') return '';
        if (key === 'CLOUDFLARE_SITE_KEY') return 'test-site-key';
        return '';
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CloudflareService,
          {
            provide: ConfigService,
            useValue: mockConfigService,
          },
        ],
      }).compile();

      const testService = module.get<CloudflareService>(CloudflareService);

      // Act
      const result = await testService.verifyTurnstileToken('any-token');

      // Assert
      expect(result).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('should handle network errors and throw BadRequestException', async () => {
      // Arrange
      (fetch as jest.Mock).mockRejectedValue(new Error('Network error'));

      // Act & Assert
      await expect(service.verifyTurnstileToken('valid-token')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.verifyTurnstileToken('valid-token')).rejects.toThrow(
        'Failed to verify Cloudflare token',
      );
    });

    it('should handle HTTP errors and throw BadRequestException', async () => {
      // Arrange
      const mockResponse = {
        ok: false,
        status: 500,
      };
      (fetch as jest.Mock).mockResolvedValue(mockResponse);

      // Act & Assert
      await expect(service.verifyTurnstileToken('valid-token')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should work without remoteIp parameter', async () => {
      // Arrange
      const mockResponse = {
        ok: true,
        json: jest.fn().mockResolvedValue({
          success: true,
        }),
      };
      (fetch as jest.Mock).mockResolvedValue(mockResponse);

      // Act
      const result = await service.verifyTurnstileToken('valid-token');

      // Assert
      expect(result).toBe(true);

      // Verify remoteip is not included in form data
      const callArgs = (fetch as jest.Mock).mock.calls[0];
      const formData = callArgs[1].body as URLSearchParams;
      expect(formData.get('remoteip')).toBeNull();
    });
  });

  describe('initializeChallenge', () => {
    it('should return site key when configured', () => {
      // Act
      const result = service.initializeChallenge();

      // Assert
      expect(result).toEqual({ siteKey: 'test-site-key' });
      expect(mockConfigService.get).toHaveBeenCalledWith('CLOUDFLARE_SITE_KEY');
    });

    it('should throw BadRequestException when site key is not configured', async () => {
      // Arrange - Create a new service instance with empty site key
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CLOUDFLARE_SECRET_KEY') return 'test-secret-key';
        if (key === 'CLOUDFLARE_SITE_KEY') return '';
        return '';
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CloudflareService,
          {
            provide: ConfigService,
            useValue: mockConfigService,
          },
        ],
      }).compile();

      const testService = module.get<CloudflareService>(CloudflareService);

      // Act & Assert
      expect(() => testService.initializeChallenge()).toThrow(
        BadRequestException,
      );
      expect(() => testService.initializeChallenge()).toThrow(
        'Cloudflare site key not configured',
      );
    });
  });

  describe('isConfigured', () => {
    it('should return true when both secret key and site key are configured', () => {
      // Act
      const result = service.isConfigured();

      // Assert
      expect(result).toBe(true);
    });

    it('should return false when secret key is missing', async () => {
      // Arrange - Create a new service instance with empty secret key
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CLOUDFLARE_SECRET_KEY') return '';
        if (key === 'CLOUDFLARE_SITE_KEY') return 'test-site-key';
        return '';
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CloudflareService,
          {
            provide: ConfigService,
            useValue: mockConfigService,
          },
        ],
      }).compile();

      const testService = module.get<CloudflareService>(CloudflareService);

      // Act
      const result = testService.isConfigured();

      // Assert
      expect(result).toBe(false);
    });

    it('should return false when site key is missing', async () => {
      // Arrange - Create a new service instance with empty site key
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CLOUDFLARE_SECRET_KEY') return 'test-secret-key';
        if (key === 'CLOUDFLARE_SITE_KEY') return '';
        return '';
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CloudflareService,
          {
            provide: ConfigService,
            useValue: mockConfigService,
          },
        ],
      }).compile();

      const testService = module.get<CloudflareService>(CloudflareService);

      // Act
      const result = testService.isConfigured();

      // Assert
      expect(result).toBe(false);
    });
  });
});
