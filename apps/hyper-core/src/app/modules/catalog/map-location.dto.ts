import { IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

/** Google Place IDs are durable references; coordinates are independently supplied meeting pins. */
export class MapLocationInput {
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(255) placeId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 8 }) @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 8 }) @Min(-180) @Max(180) longitude?: number;
}
