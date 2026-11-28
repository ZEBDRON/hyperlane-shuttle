import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PaginationDto } from '../../shared/http/pagination.dto';

export class AdminScopeQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) date?: string;
  @IsOptional() @IsIn(['shuttle']) serviceMode?: string;
}

export class AdminBookingsQuery extends PaginationDto {
  override pageSize = 15;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) date?: string;
  @IsOptional() @IsIn(['shuttle']) serviceMode?: string;
  @IsOptional() @IsIn(['pending_payment', 'pending_confirmation', 'confirmed', 'rejected', 'cancelled', 'completed', 'no_show']) status?: string;
  @IsOptional() @Matches(/^[1-9]\d{0,9}$/) cityId?: string;
  @IsOptional() @Matches(/^[1-9]\d{0,9}$/) tripId?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MaxLength(200) q?: string;
}
