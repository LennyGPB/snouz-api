import { Injectable, Logger } from '@nestjs/common';
import { Live } from '../accounts/live.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { page, readCursor } from '../common/schemas.js';
import { env } from '../config/env.js';
import { Db, type Tx } from '../db/db.service.js';
import type { NoticeType } from '../generated/prisma/client.js';
import { PUSH } from './texts.js';

/** Jamais de nom ici : seulement l'identifiant, pour ne rien garder d'un compte supprimé. */
export type NoticeData = { playerId?: string; blobId?: string; otherBlobId?: string; drops?: number; earned?: boolean };
export type Avis = { to: string; type: NoticeType; data: NoticeData };
const PAGE = 30;

@Injectable()
export class Notices {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly db: Db,
    private readonly live: Live,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
  ) {}

  /** Dans la transaction de l'action. L'envoi en direct se fait après, avec `announce`. */
  async write(tx: Tx, avis: Avis[]) {
    const createdAt = this.clock.now();
    if (avis.length) await tx.notice.createMany({ data: avis.map((a) => ({ playerId: a.to, type: a.type, data: a.data, createdAt })) });
  }

  announce(avis: Avis[]) {
    for (const a of avis) this.live.send(a.to, { type: 'notice', kind: a.type });
    void this.push(avis).catch(() => this.logger.warn('Envoi vers les téléphones impossible'));
  }

  async list(playerId: string, cursor?: string) {
    const c = readCursor(cursor);
    const rows = await this.db.notice.findMany({
      where: { playerId, ...(c && { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      select: { id: true, type: true, data: true, createdAt: true },
    });
    const { items, next } = page(rows, PAGE);
    const ids = [...new Set(items.map((n) => (n.data as NoticeData).playerId).filter((x) => x !== undefined))];
    const people = new Map((await this.db.player.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatarBlobId: true } })).map((p) => [p.id, p]));
    return {
      next,
      items: items.map((n) => {
        const data = n.data as NoticeData;
        const who = data.playerId ? people.get(data.playerId) : undefined;
        return { ...n, data: { ...data, name: data.playerId ? (who?.name ?? null) : undefined, avatarBlobId: who?.avatarBlobId } };
      }),
    };
  }

  /** Avale une notification, ou toutes. */
  async eat(playerId: string, id?: string) {
    await this.db.notice.deleteMany({ where: { playerId, ...(id && { id }) } });
  }

  /** Envoi vers les téléphones, coupé tant que le réglage et la clé Expo ne sont pas là. */
  private async push(avis: Avis[]) {
    if (!avis.length || !(await this.catalog.publicView()).features.push) return;
    const players = await this.db.player.findMany({
      where: { id: { in: avis.map((a) => a.to) }, notifyTrades: true },
      select: { id: true, lang: true, devices: { select: { token: true } } },
    });
    const messages = avis.flatMap((a) => {
      const p = players.find((x) => x.id === a.to);
      const texte = p && PUSH[p.lang === 'en' ? 'en' : 'fr'][a.type];
      return texte ? p.devices.map((d) => ({ to: d.token, ...texte, data: { type: a.type } })) : [];
    });
    await this.sendPush(messages);
  }

  async sendPush(messages: { to: string; title: string; body: string }[]) {
    for (let i = 0; i < messages.length; i += 100) {
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` },
        body: JSON.stringify(messages.slice(i, i + 100)),
        signal: AbortSignal.timeout(10_000),
      });
    }
  }
}
