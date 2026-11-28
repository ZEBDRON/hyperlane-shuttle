import { BadRequestException, Body, Controller, Get, Param, ParseEnumPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { CatalogQuery, TripImportInput, TripStatusInput } from '../catalog/catalog.dto';
import { CatalogRepository, CatalogResource } from '../catalog/catalog.repository';
import { CatalogService } from '../catalog/catalog.service';
import { ADMIN_ROLES, ADMIN_WRITE_ROLES } from './admin.roles';

@Controller('admin/catalog')
@UseGuards(SessionGuard, RolesGuard)
@Roles(...ADMIN_WRITE_ROLES)
export class AdminCatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly service: CatalogService) {}

  @Roles(...ADMIN_ROLES)
  @Get(':resource')
  list(@Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource, @Query() query: CatalogQuery) {
    return this.repository.list(resource, query, false);
  }

  @Post(':resource')
  create(@Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource, @Body() body: unknown) {
    return this.service.save(resource, body);
  }

  @Post('trips/import')
  importTrips(@Body() input: TripImportInput) {
    return this.service.importTrips(input.trips);
  }

  @Put(':resource/:id')
  update(
    @Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource,
    @Param('id') id: string, @Body() body: unknown,
  ) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new BadRequestException('Invalid catalog ID');
    return this.service.save(resource, body, id);
  }

  @Patch('trips/:id/status')
  status(@Param('id') id: string, @Body() input: TripStatusInput) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new BadRequestException('Invalid catalog ID');
    return this.service.setTripStatus(id, input);
  }
}
