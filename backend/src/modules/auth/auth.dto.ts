import { IsEmail, IsNotEmpty, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class TechnicianLoginDto extends LoginDto {
  // Stable id of this phone (Android ID), so the office can tell which phone a technician is using.
  @IsString()
  @Length(8, 64)
  deviceId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string;
}
