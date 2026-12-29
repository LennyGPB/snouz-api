import { CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { env } from '../config/env.js';
import { Tokens } from '../accounts/tokens.js';
import { AppError } from './errors.js';
import { Limiter } from './limiter.js';

export type Me = { id: string; sessionId: string };
type Req = Request & { me?: Me };
type Limite = { name: string; max: number; windowMs: number };

const PUBLIC = 'public';
const LIMIT = 'limit';
const MINUTE = 60_000;

/** Route ouverte sans connexion. Toutes les autres demandent un jeton. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Limite plus stricte, comptée par joueur s'il est connecté, et toujours par adresse. */
export const Limit = (name: string, max: number, windowMs = MINUTE) => SetMetadata(LIMIT, { name, max, windowMs } satisfies Limite);

export const CurrentPlayer = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().me);

@Injectable()
export class GateGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: Tokens,
    private readonly limiter: Limiter,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Req>();
    const targets = [ctx.getHandler(), ctx.getClass()];
    const limite = this.reflector.getAllAndOverride<Limite | undefined>(LIMIT, targets);
    // Une même adresse peut abriter plusieurs joueurs (école, 4G) : marge plus large.
    const large = env.NODE_ENV === 'test' ? 100 : 1;
    this.limiter.hit(`ip:${req.ip}`, 300 * large, MINUTE);
    if (limite) this.limiter.hit(`ip:${limite.name}:${req.ip}`, limite.max * 3 * large, limite.windowMs);

    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const [type, token] = (req.headers.authorization ?? '').split(' ');
    const me = type === 'Bearer' && token ? await this.tokens.readAccess(token) : null;
    if (!me) throw new AppError('UNAUTHENTICATED');
    req.me = me;
    this.limiter.hit(`p:${me.id}`, 120, MINUTE);
    if (limite) this.limiter.hit(`p:${limite.name}:${me.id}`, limite.max, limite.windowMs);
    return true;
  }
}
