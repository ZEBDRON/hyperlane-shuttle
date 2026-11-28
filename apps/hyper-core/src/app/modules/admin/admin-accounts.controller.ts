import { Body, Controller, Param, Put, Req, UseGuards } from '@nestjs/common';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { ActiveAccountInput } from '../auth/auth.dto';
import { AuthService } from '../auth/auth.service';

@Controller('admin/accounts')
@UseGuards(SessionGuard, RolesGuard)
@Roles('super_admin')
export class AdminAccountsController {
  constructor(private readonly auth: AuthService) {}

  @Put(':id/active')
  setActive(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: ActiveAccountInput) {
    return this.auth.setActive(request.principal.id, id, input.active);
  }
}
