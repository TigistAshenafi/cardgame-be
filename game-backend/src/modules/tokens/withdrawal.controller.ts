import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Param,
  Body,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/user.decorator';
import {
  WithdrawalService,
  WithdrawalProcessingDto,
} from './withdrawal.service';
import { PaymentMethod, WithdrawalRequest } from '../../types';
import type { ApiResponse, User } from '../../types';

@Controller('withdrawals')
@UseGuards(JwtAuthGuard)
export class WithdrawalController {
  constructor(private readonly withdrawalService: WithdrawalService) {}

  /**
   * Initiate a new withdrawal request
   */
  @Post()
  async initiateWithdrawal(
    @Body() body: { amount: number; paymentMethod: PaymentMethod },
    @GetUser() user: User,
  ): Promise<ApiResponse<WithdrawalRequest>> {
    const { amount, paymentMethod } = body;

    if (!amount || amount <= 0) {
      throw new BadRequestException('Valid withdrawal amount is required');
    }

    if (amount < 10) {
      throw new BadRequestException(
        'Minimum withdrawal amount is 10 tokens (100 ETB)',
      );
    }

    if (!paymentMethod) {
      throw new BadRequestException('Payment method is required');
    }

    try {
      const withdrawalData: WithdrawalProcessingDto = {
        userId: user.id,
        amount,
        paymentMethod,
      };

      const withdrawal =
        await this.withdrawalService.initiateWithdrawal(withdrawalData);

      return {
        success: true,
        data: withdrawal,
        message: 'Withdrawal request initiated successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Withdrawal initiation failed';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get user's withdrawal history
   */
  @Get()
  async getUserWithdrawals(
    @GetUser() user: User,
  ): Promise<ApiResponse<WithdrawalRequest[]>> {
    try {
      const withdrawals = await this.withdrawalService.getUserWithdrawals(
        user.id,
      );
      return {
        success: true,
        data: withdrawals,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to fetch withdrawals';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get specific withdrawal by ID
   */
  @Get(':withdrawalId')
  async getWithdrawal(
    @Param('withdrawalId') withdrawalId: string,
  ): Promise<ApiResponse<WithdrawalRequest>> {
    try {
      const withdrawal =
        await this.withdrawalService.getWithdrawalById(withdrawalId);
      if (!withdrawal) {
        return {
          success: false,
          error: 'Withdrawal request not found',
        };
      }

      return {
        success: true,
        data: withdrawal,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to fetch withdrawal';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Cancel withdrawal request
   */
  @Delete(':withdrawalId')
  async cancelWithdrawal(
    @Param('withdrawalId') withdrawalId: string,
    @GetUser() user: User,
  ): Promise<ApiResponse<WithdrawalRequest>> {
    try {
      const withdrawal = await this.withdrawalService.cancelWithdrawal(
        withdrawalId,
        user.id,
      );
      return {
        success: true,
        data: withdrawal,
        message: 'Withdrawal request cancelled successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to cancel withdrawal';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Calculate withdrawal fees
   */
  @Post('calculate-fees')
  calculateFees(@Body() body: { amount: number }): ApiResponse<{
    grossAmount: number;
    processingFee: number;
    netAmount: number;
  }> {
    const { amount } = body;

    if (!amount || amount <= 0) {
      throw new BadRequestException('Valid amount is required');
    }

    try {
      const feeCalculation =
        this.withdrawalService.calculateWithdrawalFees(amount);
      return {
        success: true,
        data: feeCalculation,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to calculate fees';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Process withdrawal (admin only - would need admin guard in production)
   */
  @Put(':withdrawalId/process')
  async processWithdrawal(
    @Param('withdrawalId') withdrawalId: string,
  ): Promise<ApiResponse<WithdrawalRequest>> {
    try {
      const withdrawal =
        await this.withdrawalService.processWithdrawal(withdrawalId);
      return {
        success: true,
        data: withdrawal,
        message: 'Withdrawal processed successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to process withdrawal';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get pending withdrawals for admin review (admin only - would need admin guard in production)
   */
  @Get('admin/pending')
  async getPendingWithdrawals(): Promise<ApiResponse<WithdrawalRequest[]>> {
    try {
      const withdrawals = await this.withdrawalService.getPendingWithdrawals();
      return {
        success: true,
        data: withdrawals,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to fetch pending withdrawals';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }
}
