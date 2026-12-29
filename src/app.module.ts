import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { AccountsController } from './accounts/accounts.controller.js';
import { Accounts } from './accounts/accounts.service.js';
import { Live } from './accounts/live.js';
import { Mail } from './accounts/mail.js';
import { OAuth } from './accounts/oauth.js';
import { Sessions } from './accounts/sessions.service.js';
import { Tokens } from './accounts/tokens.js';
import { AdminController } from './admin/admin.controller.js';
import { Admin } from './admin/admin.service.js';
import { AuctionsController } from './auctions/auctions.controller.js';
import { Auctions } from './auctions/auctions.service.js';
import { BubblesController } from './bubbles/bubbles.controller.js';
import { Bubbles } from './bubbles/bubbles.service.js';
import { Collection } from './bubbles/collection.service.js';
import { Catalog } from './catalog/catalog.service.js';
import { Clock } from './common/clock.js';
import { ErrorFilter } from './common/error.filter.js';
import { GateGuard } from './common/gate.guard.js';
import { Limiter } from './common/limiter.js';
import { Db } from './db/db.service.js';
import { FriendsController } from './friends/friends.controller.js';
import { Friends } from './friends/friends.service.js';
import { MarketController } from './market/market.controller.js';
import { Market } from './market/market.service.js';
import { Trades } from './market/trades.service.js';
import { MeController } from './me/me.controller.js';
import { MeService } from './me/me.service.js';
import { Notices } from './notices/notices.service.js';
import { Purchases } from './purchases/purchases.service.js';

/** Un seul module : l'API est petite et presque tout se croise autour des blobs et des gouttes. */
@Module({
  controllers: [AccountsController, MeController, BubblesController, FriendsController, MarketController, AuctionsController, AdminController],
  providers: [
    Clock,
    Limiter,
    Db,
    Catalog,
    Tokens,
    Live,
    Sessions,
    Mail,
    OAuth,
    Accounts,
    Bubbles,
    Collection,
    Notices,
    Friends,
    Market,
    Trades,
    Auctions,
    Purchases,
    MeService,
    Admin,
    { provide: APP_GUARD, useClass: GateGuard },
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule {}
