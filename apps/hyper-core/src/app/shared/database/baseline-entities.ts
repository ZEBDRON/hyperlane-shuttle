// Historical mappings for the schema baseline. Runtime entities live in the feature modules.
import { EntitySchema, EntitySchemaColumnOptions, EntitySchemaOptions } from 'typeorm';
import { routeProjection } from '../../modules/catalog/route-projection';

type Columns = Record<string, EntitySchemaColumnOptions>;
type Row<C extends Columns> = {
  [K in keyof C]: (
    C[K]['type'] extends 'int' | 'tinyint' ? number :
    C[K]['type'] extends 'datetime' | 'timestamp' ? Date :
    C[K]['enum'] extends readonly (infer Value)[] ? Value : string
  ) | (C[K]['nullable'] extends true ? null : never);
};

function legacyTable<const C extends Columns>(
  tableName: string,
  columns: C,
  keys: Pick<EntitySchemaOptions<Row<C>>, 'indices' | 'foreignKeys'> = {},
) {
  return new EntitySchema<Row<C>>({
    name: tableName,
    tableName,
    columns,
    synchronize: false,
    ...keys,
  });
}

const legacyRoute = legacyTable('shuttle_routes', {
  id: { type: 'int', primary: true, generated: 'increment' },
  from_type: { type: 'enum', enum: ['airport','city'] },
  from_id: { type: 'int' },
  to_type: { type: 'enum', enum: ['airport','city'] },
  to_id: { type: 'int' },
  route_name: { type: 'varchar', length: 255, nullable: true },
  active: { type: 'tinyint', width: 1 },
  created_at: { type: 'timestamp', nullable: true },
});

