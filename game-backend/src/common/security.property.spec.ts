import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as fc from 'fast-check';
import { SanitizationService } from './sanitization.service';
import { EncryptionService } from './encryption.service';

/**
 * Property-Based Tests for Security Measures
 * Feature: multiplayer-card-game, Property 20: Input validation security
 * Feature: multiplayer-card-game, Property 21: Secure data storage
 *
 * **Validates: Requirements 10.5, 10.2**
 */
describe('Security Property Tests', () => {
  let sanitizationService: SanitizationService;
  let encryptionService: EncryptionService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SanitizationService,
        EncryptionService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'ENCRYPTION_KEY') {
                return '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
              }
              if (key === 'HMAC_SECRET') {
                return 'test-hmac-secret';
              }
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    sanitizationService = module.get<SanitizationService>(SanitizationService);
    encryptionService = module.get<EncryptionService>(EncryptionService);
  });

  describe('Property 20: Input validation security', () => {
    /**
     * **Feature: multiplayer-card-game, Property 20: Input validation security**
     * **Validates: Requirements 10.5**
     */
    it('should detect SQL injection patterns in any input', () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.constant("'; DROP TABLE users; --"),
            fc.constant("1' OR '1'='1"),
            fc.constant("admin'--"),
          ),
          (maliciousInput) => {
            const containsSql = sanitizationService.containsSqlInjection(maliciousInput);
            expect(containsSql).toBe(true);
            
            return true;
          },
        ),
        { numRuns: 3 },
      );
    });

    it('should detect XSS patterns in any input', () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.constant('<script>alert("xss")</script>'),
            fc.constant('javascript:alert("xss")'),
            fc.constant('<iframe src="javascript:alert(1)"></iframe>'),
          ),
          (maliciousInput) => {
            const containsXss = sanitizationService.containsXss(maliciousInput);
            expect(containsXss).toBe(true);
            
            return true;
          },
        ),
        { numRuns: 3 },
      );
    });

    it('should sanitize malicious input to make it safe', () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.constant('<script>alert("xss")</script>'),
            fc.constant('javascript:alert("xss")'),
            fc.constant('<img src="x" onerror="alert(1)">'),
          ),
          (maliciousInput) => {
            const sanitized = sanitizationService.sanitizeString(maliciousInput);
            
            // After sanitization, the string should not contain the original malicious content
            expect(sanitized).not.toContain('<script>');
            expect(sanitized).not.toContain('javascript:');
            expect(sanitized).not.toContain('onerror=');
            
            return true;
          },
        ),
        { numRuns: 3 },
      );
    });

    it('should properly sanitize usernames with valid characters only', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 20 }),
          (input) => {
            const sanitized = sanitizationService.sanitizeUsername(input);
            
            const validPattern = /^[a-zA-Z0-9_-]*$/;
            expect(validPattern.test(sanitized)).toBe(true);
            expect(sanitized.length).toBeLessThanOrEqual(50);
            
            return true;
          },
        ),
        { numRuns: 5 },
      );
    });

    it('should properly sanitize phone numbers with valid characters only', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 20 }),
          (input) => {
            const sanitized = sanitizationService.sanitizePhoneNumber(input);
            
            const validPattern = /^[0-9\s\-+()]*$/;
            expect(validPattern.test(sanitized)).toBe(true);
            
            return true;
          },
        ),
        { numRuns: 5 },
      );
    });
  });

  describe('Property 21: Secure data storage', () => {
    /**
     * **Feature: multiplayer-card-game, Property 21: Secure data storage**
     * **Validates: Requirements 10.2**
     */
    it('should encrypt and decrypt data maintaining round-trip consistency', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 20 }),
          (originalData) => {
            const encrypted = encryptionService.encrypt(originalData);
            const decrypted = encryptionService.decrypt(encrypted);
            
            expect(decrypted).toBe(originalData);
            expect(encrypted).not.toBe(originalData);
            expect(encrypted.length).toBeGreaterThan(0);
            
            return true;
          },
        ),
        { numRuns: 5 },
      );
    });

    it('should securely hash passwords with bcrypt', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.string({ minLength: 1, maxLength: 10 }),
          async (password) => {
            const hash = await encryptionService.hashPassword(password);
            
            expect(hash).not.toBe(password);
            expect(hash.length).toBeGreaterThan(0);
            
            const isValid = await encryptionService.verifyPassword(password, hash);
            expect(isValid).toBe(true);
            
            return true;
          },
        ),
        { numRuns: 3 },
      );
    });

    it('should generate secure random tokens', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 8, max: 16 }),
          (length) => {
            const token = encryptionService.generateSecureToken(length);
            
            expect(token.length).toBe(length * 2);
            
            const hexPattern = /^[0-9a-f]+$/;
            expect(hexPattern.test(token)).toBe(true);
            
            const token2 = encryptionService.generateSecureToken(length);
            expect(token).not.toBe(token2);
            
            return true;
          },
        ),
        { numRuns: 5 },
      );
    });

    it('should hash data consistently with SHA-256', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 20 }),
          (data) => {
            const hash1 = encryptionService.hashData(data);
            const hash2 = encryptionService.hashData(data);
            
            expect(hash1).toBe(hash2);
            expect(hash1.length).toBe(64);
            
            const hexPattern = /^[0-9a-f]+$/;
            expect(hexPattern.test(hash1)).toBe(true);
            
            return true;
          },
        ),
        { numRuns: 5 },
      );
    });
  });
});