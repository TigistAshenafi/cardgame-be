import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { MatchmakingService } from './matchmaking.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/user.decorator';
import type { Match, User, ApiResponse } from '../../types';

@Controller('matchmaking')
@UseGuards(JwtAuthGuard)
export class MatchmakingController {
  constructor(private readonly matchmakingService: MatchmakingService) {}

  @Post('create')
  @HttpCode(HttpStatus.CREATED)
  async createMatch(
    @GetUser() user: User,
    @Body() body: { stakeAmount: number },
  ): Promise<ApiResponse<Match>> {
    try {
      console.log('[MatchmakingController] Create match request');
      console.log('[MatchmakingController] User:', JSON.stringify(user, null, 2));
      console.log('[MatchmakingController] User ID:', user.id);
      console.log('[MatchmakingController] Stake amount:', body.stakeAmount);
      
      const match = await this.matchmakingService.createMatch(
        user.id,
        body.stakeAmount,
      );
      return {
        success: true,
        data: match,
        message: 'Match created successfully',
      };
    } catch (error) {
      console.error('[MatchmakingController] Error creating match:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to create match',
      };
    }
  }

  @Post(':matchId/join')
  @HttpCode(HttpStatus.OK)
  async joinMatch(
    @GetUser() user: User,
    @Param('matchId') matchId: string,
  ): Promise<ApiResponse<Match>> {
    try {
      const match = await this.matchmakingService.joinMatch(matchId, user.id);
      return {
        success: true,
        data: match,
        message: 'Successfully joined match',
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to join match',
      };
    }
  }

  @Get('available')
  async getAvailableMatches(
    @GetUser() user: User,
    @Query('limit') limit?: string,
  ): Promise<ApiResponse<Match[]>> {
    try {
      const matches = await this.matchmakingService.getAvailableMatches(
        limit ? parseInt(limit) : 20,
        user.id, // Exclude user's own matches
      );
      return {
        success: true,
        data: matches,
        message: 'Available matches retrieved successfully',
      };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Failed to fetch available matches',
      };
    }
  }

  @Get('my-matches')
  async getUserMatches(
    @GetUser() user: User,
    @Query('limit') limit?: string,
  ): Promise<ApiResponse<Match[]>> {
    try {
      const matches = await this.matchmakingService.getUserMatches(
        user.id,
        limit ? parseInt(limit) : 50,
      );
      return {
        success: true,
        data: matches,
        message: 'User matches retrieved successfully',
      };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Failed to fetch user matches',
      };
    }
  }

  @Get('debug/balance')
  async getDebugBalance(@GetUser() user: User): Promise<any> {
    try {
      console.log('[MatchmakingController] Debug balance check for user:', user.id);
      // This is a temporary debug endpoint - import TokensService if needed
      return {
        success: true,
        data: {
          userId: user.id,
          username: user.username,
          tokenBalanceFromUser: user.tokenBalance,
          message: 'Check backend logs for database balance query',
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get balance',
      };
    }
  }

  @Get(':matchId')
  async getMatch(
    @Param('matchId') matchId: string,
  ): Promise<ApiResponse<Match>> {
    try {
      const match = await this.matchmakingService.getMatch(matchId);
      return {
        success: true,
        data: match,
        message: 'Match retrieved successfully',
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to fetch match',
      };
    }
  }

  @Delete(':matchId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelMatch(
    @GetUser() user: User,
    @Param('matchId') matchId: string,
  ): Promise<ApiResponse<Match>> {
    try {
      const match = await this.matchmakingService.cancelMatch(matchId, user.id);
      return {
        success: true,
        data: match,
        message: 'Match cancelled successfully',
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to cancel match',
      };
    }
  }
}
