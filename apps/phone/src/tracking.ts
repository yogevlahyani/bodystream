import * as BackgroundTask from 'expo-background-task';
import { File, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { phoneUse } from '../modules/phone-use';
import { type Activity, sendActivity } from './api';
import { checkMotion } from './motion';
import { toSpans } from './spans';

const SEND = 'send-activity';
const PLACES = 'places';
const SEND_EVERY_MINUTES = 180;
/** Metres. Android sees a smaller place too late or not at all. */
const RADIUS = 120;
/** Milliseconds. An older location says nothing about now. */
const FRESH = 2 * 60_000;
const GIVE_UP_AFTER = 15_000;
const MOST_AT_ONCE = 1_000;

export interface Place {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

/** Kept in a file on this phone. The locations never leave it. */
export interface Tracking {
  /** Whose account this belongs to. */
  owner: string;
  phoneUse: boolean;
  /** Phone use up to here is sent. */
  sentUntil: number;
  places: Place[];
  /** The place this phone is at now. */
  here: { id: string; name: string; since: number } | null;
  /** When this phone last arrived or left. */
  movedAt: number;
  /** Visits that the server doesn't have yet. */
  waiting: Activity[];
}

const file = () => new File(Paths.document, 'tracking.json');
const nothing = (owner: string): Tracking => ({
  owner,
  phoneUse: false,
  sentUntil: 0,
  places: [],
  here: null,
  movedAt: 0,
  waiting: [],
});

function read(): Tracking | null {
  try {
    return JSON.parse(file().textSync()) as Tracking;
  } catch {
    return null; // Nothing was ever turned on.
  }
}

function change(changes: Partial<Tracking>): Tracking {
  const now = { ...(read() ?? nothing('')), ...changes };
  file().writeSync(JSON.stringify(now));
  return now;
}

/** What this account has turned on. Whatever another account left on this phone is dropped. */
export async function getTracking(owner: string): Promise<Tracking> {
  const found = read();
  if (found?.owner === owner) return found;
  if (found) await forgetTracking();
  return nothing(owner);
}

/** Ends the visit on the server, before the phone forgets it. */
export async function endVisit() {
  if (!read()?.here) return;
  visit(null);
  await sendActivity(read()!.waiting);
}

/** Turns everything off and forgets the places. For signing out. */
export async function forgetTracking() {
  if (!read()) return;
  file().delete();
  await watchPlaces([]);
  await sendInBackground(false);
}

/** Notes a visit: from entering a place until leaving it. */
export function visit(place: Pick<Place, 'id' | 'name'> | null, now = Date.now()) {
  const { here, movedAt, waiting } = read() ?? nothing('');
  if (here?.id === place?.id || now < movedAt) return;
  const entry = (at: NonNullable<Tracking['here']>, end: number | null): Activity => ({
    kind: 'place',
    name: at.name,
    startsAt: new Date(at.since).toISOString(),
    endsAt: end === null ? null : new Date(end).toISOString(),
  });
  const next = place && { id: place.id, name: place.name, since: now };
  change({
    here: next,
    movedAt: now,
    waiting: [
      ...waiting,
      ...(here ? [entry(here, now)] : []),
      ...(next ? [entry(next, null)] : []),
    ],
  });
}

/** Metres between two points. Good enough for a few kilometres. */
function distance(a: Position, b: Position) {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  return Math.hypot(x, (b.latitude - a.latitude) * rad) * 6_371_000;
}
type Position = Pick<Place, 'latitude' | 'longitude'>;

/** A location that Android already has costs nothing. Without a fresh one this asks for one. */
async function whereNow() {
  const known = await Location.getLastKnownPositionAsync({ maxAge: FRESH }).catch(() => null);
  if (known) return known;
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), GIVE_UP_AFTER);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Android can miss that someone left or arrived, so this looks again. */
async function checkPlace() {
  const { places } = read() ?? nothing('');
  if (places.length === 0) return;
  const found = await whereNow();
  if (!found || (found.coords.accuracy ?? 0) > RADIUS) return;
  const { here } = read() ?? nothing('');
  const far = (place: Place) => distance(place, found.coords);
  const at = places.find(({ id }) => id === here?.id);
  // Near the edge the location jumps, so leaving takes twice the distance.
  if (at && far(at) < 2 * RADIUS) return;
  const [nearest] = [...places].sort((a, b) => far(a) - far(b));
  visit(far(nearest!) < RADIUS ? nearest! : null, found.timestamp);
}

let sending: Promise<void> | undefined;

/**
 * Sends what is new. Android keeps phone use for some days, so this needs no hurry. With `owner`,
 * the account that is open now, it first drops what another account left here.
 */
export function sendTracking(owner?: string): Promise<void> {
  sending ??= send(owner).finally(() => {
    sending = undefined;
  });
  return sending;
}

async function send(owner?: string) {
  if (owner) {
    await checkMotion(owner);
    await getTracking(owner);
  }
  await checkPlace();
  const before = read();
  if (!before) return;
  const reads = before.phoneUse && phoneUse?.isAllowed();
  const use = reads
    ? toSpans(await phoneUse!.events(before.sentUntil, Date.now()), before.sentUntil)
    : { items: [], next: before.sentUntil };
  const items = [...before.waiting, ...use.items];
  for (let at = 0; at < items.length; at += MOST_AT_ONCE) {
    await sendActivity(items.slice(at, at + MOST_AT_ONCE));
  }
  // Someone can arrive somewhere, sign out or turn this off while it sends.
  const now = read();
  if (now?.owner !== before.owner) return;
  change({
    waiting: now.waiting.slice(before.waiting.length),
    ...(now.phoneUse && before.phoneUse && { sentUntil: use.next }),
  });
}

export async function setPhoneUse(owner: string, on: boolean): Promise<Tracking> {
  // It starts now. What Android remembers from before stays between Android and its owner.
  const now = change({ owner, phoneUse: on, ...(on && { sentUntil: Date.now() }) });
  await sendInBackground(on || now.places.length > 0);
  return now;
}

export async function addPlace(owner: string, name: string): Promise<Tracking> {
  const front = await Location.requestForegroundPermissionsAsync();
  if (!front.granted) throw new Error('Without the location, the app can’t tell where you are');
  const always = await Location.requestBackgroundPermissionsAsync();
  if (!always.granted) {
    throw new Error('Choose “Allow all the time”. Otherwise it only works while the app is open');
  }
  const { coords } = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });
  const place: Place = {
    id: `${Date.now()}`,
    name,
    latitude: coords.latitude,
    longitude: coords.longitude,
  };
  const now = change({ owner, places: [...(read()?.places ?? []), place] });
  visit(place);
  await watchPlaces(now.places);
  await sendInBackground(true);
  return read()!;
}

