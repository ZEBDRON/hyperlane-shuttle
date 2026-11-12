import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../shared/http/pagination.dto';

const locationTypes = ['airport', 'city'] as const;
export type LocationType = typeof locationTypes[number];
export const tripStatuses = ['scheduled', 'open', 'full', 'delayed', 'departed', 'completed', 'cancelled'] as const;
const id = /^[1-9]\d{0,9}$/;
export const serviceDate = /^\d{4}-\d{2}-\d{2}$/;

class ActiveInput {
  @IsBoolean() active: boolean;
}

class NamedInput extends ActiveInput {
  @IsString() @Matches(/\S/) @MaxLength(255) name: string;
}

export class AirportInput extends NamedInput {
  @IsOptional() @IsString() @MaxLength(30) code?: string;
  @IsOptional() @IsString() @MaxLength(255) region_name?: string;
}

export class CityInput extends NamedInput {
  @IsOptional() @Matches(id) airport_id?: string;
  @IsOptional() @IsString() @MaxLength(255) region_name?: string;
}

export class StopInput extends NamedInput {
  @IsIn(locationTypes) point_type: LocationType;
  @Matches(id) owner_id: string;
  @IsOptional() @IsString() @MaxLength(4096) address?: string;
  @IsBoolean() is_default: boolean;
}

export class RouteInput extends ActiveInput {
  @Matches(id) airport_id: string;
  @Matches(id) city_id: string;
  @IsIn(['airport_to_city', 'city_to_airport']) direction: 'airport_to_city' | 'city_to_airport';
  @IsOptional() @IsString() @MaxLength(255) route_name?: string;
}

export class VehicleInput extends ActiveInput {
  @IsString() @Matches(/\S/) @MaxLength(100) unit_number: string;
  @IsOptional() @IsString() @MaxLength(100) plate_number?: string;
  @IsOptional() @IsString() @MaxLength(255) make_model?: string;
  @IsOptional() @IsString() @MaxLength(100) colour?: string;
  @IsOptional() @IsString() @MaxLength(4096) description?: string;
  @IsInt() @Min(1) @Max(2147483647) passenger_capacity: number;
}

export class TripInput extends ActiveInput {
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) seat_capacity?: number;
  @Matches(id) route_id: string;
  @Matches(serviceDate) @IsDateString({ strict: true }) trip_date: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) departure_time: string;
  @IsOptional() @Matches(id) driver_id?: string;
  @IsOptional() @Matches(id) vehicle_id?: string;
  @IsInt() @Min(0) @Max(9999999999) fare_cents: number;
  @IsInt() @Min(0) @Max(2147483647) booking_cutoff_minutes: number;
  @IsIn(tripStatuses) status: typeof tripStatuses[number];
}

export class CatalogQuery extends PaginationDto {
  @IsOptional() @Matches(id) route_id?: string;
  @IsOptional() @Matches(serviceDate) @IsDateString({ strict: true }) trip_date?: string;
}
