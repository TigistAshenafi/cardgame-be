import { IsEnum, IsString, IsOptional, IsUUID } from 'class-validator';

export enum DocumentType {
  GOVERNMENT_ID = 'government_id',
  PASSPORT = 'passport',
  DRIVERS_LICENSE = 'drivers_license',
}

export enum KycStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export class UploadKycDocumentDto {
  @IsEnum(DocumentType)
  documentType: DocumentType;
}

export class UpdateKycStatusDto {
  @IsEnum(KycStatus)
  status: KycStatus;

  @IsOptional()
  @IsString()
  rejectionReason?: string;

  @IsString()
  reviewedBy: string;
}

export class KycDocumentResponseDto {
  id: string;
  userId: string;
  documentType: string;
  documentUrl: string;
  status: string;
  rejectionReason?: string;
  uploadedAt: Date;
  reviewedAt?: Date;
  reviewedBy?: string;
}

export class KycStatusResponseDto {
  status: string;
  isCompleted: boolean;
  documents?: KycDocumentResponseDto[];
}
