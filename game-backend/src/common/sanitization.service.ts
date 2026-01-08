import { Injectable } from '@nestjs/common';

@Injectable()
export class SanitizationService {
  /**
   * Sanitize string input to prevent XSS attacks
   */
  sanitizeString(input: string): string {
    if (!input || typeof input !== 'string') {
      return '';
    }

    return input
      .replace(/[<>]/g, '') // Remove < and > characters
      .replace(/javascript:/gi, '') // Remove javascript: protocol
      .replace(/on\w+\s*=/gi, '') // Remove event handlers like onclick=
      .replace(/&lt;script&gt;/gi, '') // Remove encoded script tags
      .replace(/&lt;\/script&gt;/gi, '')
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '') // Remove script tags
      .replace(/eval\s*\(/gi, '') // Remove eval calls
      .replace(/expression\s*\(/gi, '') // Remove CSS expression calls
      .trim();
  }

  /**
   * Sanitize username to allow only alphanumeric characters, underscores, and hyphens
   */
  sanitizeUsername(username: string): string {
    if (!username || typeof username !== 'string') {
      return '';
    }

    return username
      .replace(/[^a-zA-Z0-9_-]/g, '') // Only allow alphanumeric, underscore, hyphen
      .substring(0, 50) // Limit length
      .trim();
  }

  /**
   * Sanitize phone number to allow only digits, spaces, hyphens, and plus sign
   */
  sanitizePhoneNumber(phoneNumber: string): string {
    if (!phoneNumber || typeof phoneNumber !== 'string') {
      return '';
    }

    return phoneNumber
      .replace(/[^0-9\s\-+()]/g, '') // Only allow digits, spaces, hyphens, plus, parentheses
      .trim();
  }

  /**
   * Validate and sanitize numeric input
   */
  sanitizeNumber(input: any): number | null {
    if (input === null || input === undefined) {
      return null;
    }

    const num = Number(input);
    if (isNaN(num) || !isFinite(num)) {
      return null;
    }

    return num;
  }

  /**
   * Sanitize object by recursively sanitizing all string properties
   */
  sanitizeObject(obj: any): any {
    if (!obj || typeof obj !== 'object') {
      return obj;
    }

    if (Array.isArray(obj)) {
      return obj.map(item => this.sanitizeObject(item));
    }

    const sanitized: any = {};
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string') {
        sanitized[key] = this.sanitizeString(value);
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitizeObject(value);
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  /**
   * Check if string contains potential SQL injection patterns
   */
  containsSqlInjection(input: string): boolean {
    if (!input || typeof input !== 'string') {
      return false;
    }

    const sqlPatterns = [
      /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC|EXECUTE|UNION|SCRIPT)\b)/gi,
      /(\b(OR|AND)\s+\d+\s*=\s*\d+)/gi,
      /('|(\\')|(;)|(--)|(\s*\/\*)|(\*\/\s*))/gi, // Fixed: removed broad \s pattern
      /(\b(CHAR|NCHAR|VARCHAR|NVARCHAR|ALTER|BEGIN|CAST|CREATE|CURSOR|DECLARE|DELETE|DROP|END|EXEC|EXECUTE|FETCH|INSERT|KILL|OPEN|SELECT|SYS|SYSOBJECTS|SYSCOLUMNS|TABLE|UPDATE)\b)/gi,
    ];

    return sqlPatterns.some(pattern => pattern.test(input));
  }

  /**
   * Check if string contains potential XSS patterns
   */
  containsXss(input: string): boolean {
    if (!input || typeof input !== 'string') {
      return false;
    }

    const xssPatterns = [
      /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
      /javascript:/gi,
      /on\w+\s*=/gi,
      /<iframe/gi,
      /<object/gi,
      /<embed/gi,
      /<link/gi,
      /<meta/gi,
      /eval\s*\(/gi,
      /expression\s*\(/gi,
    ];

    return xssPatterns.some(pattern => pattern.test(input));
  }

  /**
   * Validate input against common attack patterns
   */
  isInputSafe(input: string): boolean {
    if (!input || typeof input !== 'string') {
      return true;
    }

    return !this.containsSqlInjection(input) && !this.containsXss(input);
  }
}