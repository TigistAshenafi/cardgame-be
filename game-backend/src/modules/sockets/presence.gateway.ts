import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SocketData } from '../../types';

interface PresenceData {
  userId: string;
  username: string;
  status: 'online' | 'away' | 'in_game';
  lastSeen: Date;
}

interface JwtPayload {
  sub: string;
  username: string;
  phoneNumber: string;
  kycStatus: string;
}

@Injectable()
@WebSocketGateway({
  namespace: '/presence',
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    methods: ['GET', 'POST'],
    credentials: true,
  },
})
export class PresenceGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(PresenceGateway.name);
  private presenceMap = new Map<string, PresenceData>();
  private userSockets = new Map<string, Socket<any, any, any, SocketData>>();

  constructor(private readonly jwtService: JwtService) {}

  handleConnection(client: Socket<any, any, any, SocketData>) {
    try {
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
        this.logger.warn(
          `Presence client ${client.id} connected without token`,
        );
        client.disconnect();
        return;
      }

      // Verify JWT payload
      let payload: unknown;
      try {
        payload = this.jwtService.verify(token) as unknown;
      } catch {
        this.logger.error(`Invalid token for client ${client.id}`);
        client.disconnect();
        return;
      }

      // Type guard to ensure payload has expected structure
      if (!this.isValidJwtPayload(payload)) {
        this.logger.error(
          `Invalid JWT payload structure for client ${client.id}`,
        );
        client.disconnect();
        return;
      }

      const userId = payload.sub;
      const username = payload.username;

      // Store user presence
      const presenceData: PresenceData = {
        userId,
        username,
        status: 'online',
        lastSeen: new Date(),
      };

      this.presenceMap.set(userId, presenceData);
      this.userSockets.set(userId, client);

      client.data.userId = userId;
      client.data.username = username;

      // Broadcast user online status
      this.server.emit('userOnline', presenceData);

      this.logger.log(`User ${username} (${userId}) is now online`);

      // Send current online users to the newly connected client
      const onlineUsers = Array.from(this.presenceMap.values());
      client.emit('onlineUsers', onlineUsers);
    } catch (error) {
      this.logger.error(
        `Presence connection error for client ${client.id}:`,
        error,
      );
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket<any, any, any, SocketData>) {
    const userId = client.data.userId;
    const username = client.data.username;

    if (userId) {
      // Update presence to offline
      const presenceData = this.presenceMap.get(userId);
      if (presenceData) {
        presenceData.status = 'away';
        presenceData.lastSeen = new Date();
      }

      this.userSockets.delete(userId);

      // Broadcast user offline status
      this.server.emit('userOffline', {
        userId,
        username: username || 'Unknown',
        lastSeen: new Date(),
      });

      this.logger.log(`User ${username || 'Unknown'} (${userId}) went offline`);

      // Clean up presence after some time (optional)
      setTimeout(
        () => {
          this.presenceMap.delete(userId);
        },
        5 * 60 * 1000,
      ); // 5 minutes
    }
  }

  @SubscribeMessage('updateStatus')
  handleUpdateStatus(
    @ConnectedSocket() client: Socket<any, any, any, SocketData>,
    status: 'online' | 'away' | 'in_game',
  ) {
    const userId = client.data.userId;
    const username = client.data.username;

    if (userId) {
      const presenceData = this.presenceMap.get(userId);
      if (presenceData) {
        presenceData.status = status;
        presenceData.lastSeen = new Date();

        // Broadcast status update
        this.server.emit('statusUpdate', presenceData);

        this.logger.log(
          `User ${username || 'Unknown'} status updated to ${status}`,
        );
      }
    }
  }

  @SubscribeMessage('getOnlineUsers')
  handleGetOnlineUsers(
    @ConnectedSocket() client: Socket<any, any, any, SocketData>,
  ) {
    const onlineUsers = Array.from(this.presenceMap.values()).filter(
      (user) => user.status === 'online' || user.status === 'in_game',
    );

    client.emit('onlineUsers', onlineUsers);
  }

  // Public methods for other services to use

  public updateUserStatus(
    userId: string,
    status: 'online' | 'away' | 'in_game',
  ) {
    const presenceData = this.presenceMap.get(userId);
    if (presenceData) {
      presenceData.status = status;
      presenceData.lastSeen = new Date();
      this.server.emit('statusUpdate', presenceData);
    }
  }

  public isUserOnline(userId: string): boolean {
    const presence = this.presenceMap.get(userId);
    return presence?.status === 'online' || presence?.status === 'in_game';
  }

  public getOnlineUserCount(): number {
    return Array.from(this.presenceMap.values()).filter(
      (user) => user.status === 'online' || user.status === 'in_game',
    ).length;
  }

  public getUserPresence(userId: string): PresenceData | undefined {
    return this.presenceMap.get(userId);
  }

  private isValidJwtPayload(payload: unknown): payload is JwtPayload {
    if (typeof payload !== 'object' || payload === null) {
      return false;
    }

    const obj = payload as Record<string, unknown>;

    return typeof obj.sub === 'string' && typeof obj.username === 'string';
  }
}
