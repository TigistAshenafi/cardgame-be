import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Param,
  Body,
  UseInterceptors,
  UploadedFile,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/user.decorator';
import { KycService, KycDocument } from './kyc.service';
import type { KycStatusUpdate } from './kyc.service';
import { ApiResponse } from '../../types';
import type { User } from '../../types';
import type { Multer } from 'multer';

@Controller('kyc')
@UseGuards(JwtAuthGuard)
export class KycController {
  constructor(private readonly kycService: KycService) {}

  /**
   * Upload KYC document
   */
  @Post('upload')
  @UseInterceptors(FileInterceptor('document'))
  async uploadDocument(
    @UploadedFile() file: Express.Multer.File,
    @Body('documentType') documentType: string,
    @GetUser() user: User,
  ): Promise<ApiResponse<KycDocument>> {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    if (
      !documentType ||
      !['government_id', 'passport', 'drivers_license'].includes(documentType)
    ) {
      throw new BadRequestException('Invalid document type');
    }

    try {
      const document = await this.kycService.uploadDocument({
        userId: user.id,
        documentType: documentType as
          | 'government_id'
          | 'passport'
          | 'drivers_license',
        file: file.buffer,
        fileName: file.originalname,
        mimeType: file.mimetype,
      });

      return {
        success: true,
        data: document,
        message: 'Document uploaded successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Upload failed';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get user's KYC documents
   */
  @Get('documents')
  async getUserDocuments(
    @GetUser() user: User,
  ): Promise<ApiResponse<KycDocument[]>> {
    try {
      const documents = await this.kycService.getUserDocuments(user.id);
      return {
        success: true,
        data: documents,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to fetch documents';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get user's KYC status
   */
  @Get('status')
  async getKycStatus(
    @GetUser() user: User,
  ): Promise<ApiResponse<{ status: string; isCompleted: boolean }>> {
    try {
      const status = await this.kycService.getUserKycStatus(user.id);
      const isCompleted = await this.kycService.isKycCompleted(user.id);

      return {
        success: true,
        data: {
          status,
          isCompleted,
        },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to fetch KYC status';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get specific document by ID
   */
  @Get('documents/:documentId')
  async getDocument(
    @Param('documentId') documentId: string,
  ): Promise<ApiResponse<KycDocument>> {
    try {
      const document = await this.kycService.getDocumentById(documentId);
      if (!document) {
        return {
          success: false,
          error: 'Document not found',
        };
      }

      return {
        success: true,
        data: document,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to fetch document';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Update document status (admin only - would need admin guard in production)
   */
  @Put('documents/:documentId/status')
  async updateDocumentStatus(
    @Param('documentId') documentId: string,
    @Body() statusUpdate: KycStatusUpdate,
  ): Promise<ApiResponse<KycDocument>> {
    try {
      const document = await this.kycService.updateDocumentStatus(
        documentId,
        statusUpdate,
      );
      return {
        success: true,
        data: document,
        message: 'Document status updated successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to update document status';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Delete document
   */
  @Delete('documents/:documentId')
  async deleteDocument(
    @Param('documentId') documentId: string,
  ): Promise<ApiResponse<void>> {
    try {
      await this.kycService.deleteDocument(documentId);
      return {
        success: true,
        message: 'Document deleted successfully',
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to delete document';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Get pending documents for admin review (admin only - would need admin guard in production)
   */
  @Get('admin/pending')
  async getPendingDocuments(): Promise<ApiResponse<KycDocument[]>> {
    try {
      const documents = await this.kycService.getPendingDocuments();
      return {
        success: true,
        data: documents,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to fetch pending documents';
      return {
        success: false,
        error: errorMessage,
      };
    }
  }
}
