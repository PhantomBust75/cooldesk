import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { RequestContext } from '../security/request-context';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';
import {
  AppVersionQueryDto,
  HistoryQueryDto,
  PhotoLinkQueryDto,
  RecordStepDto,
  RegisterDeviceDto,
  SubmitLocationsDto,
  UndoStepDto,
  UploadPhotoDto,
} from './technician.dto';
import { TechnicianService, UploadedPhoto } from './technician.service';

type UserRequest = {
  context: RequestContext;
};

// Routes for the Android technician app. Every one is scoped to the signed-in technician
// on the server (QR-04); the app is never trusted to say whose jobs it is asking for.
@Controller()
export class TechnicianController {
  constructor(private readonly technicianService: TechnicianService) {}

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
