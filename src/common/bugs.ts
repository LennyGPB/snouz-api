import { env } from '../config/env.js';

/**
 * Suivi des bugs, coupé tant que SENTRY_DSN est vide.
 * On envoie à Sentry le nom et la trace, jamais le message ni la requête.
 */
export function reportBug(error: Error & { code?: string }) {
  if (!env.SENTRY_DSN) return;
  const dsn = new URL(env.SENTRY_DSN);
  const project = dsn.pathname.slice(1);
  const event = {
    platform: 'node',
    environment: env.NODE_ENV,
    timestamp: Date.now() / 1000,
    exception: { values: [{ type: error.name, value: error.code ?? '' }] },
    extra: {
      trace: error.stack
        ?.split('\n')
        .filter((l) => /^\s+at /.test(l))
        .slice(0, 20),
    },
  };
  void fetch(`${dsn.protocol}//${dsn.host}/api/${project}/store/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${dsn.username}` },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}
