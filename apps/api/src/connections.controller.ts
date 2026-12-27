import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { WRITE } from './auth.js';
import { DB, type Db } from './db.js';
import { type Caller, UserGuard, Who } from './guards.js';
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } from './schema.js';

/** The apps that a person lets in through MCP. */
@Controller('v1/connections')
@UseGuards(UserGuard)
export class ConnectionsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async list(@Who() { userId }: Caller) {
    const connections = await this.db
      .select({
        id: oauthConsent.id,
        name: oauthClient.name,
        client: oauthClient.clientId,
        since: oauthConsent.createdAt,
        scopes: oauthConsent.scopes,
      })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .where(eq(oauthConsent.userId, userId))
      .orderBy(desc(oauthConsent.createdAt));
    return {
      connections: connections.map(({ scopes, ...connection }) => ({
        ...connection,
        savesLabels: scopes.includes(WRITE),
      })),
    };
  }

  /** Works at once, also for tokens that the app still has: /mcp looks for this row every time. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Who() { userId }: Caller, @Param('id') id: string) {
    await this.db.transaction(async (tx) => {
      const [gone] = await tx
        .delete(oauthConsent)
        .where(and(eq(oauthConsent.id, id), eq(oauthConsent.userId, userId)))
        .returning({ clientId: oauthConsent.clientId });
      if (!gone) throw new NotFoundException();
      for (const tokens of [oauthAccessToken, oauthRefreshToken])
        await tx
          .delete(tokens)
          .where(and(eq(tokens.userId, userId), eq(tokens.clientId, gone.clientId)));
    });
  }
}
