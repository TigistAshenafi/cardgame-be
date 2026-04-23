import { IsNumber, IsPositive, Min, IsObject, ValidateNested, IsIn } from 'class-validator';
import { Type } from 'class-transformer';

class PaymentMethodDto {
  @IsIn(['bank_transfer', 'digital_wallet'], {
    message: 'Payment method must be either bank_transfer or digital_wallet'
  })
  type: 'bank_transfer' | 'digital_wallet';

  @IsObject()
  details: Record<string, any>;
}

export class PurchaseTokensDto {
  @IsNumber()
  @IsPositive()
  @Min(5, { message: 'Minimum purchase is 5 tokens (25 ETB)' })
  amount: number;

  @ValidateNested()
  @Type(() => PaymentMethodDto)
  paymentMethod: PaymentMethodDto;
}

export class PurchaseResponseDto {
  success: boolean;
  transaction: {
    id: string;
    amount: number;
    status: string;
    createdAt: Date;
  };
  newBalance: number;
}
