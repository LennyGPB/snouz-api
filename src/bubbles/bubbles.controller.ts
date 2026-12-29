import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentPlayer, Limit, type Me } from '../common/gate.guard.js';
import { ActionKey, blobId, uuid } from '../common/schemas.js';
import { Bubbles } from './bubbles.service.js';
import { Collection } from './collection.service.js';

@Controller()
export class BubblesController {
  constructor(
    private readonly bubbles: Bubbles,
    private readonly collection: Collection,
  ) {}

  @Limit('bulle', 20)
  @Post('bubbles/open')
  open(@CurrentPlayer() me: Me, @ActionKey() key: string) {
    return this.bubbles.open(me.id, key);
  }

  @Get('collection')
  mine(@CurrentPlayer() me: Me) {
    return this.collection.mine(me.id);
  }

  @Get('collection/:blobId')
  sheet(@CurrentPlayer() me: Me, @Param('blobId', { schema: blobId }) id: string) {
    return this.collection.sheet(me.id, id);
  }

  @Limit('relacher', 30)
  @HttpCode(200)
  @Post('copies/:id/release')
  release(@CurrentPlayer() me: Me, @Param('id', { schema: uuid }) id: string, @ActionKey() key: string) {
    return this.bubbles.release(me.id, id, key);
  }
}
