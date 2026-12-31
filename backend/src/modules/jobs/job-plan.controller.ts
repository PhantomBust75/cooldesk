import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { RequestContext } from '../security/request-context';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';
import { GeocodingService } from '../../shared/geocoding.service';
import { AddressSearchQueryDto, CreateTaskTypeDto, SaveJobPlanDto, UpdateTaskTypeDto } from './job-plan.dto';
import { JobPlanService } from './job-plan.service';

type UserRequest = { context: RequestContext };

// Task catalog (TSK-01) and each job's tasks and map pin (POR-01, POR-02, TSK-02 to TSK-04). Office only.
@Controller()
@UseGuards(TenantGuard, RolesGuard)
@Roles('owner', 'office_staff')
export class JobPlanController {
  constructor(
    private readonly plans: JobPlanService,
    private readonly geocoding: GeocodingService,
  ) {}

  @Get('office/address-search/status')
  addressSearchStatus() {
    return this.geocoding.status();
  }

  @Get('office/address-search')
  async addressSearch(@Query() query: AddressSearchQueryDto) {
    return { results: await this.geocoding.search(query.q) };
  }

  @Get('office/task-types')
  listTaskTypes(@Req() req: UserRequest) {
    return this.plans.listTaskTypes(req.context);
  }

  @Post('office/task-types')
  createTaskType(@Body() body: CreateTaskTypeDto, @Req() req: UserRequest) {
    return this.plans.createTaskType(body, req.context);
  }

  @Patch('office/task-types/:id')
  updateTaskType(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: UpdateTaskTypeDto, @Req() req: UserRequest) {
    return this.plans.updateTaskType(id, body, req.context);
  }

  @Get('office/jobs/:id/plan')
  getPlan(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.plans.getPlan(id, req.context);
  }

  @Put('office/jobs/:id/plan')
  savePlan(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: SaveJobPlanDto, @Req() req: UserRequest) {
    return this.plans.savePlan(
      id,
      { latitude: body.latitude ?? null, longitude: body.longitude ?? null, taskTypeIds: body.taskTypeIds },
      req.context,
    );
  }
}
