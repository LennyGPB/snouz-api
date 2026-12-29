import { randomBytes } from 'node:crypto';
import pg from 'pg';

const racine = 'postgresql://snouz:snouz@localhost:54330';
const nom = `t_${randomBytes(6).toString('hex')}`;
const admin = new pg.Client({ connectionString: `${racine}/postgres` });
await admin.connect();
// Une copie à la fois : PostgreSQL refuse de copier une base déjà en cours de copie.
await admin.query('SELECT pg_advisory_lock(42)');
await admin.query(`CREATE DATABASE "${nom}" TEMPLATE modele`);
await admin.end();
process.env.DATABASE_URL = `${racine}/${nom}`;
