import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { AdminScopeQuery } from './admin.dto';
import { AdminDashboardService } from './admin-dashboard.service';
import { ADMIN_ROLES } from './admin.roles';

@Controller('admin/dashboard')
@UseGuards(SessionGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
export class AdminDashboardController {
  constructor(private readonly dashboard: AdminDashboardService) {}

  @Get()
  get(@Query() query: AdminScopeQuery) { return this.dashboard.dashboard(query); }
}
