import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsEmail, IsIn, IsInt, IsNumber, IsObject, IsOptional,
  IsString, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export const bookingId = /^[1-9]\d{0,9}$/;
const nonBlank = /\S/;

export class TravellerInput {
  @IsString() @Matches(nonBlank) @MaxLength(255) fullName: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class AddressInput {
  @IsString() @Matches(nonBlank) @MaxLength(255) addressLine1: string;
  @IsIn(['BC', 'British Columbia']) province: string;
  @IsString() @Matches(nonBlank) @MaxLength(100) city: string;
  @IsOptional() @Matches(/^[a-z]\d[a-z] ?\d[a-z]\d$/i) postalCode?: string;
  @IsOptional() @IsString() @MaxLength(255) placeId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 8 }) @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 8 }) @Min(-180) @Max(180) longitude?: number;
}

export class StopChoice {
  @IsOptional() @Matches(bookingId) pointId?: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AddressInput) address?: AddressInput;
}

export class QuoteInput {
  @IsIn(['shuttle', 'private_charter']) serviceMode: 'shuttle' | 'private_charter';
  @IsOptional() @Matches(bookingId) tripId?: string;
  @IsOptional() @Matches(bookingId) routeId?: string;
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/) requestedDeparture?: string;
  @IsOptional() @IsString() @Matches(nonBlank) @MaxLength(4096) charterPickup?: string;
  @IsOptional() @IsString() @Matches(nonBlank) @MaxLength(4096) charterDropoff?: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => StopChoice) pickup?: StopChoice;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => StopChoice) dropoff?: StopChoice;
  @IsInt() @Min(1) @Max(100) adults: number;
  @IsInt() @Min(0) @Max(100) children: number;
  @IsInt() @Min(0) @Max(100) infants: number;
  @IsOptional() @Matches(/^[a-z0-9_-]{1,80}$/i) promoCode?: string;
}

export class BookerInput {
  @IsString() @Matches(nonBlank) @MaxLength(255) name: string;
  @IsEmail() @MaxLength(255) email: string;
  @IsString() @Matches(nonBlank) @MaxLength(50) phone: string;
  @IsOptional() @IsString() @MaxLength(50) altPhone?: string;
  @IsOptional() @IsString() @MaxLength(4096) address?: string;
  @IsOptional() @IsString() @MaxLength(4096) notes?: string;
}

export class CreateBookingInput extends QuoteInput {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => BookerInput) booker: BookerInput;
  @IsArray() @ArrayMaxSize(100) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => TravellerInput) travellers: TravellerInput[];
  @IsBoolean() childSafetyAgreed: boolean;
  @IsIn(['card', 'manual', 'invoice', 'free']) paymentMethod: 'card' | 'manual' | 'invoice' | 'free';
  @IsOptional() @Matches(bookingId) ownerId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(9999999999) quotedTotalCents?: number;
}

export class RevisionInput {
  @IsInt() @Min(0) @Max(4294967294) revision: number;
}

export class EditBookingInput extends RevisionInput {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => BookerInput) booker: BookerInput;
}

export class RescheduleInput extends RevisionInput {
  @Matches(bookingId) tripId: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => StopChoice) pickup?: StopChoice;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => StopChoice) dropoff?: StopChoice;
}

export class StatusInput extends RevisionInput {
  @IsIn(['pending_confirmation','confirmed','rejected','cancelled','completed','no_show']) status: string;
  @IsString() @Matches(nonBlank) @MaxLength(500) reason: string;
}

export class AmendCharterInput extends RevisionInput {
  @Matches(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/) requestedDeparture: string;
  @IsString() @Matches(nonBlank) @MaxLength(4096) pickup: string;
  @IsString() @Matches(nonBlank) @MaxLength(4096) dropoff: string;
  @IsString() @Matches(nonBlank) @MaxLength(500) reason: string;
}

export class EditTravellerInput extends TravellerInput {
  @IsInt() @Min(0) @Max(4294967294) revision: number;
}

export class AttendanceInput extends RevisionInput {
  @IsIn(['pending', 'checked_in', 'no_show', 'cancelled']) status: string;
  @IsOptional() @IsString() @Matches(nonBlank) @MaxLength(500) reason?: string;
}

export class KioskCheckoutInput extends CreateBookingInput {
  @IsIn([true]) termsAgreed: true;
}
