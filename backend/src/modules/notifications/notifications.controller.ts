import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { DealerGuard } from '../security/dealer.guard';
import { DealerRequestContext, RequestContext } from '../security/request-context';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';
import { ListNotificationsQueryDto, RegisterWebPushDeviceDto, RemoveWebPushDeviceDto } from './notifications.dto';
import { NotificationsService } from './notifications.service';

type UserRequest = {
  context: RequestContext;
};

type DealerRequest = {
  dealerContext: DealerRequestContext;
};

@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('notifications/web-push-token')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  registerUserWebPushDevice(@Body() body: RegisterWebPushDeviceDto, @Req() req: UserRequest) {
    return this.notificationsService.registerUserWebPushDevice(body, req.context);
  }

  @Delete('notifications/web-push-token')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  removeUserWebPushDevice(@Body() body: RemoveWebPushDeviceDto, @Req() req: UserRequest) {
    return this.notificationsService.removeUserWebPushDevice(body, req.context);
  }

  @Post('dealer/notifications/web-push-token')
  @UseGuards(DealerGuard)
  registerDealerWebPushDevice(@Body() body: RegisterWebPushDeviceDto, @Req() req: DealerRequest) {
    return this.notificationsService.registerDealerWebPushDevice(body, req.dealerContext);
  }

  @Delete('dealer/notifications/web-push-token')
  @UseGuards(DealerGuard)
  removeDealerWebPushDevice(@Body() body: RemoveWebPushDeviceDto, @Req() req: DealerRequest) {
    return this.notificationsService.removeDealerWebPushDevice(body, req.dealerContext);
  }

  @Get('notifications')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  listUserNotifications(@Query() query: ListNotificationsQueryDto, @Req() req: UserRequest) {
    return this.notificationsService.listUserNotifications(query, req.context);
  }

  @Get('notifications/unread-count')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  getUserUnreadCount(@Req() req: UserRequest) {
    return this.notificationsService.getUserUnreadCount(req.context);
  }

  @Patch('notifications/read-all')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  markAllUserNotificationsRead(@Req() req: UserRequest) {
    return this.notificationsService.markAllUserNotificationsRead(req.context);
  }

  @Patch('notifications/:id/read')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('owner', 'office_staff', 'technician')
  markUserNotificationRead(@Param('id') id: string, @Req() req: UserRequest) {
    return this.notificationsService.markUserNotificationRead(id, req.context);
  }

  @Get('dealer/notifications')
  @UseGuards(DealerGuard)
  listDealerNotifications(@Query() query: ListNotificationsQueryDto, @Req() req: DealerRequest) {
    return this.notificationsService.listDealerNotifications(query, req.dealerContext);
  }

  @Get('dealer/notifications/unread-count')
  @UseGuards(DealerGuard)
  getDealerUnreadCount(@Req() req: DealerRequest) {
    return this.notificationsService.getDealerUnreadCount(req.dealerContext);
  }

  @Patch('dealer/notifications/:id/read')
  @UseGuards(DealerGuard)
  markDealerNotificationRead(@Param('id') id: string, @Req() req: DealerRequest) {
    return this.notificationsService.markDealerNotificationRead(id, req.dealerContext);
  }
}
