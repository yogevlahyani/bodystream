import { Controller, type DynamicModule, Get, Inject, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ActivityController } from './activity.controller.js';
import { AUTH, createAuth } from './auth.js';
import { AveragesController } from './averages.controller.js';
import { AveragesService } from './averages.service.js';
import { BodyController, BodyPageController } from './body.controller.js';
import { BlocksController } from './blocks.controller.js';
import { BlocksService } from './blocks.service.js';
import { ConnectController } from './connect.controller.js';
import { ConnectionsController } from './connections.controller.js';
import { createDb, DB, type Db } from './db.js';
import { DevicesController } from './devices.controller.js';
import type { Env } from './env.js';
import { LabelsController } from './labels.controller.js';
import { LiveHub } from './live.js';
import { Mcp } from './mcp.js';
import { NightPageController } from './night.controller.js';
import { S3Storage, STORAGE, type Storage } from './storage.js';
import { WatchController } from './watch.controller.js';

@Controller('health')
class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async health() {
    await this.db.execute(sql`select 1`);
    return { ok: true };
  }
}

@Module({})
export class AppModule {
  static with(
    env: Env,
    storage: Storage = new S3Storage(env),
    fetchClientMetadata?: Parameters<typeof createAuth>[3],
  ): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        DevicesController,
        BlocksController,
        LabelsController,
        ActivityController,
        AveragesController,
        WatchController,
        BodyController,
        BodyPageController,
        NightPageController,
        ConnectController,
        ConnectionsController,
      ],
      providers: [
        BlocksService,
        AveragesService,
        LiveHub,
        Mcp,
        { provide: DB, useFactory: () => createDb(env.DATABASE_URL) },
        { provide: STORAGE, useValue: storage },
        {
          provide: AUTH,
          inject: [DB],
          useFactory: (db: Db) => createAuth(env, db, storage, fetchClientMetadata),
        },
      ],
    };
  }

  constructor(@Inject(DB) private readonly db: Db) {}

  async onApplicationShutdown() {
    await this.db.$client.end();
  }
}
