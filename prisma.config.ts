import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Les migrations passent par l'adresse directe, jamais par le pooler.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '',
  },
});