// Mapped from the existing local database. Defaults and timestamp updates remain DB-owned.
export const legacyEntities = [
  legacyTable('shuttle_airports', {
    id: { type: 'int', primary: true, generated: 'increment' },
    name: { type: 'varchar', length: 255 },
    code: { type: 'varchar', length: 30, nullable: true },
    region_name: { type: 'varchar', length: 255, nullable: true },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
  }),
  legacyTable('shuttle_bookings', {
    id: { type: 'int', primary: true, generated: 'increment' },
    booking_number: { type: 'varchar', length: 40 },
    user_id: { type: 'int' },
    account_type: { type: 'enum', enum: ['individual','hotel','corporate','admin'] },
    trip_id: { type: 'int', nullable: true },
    pickup_point_id: { type: 'int', nullable: true },
    dropoff_point_id: { type: 'int', nullable: true },
    passenger_adult: { type: 'int' },
    passenger_child: { type: 'int' },
    passenger_infant: { type: 'int' },
    passenger_total: { type: 'int' },
    booker_name: { type: 'varchar', length: 255 },
    booker_email: { type: 'varchar', length: 255 },
    booker_phone: { type: 'varchar', length: 50 },
    alt_phone: { type: 'varchar', length: 50, nullable: true },
    address: { type: 'text', nullable: true },
    customer_notes: { type: 'text', nullable: true },
    admin_notes: { type: 'text', nullable: true },
    child_safety_agreed: { type: 'tinyint', width: 1 },
    status: { type: 'enum', enum: ['pending_payment','pending_confirmation','confirmed','rejected','cancelled','completed','no_show'] },
    payment_method: { type: 'enum', enum: ['card','manual','invoice','free'] },
    payment_status: { type: 'enum', enum: ['unpaid','pending','paid','refunded','manual'] },
    subtotal_amount: { type: 'decimal', precision: 10, scale: 2 },
    discount_amount: { type: 'decimal', precision: 10, scale: 2 },
    total_amount: { type: 'decimal', precision: 10, scale: 2 },
    promo_code: { type: 'varchar', length: 80, nullable: true },
    stripe_session_id: { type: 'varchar', length: 255, nullable: true },
    stripe_payment_intent: { type: 'varchar', length: 255, nullable: true },
    cancellation_reason: { type: 'text', nullable: true },
    reminder_24_sent: { type: 'tinyint', width: 1 },
    reminder_1_sent: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
    updated_at: { type: 'timestamp', nullable: true },
    booking_request_notified_at: { type: 'datetime', nullable: true },
    reminder_2_sent: { type: 'tinyint', width: 1 },
    service_mode: { type: 'enum', enum: ['shuttle','private_charter'] },
    pickup_address_id: { type: 'bigint', nullable: true },
    dropoff_address_id: { type: 'bigint', nullable: true },
    custom_location_fee: { type: 'decimal', precision: 10, scale: 2 },
  }, {
    indices: [
      { name: 'booking_number', columns: ['booking_number'], unique: true },
      { name: 'fk_shuttle_bookings_dropoff', columns: ['dropoff_point_id'] },
      { name: 'fk_shuttle_bookings_pickup', columns: ['pickup_point_id'] },
      { name: 'fk_shuttle_bookings_trip', columns: ['trip_id'] },
      { name: 'fk_shuttle_bookings_user', columns: ['user_id'] },
      { name: 'fk_shuttle_booking_dropoff_address', columns: ['dropoff_address_id'] },
      { name: 'fk_shuttle_booking_pickup_address', columns: ['pickup_address_id'] },
      { name: 'idx_shuttle_bookings_service_mode', columns: ['service_mode'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_bookings_dropoff', target: 'shuttle_pickup_points',
        columnNames: ['dropoff_point_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_bookings_pickup', target: 'shuttle_pickup_points',
        columnNames: ['pickup_point_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_bookings_trip', target: 'shuttle_trips',
        columnNames: ['trip_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_bookings_user', target: 'shuttle_users',
        columnNames: ['user_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_booking_dropoff_address', target: 'shuttle_user_addresses',
        columnNames: ['dropoff_address_id'], referencedColumnNames: ['id'],
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_booking_pickup_address', target: 'shuttle_user_addresses',
        columnNames: ['pickup_address_id'], referencedColumnNames: ['id'],
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_booking_passengers', {
    id: { type: 'int', primary: true, generated: 'increment' },
    booking_id: { type: 'int' },
    full_name: { type: 'varchar', length: 255 },
    phone: { type: 'varchar', length: 50, nullable: true },
    notes: { type: 'text', nullable: true },
    checkin_status: { type: 'enum', enum: ['pending','checked_in','no_show','cancelled'] },
    checked_by_driver_id: { type: 'int', nullable: true },
    checked_at: { type: 'datetime', nullable: true },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_passengers_booking', columns: ['booking_id'] },
      { name: 'fk_shuttle_passengers_driver', columns: ['checked_by_driver_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_passengers_booking', target: 'shuttle_bookings',
        columnNames: ['booking_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_passengers_driver', target: 'shuttle_users',
        columnNames: ['checked_by_driver_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_cities', {
    id: { type: 'int', primary: true, generated: 'increment' },
    airport_id: { type: 'int', nullable: true },
    name: { type: 'varchar', length: 255 },
    region_name: { type: 'varchar', length: 255, nullable: true },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_cities_airport', columns: ['airport_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_cities_airport', target: 'shuttle_airports',
        columnNames: ['airport_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_messages', {
    id: { type: 'int', primary: true, generated: 'increment' },
    trip_id: { type: 'int', nullable: true },
    booking_id: { type: 'int', nullable: true },
    sent_by_user_id: { type: 'int', nullable: true },
    channel: { type: 'enum', enum: ['email','sms','both'] },
    target_type: { type: 'varchar', length: 80, nullable: true },
    subject: { type: 'varchar', length: 255, nullable: true },
    message: { type: 'text' },
    recipient_count: { type: 'int' },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_messages_booking', columns: ['booking_id'] },
      { name: 'fk_shuttle_messages_trip', columns: ['trip_id'] },
      { name: 'fk_shuttle_messages_user', columns: ['sent_by_user_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_messages_booking', target: 'shuttle_bookings',
        columnNames: ['booking_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_messages_trip', target: 'shuttle_trips',
        columnNames: ['trip_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_messages_user', target: 'shuttle_users',
        columnNames: ['sent_by_user_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_payments', {
    id: { type: 'int', primary: true, generated: 'increment' },
    booking_id: { type: 'int' },
    method: { type: 'enum', enum: ['card','manual','invoice','free'] },
    amount: { type: 'decimal', precision: 10, scale: 2 },
    status: { type: 'enum', enum: ['pending','paid','refunded','failed'] },
    reference: { type: 'varchar', length: 255, nullable: true },
    notes: { type: 'text', nullable: true },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_payments_booking', columns: ['booking_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_payments_booking', target: 'shuttle_bookings',
        columnNames: ['booking_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_pickup_points', {
    id: { type: 'int', primary: true, generated: 'increment' },
    point_type: { type: 'enum', enum: ['airport','city'] },
    airport_id: { type: 'int', nullable: true },
    city_id: { type: 'int', nullable: true },
    name: { type: 'varchar', length: 255 },
    address: { type: 'text', nullable: true },
    is_default: { type: 'tinyint', width: 1 },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
    user_address_id: { type: 'bigint', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_points_airport', columns: ['airport_id'] },
      { name: 'fk_shuttle_points_city', columns: ['city_id'] },
      { name: 'fk_shuttle_point_address', columns: ['user_address_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_points_airport', target: 'shuttle_airports',
        columnNames: ['airport_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_points_city', target: 'shuttle_cities',
        columnNames: ['city_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_point_address', target: 'shuttle_user_addresses',
        columnNames: ['user_address_id'], referencedColumnNames: ['id'],
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_private_charter_bookings', {
    id: { type: 'int', primary: true, generated: 'increment' },
    booking_number: { type: 'varchar', length: 40 },
    route_id: { type: 'int' },
    trip_datetime: { type: 'datetime' },
    pickup_address: { type: 'text' },
    dropoff_address: { type: 'text' },
  }, {
    indices: [
      { name: 'booking_number', columns: ['booking_number'], unique: true },
      { name: 'fk_shuttle_private_charters_route', columns: ['route_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_private_charters_booking', target: 'shuttle_bookings',
        columnNames: ['booking_number'], referencedColumnNames: ['booking_number'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_private_charters_route', target: 'shuttle_routes',
        columnNames: ['route_id'], referencedColumnNames: ['id'],
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_promo_codes', {
    id: { type: 'int', primary: true, generated: 'increment' },
    code: { type: 'varchar', length: 80 },
    code_type: { type: 'enum', enum: ['promo','free_ride','medical_support','sponsored_ride','hotel_discount','corporate_discount'] },
    discount_type: { type: 'enum', enum: ['amount','percent','free'] },
    value: { type: 'decimal', precision: 10, scale: 2 },
    usage_limit: { type: 'int', nullable: true },
    used_count: { type: 'int' },
    expires_at: { type: 'date', nullable: true },
    notes: { type: 'text', nullable: true },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'code', columns: ['code'], unique: true },
    ],
  }),
  legacyRoute,
  legacyTable('shuttle_saved_passengers', {
    id: { type: 'int', primary: true, generated: 'increment' },
    user_id: { type: 'int' },
    full_name: { type: 'varchar', length: 255 },
    phone: { type: 'varchar', length: 50, nullable: true },
    notes: { type: 'text', nullable: true },
    created_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_saved_passengers_user', columns: ['user_id'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_saved_passengers_user', target: 'shuttle_users',
        columnNames: ['user_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_trips', {
    id: { type: 'int', primary: true, generated: 'increment' },
    route_id: { type: 'int' },
    trip_date: { type: 'date' },
    departure_time: { type: 'time', nullable: true },
    departure_minutes: { type: 'int', nullable: true },
    departure_time_text: { type: 'varchar', length: 10, nullable: true },
    driver_id: { type: 'int', nullable: true },
    vehicle_id: { type: 'int', nullable: true },
    fare: { type: 'decimal', precision: 10, scale: 2 },
    booking_cutoff_minutes: { type: 'int' },
    status: { type: 'enum', enum: ['scheduled','open','full','delayed','departed','completed','cancelled'] },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
    updated_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_trips_driver', columns: ['driver_id'] },
      { name: 'fk_shuttle_trips_route', columns: ['route_id'] },
      { name: 'fk_shuttle_trips_vehicle', columns: ['vehicle_id'] },
      { name: 'idx_shuttle_trips_route_date', columns: ['route_id', 'trip_date'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_trips_driver', target: 'shuttle_users',
        columnNames: ['driver_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_trips_route', target: 'shuttle_routes',
        columnNames: ['route_id'], referencedColumnNames: ['id'],
        onDelete: 'CASCADE', onUpdate: 'RESTRICT',
      },
      {
        name: 'fk_shuttle_trips_vehicle', target: 'shuttle_vehicles',
        columnNames: ['vehicle_id'], referencedColumnNames: ['id'],
        onDelete: 'SET NULL', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_users', {
    id: { type: 'int', primary: true, generated: 'increment' },
    role: { type: 'enum', enum: ['super_admin','airport_admin','dispatcher','driver','read_only','customer','hotel','corporate'] },
    account_type: { type: 'enum', enum: ['individual','hotel','corporate','admin'] },
    company_name: { type: 'varchar', length: 255, nullable: true },
    full_name: { type: 'varchar', length: 255 },
    email: { type: 'varchar', length: 255 },
    phone: { type: 'varchar', length: 50, nullable: true },
    alt_phone: { type: 'varchar', length: 50, nullable: true },
    address: { type: 'text', nullable: true },
    password_hash: { type: 'varchar', length: 255, select: false },
    otp_code: { type: 'varchar', length: 12, nullable: true, select: false },
    otp_channel: { type: 'enum', enum: ['phone','email'], nullable: true },
    otp_expires_at: { type: 'datetime', nullable: true },
    phone_verified: { type: 'tinyint', width: 1 },
    email_verified: { type: 'tinyint', width: 1 },
    is_active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
    updated_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'email', columns: ['email'], unique: true },
    ],
  }),
  legacyTable('shuttle_user_addresses', {
    id: { type: 'bigint', primary: true, generated: 'increment' },
    user_id: { type: 'int' },
    recipient_name: { type: 'varchar', length: 255 },
    address_line1: { type: 'varchar', length: 255 },
    city: { type: 'varchar', length: 100 },
    province: { type: 'varchar', length: 50 },
    postal_code: { type: 'varchar', length: 10 },
    country: { type: 'char', length: 2 },
    google_place_id: { type: 'varchar', length: 255, nullable: true },
    latitude: { type: 'decimal', precision: 10, scale: 8, nullable: true },
    longitude: { type: 'decimal', precision: 11, scale: 8, nullable: true },
    is_default: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
    updated_at: { type: 'timestamp', nullable: true },
  }, {
    indices: [
      { name: 'fk_shuttle_address_user', columns: ['user_id'] },
      { name: 'idx_city', columns: ['city'] },
      { name: 'idx_postal', columns: ['postal_code'] },
    ],
    foreignKeys: [
      {
        name: 'fk_shuttle_address_user', target: 'shuttle_users',
        columnNames: ['user_id'], referencedColumnNames: ['id'],
        onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
      },
    ],
  }),
  legacyTable('shuttle_vehicles', {
    id: { type: 'int', primary: true, generated: 'increment' },
    unit_number: { type: 'varchar', length: 100 },
    plate_number: { type: 'varchar', length: 100, nullable: true },
    make_model: { type: 'varchar', length: 255, nullable: true },
    colour: { type: 'varchar', length: 100, nullable: true },
    passenger_capacity: { type: 'int' },
    description: { type: 'text', nullable: true },
    active: { type: 'tinyint', width: 1 },
    created_at: { type: 'timestamp', nullable: true },
  }),
];

const catalogRoute = new EntitySchema<Record<string, unknown>>({
  ...legacyRoute.options,
  columns: {
    ...legacyRoute.options.columns,
    airport_id: { type: 'int', asExpression: routeProjection.airport_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
    city_id: { type: 'int', asExpression: routeProjection.city_id, generatedType: 'STORED', nullable: true, insert: false, update: false },
    direction: { type: 'varchar', length: 15, asExpression: routeProjection.direction, generatedType: 'STORED', nullable: true, insert: false, update: false },
  },
  indices: [
    { name: 'fk_shuttle_routes_airport', columns: ['airport_id'] },
    { name: 'fk_shuttle_routes_city', columns: ['city_id'] },
  ],
  foreignKeys: [
    {
      name: 'fk_shuttle_routes_airport', target: 'shuttle_airports', columnNames: ['airport_id'],
      referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
    {
      name: 'fk_shuttle_routes_city', target: 'shuttle_cities', columnNames: ['city_id'],
      referencedColumnNames: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT',
    },
  ],
});

export const catalogEntities = legacyEntities.map(entity => entity === legacyRoute ? catalogRoute : entity);


export function bookingEntities<T extends { options: EntitySchemaOptions<object> }>(entities: T[], charterPrimary = false) {
  return entities.map(entity => {
    const options = entity.options;
    const common = { name: options.name, tableName: options.tableName, synchronize: false,
      indices: options.indices, foreignKeys: options.foreignKeys };
    if (options.tableName === 'shuttle_bookings') {
      return new EntitySchema<Record<string, unknown>>({
        ...common, columns: { ...options.columns, hyper_core_revision: { type: 'int', unsigned: true } },
      });
    }
    if (options.tableName === 'shuttle_private_charter_bookings') {
      return new EntitySchema<Record<string, unknown>>({
        ...common,
        columns: {
          ...options.columns,
          ...(charterPrimary ? { id: { type: 'int', generated: 'increment' } } : {}),
          booking_id: { type: 'int', nullable: !charterPrimary, primary: charterPrimary },
        },
        indices: [...options.indices, charterPrimary
          ? { name: 'uq_shuttle_charter_legacy_id', columns: ['id'], unique: true }
          : { name: 'uq_shuttle_charter_booking_id', columns: ['booking_id'], unique: true }],
        foreignKeys: [...options.foreignKeys, {
          name: charterPrimary ? 'fk_shuttle_charter_primary_booking' : 'fk_shuttle_charter_booking_id', target: 'shuttle_bookings', columnNames: ['booking_id'],
          referencedColumnNames: ['id'], onDelete: 'CASCADE', onUpdate: 'RESTRICT',
        }],
      });
    }
    return entity;
  });
}
