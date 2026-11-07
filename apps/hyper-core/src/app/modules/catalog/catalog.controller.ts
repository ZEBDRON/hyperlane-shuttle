import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, Get, Injectable, NotFoundException,
  Param, ParseEnumPipe, Post, Put, Query, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { DataSource } from 'typeorm';
import { CatalogQuery } from './catalog.dto';
import { CatalogRepository, CatalogResource } from './catalog.repository';
import { CatalogService } from './catalog.service';

@Injectable()
export class CatalogAdminGuard implements CanActivate {
  constructor(private readonly db: DataSource) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const session = request.session as typeof request.session & { userId?: string };
    if (!session?.userId || !/^[1-9]\d{0,9}$/.test(session.userId)) throw new UnauthorizedException();
    const [user] = await this.db.query('SELECT role FROM shuttle_users WHERE id=? AND is_active=1', [session.userId]);
    if (!user) return false;
    if (request.method === 'GET' && user.role === 'read_only') return true;
    return ['super_admin', 'airport_admin', 'dispatcher'].includes(user.role);
  }
}

@Controller('catalog')
export class PublicCatalogController {
  constructor(private readonly repository: CatalogRepository) {}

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
@UseGuards(CatalogAdminGuard)
export class AdminCatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly service: CatalogService) {}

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
