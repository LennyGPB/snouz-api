import { Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Catalog } from '../catalog/catalog.service.js';
import { AppError } from '../common/errors.js';
import { env } from '../config/env.js';
import type { Identity } from './tokens.js';

const GOOGLE = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const APPLE = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));

/** Vérifie les jetons de Google et d'Apple. Coupé tant que le réglage et les clés ne sont pas là. */
@Injectable()
export class OAuth {
  constructor(private readonly catalog: Catalog) {}

  async identity(provider: 'google' | 'apple', token: string, nonce: string): Promise<Identity> {
    const { features } = await this.catalog.publicView();
    if (!features[provider]) throw new AppError('FEATURE_OFF');
    try {
      const { payload } =
        provider === 'google'
          ? await jwtVerify(token, GOOGLE, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: env.GOOGLE_CLIENT_IDS })
          : await jwtVerify(token, APPLE, { issuer: 'https://appleid.apple.com', audience: env.APPLE_BUNDLE_ID });
      if (!payload.sub || payload.nonce !== nonce) throw new Error('jeton');
      return provider === 'google' ? { googleSub: payload.sub } : { appleSub: payload.sub };
    } catch {
      throw new AppError('UNAUTHENTICATED');
    }
  }
}
