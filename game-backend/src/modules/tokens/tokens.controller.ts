import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { TokensService } from './tokens.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/user.decorator';
import { PurchaseTokensDto, PurchaseResponseDto } from './dto/purchase.dto';
import type { User } from '../../types';

@Controller('tokens')
@UseGuards(JwtAuthGuard)
export class TokensController {
  constructor(private readonly tokensService: TokensService) {}

  @Post('purchase')
  @HttpCode(HttpStatus.OK)
  async purchaseTokens(
    @GetUser() user: User,
    @Body() purchaseDto: PurchaseTokensDto,
  ): Promise<PurchaseResponseDto> {
    const transaction = await this.tokensService.purchaseTokens(
      user.id,
      purchaseDto.amount,
      purchaseDto.paymentMethod,
    );

    const newBalance = await this.tokensService.getBalance(user.id);

    return {
      success: true,
      transaction: {
        id: transaction.id,
        amount: transaction.amount,
        status: transaction.status,
        createdAt: transaction.createdAt,
      },
      newBalance,
    };
  }

  @Get('balance')
  async getBalance(@GetUser() user: User): Promise<{ balance: number }> {
    const balance = await this.tokensService.getBalance(user.id);
    return { balance };
  }

  @Get('transactions')
  async getTransactions(@GetUser() user: User) {
    const transactions = await this.tokensService.getTransactionHistory(
      user.id,
    );
    return { transactions };
  }
}
