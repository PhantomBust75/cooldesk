import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class ListNotificationsQueryDto {
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  unreadOnly?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RegisterWebPushDeviceDto {
  @IsUUID('4')
  installationId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token!: string;
}

export class RemoveWebPushDeviceDto {
  @IsUUID('4')
  installationId!: string;
}
