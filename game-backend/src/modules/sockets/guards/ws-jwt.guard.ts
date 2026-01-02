import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';

interface SocketData {
  userId?: string;
  username?: string;
}

interface JwtPayload {
  sub: string;
  username: string;
  phoneNumber: string;
  kycStatus: string;
}

@Injectable()
export class WsJwtGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    try {
      const client = context
        .switchToWs()
        .getClient<Socket<any, any, any, SocketData>>();

      // Safely extract token from handshake
      let token: string | undefined;

      if (
        client.handshake.auth?.token &&
        typeof client.handshake.auth.token === 'string'
      ) {
        token = client.handshake.auth.token;
      } else {
        const authHeader = client.handshake.headers?.authorization;
        if (
          typeof authHeader === 'string' &&
          authHeader.startsWith('Bearer ')
        ) {
          token = authHeader.replace('Bearer ', '');
        }
      }

      if (!token) {
        return false;
      }

      // Verify JWT payload
      const payload = this.jwtService.verify(token);

      // Type guard to ensure payload has expected structure
      if (this.isValidJwtPayload(payload)) {
        // Attach user data to socket if not already present
        if (!client.data.userId) {
          client.data.userId = payload.sub;
          client.data.username = payload.username;
        }
      }

      return true;
    } catch {
      return false;
    }
  }

  private isValidJwtPayload(payload: unknown): payload is JwtPayload {
    if (typeof payload !== 'object' || payload === null) {
      return false;
    }

    const obj = payload as Record<string, unknown>;

    return typeof obj.sub === 'string' && typeof obj.username === 'string';
  }
}
