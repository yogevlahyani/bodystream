import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { AUTH, type Auth } from './auth.js';
import type { Env } from './env.js';
import type { Storage } from './storage.js';

export async function createApp(env: Env, storage?: Storage) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(env, storage), {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  app.use(helmet());
  // better-auth reads the body itself, so it goes before the parsers.
  app.use('/api/auth', toNodeHandler(app.get<Auth>(AUTH)));
  app.use(express.json({ limit: '16kb' }));
  app.use('/v1/blocks', express.raw({ type: 'application/gzip', limit: '4mb' }));
  app.enableShutdownHooks();
  return app;
}
