import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPlayer, Limit, type Me } from '../common/gate.guard.js';
import { ActionKey, uuid } from '../common/schemas.js';
import { Auctions } from './auctions.service.js';

const bid = z.strictObject({ amount: z.number().int().min(1).max(100_000_000) });

@Controller('auctions')
export class AuctionsController {
  constructor(private readonly auctions: Auctions) {}

  @Get('current')
  async current(@CurrentPlayer() me: Me) {
    return { auction: await this.auctions.current(me.id) };
  }

  @Get(':id')
  one(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.auctions.one(me.id, id);
  }

  @Limit('offre', 30)
  @HttpCode(200)
  @Post(':id/bid')
  bid(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @ActionKey() key: string, @Body({ schema: bid }) b: z.infer<typeof bid>) {
    return this.auctions.bid(me.id, id, b.amount, key);
  }
}
