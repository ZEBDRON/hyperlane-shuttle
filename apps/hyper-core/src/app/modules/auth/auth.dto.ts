import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trimmed = Transform(({ value }) => typeof value === 'string' ? value.trim() : value);
export type OtpChannel = 'email' | 'phone';

export class LoginInput {
  @trimmed @IsEmail() @MaxLength(255) email: string;
  @IsString() @MinLength(1) @MaxLength(1024) password: string;
}

export class RegisterInput extends LoginInput {
  @trimmed @IsString() @MinLength(1) @MaxLength(255) fullName: string;
  @trimmed @Matches(/^\+?[\d ().-]{7,32}$/) phone: string;
}

export class CustomerRegisterInput {
  @trimmed @IsString() @MinLength(1) @MaxLength(255) fullName: string;
  @trimmed @IsEmail() @MaxLength(255) email: string;
  @trimmed @Matches(/^\+?[\d ().-]{7,32}$/) phone: string;
}

export class DriverOtpRequestInput {
  @trimmed @IsString() @MinLength(1) @MaxLength(255) identifier: string;
}

export class OtpRequestInput extends DriverOtpRequestInput {
  @IsIn(['email', 'phone']) channel: OtpChannel;
}

export class OtpVerifyInput {
  @Matches(/^[a-f0-9]{32}$/) challengeId: string;
  @Matches(/^\d{6}$/) code: string;
}

export class ProfileInput {
  @trimmed @IsString() @MinLength(1) @MaxLength(255) fullName: string;
  @IsOptional() @trimmed @IsString() @MaxLength(255) companyName?: string;
  @IsOptional() @trimmed @IsString() @MaxLength(4096) address?: string;
  @IsOptional() @trimmed @Matches(/^\+?[\d ().-]{7,32}$/) altPhone?: string;
}

export class PasswordInput {
  @IsString() @MinLength(1) @MaxLength(1024) currentPassword: string;
  @IsString() @MaxLength(72) newPassword: string;
}

export class ActiveAccountInput {
  @IsBoolean() active: boolean;
}
