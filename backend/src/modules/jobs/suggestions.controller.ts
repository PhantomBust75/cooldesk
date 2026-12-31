import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApproveSuggestionDto, QueueMoveDto, ReorderQueueDto } from './suggestions.dto';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';
import { RequestContext } from '../security/request-context';
import { SuggestionsService } from './suggestions.service';

type UserRequest = { context: RequestContext };

@Controller()
@UseGuards(TenantGuard, RolesGuard)
@Roles('owner', 'office_staff')
export class SuggestionsController {
  constructor(private readonly suggestions: SuggestionsService) {}

  @Get('office/jobs/:id/suggestions')
  suggest(@Param('id', ParseUUIDPipe) id: string, @Req() req: UserRequest) {
    return this.suggestions.suggest(id, req.context);
  }

  @Post('office/jobs/:id/approve-suggestion')
  approve(@Param('id', ParseUUIDPipe) id: string, @Body() body: ApproveSuggestionDto, @Req() req: UserRequest) {
    return this.suggestions.approve(id, body.technicianId, req.context);
  }

  @Get('office/technicians/:id/queue')
  queue(@Param('id', ParseUUIDPipe) id: string, @Req() req: UserRequest) {
    return this.suggestions.technicianQueue(id, req.context);
  }

  @Post('office/technicians/:id/queue/reorder')
  reorder(@Param('id', ParseUUIDPipe) id: string, @Body() body: ReorderQueueDto, @Req() req: UserRequest) {
    return this.suggestions.reorderQueue(id, body.jobId, body.direction, req.context);
  }

  @Post('office/jobs/:id/queue-move')
  queueMove(@Param('id', ParseUUIDPipe) id: string, @Body() body: QueueMoveDto, @Req() req: UserRequest) {
    return this.suggestions.queueMove(id, body.technicianId, req.context);
  }
}
