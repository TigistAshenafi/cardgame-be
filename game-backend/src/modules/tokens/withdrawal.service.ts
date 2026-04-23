import {
  Injectable,
  BadRequestException,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { KycService } from '../kyc/kyc.service';
import {
  PaymentMethod,
  WithdrawalRequest,
  User,
  GAME_CONSTANTS,
} from '../../types';

export interface WithdrawalProcessingDto {
  userId: string;
  amount: number;
  paymentMethod: PaymentMethod;
}

export interface ExternalPaymentResult {
  success: boolean;
  transactionId?: string;
  error?: string;
  processingFee?: number;
}

@Injectable()
export class WithdrawalService {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly kycService: KycService,
  ) {}

  /**
   * Credit withdrawal fee to the system user
   */
  private async creditSystemUser(fee: number, reference: string): Promise<void> {
    const systemUserId = process.env.SYSTEM_USER_ID;
    if (!systemUserId || fee <= 0) return;

    const client = this.supabaseService.getAdminClient();

    const { data: sysUser, error: fetchErr } = await client
      .from('users')
      .select('token_balance')
      .eq('id', systemUserId)
      .single();

    if (fetchErr || !sysUser) return;

    const current = (sysUser as { token_balance: number }).token_balance ?? 0;
    await client
      .from('users')
      .update({ token_balance: current + fee, updated_at: new Date().toISOString() })
      .eq('id', systemUserId);

    await client.from('transactions').insert({
      user_id: systemUserId,
      type: 'winnings' as const,
      amount: fee,
      status: 'completed' as const,
      payment_reference: `withdrawal_fee_${reference}`,
    });
  }

  /**
   * Initiate withdrawal with KYC enforcement
   */
  async initiateWithdrawal(
    withdrawalData: WithdrawalProcessingDto,
  ): Promise<WithdrawalRequest> {
    const { userId, amount, paymentMethod } = withdrawalData;

    if (amount <= 0) {
      throw new BadRequestException('Withdrawal amount must be positive');
    }

    if (amount < 10) {
      throw new BadRequestException(
        'Minimum withdrawal amount is 10 tokens (100 ETB)',
      );
    }

    // Enforce KYC requirement
    const isKycCompleted = await this.kycService.isKycCompleted(userId);
    if (!isKycCompleted) {
      throw new BadRequestException(
        'KYC verification is required before withdrawals can be processed',
      );
    }

    // Check user's token balance
    const user = await this.getUserById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.tokenBalance < amount) {
      throw new BadRequestException(
        'Insufficient token balance for withdrawal',
      );
    }

    try {
      // Create withdrawal request
      const withdrawalRequest: Omit<WithdrawalRequest, 'id'> = {
        userId,
        amount,
        status: 'pending',
        paymentMethod,
        createdAt: new Date(),
      };

      const { data: insertedRequest, error: insertError } =
        await this.supabaseService
          .getAdminClient()
          .from('withdrawal_requests')
          .insert(withdrawalRequest)
          .select()
          .single();

      if (insertError) {
        throw new Error(
          `Failed to create withdrawal request: ${insertError.message}`,
        );
      }

      // Create corresponding transaction record
      await this.createWithdrawalTransaction(
        userId,
        amount,
        insertedRequest.id,
      );

      return insertedRequest;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error occurred';
      throw new InternalServerErrorException(
        `Withdrawal initiation failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Process withdrawal with external payment integration
   */
  async processWithdrawal(withdrawalId: string): Promise<WithdrawalRequest> {
    const withdrawal = await this.getWithdrawalById(withdrawalId);
    if (!withdrawal) {
      throw new NotFoundException('Withdrawal request not found');
    }

    if (withdrawal.status !== 'pending') {
      throw new BadRequestException(
        'Withdrawal request is not in pending status',
      );
    }

    try {
      // Update status to processing
      await this.updateWithdrawalStatus(withdrawalId, 'processing');

      // Convert tokens to money and process external payment
      const paymentResult = await this.processExternalPayment(withdrawal);

      if (paymentResult.success) {
        // Deduct tokens from user balance
        await this.deductTokensFromBalance(
          withdrawal.userId,
          withdrawal.amount,
        );

        // Credit withdrawal fee to system user
        if (paymentResult.processingFee && paymentResult.processingFee > 0) {
          await this.creditSystemUser(
            paymentResult.processingFee,
            withdrawalId,
          );
        }

        // Update withdrawal status to completed
        const completedWithdrawal = await this.updateWithdrawalStatus(
          withdrawalId,
          'completed',
        );

        // Update transaction record
        await this.updateWithdrawalTransaction(
          withdrawalId,
          'completed',
          paymentResult.transactionId,
        );

        return completedWithdrawal;
      } else {
        // Mark withdrawal as failed
        await this.updateWithdrawalStatus(withdrawalId, 'failed');

        // Update transaction record
        await this.updateWithdrawalTransaction(withdrawalId, 'failed');

        throw new InternalServerErrorException(
          `Payment processing failed: ${paymentResult.error}`,
        );
      }
    } catch (error) {
      // Ensure withdrawal is marked as failed on any error
      await this.updateWithdrawalStatus(withdrawalId, 'failed');
      await this.updateWithdrawalTransaction(withdrawalId, 'failed');

      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error occurred';
      throw new InternalServerErrorException(
        `Withdrawal processing failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Get withdrawal request by ID
   */
  async getWithdrawalById(
    withdrawalId: string,
  ): Promise<WithdrawalRequest | null> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('withdrawal_requests')
      .select('*')
      .eq('id', withdrawalId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null; // Withdrawal not found
      }
      throw new Error(`Failed to fetch withdrawal: ${error.message}`);
    }

    return data as WithdrawalRequest;
  }

  /**
   * Get user's withdrawal history
   */
  async getUserWithdrawals(userId: string): Promise<WithdrawalRequest[]> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('withdrawal_requests')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch user withdrawals: ${error.message}`);
    }

    return (data || []) as WithdrawalRequest[];
  }

  /**
   * Get all pending withdrawals for admin processing
   */
  async getPendingWithdrawals(): Promise<WithdrawalRequest[]> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('withdrawal_requests')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch pending withdrawals: ${error.message}`);
    }

    return (data || []) as WithdrawalRequest[];
  }

  /**
   * Cancel withdrawal request (only if pending)
   */
  async cancelWithdrawal(
    withdrawalId: string,
    userId: string,
  ): Promise<WithdrawalRequest> {
    const withdrawal = await this.getWithdrawalById(withdrawalId);
    if (!withdrawal) {
      throw new NotFoundException('Withdrawal request not found');
    }

    if (withdrawal.userId !== userId) {
      throw new BadRequestException('Unauthorized to cancel this withdrawal');
    }

    if (withdrawal.status !== 'pending') {
      throw new BadRequestException(
        'Can only cancel pending withdrawal requests',
      );
    }

    try {
      const cancelledWithdrawal = await this.updateWithdrawalStatus(
        withdrawalId,
        'failed',
      );
      await this.updateWithdrawalTransaction(withdrawalId, 'failed');

      return cancelledWithdrawal;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error occurred';
      throw new InternalServerErrorException(
        `Withdrawal cancellation failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Calculate withdrawal fees and net amount
   */
  calculateWithdrawalFees(amount: number): {
    grossAmount: number;
    processingFee: number;
    netAmount: number;
  } {
    if (amount <= 0 || !Number.isFinite(amount)) {
      throw new BadRequestException('Amount must be a positive finite number');
    }

    // Example fee structure - 5% processing fee with minimum $1
    const feePercentage = GAME_CONSTANTS.WITHDRAWAL_COMMISSION_RATE; // 5% withdrawal commission
    const minimumFee = 1.0; // $1 minimum

    const calculatedFee = amount * feePercentage;
    const processingFee = Math.max(calculatedFee, minimumFee);
    const netAmount = amount - processingFee;

    if (netAmount <= 0) {
      throw new BadRequestException('Amount too small after processing fees');
    }

    return {
      grossAmount: amount,
      processingFee,
      netAmount,
    };
  }

  /**
   * Private helper to process external payment
   */
  private async processExternalPayment(
    withdrawal: WithdrawalRequest,
  ): Promise<ExternalPaymentResult> {
    // This is a mock implementation - in production, integrate with actual payment processor
    // Examples: Stripe, PayPal, bank transfer APIs, etc.

    try {
      // Simulate payment processing delay
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Calculate fees
      const feeCalculation = this.calculateWithdrawalFees(withdrawal.amount);

      // Mock payment processing logic
      const mockSuccess = Math.random() > 0.1; // 90% success rate for testing

      if (mockSuccess) {
        return {
          success: true,
          transactionId: `ext_payment_${Date.now()}_${withdrawal.id}`,
          processingFee: feeCalculation.processingFee,
        };
      } else {
        return {
          success: false,
          error: 'Payment processor declined the transaction',
        };
      }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Payment processing error',
      };
    }
  }

  /**
   * Private helper to create withdrawal transaction record
   */
  private async createWithdrawalTransaction(
    userId: string,
    amount: number,
    withdrawalId: string,
  ): Promise<void> {
    const { error } = await this.supabaseService
      .getAdminClient()
      .from('transactions')
      .insert({
        user_id: userId,
        type: 'withdrawal',
        amount: -amount, // Negative for withdrawal
        status: 'pending',
        payment_reference: `withdrawal_${withdrawalId}`,
      });

    if (error) {
      throw new Error(
        `Failed to create withdrawal transaction: ${error.message}`,
      );
    }
  }

  /**
   * Private helper to update withdrawal transaction status
   */
  private async updateWithdrawalTransaction(
    withdrawalId: string,
    status: 'completed' | 'failed',
    externalTransactionId?: string,
  ): Promise<void> {
    const updateData: any = { status };
    if (externalTransactionId) {
      updateData.payment_reference = `withdrawal_${withdrawalId}_${externalTransactionId}`;
    }

    const { error } = await this.supabaseService
      .getAdminClient()
      .from('transactions')
      .update(updateData)
      .eq('payment_reference', `withdrawal_${withdrawalId}`);

    if (error) {
      throw new Error(
        `Failed to update withdrawal transaction: ${error.message}`,
      );
    }
  }

  /**
   * Private helper to update withdrawal status
   */
  private async updateWithdrawalStatus(
    withdrawalId: string,
    status: 'processing' | 'completed' | 'failed',
  ): Promise<WithdrawalRequest> {
    const { data: updatedWithdrawal, error } = await this.supabaseService
      .getAdminClient()
      .from('withdrawal_requests')
      .update({ status })
      .eq('id', withdrawalId)
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to update withdrawal status: ${error.message}`);
    }

    return updatedWithdrawal;
  }

  /**
   * Private helper to deduct tokens from user balance
   */
  private async deductTokensFromBalance(
    userId: string,
    amount: number,
  ): Promise<void> {
    // Get current balance
    const user = await this.getUserById(userId);
    if (!user) {
      throw new Error('User not found');
    }

    if (user.tokenBalance < amount) {
      throw new Error('Insufficient balance for withdrawal');
    }

    // Update balance
    const newBalance = user.tokenBalance - amount;
    const { error } = await this.supabaseService
      .getAdminClient()
      .from('users')
      .update({
        token_balance: newBalance,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    if (error) {
      throw new Error(`Failed to deduct tokens from balance: ${error.message}`);
    }
  }

  /**
   * Private helper to get user by ID
   */
  private async getUserById(userId: string): Promise<User | null> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null; // User not found
      }
      throw new Error(`Failed to fetch user: ${error.message}`);
    }

    return data as User;
  }
}
