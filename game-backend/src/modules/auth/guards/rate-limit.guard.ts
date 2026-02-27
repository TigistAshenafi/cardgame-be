import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { RATE_LIMIT_KEY, RateLimitOptions } from '../decorators/rate-limit.decorator';

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly requests = new Map<string, { count: number; resetTime: number }>();

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rateLimitOptions = this.reflector.getAllAndOverride<RateLimitOptions>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!rateLimitOptions) {
      return true; // No rate limiting configured
    }

    const request = context.switchToHttp().getRequest<Request>();
    const key = this.getKey(request);
    const now = Date.now();

    // Get effective max based on environment (runtime check)
    const effectiveMax = this.getEffectiveMax(rateLimitOptions.max);

    const requestData = this.requests.get(key);

    if (!requestData || now > requestData.resetTime) {
      // First request or window expired
      this.requests.set(key, {
        count: 1,
        resetTime: now + rateLimitOptions.windowMs,
      });
      return true;
    }

    if (requestData.count >= effectiveMax) {
      throw new HttpException(
        rateLimitOptions.message || 'Too many requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    requestData.count++;
    return true;
  }

  /**
   * Get effective max requests based on environment
   * In load-test mode, disable rate limiting entirely
   */
  private getEffectiveMax(baseMax: number): number {
    const nodeEnv = process.env.NODE_ENV;
    if (nodeEnv === 'load-test') {
      return Number.MAX_SAFE_INTEGER; // Effectively disable rate limiting
    }
    return baseMax;
  }

  private getKey(request: Request): string {
    // Use IP address as the key for rate limiting
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}