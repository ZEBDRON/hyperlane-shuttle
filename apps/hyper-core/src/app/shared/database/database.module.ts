import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeSchema } from './initialize-schema';
import { Global, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { locationEntity } from '../../modules/catalog/location.entity';
import { bookingEntity } from '../../modules/bookings/booking.entity';
import { bookingPassengerEntity } from '../../modules/bookings/booking-passenger.entity';
import { messageEntity } from '../../modules/notifications/message.entity';
import { paymentEntity } from '../../modules/payments/payment.entity';
import { pickupPointEntity } from '../../modules/catalog/pickup-point.entity';
import { promoCodeEntity } from '../../modules/bookings/promo-code.entity';
import { savedPassengerEntity } from '../../modules/bookings/saved-passenger.entity';
import { tripEntity } from '../../modules/catalog/trip.entity';
import { accountIdentityEntity, adminEntity, driverEntity } from '../../modules/auth/staff.entity';
import { userEntity } from '../../modules/auth/user.entity';
import { userAddressEntity } from '../../modules/auth/user-address.entity';
import { vehicleEntity } from '../../modules/catalog/vehicle.entity';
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
    dataSourceFactory: async options => {
      const source = await new DataSource(options!).initialize();
      try {
        await initializeSchema(source, readFileSync(join(__dirname, 'database/schema.sql'), 'utf8'));
        return source;
      } catch (error) {
        await source.destroy();
        throw error;
      }
    },
    inject: [ConfigService],
    useFactory: (config: ConfigService) => ({
      type: 'mysql',
      ...config.getOrThrow<Configuration['db']>('db'),
      entities: [
        locationEntity,
        bookingEntity,
        bookingPassengerEntity,
        messageEntity,
        paymentEntity,
        pickupPointEntity,
        promoCodeEntity,
        savedPassengerEntity,
        tripEntity,
        accountIdentityEntity,
        userEntity,
        driverEntity,
        adminEntity,
        userAddressEntity,
        vehicleEntity,
      ],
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
