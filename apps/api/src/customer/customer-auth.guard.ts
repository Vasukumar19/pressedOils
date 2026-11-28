import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { type ActiveCustomerAuth, CustomerSessionService } from './customer-session.service'

export type CustomerAuthedRequest = Request & { customerAuth?: ActiveCustomerAuth }

@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(private readonly sessionService: CustomerSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp()
    const req = http.getRequest<CustomerAuthedRequest>()
    const res = http.getResponse<Response>()
    const auth = await this.sessionService.resolveFromRequest(req, res)
    if (!auth) {
      throw new UnauthorizedException('Please sign in with your mobile number to continue')
    }
    req.customerAuth = auth
    return true
  }
}

@Injectable()
export class OptionalCustomerAuthGuard implements CanActivate {
  constructor(private readonly sessionService: CustomerSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp()
    const req = http.getRequest<CustomerAuthedRequest>()
    const res = http.getResponse<Response>()
    const auth = await this.sessionService.resolveFromRequest(req, res)
    if (auth) {
      req.customerAuth = auth
    }
    return true
  }
}
