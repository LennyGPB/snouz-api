import { execSync } from 'node:child_process';
import pg from 'pg';
import { startLocalPostgres } from '../scripts/db.mjs';

export const TEST_PORT = 54330;
const url = (db: string) => `postgresql://snouz:snouz@localhost:${TEST_PORT}/${db}`;

/** Un PostgreSQL pour les tests, et une base modèle que chaque fichier copie. */
export default async function start() {
  const server = await startLocalPostgres({ dir: 'data/test', port: TEST_PORT, flags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'] });
  const admin = new pg.Client({ connectionString: url('postgres') });
  await admin.connect();
  const { rows } = await admin.query<{ datname: string }>("SELECT datname FROM pg_database WHERE datname LIKE 't\\_%' OR datname = 'modele'");
  for (const r of rows) await admin.query(`DROP DATABASE "${r.datname}" WITH (FORCE)`);
  await admin.query('CREATE DATABASE modele');
  await admin.end();
  execSync('npx prisma migrate deploy', { env: { ...process.env, DIRECT_DATABASE_URL: url('modele') }, stdio: 'pipe' });
  return () => server.stop();
}
