import { Module } from '@nestjs/common'
import { CartModule } from '../cart/cart.module'
import { OtpModule } from '../otp/otp.module'
import { SettingsModule } from '../settings/settings.module'
import { TrustModule } from '../trust/trust.module'
import { AccountController } from './account.controller'
import { AuthController } from './auth.controller'
import { CsrfOriginGuard } from './csrf-origin.guard'
import { CustomerAccountService } from './customer-account.service'
import { CustomerAuthGuard, OptionalCustomerAuthGuard } from './customer-auth.guard'
import { CustomerSessionService } from './customer-session.service'
import { TrackController } from './track.controller'
import { TrackService } from './track.service'

@Module({
  imports: [CartModule, OtpModule, SettingsModule, TrustModule],
  controllers: [AuthController, AccountController, TrackController],
  providers: [
    CustomerSessionService,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
    CsrfOriginGuard,
    CustomerAccountService,
    TrackService,
  ],
  exports: [
    CustomerSessionService,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
    CustomerAccountService,
  ],
})
export class CustomerModule {}
