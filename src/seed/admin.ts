import { Db } from '../db/db.service.js';

// Donne le rôle admin à un compte qui existe déjà : npm run admin -- adresse@exemple.fr
const email = process.argv[2]?.trim().toLowerCase();
const db = new Db();
const done = email ? await db.player.updateMany({ where: { email }, data: { role: 'ADMIN' } }) : { count: 0 };
console.log(done.count ? 'Ce compte est admin.' : 'Aucun compte avec cet e-mail. Inscris-toi d’abord dans l’app.');
await db.$disconnect();
process.exitCode = done.count ? 0 : 1;
