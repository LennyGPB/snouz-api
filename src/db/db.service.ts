import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../common/errors.js';

export type Tx = Prisma.TransactionClient;

/** Conflits passagers entre deux transactions : on recommence. */
const A_REFAIRE = /40001|40P01|P2034|TransactionWriteConflict|deadlock/i;

@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: env.DATABASE_URL,
        // Peu de connexions, rendues après 10 s : Neon peut s'endormir.
        max: env.NODE_ENV === 'test' ? 10 : 5,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 10_000,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  async tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    for (let essai = 1; ; essai++) {
      try {
        return await this.$transaction(work, { maxWait: 8000, timeout: 10_000 });
      } catch (e) {
        const texte = `${(e as { code?: string }).code ?? ''} ${(e as Error).message ?? ''}`;
        if (essai >= 4 || e instanceof AppError || !A_REFAIRE.test(texte)) throw e;
        await new Promise((r) => setTimeout(r, 20 * essai + Math.random() * 30));
      }
    }
  }

  /**
   * Transaction protégée du double appui. La clé est écrite en premier : un deuxième
   * appel identique attend le premier, puis reçoit la même réponse sans rien refaire.
   */
  async action<T>(playerId: string, key: string, name: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.tx(async (tx) => {
      const neuve = await tx.$executeRaw`
        INSERT INTO "PlayerAction" ("playerId", "key", "name") VALUES (${playerId}::uuid, ${key}, ${name})
        ON CONFLICT DO NOTHING`;
      if (!neuve) {
        const avant = await tx.playerAction.findUniqueOrThrow({ where: { playerId_key: { playerId, key } } });
        if (avant.name !== name) throw new AppError('BAD_REQUEST');
        return avant.response as T;
      }
      const response = await work(tx);
      await tx.playerAction.update({
        where: { playerId_key: { playerId, key } },
        data: { response: (response ?? Prisma.JsonNull) as Prisma.InputJsonValue },
      });
      return response;
    });
  }
}

/** Contrainte unique refusée, vue à travers Prisma ou une requête SQL directe. */
export const isDuplicate = (e: unknown) => /P2002|23505/.test(`${(e as { code?: string })?.code ?? ''} ${JSON.stringify((e as { meta?: unknown })?.meta ?? '')}`);
