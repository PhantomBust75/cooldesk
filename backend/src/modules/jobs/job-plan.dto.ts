import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateTaskTypeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  standardMinutes!: number;
}

export class UpdateTaskTypeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  standardMinutes?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// A pin is both numbers or neither: one without the other is refused.
const hasPin = (o: { latitude?: number | null; longitude?: number | null }) =>
  (o.latitude ?? null) !== null || (o.longitude ?? null) !== null;

export class AddressSearchQueryDto {
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  q!: string;
}

export class SaveJobPlanDto {
  @ValidateIf(hasPin)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number | null;

  @ValidateIf(hasPin)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number | null;

  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  taskTypeIds!: string[];
}
