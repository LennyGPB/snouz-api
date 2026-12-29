import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Catalog } from '../catalog/catalog.service.js';
import { CurrentPlayer, Limit, Public, type Me } from '../common/gate.guard.js';
import { blobId, cursor, lang, uuid } from '../common/schemas.js';
import { Notices } from '../notices/notices.service.js';
import { Purchases } from '../purchases/purchases.service.js';
import { MeService } from './me.service.js';

const prefs = z
  .strictObject({ lang, notifyBubble: z.boolean(), notifyAuction: z.boolean(), notifyTrades: z.boolean(), avatarBlobId: blobId })
  .partial()
  .refine((p) => Object.keys(p).length > 0);
const device = z.strictObject({ token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]{10,60}\]$/), platform: z.enum(['ios', 'android']) });
const oldDevice = z.strictObject({ token: z.string().max(100) });
const paged = z.strictObject({ cursor });
const purchase = z.strictObject({ store: z.enum(['APPLE', 'GOOGLE']), productId: z.string().min(1).max(100), receipt: z.string().min(10).max(20_000) });

@Controller()
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly notices: Notices,
    private readonly catalog: Catalog,
    private readonly purchases: Purchases,
  ) {}

  /** L'API est debout. Ne touche jamais à la base, pour laisser Neon dormir. */
  @Public()
  @Get('health')
  health() {
    return { ok: true };
  }

  /** Les blobs et les chances, avant même d'avoir un compte. Servi depuis la mémoire. */
  @Public()
  @Get('catalog')
  publicCatalog() {
    return this.catalog.publicView();
  }

  @Get('home')
  home(@CurrentPlayer() me: Me) {
    return this.me.home(me.id);
  }

  @HttpCode(204)
  @Patch('me')
  update(@CurrentPlayer() me: Me, @Body({ schema: prefs }) b: z.infer<typeof prefs>) {
    return this.me.update(me.id, b);
  }

  @HttpCode(204)
  @Limit('telephone', 10)
  @Post('me/devices')
  addDevice(@CurrentPlayer() me: Me, @Body({ schema: device }) b: z.infer<typeof device>) {
    return this.me.addDevice(me.id, b.token, b.platform);
  }

  @HttpCode(204)
  @Delete('me/devices')
  removeDevice(@CurrentPlayer() me: Me, @Body({ schema: oldDevice }) b: z.infer<typeof oldDevice>) {
    return this.me.removeDevice(me.id, b.token);
  }

  @Get('notices')
  list(@CurrentPlayer() me: Me, @Query({ schema: paged }) q: z.infer<typeof paged>) {
    return this.notices.list(me.id, q.cursor);
  }

  @HttpCode(204)
  @Delete('notices')
  async eatAll(@CurrentPlayer() me: Me) {
    await this.notices.eat(me.id);
    await this.me.eatBubbleNotice(me.id);
  }

  @HttpCode(204)
  @Delete('notices/bubble')
  eatBubble(@CurrentPlayer() me: Me) {
    return this.me.eatBubbleNotice(me.id);
  }

  @HttpCode(204)
  @Delete('notices/:id')
  eat(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.notices.eat(me.id, id);
  }

  @Limit('achat', 10)
  @Post('purchases')
  buy(@CurrentPlayer() me: Me, @Body({ schema: purchase }) b: z.infer<typeof purchase>) {
    return this.purchases.open(me.id, b);
  }
}
