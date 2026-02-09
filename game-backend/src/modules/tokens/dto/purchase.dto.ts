import { IsNumber, IsPositive, IsObject, IsEnum } from 'class-validator';

export class PurchaseTokensDto {
  @IsNumber()
  @IsPositive()
  amount: number;

  @IsObject()
  paymentMethod: {
    type: 'card' | 'bank_transfer' | 'digital_wallet';
    details: Record<string, any>;
  };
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
