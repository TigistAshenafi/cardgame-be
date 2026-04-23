import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  ParseIntPipe,
  DefaultValuePipe,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import { KycService } from '../kyc/kyc.service';
import { GetUser } from '../auth/decorators/user.decorator';
import type { User, ApiResponse } from '../../types';
import type { AdminUser, AdminKycDocument, UpdateUserDto } from './admin.service';

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly kycService: KycService,
  ) {}

  // ── Users ──────────────────────────────────────────────────────────────────

  @Get('users')
  async listUsers(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ): Promise<ApiResponse<{ users: AdminUser[]; total: number }>> {
    const result = await this.adminService.listUsers(page, limit);
    return { success: true, data: result };
  }

  @Get('users/:userId')
  async getUser(
    @Param('userId') userId: string,
  ): Promise<ApiResponse<AdminUser>> {
    const user = await this.adminService.getUserById(userId);
    return { success: true, data: user };
  }

  @Post('users/:userId/grant-tokens')
  async grantTokens(
    @Param('userId') userId: string,
    @Body('amount') amount: number,
    @GetUser() admin: User,
  ): Promise<ApiResponse<{ newBalance: number }>> {
    const result = await this.adminService.grantTokens(userId, amount, admin.id);
    return { success: true, data: result, message: `Granted ${amount} tokens` };
  }

  @Put('users/:userId')
  async updateUser(
    @Param('userId') userId: string,
    @Body() dto: UpdateUserDto,
  ): Promise<ApiResponse<AdminUser>> {
    const user = await this.adminService.updateUser(userId, dto);
    return { success: true, data: user, message: 'User updated' };
  }

  @Delete('users/:userId')
  async deleteUser(
    @Param('userId') userId: string,
    @GetUser() admin: User,
  ): Promise<ApiResponse<void>> {
    await this.adminService.deleteUser(userId, admin.id);
    return { success: true, message: 'User deleted' };
  }

  // ── KYC ───────────────────────────────────────────────────────────────────

  @Get('kyc')
  async listKyc(
    @Query('status') status?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(15), ParseIntPipe) limit?: number,
  ): Promise<ApiResponse<{ docs: AdminKycDocument[]; total: number }>> {
    const result = status === 'pending'
      ? await this.adminService.listPendingKyc(page, limit)
      : await this.adminService.listAllKyc(status, page, limit);
    return { success: true, data: result };
  }

  @Put('kyc/:documentId/review')
  async reviewKyc(
    @Param('documentId') documentId: string,
    @Body('status') status: 'approved' | 'rejected',
    @Body('rejectionReason') rejectionReason: string | undefined,
    @GetUser() admin: User,
  ): Promise<ApiResponse<AdminKycDocument>> {
    const doc = await this.adminService.reviewKycDocument(
      documentId,
      status,
      rejectionReason,
      admin.username,
    );
    return { success: true, data: doc, message: `Document ${status}` };
  }

  @Get('kyc/:documentId/signed-url')
  async getSignedUrl(
    @Param('documentId') documentId: string,
  ): Promise<ApiResponse<{ url: string }>> {
    const url = await this.kycService.getDocumentSignedUrl(documentId);
    return { success: true, data: { url } };
  }
}
