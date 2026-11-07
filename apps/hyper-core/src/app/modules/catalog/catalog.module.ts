import { Module } from '@nestjs/common';
import { AdminCatalogController, CatalogAdminGuard, PublicCatalogController } from './catalog.controller';
import { CatalogRepository } from './catalog.repository';
import { CatalogService } from './catalog.service';

@Module({
  controllers: [PublicCatalogController, AdminCatalogController],
  providers: [CatalogRepository, CatalogService, CatalogAdminGuard],
  exports: [CatalogService],
})
export class CatalogModule {}
