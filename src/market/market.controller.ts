import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPlayer, Limit, type Me } from '../common/gate.guard.js';
import { ActionKey, cursor, uuid } from '../common/schemas.js';
import { Market } from './market.service.js';
import { Trades } from './trades.service.js';

const list = z.strictObject({ filter: z.enum(['ALL', 'COMMON', 'RARE', 'TOP']).default('ALL'), cursor });
const sell = z.strictObject({ copyId: uuid, price: z.number().int().min(1).max(10_000_000) });
const propose = z.strictObject({ friendId: uuid, offeredCopyId: uuid, wantedCopyId: uuid });
const paged = z.strictObject({ cursor });

@Controller()
export class MarketController {
  constructor(
    private readonly market: Market,
    private readonly trades: Trades,
  ) {}

  @Get('market')
  list(@CurrentPlayer() me: Me, @Query({ schema: list }) q: z.infer<typeof list>) {
    return this.market.list(me.id, q.filter, q.cursor);
  }

  @Get('market/sales')
  sales(@CurrentPlayer() me: Me) {
    return this.market.sales(me.id);
  }

  @Limit('vendre', 20)
  @Post('market')
  sell(@CurrentPlayer() me: Me, @ActionKey() key: string, @Body({ schema: sell }) b: z.infer<typeof sell>) {
    return this.market.sell(me.id, b.copyId, b.price, key);
  }

  @Limit('acheter', 20)
  @HttpCode(200)
  @Post('market/:id/buy')
  buy(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @ActionKey() key: string) {
    return this.market.buy(me.id, id, key);
  }

  @Limit('recuperer', 40)
  @HttpCode(200)
  @Post('market/:id/claim')
  claim(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @ActionKey() key: string) {
    return this.market.claim(me.id, id, key);
  }

  @HttpCode(204)
  @Delete('market/:id')
  withdraw(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.market.withdraw(me.id, id);
  }

  @Get('trades')
  received(@CurrentPlayer() me: Me, @Query({ schema: paged }) q: z.infer<typeof paged>) {
    return this.trades.received(me.id, q.cursor);
  }

  @Limit('proposer', 10)
  @Post('trades')
  propose(@CurrentPlayer() me: Me, @ActionKey() key: string, @Body({ schema: propose }) b: z.infer<typeof propose>) {
    return this.trades.propose(me.id, b.friendId, b.offeredCopyId, b.wantedCopyId, key);
  }

  @Limit('accepter', 20)
  @HttpCode(200)
  @Post('trades/:id/accept')
  accept(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @ActionKey() key: string) {
    return this.trades.accept(me.id, id, key);
  }

  @HttpCode(204)
  @Post('trades/:id/refuse')
  refuse(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.trades.refuse(me.id, id);
  }

  @HttpCode(204)
  @Delete('trades/:id')
  cancel(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.trades.cancel(me.id, id);
  }
}
