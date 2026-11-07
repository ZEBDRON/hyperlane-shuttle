import { ConfigService } from '@nestjs/config';
import {
  BadRequestException, Body, Controller, Get, NotFoundException,
  Param, ParseEnumPipe, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { Roles, RolesGuard, SessionGuard } from '../../shared/http/security';
import { CatalogQuery } from './catalog.dto';
import { CatalogRepository, CatalogResource } from './catalog.repository';
import { CatalogService } from './catalog.service';

@Controller('catalog')
export class PublicCatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly config: ConfigService) {}

  @Get('booking-options')
  bookingOptions() {
    return {
      bookingEnabled: this.config.get<boolean>('bookingWritesEnabled') === true,
      cardEnabled: this.config.get<boolean>('stripe.enabled') === true,
      manualEnabled: this.config.get<boolean>('publicManualPaymentEnabled') === true,
    };
  }

  @Get(':resource')
  list(@Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource, @Query() query: CatalogQuery) {
    if (resource === CatalogResource.Vehicles) throw new NotFoundException();
    if (resource === CatalogResource.Trips && (!query.route_id || !query.trip_date)) {
      throw new BadRequestException('Trips require route_id and trip_date');
    }
    return this.repository.list(resource, query, true);
  }
}

@Controller('admin/catalog')
@UseGuards(SessionGuard, RolesGuard)
@Roles('super_admin', 'airport_admin', 'dispatcher')
export class AdminCatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly service: CatalogService) {}

  @Roles('super_admin', 'airport_admin', 'dispatcher', 'read_only')
  @Get(':resource')
  list(@Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource, @Query() query: CatalogQuery) {
    return this.repository.list(resource, query, false);
  }

  @Post(':resource')
  create(@Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource, @Body() body: unknown) {
    return this.service.save(resource, body);
  }

  @Put(':resource/:id')
  update(
    @Param('resource', new ParseEnumPipe(CatalogResource)) resource: CatalogResource,
    @Param('id') id: string, @Body() body: unknown,
  ) {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new BadRequestException('Invalid catalog ID');
    return this.service.save(resource, body, id);
  }
}
