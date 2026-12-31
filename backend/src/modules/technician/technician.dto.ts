import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ServiceItemLineDto } from '../jobs/jobs.dto';

export class LocationPointDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters?: number;

  @IsISO8601()
  recordedAt!: string;
}

export class SubmitLocationsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => LocationPointDto)
  points!: LocationPointDto[];
}

export class RecordStepDto {
  // Created on the phone when the technician taps, so a resend after bad signal is harmless.
  @IsString()
  @Length(8, 120)
  clientActionId!: string;

  @IsEnum(['on_the_way', 'arrived', 'work_started', 'completed', 'cannot_complete'])
  step!: 'on_the_way' | 'arrived' | 'work_started' | 'completed' | 'cannot_complete';

  @IsISO8601()
  recordedAt!: string;

  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @IsLongitude()
  longitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters?: number;

  // completed
  @IsOptional()
  @IsUUID()
  delayReasonId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  paymentAmount?: number;

  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @IsOptional()
  @IsEnum(['collected', 'pending'])
  paymentStatus?: 'collected' | 'pending';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ServiceItemLineDto)
  serviceItems?: ServiceItemLineDto[];

  @IsOptional()
  @IsUUID()
  installedBrandId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  installationCharge?: number;

  // cannot_complete
  @IsOptional()
  @IsUUID()
  reasonId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class UndoStepDto {
  @IsString()
  @Length(8, 120)
  clientActionId!: string;
}

export class UploadPhotoDto {
  @IsString()
  @Length(8, 120)
  clientPhotoId!: string;

  @IsOptional()
  @IsISO8601()
  takenAt?: string;
}

export class PhotoLinkQueryDto {
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  sig!: string;
}

export class RegisterDeviceDto {
  @IsString()
  @Length(8, 64)
  deviceId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  fcmToken!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string;
}

export class AppVersionQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  versionCode!: number;
}

export const HISTORY_STATUSES = ['completed', 'resolved', 'resolved_on_revisit', 'needs_revisit', 'cancelled'] as const;

export class HistoryQueryDto {
  @IsOptional()
  @IsEnum(HISTORY_STATUSES)
  status?: (typeof HISTORY_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class WorkDayDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @IsBoolean()
  isDayOff!: boolean;

  @ValidateIf((o: WorkDayDto) => !o.isDayOff)
  @Matches(HH_MM, { message: 'startTime must be like 09:00' })
  startTime!: string | null;

  @ValidateIf((o: WorkDayDto) => !o.isDayOff)
  @Matches(HH_MM, { message: 'endTime must be like 18:00' })
  endTime!: string | null;
}

export class SaveWorkHoursDto {
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WorkDayDto)
  days!: WorkDayDto[];
}

export class ImportWorkHoursDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500_000)
  csv!: string;
}
