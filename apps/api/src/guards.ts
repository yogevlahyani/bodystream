import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';
import { AUTH, type Auth, sha256 } from './auth.js';
import { DB, type Db } from './db.js';
import { device } from './schema.js';

/** Who is calling. Every query below takes its user id from here, never from the request. */
export interface Caller {
  userId: string;
  deviceId?: string;
}

type AuthedRequest = Request & { caller?: Caller };

export const Who = createParamDecorator((_: unknown, context: ExecutionContext): Caller => {
  const { caller } = context.switchToHttp().getRequest<AuthedRequest>();
  if (!caller) throw new Error('This route has no guard');
  return caller;
});

/** For people: the phone app's session. */
@Injectable()
export class UserGuard implements CanActivate {
  constructor(@Inject(AUTH) private readonly auth: Auth) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new UnauthorizedException();
    request.caller = { userId: session.user.id };
    return true;
  }
}

/** For devices: a token that can upload blocks for that one device and do nothing else. */
@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    const [found] = await this.db
      .update(device)
      .set({ lastSeenAt: new Date() })
      .where(and(eq(device.tokenHash, sha256(token)), isNull(device.revokedAt)))
      .returning({ id: device.id, userId: device.userId });
    if (!found || found.id !== request.params['device']) throw new UnauthorizedException();
    request.caller = { userId: found.userId, deviceId: found.id };
    return true;
  }
}
