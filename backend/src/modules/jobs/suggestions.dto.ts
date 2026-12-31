import { IsIn, IsUUID } from 'class-validator';

export class ApproveSuggestionDto {
  @IsUUID('4')
  technicianId!: string;
}

export class ReorderQueueDto {
  @IsUUID('4')
  jobId!: string;

  @IsIn(['up', 'down'])
  direction!: 'up' | 'down';
}

export class QueueMoveDto {
  @IsUUID('4')
  technicianId!: string;
}
