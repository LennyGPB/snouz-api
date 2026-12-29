// PostgreSQL local installé par npm, pour développer et tester sans Neon.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const LOCAL_PORT = 54329;

export async function startLocalPostgres({ dir = 'data/dev', port = LOCAL_PORT, flags = [] } = {}) {
  const databaseDir = resolve(import.meta.dirname, '..', dir);
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'snouz',
    password: 'snouz',
    persistent: true,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: flags,
    onLog: () => {},
    onError: () => {},
  });
  if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
  return pg;
}

if (process.argv[1] === import.meta.filename) {
  const pg = await startLocalPostgres();
  const client = pg.getPgClient();
  await client.connect();
  const found = await client.query("SELECT 1 FROM pg_database WHERE datname = 'snouz'");
  if (!found.rowCount) await client.query('CREATE DATABASE snouz');
  await client.end();
  console.log(`PostgreSQL local prêt : postgresql://snouz:snouz@localhost:${LOCAL_PORT}/snouz`);
  console.log('Laisse cette fenêtre ouverte. Ctrl + C pour arrêter.');
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
