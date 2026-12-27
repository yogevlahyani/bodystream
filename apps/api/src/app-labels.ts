import { randomUUID } from 'node:crypto';
import { and, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from './db.js';
import { label } from './schema.js';

/** An answer to "was it so?" about a time. */
export interface Answer {
  /** What was asked about, also when it wasn't so. */
  name: string;
  happened: boolean;
  from: Date;
  to: Date;
  place?: string | undefined;
  strength?: number | undefined;
}

/** Something the caller can fix. Its words go back to the model. */
export class Refusal extends Error {}

/** Longer than anyone answers about in one go, and shorter than a mistake in the date. */
const LONGEST = 86_400_000;
const NO = /^no\s/i;

/**
 * "Cough" becomes "No cough". So a time that someone was asked about and said no to has a name of
 * its own, and a time that nobody asked about has no label at all.
 */
export const without = (name: string) =>
  `No ${/^\p{Lu}\p{Ll}/u.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name}`;

const saved = {
  id: label.id,
  name: label.name,
  startsAt: label.startsAt,
  endsAt: label.endsAt,
  place: label.place,
  strength: label.strength,
};

/**
 * The labels that an app saves for a person. It reaches only its own: what the person makes in the
 * phone or watch app, or changes there, is theirs.
 */
export class AppLabels {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
    readonly app: string,
  ) {}

  save = (answer: Answer) => this.write(answer);
  change = (id: string, answer: Answer) => this.write(answer, id);

  async remove(id: string) {
    const removed = await this.db
      .update(label)
      .set({ deleted: true, name: null, place: null, strength: null })
      .where(this.own(id))
      .returning({ id: label.id });
    if (removed.length === 0) throw notYours();
    return { deleted: id };
  }

  private own(id: string) {
    return and(
      eq(label.id, id),
      eq(label.userId, this.userId),
      eq(label.app, this.app),
      eq(label.deleted, false),
    );
  }

  private async write(answer: Answer, id?: string) {
    check(answer);
    const { happened, from: startsAt, to: endsAt } = answer;
    const names = [answer.name, without(answer.name)] as const;
    const values = {
      name: happened ? names[0] : names[1],
      startsAt,
      endsAt,
      place: answer.place ?? null,
      strength: answer.strength ?? null,
    };
    return this.db.transaction(async (tx) => {
      // One at a time for each person, or two calls at once don't see each other's label.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${this.userId}, 0))`);
      const [other] = await tx
        .select({ ...saved, app: label.app })
        .from(label)
        .where(
          and(
            eq(label.userId, this.userId),
            eq(label.deleted, false),
            inArray(
              sql`lower(${label.name})`,
              names.map((name) => name.toLowerCase()),
            ),
            lt(label.startsAt, endsAt),
            or(
              gt(label.endsAt, startsAt),
              and(isNull(label.endsAt), gte(label.startsAt, startsAt)),
            ),
            id ? ne(label.id, id) : undefined,
          ),
        )
        .limit(1);
      if (other) {
        const { app, ...same } = other;
        // Asked twice, saved once.
        if (!id && app === this.app && isSame(same, values)) return same;
        throw new Refusal(
          `"${other.name}" already covers a part of that time. See list_labels: change that label if you saved it, and otherwise the person can change it in the app.`,
        );
      }
      const [row] = id
        ? await tx.update(label).set(values).where(this.own(id)).returning(saved)
        : await tx
            .insert(label)
            .values({ id: randomUUID(), userId: this.userId, app: this.app, ...values })
            .returning(saved);
      if (!row) throw notYours();
      return row;
    });
  }
}

const notYours = () =>
  new Refusal(
    'You saved no label with that id. Labels that the person made or changed in the app are theirs to change there.',
  );

function check({ name, happened, from, to, place, strength }: Answer) {
  if (NO.test(name))
    throw new Refusal('Name the thing itself, like "Cough", and set `happened` to false.');
  if (!happened && (place !== undefined || strength !== undefined))
    throw new Refusal('Something that did not happen has no place and no strength.');
  if (to <= from) throw new Refusal('`to` has to be after `from`.');
  if (to.getTime() > Date.now()) throw new Refusal('That is not over yet.');
  if (to.getTime() - from.getTime() > LONGEST)
    throw new Refusal('That is longer than a day. Check the dates, or save it in parts.');
}

type Row = Pick<typeof label.$inferSelect, 'name' | 'startsAt' | 'endsAt' | 'place' | 'strength'>;
const isSame = (a: Row, b: Row) =>
  a.name === b.name &&
  +a.startsAt === +b.startsAt &&
  +a.endsAt! === +b.endsAt! &&
  a.place === b.place &&
  a.strength === b.strength;
