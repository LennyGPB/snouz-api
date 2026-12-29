import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { setup } from './app.setup.js';
import { env, isProd } from './config/env.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  bodyParser: false,
  forceCloseConnections: true,
  logger: new ConsoleLogger({ json: isProd, logLevels: ['log', 'warn', 'error', 'fatal'] }),
});
setup(app);
await app.listen(env.PORT, '0.0.0.0');
