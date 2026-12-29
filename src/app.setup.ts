import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Live } from './accounts/live.js';
import { env, isProd } from './config/env.js';

/** Réglages communs au vrai serveur et aux tests. */
export function setup(app: NestExpressApplication) {
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], styleSrc: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
      },
      strictTransportSecurity: isProd ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.useBodyParser('json', { limit: '32kb' });
  app.useBodyParser('urlencoded', { limit: '16kb', extended: false });
  if (env.CORS_ORIGINS.length) {
    app.enableCors({ origin: env.CORS_ORIGINS, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['authorization', 'content-type', 'idempotency-key'], maxAge: 86_400 });
  }
  app.enableShutdownHooks();
  app.get(Live).attach(app.getHttpServer());
  return app;
}
