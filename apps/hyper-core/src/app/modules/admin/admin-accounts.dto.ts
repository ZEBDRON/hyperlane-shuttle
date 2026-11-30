import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PaginationDto } from '../../shared/http/pagination.dto';

export const administratorRoles = ['super_admin', 'airport_admin', 'dispatcher', 'read_only'] as const;
export type AdministratorRole = typeof administratorRoles[number];

export class AdministratorQuery extends PaginationDto {
  override pageSize = 15;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsIn(administratorRoles) role?: AdministratorRole;
  @IsOptional() @IsIn(['true', 'false']) active?: string;
}

export class CreateAdministratorInput {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Matches(/\S/) @MaxLength(255) fullName!: string;
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail() @MaxLength(255) email!: string;
  @IsIn(administratorRoles) role!: AdministratorRole;
}

export class UpdateAdministratorInput {
  @IsIn(administratorRoles) role!: AdministratorRole;
  @IsBoolean() active!: boolean;
}
