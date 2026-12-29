import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentPlayer, Limit, type Me } from '../common/gate.guard.js';
import { uuid } from '../common/schemas.js';
import { Friends } from './friends.service.js';

const add = z.strictObject({
  code: z
    .string()
    .max(40)
    .transform((c) => c.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{1,8}-[A-Z0-9]{4}$/)),
});
const report = z.strictObject({ reason: z.enum(['NAME', 'CHEATING', 'TRADE_SPAM', 'OTHER']) });
const HOUR = 3_600_000;

@Controller()
export class FriendsController {
  constructor(private readonly friends: Friends) {}

  @Get('friends')
  list(@CurrentPlayer() me: Me) {
    return this.friends.list(me.id);
  }

  @Limit('code-ami', 10, HOUR / 4)
  @Post('friends')
  add(@CurrentPlayer() me: Me, @Body({ schema: add }) b: z.infer<typeof add>) {
    return this.friends.addByCode(me.id, b.code);
  }

  @Limit('visite', 40)
  @HttpCode(200)
  @Post('friends/:id/visit')
  visit(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.friends.visit(me.id, id);
  }

  @HttpCode(204)
  @Delete('friends/:id')
  remove(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.friends.remove(me.id, id);
  }

  @Get('blocks')
  blocked(@CurrentPlayer() me: Me) {
    return this.friends.blocked(me.id);
  }

  @HttpCode(204)
  @Limit('blocage', 20)
  @Post('players/:id/block')
  block(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.friends.block(me.id, id);
  }

  @HttpCode(204)
  @Delete('players/:id/block')
  unblock(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string) {
    return this.friends.unblock(me.id, id);
  }

  @HttpCode(204)
  @Limit('signalement', 10, HOUR)
  @Post('players/:id/report')
  report(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @Body({ schema: report }) b: z.infer<typeof report>) {
    return this.friends.report(me.id, id, b.reason);
  }
}
