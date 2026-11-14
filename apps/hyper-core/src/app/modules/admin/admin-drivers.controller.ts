import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { ADMIN_ROLES } from './admin.roles';

@Controller('admin/drivers')
@UseGuards(SessionGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
export class AdminDriversController {
  constructor(private readonly db: DataSource) {}

  @Get()
  list(@Query() query: PaginationDto) {
    return this.db.transaction('REPEATABLE READ', async tx => {
      const [count] = await tx.query("SELECT COUNT(*) AS total FROM shuttle_users WHERE role='driver'");
      const rows = await tx.query(`SELECT CAST(id AS CHAR) AS id,full_name AS fullName,phone,is_active AS active
        FROM shuttle_users WHERE role='driver' ORDER BY full_name,id LIMIT ? OFFSET ?`,
      [query.pageSize, (query.page - 1) * query.pageSize]);
      return { items: rows.map(row => ({ ...row, active: Number(row.active) === 1 })), total: Number(count.total), page: query.page, pageSize: query.pageSize };
    });
  }
}
