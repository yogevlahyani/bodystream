import { type LiveMessage, type Sample, Samples } from '@bodystream/live';
import { DEMO_SHAPE } from './demo.js';
import { makeFigure } from './figure.js';
import { Follower, postureOf, readPoseModel, turnsOf, type Worn } from './pose.js';
import { makeBody, readModel } from './shape.js';
import { Reader } from './signals.js';
import { openSource, type Source } from './source.js';

const $ = (id: string) => document.getElementById(id)!;

/** After this long without a sample, the body stops. */
const LIVE_MILLIS = 4_000;

const watches = new Map<string, Samples>();
function take(message: LiveMessage) {
  let samples = watches.get(message.watch);
  if (!samples) watches.set(message.watch, (samples = new Samples()));
  samples.add(message);
}

async function file(name: string) {
  const response = await fetch(name);
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return response;
}
const bytes = async (name: string) => (await file(name)).arrayBuffer();

/** Plays recordings of another person, for a look without a watch. */
async function playSample(): Promise<Source> {
  const samples = (await (await file('sample.json')).json()) as number[][];
  const start = Date.now();
  let sent = 0;
  setInterval(() => {
    const now = Date.now();
    const accelerometer: Sample[] = [];
    const gyroscope: Sample[] = [];
    for (; start + sent * 40 <= now; sent++) {
      const [x, y, z, ...turning] = samples[sent % samples.length]!;
      const time = start + sent * 40;
      accelerometer.push([time, x!, y!, z!]);
      gyroscope.push([time, ...turning.map((v) => v / 1_000)]);
    }
    const streams = { accelerometer, gyroscope };
    if (accelerometer.length > 0) take({ watch: 'sample', sentAt: now, clock: 0, streams });
  }, 200);
  return { shape: DEMO_SHAPE, save: () => Promise.resolve(), madeUp: true };
}

const KEPT = 'worn';
function readWorn(wrist: Worn['wrist']): Worn {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Worn | null;
    if (kept) return kept;
  } catch {
    // Then as most people wear it.
  }
  return { wrist, crown: wrist === 'left' ? 'hand' : 'elbow' };
}

const POSTURES = {
  upright: 'standing or walking',
  sitting: 'sitting or squatting',
  low: 'bent over or lying',
};

async function start() {
  const demo = new URLSearchParams(location.search).has('demo');
  const nothing = () => undefined;
  const [source, model, skin] = await Promise.all([
    demo ? playSample() : openSource({ take, train: nothing, reshape: nothing, pause: nothing }),
    bytes('pose.bin').then(readPoseModel),
    bytes('skin.bin').then((all) => new Uint8Array(all)),
  ]);
  const shape = source.shape ?? DEMO_SHAPE;
  const body = readModel(await bytes(shape.gender === 'female' ? 'female.bin' : 'male.bin'));
  const canvas = $('body') as HTMLCanvasElement;
  const figure = makeFigure(canvas, model, skin);
  const follower = new Follower(model);
  let worn = demo ? ({ wrist: 'left', crown: 'hand' } as Worn) : readWorn(shape.wrist);
  const stand = () => turnsOf(model, model.mean, worn.wrist);
  const wear = () => {
    follower.forget();
    figure.setBody(makeBody(body, shape), body, worn.wrist);
    figure.setPose(stand());
    for (const input of document.querySelectorAll<HTMLInputElement>('fieldset input'))
      input.checked = worn[input.name as keyof Worn] === input.value;
  };
  wear();
  for (const input of document.querySelectorAll<HTMLInputElement>('fieldset input')) {
    input.disabled = demo;
    input.onchange = () => {
      worn = { ...worn, [input.name]: input.value };
      localStorage.setItem(KEPT, JSON.stringify(worn));
      wear();
    };
  }

  const resize = () => figure.resize(canvas.clientWidth, canvas.clientHeight);
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Its forearm is up if x, towards the crown, points up. On the left that is towards the hand.
  const reader = new Reader(() => (worn.crown === 'hand' ? 'left' : 'right'));
  let watch: string | undefined;
  let writtenAt = 0;
  const frame = (time: number) => {
    requestAnimationFrame(frame);
    const now = Date.now();
    // More than one watch: the one that said something last.
    const [id, samples] = [...watches].sort(([, a], [, b]) => b.updatedAt - a.updatedAt)[0] ?? [];
    const live = samples !== undefined && now - samples.updatedAt < LIVE_MILLIS;
    if (id !== watch) follower.forget();
    watch = id;
    const pose = live ? follower.follow(samples, worn, now) : null;
    const turns = pose && turnsOf(model, pose, worn.wrist);
    if (turns) figure.setPose(turns);
    figure.draw();
    if (time - writtenAt < 250) return;
    writtenAt = time;
    const state = !samples
      ? 'Waiting for your watch. It has to be recording'
      : !live
        ? 'Your watch stopped sending'
        : !turns
          ? 'Getting ready'
          : demo
            ? 'A recording of another person'
            : 'Moving with your watch';
    if ($('state').textContent !== state) $('state').textContent = state;
    const { forearm } = live ? reader.read(samples, now).values : { forearm: null };
    $('forearm').textContent =
      forearm === null
        ? '–'
        : Math.abs(forearm) < 10
          ? 'level'
          : `${Math.abs(forearm)}° ${forearm > 0 ? 'up' : 'down'}`;
    $('posture').textContent = turns ? POSTURES[postureOf(model, turns)] : '–';
  };
  requestAnimationFrame(frame);
}

start().catch((error: unknown) => {
  $('state').textContent =
    `The page couldn't start. ${error instanceof Error ? error.message : ''}`;
});
