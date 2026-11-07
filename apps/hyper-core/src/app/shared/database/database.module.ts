import { Global, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { bookingEntities, catalogEntities } from './legacy-entities';
import { Configuration } from '../configuration/configuration';
@Injectable()
export class Database {
  constructor(private readonly source: DataSource) {}
  async ping(): Promise<void> {
    await this.source.query('SELECT 1');
  }

  // Every repository participating in a command receives this same manager.
  transaction<T>(work: (context: EntityManager) => Promise<T>) { return this.source.transaction(work); }
}
@Global()
@Module({
  imports: [TypeOrmModule.forRootAsync({
    inject: [ConfigService],
    useFactory: (config: ConfigService) => ({
      type: 'mysql',
      ...config.getOrThrow<Configuration['db']>('db'),
      entities: bookingEntities(catalogEntities),
      connectorPackage: 'mysql2',
      synchronize: false,
      migrationsRun: false,
      retryAttempts: 0,
      supportBigNumbers: true,
      bigNumberStrings: true,
      dateStrings: true,
      timezone: 'Z',
      logging: false,
    }),
  })],
  providers: [Database],
  exports: [Database],
})
export class DatabaseModule {}
