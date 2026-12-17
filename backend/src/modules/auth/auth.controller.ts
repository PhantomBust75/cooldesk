import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto, TechnicianLoginDto } from './auth.dto';
import { RequestContext } from '../security/request-context';
import { Roles } from '../security/roles.decorator';
import { RolesGuard } from '../security/roles.guard';
import { TenantGuard } from '../security/tenant.guard';

type UserRequest = {
  context: RequestContext;
};

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body);
  }

  @Post('technician/login')
  technicianLogin(@Body() body: TechnicianLoginDto) {
    return this.authService.technicianLogin(body);
  }

  @Post('technician/logout')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('technician')
  technicianLogout(@Req() req: UserRequest) {
    return this.authService.technicianLogout(req.context);
  }
}
