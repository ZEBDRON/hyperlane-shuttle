import { MapLocationInput } from './map-location.dto';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../shared/http/pagination.dto';
import { Transform, Type } from 'class-transformer';

const locationTypes = ['airport', 'city'] as const;
export type LocationType = typeof locationTypes[number];
export const tripStatuses = ['draft', 'open', 'departed', 'completed', 'cancelled'] as const;
const id = /^[1-9]\d{0,9}$/;
export const serviceDate = /^\d{4}-\d{2}-\d{2}$/;

class ActiveInput {
  @IsBoolean() active: boolean;
}

class NamedInput extends ActiveInput {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => MapLocationInput) map?: MapLocationInput;
  @IsString() @Matches(/\S/) @MaxLength(255) name: string;
}

export class LocationInput extends NamedInput {
  @IsIn(locationTypes) type: LocationType;
}

export class AirportInput extends NamedInput {
}

export class CityInput extends NamedInput {
}

export class StopInput extends NamedInput {
  @IsIn(locationTypes) point_type: LocationType;
  @Matches(id) owner_id: string;
  @IsBoolean() is_default: boolean;
  @IsOptional() @IsString() @MaxLength(255) street_address?: string | null;
  @IsOptional() @IsString() @MaxLength(500) meeting_instructions?: string | null;
}

export class VehicleInput extends ActiveInput {
  @IsString() @Matches(/\S/) @MaxLength(100) unit_number: string;
  @IsOptional() @IsString() @MaxLength(100) plate_number?: string;
  @IsOptional() @IsString() @MaxLength(255) make_model?: string;
  @IsOptional() @IsString() @MaxLength(100) colour?: string;
  @IsOptional() @IsString() @MaxLength(4096) description?: string;
  @IsInt() @Min(1) @Max(2147483647) passenger_capacity: number;
}

export class TripInput {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/) @IsDateString({ strict: true }) estimated_departure_at?: string | null;
  @Matches(id) from_location_id: string;
  @Matches(id) to_location_id: string;
  @Matches(serviceDate) @IsDateString({ strict: true }) trip_date: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) departure_time: string;
  @IsOptional() @Matches(id) driver_id?: string;
  @IsOptional() @Matches(id) vehicle_id?: string;
  @IsInt() @Min(0) @Max(9999999999) fare_cents: number;
  @IsIn(tripStatuses) status: typeof tripStatuses[number] = 'draft';
}

export class TripStatusInput {
  @IsIn(tripStatuses) status: typeof tripStatuses[number];
}

export class TripImportInput {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => TripInput)
  trips: TripInput[];
}

export class CatalogQuery extends PaginationDto {
  @IsOptional() @IsIn(['route', 'departure', 'driver', 'vehicle', 'bookings', 'status']) sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) order?: string;
  override pageSize = 15;
  @IsOptional() @IsIn(tripStatuses) status?: typeof tripStatuses[number];
  @IsOptional() @IsIn(['driver', 'vehicle']) assignment?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Matches(id) city_id?: string;
  @IsOptional() @Matches(id) from_location_id?: string;
  @IsOptional() @Matches(id) to_location_id?: string;
  @IsOptional() @Matches(serviceDate) @IsDateString({ strict: true }) trip_date?: string;
}
