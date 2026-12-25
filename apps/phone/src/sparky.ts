import * as SecureStore from 'expo-secure-store';
import { saveShape, type Shape } from './api';
import { toAddress } from './auth';
import { dayOf } from './format';

const KEY = 'bodystream_sparky';
const GIVE_UP_AFTER = 5_000;

/** Someone's own SparkyFitness. Kept in this phone's key store, and never sent to Bodystream. */
interface Sparky {
  /** Whose Bodystream account this belongs to. */
  owner: string;
  address: string;
  key: string;
}

/** Its name for a measure, ours, and what a body can have. It keeps kilograms and centimeters. */
const MEASURES = [
  ['weight', 'weight', 30, 250],
  ['height', 'height', 130, 230],
  ['body_fat_percentage', 'bodyFat', 3, 60],
] as const;

export type Measured = Partial<Record<(typeof MEASURES)[number][1], number>>;

function get(owner: string): Sparky | null {
  const kept = JSON.parse(SecureStore.getItem(KEY) ?? 'null') as Sparky | null;
  return kept?.owner === owner ? kept : null;
}

export const sparkyAddress = (owner: string) => get(owner)?.address ?? null;

export const forgetSparky = () => SecureStore.deleteItemAsync(KEY);

/** Keeps the key only if it works. */
export async function connectSparky(owner: string, typed: string, key: string): Promise<Measured> {
  const sparky = { owner, address: toAddress(typed), key: key.trim() };
  const found = await measured(sparky);
  SecureStore.setItem(KEY, JSON.stringify(sparky));
  return found;
}

/** The shape with the newest measures. The server gets it too if something changed. */
export async function withSparky(owner: string, shape: Shape | null): Promise<Shape | null> {
  const sparky = get(owner);
  if (!sparky || !shape) return shape;
  const found = await measured(sparky);
  if (Object.entries(found).every(([name, value]) => shape[name] === value)) return shape;
  const next = { ...shape, ...found };
  await saveShape(next);
  return next;
}

/** Working sets by muscle in the last seven days, or null without a SparkyFitness. */
export async function trained(owner: string): Promise<Record<string, number> | null> {
  const sparky = get(owner);
  if (!sparky) return null;
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const { muscleGroupSets } = await ask(
    sparky,
    `reports/exercise-dashboard?startDate=${dayOf(from)}&endDate=${dayOf(now)}`,
  );
  return Object.fromEntries(
    Object.entries(muscleGroupSets ?? {})
      .filter(([, count]) => Number(count) > 0)
      .map(([name, count]) => [name.toLowerCase(), Number(count)]),
  );
}

/** The newest value of each measure, whichever day it is from. */
async function measured(sparky: Sparky): Promise<Measured> {
  const latest = await ask(
    sparky,
    `measurements/check-in/latest-on-or-before-date?date=${dayOf(new Date())}`,
  );
  return Object.fromEntries(
    MEASURES.map(([theirs, ours, least, most]) => {
      const value = Math.round(Number(latest[theirs]) * 10) / 10;
      return [ours, value >= least && value <= most ? value : null];
    }).filter(([, value]) => value !== null),
  ) as Measured;
}

async function ask({ address, key }: Sparky, path: string): Promise<Record<string, unknown>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), GIVE_UP_AFTER);
  let status = 0;
  try {
    // Android drops this header if the answer sends it to another server.
    const headers = { Authorization: `Bearer ${key}` };
    const response = await fetch(`${address}/api/${path}`, {
      headers,
      credentials: 'omit',
      signal: stop.signal,
    });
    status = response.status;
    if (!response.ok) throw new Error();
    return (await response.json()) as Record<string, unknown>;
  } catch {
    if (status === 401) throw new Error("SparkyFitness doesn't take this key");
    if (status === 200) throw new Error('This address is not a SparkyFitness');
    throw new Error(status ? `SparkyFitness answered ${status}` : "Can't reach SparkyFitness");
  } finally {
    clearTimeout(timer);
  }
}
