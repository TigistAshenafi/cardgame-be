import { Test, TestingModule } from '@nestjs/testing';
import { DatabaseService } from './database.service';
import { SupabaseService } from './supabase.service';
import { RedisService } from './redis.service';

describe('DatabaseService', () => {
  let service: DatabaseService;
  let redisService: RedisService;

  beforeEach(async () => {
    const mockSupabaseService = {
      getClient: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          insert: jest.fn().mockReturnValue({
            select: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: 'test-id', username: 'test-user' },
                error: null,
              }),
            }),
          }),
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: 'test-id', username: 'test-user' },
                error: null,
              }),
            }),
            limit: jest.fn().mockResolvedValue({
              data: [{ id: 'test-id' }],
              error: null,
            }),
          }),
        }),
      }),
    };

    const mockRedisService = {
      setGameState: jest.fn().mockResolvedValue(undefined),
      getGameState: jest.fn().mockResolvedValue({ matchId: 'test-match' }),
      setSession: jest.fn().mockResolvedValue(undefined),
      getSession: jest.fn().mockResolvedValue({ userId: 'test-user' }),
      addToMatchmakingQueue: jest.fn().mockResolvedValue(undefined),
      getFromMatchmakingQueue: jest
        .fn()
        .mockResolvedValue({ playerId: 'test-player' }),
      ping: jest.fn().mockResolvedValue('PONG'),
      connected: true,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DatabaseService,
        {
          provide: SupabaseService,
          useValue: mockSupabaseService,
        },
        {
          provide: RedisService,
          useValue: mockRedisService,
        },
      ],
    }).compile();

    service = module.get<DatabaseService>(DatabaseService);
    redisService = module.get<RedisService>(RedisService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('User Operations', () => {
    it('should create a user', async () => {
      const userData = {
        username: 'testuser',
        phoneNumber: '+1234567890',
        tokenBalance: 0,
      };

      const result = await service.createUser(userData);
      expect(result).toEqual({ id: 'test-id', username: 'test-user' });
    });

    it('should get user by id', async () => {
      const result = await service.getUserById('test-id');
      expect(result).toEqual({ id: 'test-id', username: 'test-user' });
    });
  });

  describe('Game State Operations', () => {
    it('should set and get game state', async () => {
      const gameState = {
        matchId: 'test-match',
        players: [],
        currentRound: 1,
        gamePhase: 'waiting_for_players' as const,
        rounds: [],
      };

      await service.setGameState('test-match', gameState);
      const result = (await service.getGameState('test-match')) as {
        matchId: string;
      };

      const mockRedisService = redisService as jest.Mocked<RedisService>;
      const setGameStateSpy = mockRedisService.setGameState;
      expect(setGameStateSpy).toHaveBeenCalledWith('test-match', gameState);
      expect(result).toEqual({ matchId: 'test-match' });
    });
  });

  describe('Session Management', () => {
    it('should set and get user session', async () => {
      const sessionData = { userId: 'test-user', username: 'testuser' };

      await service.setUserSession('session-id', sessionData);
      const result = (await service.getUserSession('session-id')) as {
        userId: string;
      };

      const mockRedisService = redisService as jest.Mocked<RedisService>;
      const setSessionSpy = mockRedisService.setSession;
      expect(setSessionSpy).toHaveBeenCalledWith('session-id', sessionData);
      expect(result).toEqual({ userId: 'test-user' });
    });
  });

  describe('Matchmaking Queue Operations', () => {
    it('should add to and get from matchmaking queue', async () => {
      const playerData = { username: 'testplayer' };

      await service.addToMatchmakingQueue(10, 'player-id', playerData);
      const result = (await service.getFromMatchmakingQueue(10)) as {
        playerId: string;
      };

      const mockRedisService = redisService as jest.Mocked<RedisService>;
      const addToMatchmakingQueueSpy = mockRedisService.addToMatchmakingQueue;
      expect(addToMatchmakingQueueSpy).toHaveBeenCalledWith(
        10,
        'player-id',
        playerData,
      );
      expect(result).toEqual({ playerId: 'test-player' });
    });
  });

  describe('Health Checks', () => {
    it('should check database health', async () => {
      const result = await service.checkDatabaseHealth();

      expect(result).toEqual({
        supabase: true,
        redis: true,
      });
    });
  });
});
