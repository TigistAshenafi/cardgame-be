import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsOptional,
  MaxLength,
  IsUUID,
} from 'class-validator';
import { IsSafeInput } from '../../../common/decorators/safe-input.decorator';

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

export class UploadDocumentDto {
  @IsEnum(DocumentType, {
    message: 'Document type must be government_id, passport, or drivers_license',
  })
  @IsNotEmpty()
  documentType: DocumentType;
}

export class UpdateDocumentStatusDto {
  @IsEnum(KycStatus, {
    message: 'Status must be pending, approved, or rejected',
  })
  @IsNotEmpty()
  status: KycStatus;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  @IsSafeInput()
  reviewNotes?: string;
}

export class DocumentIdDto {
  @IsUUID(4, { message: 'Document ID must be a valid UUID' })
  @IsNotEmpty()
  documentId: string;
}