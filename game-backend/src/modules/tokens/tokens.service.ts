import {
  Injectable,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { Transaction, PaymentMethod, WithdrawalRequest } from '../../types';
import { GAME_CONSTANTS } from '../../types';

// Database interfaces for type safety
interface DbTransaction {
  id: string;
  user_id: string;
  type: string;
  amount: number;
  status: string;
  payment_reference?: string;
  created_at: string;
}

interface DbWithdrawal {
  id: string;
  user_id: string;
  amount: number;
  status: string;
  payment_method: unknown;
  created_at: string;
}

// DbBalance interface removed as it's not used in the current implementation

// Note: This service interacts with Supabase which returns 'any' types from database queries.
// The unsafe operations are necessary for database interactions and are handled safely through
// proper validation and type mapping functions.

@Injectable()
export class TokensService {
  constructor(private readonly supabaseService: SupabaseService) {}

  // Helper method to safely cast database responses
  private castDbTransaction(data: unknown): DbTransaction {
    return data as DbTransaction;
  }

  private castUserBalance(data: unknown): { token_balance: number } {
    return data as { token_balance: number };
  }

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
      const response = await client
        .from('transactions')
        .insert({
          user_id: userId,
          type: 'purchase' as const,
          amount: amount,
          status: 'pending' as const,
          payment_reference: `purchase_${Date.now()}_${userId}`,
          payment_method: paymentMethod,
        })
        .select()
        .single();

      const typedResponse = response as { data: unknown; error: unknown };
      const { data: transaction, error: transactionError } = typedResponse;

      if (transactionError) {
        const errorObj = transactionError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbTransaction = this.castDbTransaction(transaction);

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
        const balanceResponse = await client
          .from('users')
          .select('token_balance')
          .eq('id', userId)
          .single();

        const balanceTypedResponse = balanceResponse as {
          data: unknown;
          error: unknown;
        };
        const { data: currentUser, error: fetchError } = balanceTypedResponse;

        if (fetchError) {
          await client
            .from('transactions')
            .update({ status: 'failed' })
            .eq('id', dbTransaction.id);
          const errorObj = fetchError as { message?: string };
          throw new InternalServerErrorException(
            `Failed to fetch current balance: ${errorObj.message || 'Unknown error'}`,
          );
        }

        const userBalance = this.castUserBalance(currentUser);
        const newBalance = userBalance.token_balance + amount;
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
            .update({ status: 'failed' })
            .eq('id', dbTransaction.id);
          throw new InternalServerErrorException(
            `Failed to update balance: ${updateError.message}`,
          );
        }
      }

      // Mark transaction as completed in purchaseTokens
      const purchaseTransactionResponse = await client
        .from('transactions')
        .update({ status: 'completed' })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      const { data: completedTransaction, error: updateError } =
        purchaseTransactionResponse as { data: unknown; error: unknown };

      if (updateError) {
        const errorObj = updateError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      return this.mapTransactionFromDb(
        this.castDbTransaction(completedTransaction),
      );
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Token purchase failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      const balanceCheckResponse = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      const balanceCheckTypedResponse = balanceCheckResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: user, error: userError } = balanceCheckTypedResponse;

      if (userError) {
        const errorObj = userError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch user balance: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const userBalance = this.castUserBalance(user);
      if (userBalance.token_balance < amount) {
        throw new BadRequestException('Insufficient token balance');
      }

      // Create transaction record
      const transactionResponse = await client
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

      const transactionTypedResponse = transactionResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: transaction, error: transactionError } =
        transactionTypedResponse;

      if (transactionError) {
        const errorObj = transactionError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbTransaction = this.castDbTransaction(transaction);

      // Deduct from user's balance
      const newBalance = userBalance.token_balance - amount;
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
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);

        const errorObj = balanceError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to deduct balance: ${errorObj.message || 'Unknown error'}`,
        );
      }

      // Mark transaction as completed in deductStake
      const deductStakeTransactionResponse = await client
        .from('transactions')
        .update({ status: 'completed' })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      const { data: completedTransaction, error: updateError } =
        deductStakeTransactionResponse as { data: unknown; error: unknown };

      if (updateError) {
        const errorObj = updateError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      return this.mapTransactionFromDb(
        this.castDbTransaction(completedTransaction),
      );
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Stake deduction failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      const winningsResponse = await client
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

      const winningsTypedResponse = winningsResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: transaction, error: transactionError } =
        winningsTypedResponse;

      if (transactionError) {
        const errorObj = transactionError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbTransaction = this.castDbTransaction(transaction);

      // Add winnings to user's balance
      // First get current balance
      const currentBalanceResponse = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      const currentBalanceTypedResponse = currentBalanceResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: currentUser, error: fetchError } =
        currentBalanceTypedResponse;

      if (fetchError) {
        await client
          .from('transactions')
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);
        const errorObj = fetchError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch current balance: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const userBalance = this.castUserBalance(currentUser);
      const newBalance = userBalance.token_balance + winnings;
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
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to award winnings: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      return this.mapTransactionFromDb(
        this.castDbTransaction(completedTransaction),
      );
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Winnings award failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      const userCheckResponse = await client
        .from('users')
        .select('token_balance, kyc_status')
        .eq('id', userId)
        .single();

      const userCheckTypedResponse = userCheckResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: user, error: userError } = userCheckTypedResponse;

      if (userError) {
        const errorObj = userError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch user data: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const userData = user as { token_balance: number; kyc_status: string };

      if (userData.kyc_status !== 'approved') {
        throw new BadRequestException(
          'KYC verification required for withdrawals',
        );
      }

      if (userData.token_balance < amount) {
        throw new BadRequestException('Insufficient token balance');
      }

      // Create withdrawal request
      const withdrawalResponse = await client
        .from('withdrawal_requests')
        .insert({
          user_id: userId,
          amount: amount,
          status: 'pending' as const,
          payment_method: paymentMethod,
        })
        .select()
        .single();

      const { data: withdrawal, error: withdrawalError } =
        withdrawalResponse as { data: unknown; error: unknown };

      if (withdrawalError) {
        const errorObj = withdrawalError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create withdrawal request: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbWithdrawal = withdrawal as DbWithdrawal;

      // Create corresponding transaction record
      await client.from('transactions').insert({
        user_id: userId,
        type: 'withdrawal' as const,
        amount: -amount, // Negative for withdrawal
        status: 'pending',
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
      throw new InternalServerErrorException(
        `Withdrawal initiation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Get user's current token balance
   * @param userId - The user's ID
   * @returns Current token balance
   */
  async getBalance(userId: string): Promise<number> {
    // Use admin client to bypass RLS
    const client = this.supabaseService.getAdminClient();

    try {
      console.log(`[TokensService] Fetching balance for user ID: ${userId}`);
      const { data: user, error } = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      console.log(`[TokensService] Query result - data:`, user, 'error:', error);

      if (error || !user) {
        throw new InternalServerErrorException(
          `Failed to fetch balance: ${(error as Error).message}`,
        );
      }

      const userBalance = this.castUserBalance(user);
      console.log(`[TokensService] User balance: ${userBalance.token_balance}`);
      return userBalance.token_balance;
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Balance retrieval failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
    const client = this.supabaseService.getAdminClient();

    try {
      const response = await client
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      const historyTypedResponse = response as {
        data: unknown;
        error: unknown;
      };
      const { data: transactions, error } = historyTypedResponse;

      if (error) {
        const errorObj = error as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch transaction history: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const transactionArray = transactions as DbTransaction[];
      return transactionArray.map((tx: DbTransaction) =>
        this.mapTransactionFromDb(tx),
      );
    } catch (error) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Transaction history retrieval failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      const matchConclusionResponse = await client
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

      const matchConclusionTypedResponse = matchConclusionResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: transaction, error: transactionError } =
        matchConclusionTypedResponse;

      if (transactionError) {
        const errorObj = transactionError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbTransaction = this.castDbTransaction(transaction);

      // Award winnings to winner's balance
      // First get current balance
      const winnerBalanceResponse = await client
        .from('users')
        .select('token_balance')
        .eq('id', winnerId)
        .single();

      const winnerBalanceTypedResponse = winnerBalanceResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: currentUser, error: fetchError } =
        winnerBalanceTypedResponse;

      if (fetchError) {
        await client
          .from('transactions')
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);
        const errorObj = fetchError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch current balance: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const userBalance = this.castUserBalance(currentUser);
      const newBalance = userBalance.token_balance + winnings;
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
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to award winnings: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      const finalTransaction = this.castDbTransaction(completedTransaction);

      return {
        commission,
        winnings,
        transaction: this.mapTransactionFromDb(finalTransaction),
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Match conclusion processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Refund stake to a player in case of a tie
   * @param userId - User ID to refund
   * @param amount - Amount to refund
   * @param matchId - Match ID for reference
   * @returns Transaction record
   */
  async refundStake(
    userId: string,
    amount: number,
    matchId: string,
  ): Promise<Transaction> {
    if (amount <= 0) {
      throw new BadRequestException('Refund amount must be positive');
    }

    if (!userId || !matchId) {
      throw new BadRequestException('User ID and Match ID are required');
    }

    const client = this.supabaseService.getAdminClient();

    try {
      // Create transaction record for refund
      const refundResponse = await client
        .from('transactions')
        .insert({
          user_id: userId,
          type: 'refund' as const,
          amount: amount,
          status: 'pending' as const,
          payment_reference: `match_${matchId}_refund_${Date.now()}`,
        })
        .select()
        .single();

      const refundTypedResponse = refundResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: transaction, error: transactionError } =
        refundTypedResponse;

      if (transactionError) {
        const errorObj = transactionError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to create refund transaction: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const dbTransaction = this.castDbTransaction(transaction);

      // Get current balance
      const userBalanceResponse = await client
        .from('users')
        .select('token_balance')
        .eq('id', userId)
        .single();

      const userBalanceTypedResponse = userBalanceResponse as {
        data: unknown;
        error: unknown;
      };
      const { data: currentUser, error: fetchError } =
        userBalanceTypedResponse;

      if (fetchError) {
        await client
          .from('transactions')
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);
        const errorObj = fetchError as { message?: string };
        throw new InternalServerErrorException(
          `Failed to fetch current balance: ${errorObj.message || 'Unknown error'}`,
        );
      }

      const userBalance = this.castUserBalance(currentUser);
      const newBalance = userBalance.token_balance + amount;

      // Update user balance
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
          .update({ status: 'failed' })
          .eq('id', dbTransaction.id);

        throw new InternalServerErrorException(
          `Failed to refund stake: ${balanceError.message}`,
        );
      }

      // Mark transaction as completed
      const { data: completedTransaction, error: updateError } = await client
        .from('transactions')
        .update({ status: 'completed' })
        .eq('id', dbTransaction.id)
        .select()
        .single();

      if (updateError || !completedTransaction) {
        throw new InternalServerErrorException(
          `Failed to complete refund transaction: ${updateError?.message || 'No transaction returned'}`,
        );
      }

      const finalTransaction = this.castDbTransaction(completedTransaction);
      return this.mapTransactionFromDb(finalTransaction);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Refund processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
    } catch {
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
      type: dbTransaction.type as Transaction['type'],
      amount: dbTransaction.amount,
      status: dbTransaction.status as Transaction['status'],
      paymentReference: dbTransaction.payment_reference,
      createdAt: new Date(dbTransaction.created_at),
    };
  }

  /**
   * Map database withdrawal record to WithdrawalRequest interface
   */
  private mapWithdrawalFromDb(dbWithdrawal: DbWithdrawal): WithdrawalRequest {
    return {
      id: dbWithdrawal.id,
      userId: dbWithdrawal.user_id,
      amount: dbWithdrawal.amount,
      status: dbWithdrawal.status as WithdrawalRequest['status'],
      paymentMethod: dbWithdrawal.payment_method as PaymentMethod,
      createdAt: new Date(dbWithdrawal.created_at),
    };
  }
}