export async function removePlace(id: string): Promise<Tracking> {
  const { places, here } = read()!;
  if (here?.id === id) visit(null);
  const now = change({ places: places.filter((place) => place.id !== id) });
  await watchPlaces(now.places);
  await sendInBackground(now.phoneUse || now.places.length > 0);
  return now;
}

async function watchPlaces(places: Place[]) {
  if (places.length > 0) {
    await Location.startGeofencingAsync(
      PLACES,
      places.map(({ id, latitude, longitude }) => ({
        identifier: id,
        latitude,
        longitude,
        radius: RADIUS,
      })),
    );
  } else if (await Location.hasStartedGeofencingAsync(PLACES)) {
    await Location.stopGeofencingAsync(PLACES);
  }
}

async function sendInBackground(on: boolean) {
  const isOn = await TaskManager.isTaskRegisteredAsync(SEND);
  if (on && !isOn) {
    await BackgroundTask.registerTaskAsync(SEND, { minimumInterval: SEND_EVERY_MINUTES });
  } else if (!on && isOn) {
    await BackgroundTask.unregisterTaskAsync(SEND);
  }
}

/** Both have to be known before anything else runs, because Android can start the app for them alone. */
export function defineTasks() {
  TaskManager.defineTask(SEND, async () => {
    try {
      await sendTracking();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
  TaskManager.defineTask<{
    eventType: Location.GeofencingEventType;
    region: Location.LocationRegion;
  }>(PLACES, async ({ data }) => {
    const { places, here } = read() ?? nothing('');
    const place = places.find(({ id }) => id === data?.region.identifier);
    if (!place) return;
    if (data.eventType === Location.GeofencingEventType.Enter) visit(place);
    // Places can overlap: leaving one that this phone isn't at says nothing.
    else if (here?.id === place.id) visit(null);
  });
}
