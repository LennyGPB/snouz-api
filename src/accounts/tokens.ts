import { Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

const KEY = new TextEncoder().encode(env.JWT_SECRET);
const ISSUER = 'snouz-api';
export const ACCESS_SECONDS = 600;

export type Identity = { email?: string; googleSub?: string; appleSub?: string };

export const hash = (value: string) => createHmac('sha256', env.HASH_SECRET).update(value).digest('base64url');
export const secret = () => randomBytes(32).toString('base64url');
export function same(a: string, b: string) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

@Injectable()
export class Tokens {
  /** Sessions coupées depuis moins longtemps que la vie d'un jeton : refusées sans lire la base. */
  private readonly revoked = new Map<string, number>();

  private sign(payload: JWTPayload, audience: string, seconds: number) {
    return new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuer(ISSUER).setAudience(audience).setIssuedAt().setExpirationTime(`${seconds}s`).sign(KEY);
  }

  private async read(token: string, audience: string) {
    try {
      return (await jwtVerify(token, KEY, { issuer: ISSUER, audience, algorithms: ['HS256'] })).payload;
    } catch {
      return null;
    }
  }

  access(playerId: string, sessionId: string) {
    return this.sign({ sub: playerId, sid: sessionId }, 'app', ACCESS_SECONDS);
  }

  async readAccess(token: string) {
    const p = await this.read(token, 'app');
    if (!p?.sub || typeof p.sid !== 'string' || this.revoked.has(p.sid)) return null;
    return { id: p.sub, sessionId: p.sid };
  }

  /** Identité prouvée, en attente de la date de naissance. Rien n'est écrit dans la base. */
  signup(identity: Identity) {
    return this.sign({ identity }, 'signup', 1800);
  }

  async readSignup(token: string) {
    return ((await this.read(token, 'signup'))?.identity as Identity | undefined) ?? null;
  }

  revoke(sessionIds: string[]) {
    const now = Date.now();
    for (const [id, until] of this.revoked) if (until < now) this.revoked.delete(id);
    for (const id of sessionIds) this.revoked.set(id, now + ACCESS_SECONDS * 1000 + 5000);
  }
}
