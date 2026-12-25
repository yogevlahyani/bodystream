import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { AUTH, type Auth, type createAuth, mcpUrl } from './auth.js';
import type { Env } from './env.js';
import { Mcp } from './mcp.js';
import type { Storage } from './storage.js';

export async function createApp(
  env: Env,
  storage?: Storage,
  fetchClientMetadata?: Parameters<typeof createAuth>[3],
) {
  const module = AppModule.with(env, storage, fetchClientMetadata);
  const app = await NestFactory.create<NestExpressApplication>(module, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  app.use(helmet());
  // better-auth reads the body itself, so it goes before the parsers.
  const auth = toNodeHandler(app.get<Auth>(AUTH));
  app.use('/api/auth', auth);
  // Where an app that connects looks up how to sign in.
  app.use(
    ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource'],
    auth,
  );
  app.use('/mcp', toNodeHandler(app.get(Mcp).handler(mcpUrl(env))));
  app.use('/v1/watch', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '16kb' }));
  app.use('/v1/blocks', express.raw({ type: 'application/gzip', limit: '4mb' }));
  app.enableShutdownHooks();
  return app;
}
