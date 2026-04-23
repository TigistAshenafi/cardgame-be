import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { SupabaseService } from '../../database/supabase.service';

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly supabaseService: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as { id: string } | undefined;

    if (!user?.id) throw new ForbiddenException('Not authenticated');

    const { data, error } = await this.supabaseService
      .getAdminClient()
      .from('users')
      .select('is_admin')
      .eq('id', user.id)
      .single();

    if (error || !(data as { is_admin: boolean })?.is_admin) {
      throw new ForbiddenException('Admin access required');
    }

    return true;
  }
}
