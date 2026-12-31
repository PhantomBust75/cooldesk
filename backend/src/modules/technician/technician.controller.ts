import {
  Body,
  Controller,
  Get,
  Header,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Sse,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { interval, map, merge, Observable } from 'rxjs';
import { RequestContext } from '../security/request-context';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';
import {
  AppVersionQueryDto,
  HistoryQueryDto,
  ImportWorkHoursDto,
  LocationPointDto,
  PhotoLinkQueryDto,
  RecordStepDto,
  RegisterDeviceDto,
  SaveWorkHoursDto,
  SubmitLocationsDto,
  UndoStepDto,
  UploadPhotoDto,
} from './technician.dto';
import { LiveLocationService } from './live-location.service';
import { TechnicianService, UploadedPhoto } from './technician.service';
import { WorkHoursService } from './work-hours.service';

type UserRequest = {
  context: RequestContext;
};

// Routes for the Android technician app. Every one is scoped to the signed-in technician
// on the server (QR-04); the app is never trusted to say whose jobs it is asking for.
@Controller()
export class TechnicianController {
  constructor(
    private readonly technicianService: TechnicianService,
    private readonly live: LiveLocationService,
    private readonly workHours: WorkHoursService,
  ) {}

  @Get('technician/config')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  getConfig(@Req() req: UserRequest) {
    return this.technicianService.getConfig(req.context);
  }

  @Get('technician/shift')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  getShift(@Req() req: UserRequest) {
    return this.technicianService.getShift(req.context);
  }

  @Post('technician/shift/start')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  startShift(@Req() req: UserRequest) {
    return this.technicianService.startShift(req.context);
  }

  @Post('technician/shift/end')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  endShift(@Req() req: UserRequest) {
    return this.technicianService.endShift(req.context);
  }

  @Post('technician/locations')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  submitLocations(@Body() body: SubmitLocationsDto, @Req() req: UserRequest) {
    return this.technicianService.submitLocations(body, req.context);
  }

  @Post('technician/locations/live')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  liveLocation(@Body() body: LocationPointDto, @Req() req: UserRequest) {
    return this.technicianService.recordLiveLocation(body, req.context);
  }

  @Get('technician/my-jobs')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  listMyJobs(@Req() req: UserRequest) {
    return this.technicianService.listMyJobs(req.context);
  }

  // Declared before :id so "history" is not read as a job id.
  @Get('technician/my-jobs/history')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  listHistory(@Query() query: HistoryQueryDto, @Req() req: UserRequest) {
    return this.technicianService.listHistory(query, req.context);
  }

  @Get('technician/my-jobs/:id')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  getMyJob(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.technicianService.getMyJob(id, req.context);
  }

  @Post('technician/my-jobs/:id/steps')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  recordStep(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: RecordStepDto,
    @Req() req: UserRequest,
  ) {
    return this.technicianService.recordStep(id, body, req.context);
  }

  @Post('technician/my-jobs/:id/steps/undo')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  undoStep(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UndoStepDto,
    @Req() req: UserRequest,
  ) {
    return this.technicianService.undoStep(id, body, req.context);
  }

  @Post('technician/my-jobs/:id/photos')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  @UseInterceptors(FileInterceptor('photo', { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  uploadPhoto(
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: UploadedPhoto | undefined,
    @Body() body: UploadPhotoDto,
    @Req() req: UserRequest,
  ) {
    return this.technicianService.uploadPhoto(id, file, body, req.context);
  }

  @Get('technician/my-jobs/:id/photos')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  listMyJobPhotos(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.technicianService.listMyJobPhotos(id, req.context);
  }

  @Get('office/jobs/:id/photos')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  listJobPhotos(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.technicianService.listJobPhotos(id, req.context);
  }

  @Get('office/technicians/live')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  listLiveLocations(@Req() req: UserRequest) {
    return this.technicianService.listLiveLocations(req.context);
  }

  // Positions of technicians on the way to a job, pushed to the live map as they arrive. A ping every
  // 20 seconds keeps the connection open through proxies that close quiet ones.
  @Sse('office/technicians/live/stream')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  liveStream(@Req() req: UserRequest): Observable<MessageEvent> {
    return merge(
      this.live.stream(req.context.organizationId).pipe(
        map((p) => ({
          type: 'position',
          data: { technicianId: p.technicianId, latitude: p.latitude, longitude: p.longitude, recordedAt: p.recordedAt },
        })),
      ),
      interval(20_000).pipe(map(() => ({ type: 'ping', data: {} }))),
    );
  }

  // Working hours and days off (POR-03): entered by the office, one technician at a time or as a CSV.
  @Get('office/technicians/:id/work-hours')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  getWorkHours(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.workHours.get(id, req.context);
  }

  @Put('office/technicians/:id/work-hours')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  saveWorkHours(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: SaveWorkHoursDto, @Req() req: UserRequest) {
    return this.workHours.replace(id, body.days, req.context);
  }

  @Post('office/technicians/work-hours/import')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  importWorkHours(@Body() body: ImportWorkHoursDto, @Req() req: UserRequest) {
    return this.workHours.importCsv(body.csv, req.context);
  }

  @Get('office/jobs/:id/route')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  getJobRoute(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: UserRequest) {
    return this.technicianService.getJobRoute(id, req.context);
  }

  // No login: the web app shows these in <img> tags, so the link's own signature is the permission.
  // A photo never changes, so browsers may keep it for a week instead of asking Drive again.
  @Get('photos/:id')
  @Header('Cache-Control', 'private, max-age=604800, immutable')
  async photoFile(@Param('id', new ParseUUIDPipe()) id: string, @Query() query: PhotoLinkQueryDto) {
    const photo = await this.technicianService.photoFile(id, query.sig);
    return new StreamableFile(photo.buffer, { type: photo.contentType, disposition: 'inline', length: photo.buffer.length });
  }

  @Put('technician/device')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  registerDevice(@Body() body: RegisterDeviceDto, @Req() req: UserRequest) {
    return this.technicianService.registerDevice(body, req.context);
  }

  // Public on purpose: the app checks for updates before anyone is signed in.
  @Get('app/version')
  appVersion(@Query() query: AppVersionQueryDto) {
    return this.technicianService.appVersion(query.versionCode);
  }

  // Same pattern as the other internal scans: called by the external scheduler.
  @Post('internal/technician/maintenance')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff')
  runMaintenance(@Req() req: UserRequest) {
    return this.technicianService.runMaintenance(req.context);
  }
}
