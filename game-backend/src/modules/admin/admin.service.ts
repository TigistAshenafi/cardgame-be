import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';

export interface AdminUser {
  id: string;
  username: string;
  phoneNumber: string;
  tokenBalance: number;
  kycStatus: 'pending' | 'approved' | 'rejected';
  isAdmin: boolean;
  createdAt: string;
}

export interface AdminKycDocument {
  id: string;
  userId: string;
  username: string;
  phoneNumber: string;
  documentType: string;
  documentUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  uploadedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface UpdateUserDto {
  username?: string;
  phoneNumber?: string;
  kycStatus?: 'pending' | 'approved' | 'rejected';
  isAdmin?: boolean;
}

@Injectable()
export class AdminService {
  constructor(private readonly supabaseService: SupabaseService) {}

  private get client() {
    return this.supabaseService.getAdminClient();
  }

  // ── Users ──────────────────────────────────────────────────────────────────

  async listUsers(page = 1, limit = 20): Promise<{ users: AdminUser[]; total: number }> {
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data, error, count } = await this.client
      .from('users')
      .select('id, username, phone_number, token_balance, kyc_status, is_admin, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) throw new BadRequestException(error.message);

    return {
      users: (data ?? []).map(this.mapUser),
      total: count ?? 0,
    };
  }

  async getUserById(userId: string): Promise<AdminUser> {
    const { data, error } = await this.client
      .from('users')
      .select('id, username, phone_number, token_balance, kyc_status, is_admin, created_at')
      .eq('id', userId)
      .single();

    if (error || !data) throw new NotFoundException('User not found');
    return this.mapUser(data);
  }

  async grantTokens(userId: string, amount: number, adminId: string): Promise<{ newBalance: number }> {
    if (amount <= 0) throw new BadRequestException('Amount must be positive');

    // Fetch current balance
    const { data: user, error: fetchErr } = await this.client
      .from('users')
      .select('token_balance')
      .eq('id', userId)
      .single();

    if (fetchErr || !user) throw new NotFoundException('User not found');

    const newBalance = (user as { token_balance: number }).token_balance + amount;

    const { error: updateErr } = await this.client
      .from('users')
      .update({ token_balance: newBalance, updated_at: new Date().toISOString() })
      .eq('id', userId);

    if (updateErr) throw new BadRequestException(updateErr.message);

    // Audit transaction
    await this.client.from('transactions').insert({
      user_id: userId,
      type: 'purchase',
      amount,
      status: 'completed',
      payment_reference: `admin_grant_${adminId}_${Date.now()}`,
    });

    return { newBalance };
  }

  async updateUser(userId: string, dto: UpdateUserDto): Promise<AdminUser> {
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.username !== undefined) updates.username = dto.username;
    if (dto.phoneNumber !== undefined) updates.phone_number = dto.phoneNumber;
    if (dto.kycStatus !== undefined) updates.kyc_status = dto.kycStatus;
    if (dto.isAdmin !== undefined) updates.is_admin = dto.isAdmin;

    const { data, error } = await this.client
      .from('users')
      .update(updates)
      .eq('id', userId)
      .select('id, username, phone_number, token_balance, kyc_status, is_admin, created_at')
      .single();

    if (error || !data) throw new BadRequestException(error?.message ?? 'Update failed');
    return this.mapUser(data);
  }

  async deleteUser(userId: string, adminId: string): Promise<void> {
    if (userId === adminId) throw new BadRequestException('Cannot delete your own account');

    const { error } = await this.client
      .from('users')
      .delete()
      .eq('id', userId);

    if (error) throw new BadRequestException(error.message);
  }

  // ── KYC ───────────────────────────────────────────────────────────────────

  async listPendingKyc(page = 1, limit = 15): Promise<{ docs: AdminKycDocument[]; total: number }> {
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data, error, count } = await this.client
      .from('kyc_documents')
      .select(`
        id, user_id, document_type, document_url, status,
        rejection_reason, uploaded_at, reviewed_at, reviewed_by,
        users!inner(username, phone_number)
      `, { count: 'exact' })
      .eq('status', 'pending')
      .order('uploaded_at', { ascending: true })
      .range(from, to);

    if (error) throw new BadRequestException(error.message);
    return { docs: (data ?? []).map(this.mapKycDoc), total: count ?? 0 };
  }

  async listAllKyc(status?: string, page = 1, limit = 15): Promise<{ docs: AdminKycDocument[]; total: number }> {
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = this.client
      .from('kyc_documents')
      .select(`
        id, user_id, document_type, document_url, status,
        rejection_reason, uploaded_at, reviewed_at, reviewed_by,
        users!inner(username, phone_number)
      `, { count: 'exact' })
      .order('uploaded_at', { ascending: false })
      .range(from, to);

    if (status) query = query.eq('status', status);

    const { data, error, count } = await query;
    if (error) throw new BadRequestException(error.message);
    return { docs: (data ?? []).map(this.mapKycDoc), total: count ?? 0 };
  }

  async reviewKycDocument(
    documentId: string,
    status: 'approved' | 'rejected',
    rejectionReason: string | undefined,
    reviewedBy: string,
  ): Promise<AdminKycDocument> {
    const { data: doc, error: fetchErr } = await this.client
      .from('kyc_documents')
      .select('id, user_id, status')
      .eq('id', documentId)
      .single();

    if (fetchErr || !doc) throw new NotFoundException('Document not found');

    const { data, error } = await this.client
      .from('kyc_documents')
      .update({
        status,
        rejection_reason: rejectionReason ?? null,
        reviewed_at: new Date().toISOString(),
        reviewed_by: reviewedBy,
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId)
      .select(`
        id, user_id, document_type, document_url, status,
        rejection_reason, uploaded_at, reviewed_at, reviewed_by,
        users!inner(username, phone_number)
      `)
      .single();

    if (error || !data) throw new BadRequestException('Failed to update document');

    // Sync kyc_status on the user row
    await this.client
      .from('users')
      .update({ kyc_status: status, updated_at: new Date().toISOString() })
      .eq('id', (doc as { user_id: string }).user_id);

    return this.mapKycDoc(data);
  }

  // ── Mappers ───────────────────────────────────────────────────────────────

  private mapUser(row: Record<string, unknown>): AdminUser {
    return {
      id: row.id as string,
      username: row.username as string,
      phoneNumber: row.phone_number as string,
      tokenBalance: row.token_balance as number,
      kycStatus: row.kyc_status as AdminUser['kycStatus'],
      isAdmin: (row.is_admin as boolean) ?? false,
      createdAt: row.created_at as string,
    };
  }

  private mapKycDoc(row: Record<string, unknown>): AdminKycDocument {
    const user = row.users as { username: string; phone_number: string } | null;
    return {
      id: row.id as string,
      userId: row.user_id as string,
      username: user?.username ?? '',
      phoneNumber: user?.phone_number ?? '',
      documentType: row.document_type as string,
      documentUrl: row.document_url as string,
      status: row.status as AdminKycDocument['status'],
      rejectionReason: row.rejection_reason as string | undefined,
      uploadedAt: row.uploaded_at as string,
      reviewedAt: row.reviewed_at as string | undefined,
      reviewedBy: row.reviewed_by as string | undefined,
    };
  }
}
