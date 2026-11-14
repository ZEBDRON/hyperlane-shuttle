import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PublicCatalogController } from './catalog.controller';
import { CatalogRepository } from './catalog.repository';
import { CatalogService } from './catalog.service';

@Module({
  imports: [AuthModule],
  controllers: [PublicCatalogController],
  providers: [CatalogRepository, CatalogService],
  exports: [CatalogRepository, CatalogService],
})
export class CatalogModule {}
