import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';
import { RequestCodeDto } from './dto/request-code.dto';
import { VerifyCodeDto } from './dto/verify-code.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto, VerifyRegistrationDto } from './dto/register.dto';
import { ChangePasswordDto, ResetPasswordDto } from './dto/password.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import { UsersService } from '../users/users.service';
import type { JwtPayload } from './strategies/jwt.strategy';

// Per IP. The limits that matter against guessing are per account (OtpService,
// AuthService.checkPassword); these only slow down one address trying many,
// and leave room for visitors sharing a venue's Wi-Fi.
const SENDS_MAIL = Throttle({ default: { limit: 10, ttl: 60_000 } });
const CHECKS_SECRET = Throttle({ default: { limit: 20, ttl: 60_000 } });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
  ) {}

  @Post('register')
  @HttpCode(202)
  @SENDS_MAIL
  async register(@Body() dto: RegisterDto) {
    const { registrationId, code } = await this.auth.register(dto);
    return { ...this.sent(code), registrationId };
  }

  @Post('register/verify')
  @HttpCode(200)
  @CHECKS_SECRET
  verifyRegistration(
    @Body() dto: VerifyRegistrationDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.verifyRegistration(dto.registrationId, dto.code, {
      ...dto,
      userAgent,
    });
  }

  @Post('login')
  @HttpCode(200)
  @CHECKS_SECRET
  login(@Body() dto: LoginDto, @Headers('user-agent') userAgent?: string) {
    return this.auth.login(dto.email, dto.password, { ...dto, userAgent });
  }

  @Post('request-code')
  @HttpCode(202)
  @SENDS_MAIL
  async requestCode(@Body() dto: RequestCodeDto) {
    return this.sent(await this.auth.requestCode(dto.email));
  }

  @Post('verify-code')
  @HttpCode(200)
  @CHECKS_SECRET
  verifyCode(
    @Body() dto: VerifyCodeDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.verifyCode(dto.email, dto.code, { ...dto, userAgent });
  }

  @Post('forgot-password')
  @HttpCode(202)
  @SENDS_MAIL
  async forgotPassword(@Body() dto: RequestCodeDto) {
    return this.sent(await this.auth.forgotPassword(dto.email));
  }

  @Post('reset-password')
  @HttpCode(200)
  @CHECKS_SECRET
  resetPassword(
    @Body() dto: ResetPasswordDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.resetPassword(dto.email, dto.code, dto.password, {
      ...dto,
      userAgent,
    });
  }

  @Post('change-password')
  @HttpCode(204)
  @CHECKS_SECRET
  @UseGuards(JwtAuthGuard)
  changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(
      user.sub,
      user.sid,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async logout(@CurrentUser() user: JwtPayload) {
    if (user.sid) await this.sessions.end(user.sid);
  }

  /** Every device but this one. */
  @Post('logout-others')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async logoutOthers(@CurrentUser() user: JwtPayload) {
    return { ended: await this.sessions.endAll(user.sub, user.sid) };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@CurrentUser() user: JwtPayload) {
    return this.users.findAccount(user.sub);
  }

  // The code itself only leaves the server with AUTH_ECHO_CODES=true, which
  // env.validation refuses in production: whoever can read it can sign in as
  // anyone.
  private sent(code: string): { status: string; devCode?: string } {
    const echo = this.config.get<string>('AUTH_ECHO_CODES') === 'true';
    return { status: 'sent', ...(echo && { devCode: code }) };
  }
}
