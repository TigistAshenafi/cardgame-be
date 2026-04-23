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
      // Ensure the storage bucket exists (create if missing)
      const client = this.supabaseService.getAdminClient();

      // Check if user already has a pending or approved document
      const { data: existingDocs } = await client
        .from('kyc_documents')
        .select('id, status')
        .eq('user_id', userId)
        .in('status', ['pending', 'approved']);

      if (existingDocs && existingDocs.length > 0) {
        const existing = existingDocs[0] as { status: string };
        if (existing.status === 'approved') {
          throw new BadRequestException('Your identity is already verified.');
        }
        throw new BadRequestException(
          'You already have a document under review. Please wait for the result before uploading again.',
        );
      }

      const { data: buckets } = await client.storage.listBuckets();
      const bucketExists = (buckets || []).some((b: any) => b.id === 'kyc-documents');
      if (!bucketExists) {
        await client.storage.createBucket('kyc-documents', { public: false });
      }

      // Upload file to Supabase Storage
      const fileExtension = fileName.split('.').pop();
      const storagePath = `${userId}/${Date.now()}-${documentType}.${fileExtension}`;

      const { error: uploadError } = await client
        .storage.from('kyc-documents')
        .upload(storagePath, file, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadError) {
        throw new Error(`File upload failed: ${uploadError.message}`);
      }

      // Get public URL for the uploaded file
      const { data: urlData } = client
        .storage.from('kyc-documents')
        .getPublicUrl(storagePath);

      // Create KYC document record
      const { data: insertedDoc, error: insertError } =
        await client
          .from('kyc_documents')
          .insert({
            user_id: userId,
            document_type: documentType,
            document_url: urlData.publicUrl,
            status: 'pending',
            uploaded_at: new Date().toISOString(),
          })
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
      .eq('user_id', userId)
      .order('uploaded_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch user documents: ${error.message}`);
    }

    return data || [];
  }

  async getDocumentSignedUrl(documentId: string, expiresIn = 300): Promise<string> {
    const client = this.supabaseService.getAdminClient();

    const { data: doc, error } = await client
      .from('kyc_documents')
      .select('document_url')
      .eq('id', documentId)
      .single();

    if (error || !doc) throw new NotFoundException('Document not found');

    const rawUrl: string = (doc as { document_url: string }).document_url;
    console.log('[KycService] getDocumentSignedUrl - stored URL:', rawUrl);

    // Supabase public URL format:
    //   https://<project>.supabase.co/storage/v1/object/public/kyc-documents/<path>
    // Try multiple markers to extract the storage path
    const markers = [
      '/object/public/kyc-documents/',
      '/object/sign/kyc-documents/',
      '/kyc-documents/',
    ];

    let storagePath: string | null = null;
    for (const marker of markers) {
      const idx = rawUrl.indexOf(marker);
      if (idx !== -1) {
        storagePath = decodeURIComponent(rawUrl.slice(idx + marker.length));
        // Strip any query string (e.g. ?token=...)
        const qIdx = storagePath.indexOf('?');
        if (qIdx !== -1) storagePath = storagePath.slice(0, qIdx);
        break;
      }
    }

    if (!storagePath) {
      console.error('[KycService] Could not extract path from URL:', rawUrl);
      throw new BadRequestException('Cannot resolve storage path from document URL');
    }

    console.log('[KycService] Extracted storage path:', storagePath);

    const { data: signedData, error: signErr } = await client
      .storage.from('kyc-documents')
      .createSignedUrl(storagePath, expiresIn);

    if (signErr || !signedData?.signedUrl) {
      console.error('[KycService] createSignedUrl error:', signErr);
      throw new BadRequestException(`Failed to generate signed URL: ${signErr?.message}`);
    }

    return signedData.signedUrl;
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
      rejection_reason: statusUpdate.rejectionReason,
      reviewed_at: new Date().toISOString(),
      reviewed_by: statusUpdate.reviewedBy,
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
      .order('uploaded_at', { ascending: true });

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
        kyc_status: status,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    if (error) {
      throw new Error(`Failed to update user KYC status: ${error.message}`);
    }
  }
}
