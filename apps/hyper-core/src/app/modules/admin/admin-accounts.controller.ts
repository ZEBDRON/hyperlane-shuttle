import { BadRequestException, Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { type AuthenticatedRequest, Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { ActiveAccountInput } from '../auth/auth.dto';
import { AdminAccountsService } from './admin-accounts.service';
import { AdministratorQuery, CreateAdministratorInput, UpdateAdministratorInput } from './admin-accounts.dto';

@Controller('admin/accounts')
@UseGuards(SessionGuard, RolesGuard)
@Roles('super_admin')
export class AdminAccountsController {
  constructor(private readonly accounts: AdminAccountsService) {}

  @Get()
  list(@Query() query: AdministratorQuery) { return this.accounts.list(query); }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() input: CreateAdministratorInput) {
    return this.accounts.create(request.principal.id, input);
  }

  @Put(':id')
  update(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: UpdateAdministratorInput) {
    this.validateId(id);
    return this.accounts.update(request.principal.id, id, input);
  }

  private validateId(id: string) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new BadRequestException('Invalid account ID');
  }

  @Put(':id/active')
  setActive(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: ActiveAccountInput) {
    this.validateId(id);
    return this.accounts.setActive(request.principal.id, id, input.active);
  }
}
