import 'dotenv/config';
import { z } from 'zod';

const vide = (v: unknown) => (v === '' ? undefined : v);
const texte = z.preprocess(vide, z.string().optional());
const liste = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.string().startsWith('postgres'),
    JWT_SECRET: z.string().min(32),
    HASH_SECRET: z.string().min(32),
    CORS_ORIGINS: liste,
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    RESEND_API_KEY: texte,
    EMAIL_FROM: z.string().default('Snouz <bonjour@exemple.fr>'),
    GOOGLE_CLIENT_IDS: liste,
    APPLE_BUNDLE_ID: texte,
    PURCHASE_PRODUCT_ID: texte,
    APPLE_ENVIRONMENT: z.enum(['Production', 'Sandbox']).default('Production'),
    ANDROID_PACKAGE_NAME: texte,
    GOOGLE_SERVICE_ACCOUNT_JSON: texte,
    EXPO_ACCESS_TOKEN: texte,
    SENTRY_DSN: texte,
  })
  .refine((e) => e.JWT_SECRET !== e.HASH_SECRET, 'JWT_SECRET et HASH_SECRET doivent être différents')
  .refine((e) => e.NODE_ENV !== 'production' || e.RESEND_API_KEY, 'RESEND_API_KEY est obligatoire en production');

const lu = schema.safeParse(process.env);
if (!lu.success) {
  // Les noms des variables fautives seulement, jamais leur valeur.
  const fautes = lu.error.issues.map((i) => `- ${i.path.join('.') || 'réglage'} : ${i.message}`);
  throw new Error(`Variables d'environnement invalides :\n${fautes.join('\n')}`);
}

export const env = lu.data;
export const isProd = env.NODE_ENV === 'production';
