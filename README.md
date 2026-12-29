# API de Snouz

NestJS, Prisma et PostgreSQL. Le serveur décide de tout : tirage, solde, prix, dates, droits.

## Lancer en local

```bash
npm install
cp .env.example .env     # puis remplis JWT_SECRET et HASH_SECRET, la commande est dans le fichier
npm run generate         # prépare le client Prisma
npm run db               # PostgreSQL local, à laisser ouvert dans sa fenêtre
```

Dans une deuxième fenêtre :

```bash
npm run migrate          # crée les tables
npm run seed             # 30 blobs, réglages, 4 joueurs d'exemple (développement seulement)
npm run start:dev        # http://localhost:3000
```

Joueurs d'exemple : `lenny@exemple.test`, `nina@exemple.test`, `sami@exemple.test`, `ines@exemple.test`. Mot de passe : `snouz1234`. Ils n'existent qu'en développement.

L'adresse e-mail n'est pas vérifiée pour le moment. Le réglage « Code par e-mail à la place du mot de passe », dans la page admin, remplace le mot de passe par un code à 6 chiffres. En local, ce code s'affiche dans la console. En ligne, il faut `RESEND_API_KEY`.

Page admin : `npm run admin -- lenny@exemple.test`, puis http://localhost:3000/admin.

## Vérifier

```bash
npm run check            # lint, types et tests
npm audit
```

Les tests lancent leur propre PostgreSQL et passent par les vraies routes.

## Sur Neon

`DATABASE_URL` prend l'adresse **avec** `-pooler`, `DIRECT_DATABASE_URL` celle **sans**. Rien d'autre ne change.

```bash
npm run build && npm run migrate && node dist/seed/seed.js && npm run start:prod
```

## Ce qui réveille la base

Neon s'endort après 5 minutes sans requête. Voici tout ce qui peut le réveiller.

| Quoi | Quand | Pourquoi |
|---|---|---|
| Une action d'un joueur | il ouvre l'app ou touche un bouton | c'est le jeu |
| Le renouvellement du jeton | l'app est ouverte et son jeton de 10 min est fini | le jeton de renouvellement est vérifié et changé |
| Le démarrage de l'API | à chaque mise en ligne | relire les enchères prévues pour leurs minuteries |
| La fin d'une enchère | une fois par enchère | donner le blob au gagnant |
| L'ouverture d'une enchère | une fois, seulement si les notifications téléphone sont allumées | trouver qui prévenir |
| La page admin | quand tu l'utilises | lire et écrire |

Ce qui ne le réveille **jamais** : `/health`, `/catalog` une fois en mémoire, le WebSocket et ses signes de vie, le retour des bulles à minuit, l'ouverture du Marché au 3e jour, l'expiration d'un échange. Tout cela se calcule quand le joueur agit. Il n'y a aucun cron.

Le ménage des vieilles données se fait au plus une fois par heure, par lots de 200, juste après l'ouverture de l'app par un joueur : la base est déjà réveillée.

L'API garde 5 connexions au plus, rendues après 10 secondes.

## Une seule instance

L'API garde en mémoire : les limites de débit, les minuteries d'enchère, les connexions en direct, les sessions tout juste coupées, les blobs et les réglages. Pour en lancer plusieurs, il faudrait :

1. partager les limites de débit et les sessions coupées (Redis) ;
2. relayer les messages en direct d'une instance à l'autre (Redis, ou `LISTEN / NOTIFY`, qui empêche Neon de dormir) ;
3. prévenir les autres instances quand l'admin change un réglage ou une enchère.

Les règles du jeu, elles, tiennent déjà : verrous, contraintes et transactions sont dans PostgreSQL. Une enchère réglée par deux instances en même temps ne donnerait toujours qu'un blob.

## Où est quoi

- `src/db/ledger.ts` : les verrous et les seules fonctions qui bougent gouttes et blobs.
- `src/catalog` : blobs, chances et réglages en mémoire, tirage au sort.
- `src/accounts` : connexion, sessions, suppression, direct.
- `src/bubbles`, `friends`, `market`, `auctions`, `notices`, `purchases`, `me`, `admin` : une partie du jeu chacun.
- `prisma/migrations` : les tables, avec les contraintes que Prisma ne sait pas écrire.
