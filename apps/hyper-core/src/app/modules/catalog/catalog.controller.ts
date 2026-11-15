import { ConfigService } from '@nestjs/config';
import {
  BadRequestException, Controller, Get, NotFoundException,
  Param, ParseEnumPipe, Query,
} from '@nestjs/common';
import { CatalogQuery } from './catalog.dto';
import { CatalogRepository, CatalogResource } from './catalog.repository';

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
    if (resource === CatalogResource.Trips && (!query.from_type || !query.from_location_id || !query.to_type || !query.to_location_id || !query.trip_date)) {
      throw new BadRequestException('Trips require from_type, from_location_id, to_type, to_location_id and trip_date');
    }
    return this.repository.list(resource, query, true);
  }
}
