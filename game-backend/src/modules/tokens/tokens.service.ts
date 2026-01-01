import {
  Injectable,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { Transaction, PaymentMethod, WithdrawalRequest } from '../../types';
import { GAME_CONSTANTS } from '../../types';
import {
  DbTransaction,
  DbUser,
  DbWithdrawalRequest,
} from '../../types/database.types';

@Injectable()
export class TokensService {
  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * Purchase tokens for a user
   * @param userId - The user's ID
   * @param amount - Amount of tokens to purchase
   * @param paymentMethod - Payment method details
   * @returns Transaction record
   */
  async purchaseTokens(
    userId: string,
    amount: number,
    paymentMethod: PaymentMethod,
  ): Promise<Transaction> {
    if (amount <= 0) {
      throw new BadRequestException('Purchase amount must be positive');
    }

    const client = this.supabaseService.getAdminClient();

    try {
      // Start transaction by creating transaction record
      const { data: transaction, error: transactionError } = await client
        .from('transactions')
        .insert({
          user_id: userId,
          type: 'purchase' as const,
          amount: amount,
          status: 'pending' as const,
          payment_reference: `purchase_${Date.now()}_${userId}`,
        })
        .select()
        .single();

      if (transactionError || !transaction) {
        throw new InternalServerErrorException(
          `Failed to create transaction: ${transactionError?.message || 'No transaction returned'}`,
        );
      }

      const dbTransaction = transaction as DbTransaction;

      // In a real implementation, this would integrate with payment processor
      // For now, we'll simulate successful payment processing

      // Update user's token balance
      const { error: balanceError } = await client.rpc('increment_balance', {
        user_id: userId,
        increment_amount: amount,
      });

      if (balanceError) {
        // If RPC doesn't exist, fall back to manual update
        // First get current balance
        const { data: currentUser, error: fetchError } = await client
          .from('users')
          .select('token_balance')
          .eq('id', userId)
          .single();

        if (fetchError || !currentUser) {
          await client
            .from('transactions')
            .update({ status: 'failed' as const })
            .eq('id', dbTransaction.id);
          throw new InternalServerErrorException(
            `Failed to fetch current balance: ${fetchError?.message || 'No user returned'}`,
          );
        }

        const dbUser = currentUser as DbUser;
        const newBalance = dbUser.token_balance + amount;
        const { error: updateError } = await client
          .from('users')
          .update({
            token_balance: newBalance,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId);

        if (updateError) {
          await client
            .from('transactions')
            .update({ status: 'failed' as const })
            .eq('id', dbTransaction.id);
          throw new InternalServerErrorException(
            `Failed to update balance: ${updateError.message}`,
          );
        }
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' as const })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      return this.mapTransactionFromDb(completedTransaction as DbTransaction);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Token purchase failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Deduct stake amount from user's balance
   * @param userId - The user's ID
   * @param amount - Amount to deduct
   * @returns Transaction record
   */
  async deductStake(userId: string, amount: number): Promise<Transaction> {
    if (amount <= 0) {
      throw new BadRequestException('Stake amount must be positive');
    }

    const client = this.supabaseService.getAdminClient();

    try {
      // Check current balance first
      const { data: user, error: userError } = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      if (userError || !user) {
        throw new InternalServerErrorException(
          `Failed to fetch user balance: ${userError?.message || 'No user returned'}`,
        );
      }

      const dbUser = user as DbUser;
      if (dbUser.token_balance < amount) {
        throw new BadRequestException('Insufficient token balance');
      }

      // Create transaction record
      const { data: transaction, error: transactionError } = await client
        .from('transactions')
        .insert({
          user_id: userId,
          type: 'stake' as const,
          amount: -amount, // Negative for deduction
          status: 'pending' as const,
          payment_reference: `stake_${Date.now()}_${userId}`,
        })
        .select()
        .single();

      if (transactionError || !transaction) {
        throw new InternalServerErrorException(
          `Failed to create transaction: ${transactionError?.message || 'No transaction returned'}`,
        );
      }

      const dbTransaction = transaction as DbTransaction;

      // Deduct from user's balance
      const newBalance = dbUser.token_balance - amount;
      const { error: balanceError } = await client
        .from('users')
        .update({
          token_balance: newBalance,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (balanceError) {
        // Mark transaction as failed
        await client
          .from('transactions')
          .update({ status: 'failed' as const })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to deduct balance: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' as const })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      return this.mapTransactionFromDb(completedTransaction as DbTransaction);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Stake deduction failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Award winnings to a user after deducting commission
   * @param userId - The winner's ID
   * @param totalStake - Total stake amount from the match
   * @param commissionRate - Commission rate (default from constants)
   * @returns Transaction record
   */
  async awardWinnings(
    userId: string,
    totalStake: number,
    commissionRate: number = GAME_CONSTANTS.DEFAULT_COMMISSION_RATE,
  ): Promise<Transaction> {
    if (totalStake <= 0) {
      throw new BadRequestException('Total stake must be positive');
    }

    if (commissionRate < 0 || commissionRate > 1) {
      throw new BadRequestException('Commission rate must be between 0 and 1');
    }

    const commission = totalStake * commissionRate;
    const winnings = totalStake - commission;

    const client = this.supabaseService.getAdminClient();

    try {
      // Create transaction record for winnings
      const { data: transaction, error: transactionError } = await client
        .from('transactions')
        .insert({
          user_id: userId,
          type: 'winnings' as const,
          amount: winnings,
          status: 'pending' as const,
          payment_reference: `winnings_${Date.now()}_${userId}`,
        })
        .select()
        .single();

      if (transactionError || !transaction) {
        throw new InternalServerErrorException(
          `Failed to create transaction: ${transactionError?.message || 'No transaction returned'}`,
        );
      }

      const dbTransaction = transaction as DbTransaction;

      // Add winnings to user's balance
      // First get current balance
      const { data: currentUser, error: fetchError } = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      if (fetchError || !currentUser) {
        await client
          .from('transactions')
          .update({ status: 'failed' as const })
          .eq('id', dbTransaction.id);
        throw new InternalServerErrorException(
          `Failed to fetch current balance: ${fetchError?.message || 'No user returned'}`,
        );
      }

      const dbUser = currentUser as DbUser;
      const newBalance = dbUser.token_balance + winnings;
      const { error: balanceError } = await client
        .from('users')
        .update({
          token_balance: newBalance,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (balanceError) {
        // Mark transaction as failed
        await client
          .from('transactions')
          .update({ status: 'failed' as const })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to award winnings: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' as const })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      return this.mapTransactionFromDb(completedTransaction as DbTransaction);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Winnings award failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Initiate a withdrawal request
   * @param userId - The user's ID
   * @param amount - Amount to withdraw
   * @param paymentMethod - Payment method for withdrawal
   * @returns WithdrawalRequest record
   */
  async initiateWithdrawal(
    userId: string,
    amount: number,
    paymentMethod: PaymentMethod,
  ): Promise<WithdrawalRequest> {
    if (amount <= 0) {
      throw new BadRequestException('Withdrawal amount must be positive');
    }

    const client = this.supabaseService.getAdminClient();

    try {
      // Check user's KYC status and balance
      const { data: user, error: userError } = await client
        .from('users')
        .select('token_balance, kyc_status')
        .eq('id', userId)
        .single();

      if (userError || !user) {
        throw new InternalServerErrorException(
          `Failed to fetch user data: ${userError?.message || 'No user returned'}`,
        );
      }

      const dbUser = user as DbUser;
      if (dbUser.kyc_status !== 'approved') {
        throw new BadRequestException(
          'KYC verification required for withdrawals',
        );
      }

      if (dbUser.token_balance < amount) {
        throw new BadRequestException('Insufficient token balance');
      }

      // Create withdrawal request
      const { data: withdrawal, error: withdrawalError } = await client
        .from('withdrawal_requests')
        .insert({
          user_id: userId,
          amount: amount,
          status: 'pending' as const,
          payment_method: paymentMethod,
        })
        .select()
        .single();

      if (withdrawalError || !withdrawal) {
        throw new InternalServerErrorException(
          `Failed to create withdrawal request: ${withdrawalError?.message || 'No withdrawal returned'}`,
        );
      }

      const dbWithdrawal = withdrawal as DbWithdrawalRequest;

      // Create corresponding transaction record
      await client.from('transactions').insert({
        user_id: userId,
        type: 'withdrawal' as const,
        amount: -amount, // Negative for withdrawal
        status: 'pending' as const,
        payment_reference: `withdrawal_${dbWithdrawal.id}`,
      });

      return this.mapWithdrawalFromDb(dbWithdrawal);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Withdrawal initiation failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Get user's current token balance
   * @param userId - The user's ID
   * @returns Current token balance
   */
  async getBalance(userId: string): Promise<number> {
    const client = this.supabaseService.getClient();

    try {
      const { data: user, error } = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      if (error || !user) {
        throw new InternalServerErrorException(
          `Failed to fetch balance: ${error?.message || 'No user returned'}`,
        );
      }

      const dbUser = user as DbUser;
      return dbUser.token_balance;
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Balance retrieval failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Get transaction history for a user
   * @param userId - The user's ID
   * @param limit - Maximum number of transactions to return
   * @returns Array of transactions
   */
  async getTransactionHistory(
    userId: string,
    limit: number = 50,
  ): Promise<Transaction[]> {
    const client = this.supabaseService.getClient();

    try {
      const { data: transactions, error } = await client
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        throw new InternalServerErrorException(
          `Failed to fetch transaction history: ${error.message}`,
        );
      }

      if (!transactions) {
        return [];
      }

      return transactions.map((tx) =>
        this.mapTransactionFromDb(tx as DbTransaction),
      );
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Transaction history retrieval failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Process match conclusion with commission deduction and winner reward distribution
   * @param winnerId - The winner's user ID
   * @param totalStake - Total stake amount from both players
   * @param matchId - The match ID for reference
   * @param commissionRate - Commission rate (default from constants)
   * @returns Object containing commission amount, winnings amount, and transaction record
   */
  async processMatchConclusion(
    winnerId: string,
    totalStake: number,
    matchId: string,
    commissionRate: number = GAME_CONSTANTS.DEFAULT_COMMISSION_RATE,
  ): Promise<{
    commission: number;
    winnings: number;
    transaction: Transaction;
  }> {
    if (totalStake <= 0) {
      throw new BadRequestException('Total stake must be positive');
    }

    if (commissionRate < 0 || commissionRate > 1) {
      throw new BadRequestException('Commission rate must be between 0 and 1');
    }

    if (!winnerId || !matchId) {
      throw new BadRequestException('Winner ID and Match ID are required');
    }

    // Calculate commission and winnings
    const commission = this.calculateCommission(totalStake, commissionRate);
    const winnings = totalStake - commission;

    const client = this.supabaseService.getAdminClient();

    try {
      // Create transaction record for match conclusion
      const { data: transaction, error: transactionError } = await client
        .from('transactions')
        .insert({
          user_id: winnerId,
          type: 'winnings' as const,
          amount: winnings,
          status: 'pending' as const,
          payment_reference: `match_${matchId}_winnings_${Date.now()}`,
        })
        .select()
        .single();

      if (transactionError || !transaction) {
        throw new InternalServerErrorException(
          `Failed to create transaction: ${transactionError?.message || 'No transaction returned'}`,
        );
      }

      const dbTransaction = transaction as DbTransaction;

      // Award winnings to winner's balance
      // First get current balance
      const { data: currentUser, error: fetchError } = await client
        .from('users')
        .select('token_balance')
        .eq('id', winnerId)
        .single();

      if (fetchError || !currentUser) {
        await client
          .from('transactions')
          .update({ status: 'failed' as const })
          .eq('id', dbTransaction.id);
        throw new InternalServerErrorException(
          `Failed to fetch current balance: ${fetchError?.message || 'No user returned'}`,
        );
      }

      const dbUser = currentUser as DbUser;
      const newBalance = dbUser.token_balance + winnings;
      const { error: balanceError } = await client
        .from('users')
        .update({
          token_balance: newBalance,
          updated_at: new Date().toISOString(),
        })
        .eq('id', winnerId);

      if (balanceError) {
        // Mark transaction as failed
        await client
          .from('transactions')
          .update({ status: 'failed' as const })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to award winnings: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' as const })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      return {
        commission,
        winnings,
        transaction: this.mapTransactionFromDb(
          completedTransaction as DbTransaction,
        ),
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Match conclusion processing failed: ${errorMessage}`,
      );
    }
  }

  /**
   * Calculate winner reward distribution for a match
   * @param totalStake - Total stake amount from both players
   * @param commissionRate - Commission rate (default from constants)
   * @returns Object with commission and winnings breakdown
   */
  calculateWinnerRewardDistribution(
    totalStake: number,
    commissionRate: number = GAME_CONSTANTS.DEFAULT_COMMISSION_RATE,
  ): {
    totalStake: number;
    commission: number;
    winnings: number;
    commissionPercentage: number;
  } {
    if (totalStake <= 0) {
      throw new BadRequestException('Total stake must be positive');
    }

    if (commissionRate < 0 || commissionRate > 1) {
      throw new BadRequestException('Commission rate must be between 0 and 1');
    }

    const commission = this.calculateCommission(totalStake, commissionRate);
    const winnings = totalStake - commission;

    return {
      totalStake,
      commission,
      winnings,
      commissionPercentage: commissionRate * 100, // Convert to percentage for display
    };
  }

  /**
   * Calculate commission for a given stake amount
   * @param stakeAmount - The stake amount
   * @param commissionRate - Commission rate (default from constants)
   * @returns Commission amount
   */
  calculateCommission(
    stakeAmount: number,
    commissionRate: number = GAME_CONSTANTS.DEFAULT_COMMISSION_RATE,
  ): number {
    if (stakeAmount < 0) {
      throw new BadRequestException('Stake amount cannot be negative');
    }

    if (commissionRate < 0 || commissionRate > 1) {
      throw new BadRequestException('Commission rate must be between 0 and 1');
    }

    return stakeAmount * commissionRate;
  }

  /**
   * Validate if user has sufficient balance for a stake
   * @param userId - The user's ID
   * @param amount - Amount to validate
   * @returns Boolean indicating if balance is sufficient
   */
  async validateSufficientBalance(
    userId: string,
    amount: number,
  ): Promise<boolean> {
    try {
      const balance = await this.getBalance(userId);
      return balance >= amount;
    } catch (error) {
      return false;
    }
  }

  /**
   * Map database transaction record to Transaction interface
   */
  private mapTransactionFromDb(dbTransaction: DbTransaction): Transaction {
    return {
      id: dbTransaction.id,
      userId: dbTransaction.user_id,
      type: dbTransaction.type,
      amount: dbTransaction.amount,
      status: dbTransaction.status,
      paymentReference: dbTransaction.payment_reference,
      createdAt: new Date(dbTransaction.created_at),
    };
  }

  /**
   * Map database withdrawal record to WithdrawalRequest interface
   */
  private mapWithdrawalFromDb(
    dbWithdrawal: DbWithdrawalRequest,
  ): WithdrawalRequest {
    return {
      id: dbWithdrawal.id,
      userId: dbWithdrawal.user_id,
      amount: dbWithdrawal.amount,
      status: dbWithdrawal.status,
      paymentMethod: dbWithdrawal.payment_method,
      createdAt: new Date(dbWithdrawal.created_at),
    };
  }
}
