import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';
import { User } from '../../types';

export interface KycDocument {
  id: string;
  userId: string;
  documentType: 'government_id' | 'passport' | 'drivers_license';
  documentUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  uploadedAt: Date;
  reviewedAt?: Date;
  reviewedBy?: string;
}

export interface UploadDocumentDto {
  userId: string;
  documentType: 'government_id' | 'passport' | 'drivers_license';
  file: Buffer;
  fileName: string;
  mimeType: string;
}

export interface KycStatusUpdate {
  status: 'approved' | 'rejected';
  rejectionReason?: string;
  reviewedBy: string;
}

@Injectable()
export class KycService {
  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * Upload KYC document for a user
   */
  async uploadDocument(uploadData: UploadDocumentDto): Promise<KycDocument> {
    const { userId, documentType, file, fileName, mimeType } = uploadData;

    // Validate user exists
    const user = await this.getUserById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Validate file type
    const allowedMimeTypes = [
      'image/jpeg',
      'image/png',
      'image/jpg',
      'application/pdf',
    ];
    if (!allowedMimeTypes.includes(mimeType)) {
      throw new BadRequestException(
        'Invalid file type. Only JPEG, PNG, and PDF files are allowed',
      );
    }

    // Validate file size (max 10MB)
    const maxSize = 10 * 1024 * 1024; // 10MB
    if (file.length > maxSize) {
      throw new BadRequestException(
        'File size too large. Maximum size is 10MB',
      );
    }

    try {
      // Upload file to Supabase Storage
      const fileExtension = fileName.split('.').pop();
      const storagePath = `kyc-documents/${userId}/${Date.now()}-${documentType}.${fileExtension}`;

      const { error: uploadError } = await this.supabaseService
        .getAdminClient()
        .storage.from('kyc-documents')
        .upload(storagePath, file, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`File upload failed: ${uploadError.message}`);
      }

      // Get public URL for the uploaded file
      const { data: urlData } = this.supabaseService
        .getAdminClient()
        .storage.from('kyc-documents')
        .getPublicUrl(storagePath);

      // Create KYC document record
      const kycDocument: Omit<KycDocument, 'id'> = {
        userId,
        documentType,
        documentUrl: urlData.publicUrl,
        status: 'pending',
        uploadedAt: new Date(),
      };

      const { data: insertedDoc, error: insertError } =
        await this.supabaseService
          .getAdminClient()
          .from('kyc_documents')
          .insert(kycDocument)
          .select()
          .single();

      if (insertError) {
        throw new Error(
          `Failed to save document record: ${insertError.message}`,
        );
      }

      // Update user's KYC status to pending if not already set
      if (user.kycStatus !== 'pending' && user.kycStatus !== 'approved') {
        await this.updateUserKycStatus(userId, 'pending');
      }

      return insertedDoc;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error occurred';
      throw new BadRequestException(`Document upload failed: ${errorMessage}`);
    }
  }

  /**
   * Get KYC documents for a user
   */
  async getUserDocuments(userId: string): Promise<KycDocument[]> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('kyc_documents')
      .select('*')
      .eq('userId', userId)
      .order('uploadedAt', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch user documents: ${error.message}`);
    }

    return data || [];
  }

  /**
   * Get KYC document by ID
   */
  async getDocumentById(documentId: string): Promise<KycDocument | null> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('kyc_documents')
      .select('*')
      .eq('id', documentId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null; // Document not found
      }
      throw new Error(`Failed to fetch document: ${error.message}`);
    }

    return data;
  }

  /**
   * Update KYC document status (approve/reject)
   */
  async updateDocumentStatus(
    documentId: string,
    statusUpdate: KycStatusUpdate,
  ): Promise<KycDocument> {
    const document = await this.getDocumentById(documentId);
    if (!document) {
      throw new NotFoundException('KYC document not found');
    }

    const updateData = {
      status: statusUpdate.status,
      rejectionReason: statusUpdate.rejectionReason,
      reviewedAt: new Date(),
      reviewedBy: statusUpdate.reviewedBy,
    };

    const { data: updatedDoc, error } = await this.supabaseService
      .getAdminClient()
      .from('kyc_documents')
      .update(updateData)
      .eq('id', documentId)
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to update document status: ${error.message}`);
    }

    // Update user's overall KYC status
    await this.updateUserKycStatus(document.userId, statusUpdate.status);

    return updatedDoc;
  }

  /**
   * Get user's current KYC status
   */
  async getUserKycStatus(
    userId: string,
  ): Promise<'pending' | 'approved' | 'rejected'> {
    const user = await this.getUserById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user.kycStatus;
  }

  /**
   * Check if user has completed KYC
   */
  async isKycCompleted(userId: string): Promise<boolean> {
    const status = await this.getUserKycStatus(userId);
    return status === 'approved';
  }

  /**
   * Get all pending KYC documents for admin review
   */
  async getPendingDocuments(): Promise<KycDocument[]> {
    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('kyc_documents')
      .select('*')
      .eq('status', 'pending')
      .order('uploadedAt', { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch pending documents: ${error.message}`);
    }

    return data || [];
  }

  /**
   * Delete KYC document and associated file
   */
  async deleteDocument(documentId: string): Promise<void> {
    const document = await this.getDocumentById(documentId);
    if (!document) {
      throw new NotFoundException('KYC document not found');
    }

    try {
      // Extract file path from URL
      const url = new URL(document.documentUrl);
      const filePath = url.pathname.split('/').slice(-2).join('/'); // Get last two parts of path

      // Delete file from storage
      const { error: deleteError } = await this.supabaseService
        .getAdminClient()
        .storage.from('kyc-documents')
        .remove([filePath]);

      if (deleteError) {
        console.warn(
          `Failed to delete file from storage: ${deleteError.message}`,
        );
      }

      // Delete document record
      const { error: dbError } = await this.supabaseService
        .getAdminClient()
        .from('kyc_documents')
        .delete()
        .eq('id', documentId);

      if (dbError) {
        throw new Error(`Failed to delete document record: ${dbError.message}`);
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error occurred';
      throw new BadRequestException(
        `Document deletion failed: ${errorMessage}`,
      );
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

    return data;
  }

  /**
   * Private helper to update user's KYC status
   */
  private async updateUserKycStatus(
    userId: string,
    status: 'pending' | 'approved' | 'rejected',
  ): Promise<void> {
    const { error } = await this.supabaseService
      .getAdminClient()
      .from('users')
      .update({
        kycStatus: status,
        updatedAt: new Date(),
      })
      .eq('id', userId);

    if (error) {
      throw new Error(`Failed to update user KYC status: ${error.message}`);
    }
  }
}
