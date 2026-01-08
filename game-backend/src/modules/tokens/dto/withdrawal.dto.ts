import {
  IsNumber,
  IsNotEmpty,
  IsEnum,
  IsPositive,
  Min,
  Max,
  IsUUID,
} from 'class-validator';

export enum PaymentMethod {
  BANK_TRANSFER = 'bank_transfer',
  PAYPAL = 'paypal',
  CRYPTO = 'crypto',
}

export class InitiateWithdrawalDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Amount must be a valid number with up to 2 decimal places' })
  @IsPositive({ message: 'Amount must be positive' })
  @Min(1, { message: 'Minimum withdrawal amount is $1' })
  @Max(10000, { message: 'Maximum withdrawal amount is $10,000' })
  @IsNotEmpty()
  amount: number;

  @IsEnum(PaymentMethod, {
    message: 'Payment method must be bank_transfer, paypal, or crypto',
  })
  @IsNotEmpty()
  paymentMethod: PaymentMethod;
}

export class CalculateFeesDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Amount must be a valid number with up to 2 decimal places' })
  @IsPositive({ message: 'Amount must be positive' })
  @Min(1, { message: 'Minimum amount is $1' })
  @Max(10000, { message: 'Maximum amount is $10,000' })
  @IsNotEmpty()
  amount: number;
}

export class WithdrawalIdDto {
  @IsUUID(4, { message: 'Withdrawal ID must be a valid UUID' })
  @IsNotEmpty()
  withdrawalId: string;
}