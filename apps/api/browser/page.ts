import { LiveBreathing } from '@bodystream/breathing';
import { type LiveMessage, Samples } from '@bodystream/live';
import { Bones, readGrip } from './bones.js';
import { DEMO_SHAPE } from './demo.js';
import { MUSCLES, type Sets } from './muscles.js';
import { Follower, type Posture, postureOf, readPoseModel, type Turn, turnsOf, usualCrown } from './pose.js';
import { makeScene, readOrgans } from './scene.js';
import { estimateBodyFat, makeBody, type Model, readModel } from './shape.js';
import { Reader, type Values } from './signals.js';
import { openInApp, openSource, type Shape, tellFree } from './source.js';
import { freeAreas, ROW } from './touch.js';

const $ = <T extends Element = HTMLElement>(id: string) =>
  document.getElementById(id) as unknown as T;

/** After this long without a sample, nothing is shown as live. */
const LIVE_MILLIS = 8_000;

const watches = new Map<string, Samples>();
/** How fast each person breathes. The app knows it, and without the app this page works it out. */
const breaths = new Map<string, { rate: number | null }>();
function take(message: LiveMessage, rate?: number | null) {
  let samples = watches.get(message.watch);
  if (!samples) watches.set(message.watch, (samples = new Samples()));
  samples.add(message);
  let own = breaths.get(message.watch);
  if (rate !== undefined) breaths.set(message.watch, { rate });
  else {
    if (!(own instanceof LiveBreathing)) breaths.set(message.watch, (own = new LiveBreathing()));
    (own as LiveBreathing).add(message);
  }
}

const file = async (name: string) => {
  const response = await fetch(name);
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return response.arrayBuffer();
};

const asked = new URLSearchParams(location.search);
/** A part of the app's main page, which has the other values itself. */
const small = asked.has('small');
document.documentElement.classList.toggle('small', small);
/** Milliseconds between two pictures there, to go easy on the battery. */
const SMALL_FRAME = 30;
/** What the switch covers at the top. On the small page it is under the body. */
const COVERED = small ? 0 : 64;
/** What a finger there is for, besides the body. Beside the word Edit there is room to scroll. */
const TAPPED = 'button:not(#shape), #shape span:last-child';
if (small) $('state').after($('look'));

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const canvas = $<HTMLCanvasElement>('body');

async function start() {
  let sets: Sets | undefined;
  let light: (sets: Sets) => void = () => undefined;
  let reshape: (shape: Shape) => void = () => undefined;
  let run: () => void = () => undefined;
  let paused = false;
  const [source, organs, poses, grip] = await Promise.all([
    openSource({
      take,
      train(next) {
        sets = next;
        light(next);
      },
      reshape: (next) => reshape(next),
      pause(next) {
        paused = next;
        run();
      },
    }),
    file('organs.bin').then(readOrgans),
    file('pose.bin').then(readPoseModel),
    file('skin.bin').then(readGrip),
  ]);
  const scene = makeScene(canvas, organs, new Bones(poses, grip), still);
  const follower = new Follower(poses);
  light = (next) => {
    scene.setMuscles(next);
    writeSets(next);
  };
  if (sets) light(sets);
  const models = new Map<string, Model>();
  let shape = source.shape;

  async function show(next: Shape, fresh = false) {
    const kind = next.gender === 'female' ? 'female' : 'male';
    let model = models.get(kind);
    if (!model) models.set(kind, (model = readModel(await file(`${kind}.bin`))));
    const body = makeBody(model, next);
    scene.setSide(next.wrist);
    scene.setBody(body, model);
    follower.forget();
    if (fresh) scene.look('all', true);
    if (!shape) {
      $('measures').textContent = 'An invented body. Set your shape';
      return;
    }
    const fat = `${body.bodyFat.toFixed(0)}% fat${next.bodyFat === null ? ', calculated' : ''}`;
    $('measures').textContent =
      `${next.height} cm · ${next.weight} kg · ${fat}${body.exact ? '' : ' · nearest body'}`;
  }

  const resize = () => scene.resize(canvas.clientWidth, canvas.clientHeight, COVERED);
  new ResizeObserver(resize).observe(canvas);
  resize();
  await show(shape ?? DEMO_SHAPE, true);
  reshape = (next) => {
    if (JSON.stringify(next) === JSON.stringify(shape)) return;
    shape = next;
    void show(next, true);
  };

  let looking: 'heart' | 'wrist' | undefined;
  for (const name of ['heart', 'wrist'] as const)
    $(name).onclick = () => {
      looking = looking === name ? undefined : name;
      scene.look(looking ?? 'all');
    };
  for (const button of document.querySelectorAll<HTMLElement>('#look button'))
    button.onclick = () => {
      for (const other of document.querySelectorAll('#look button'))
        other.setAttribute('aria-checked', String(other === button));
      scene.setInside(button.dataset['inside'] === 'yes');
    };

  $('open').hidden = !small;
  $('open').onclick = () => openInApp(false);
  const edit = form(
    () => shape,
    async (next) => {
      await source.save(next);
      shape = next;
      await show(next);
    },
  );
  $('shape').onclick = small ? () => openInApp(true) : edit;
  if (asked.has('edit')) edit();

  const worn = () => shape ?? DEMO_SHAPE;
  const reader = new Reader(() => worn().crown);
  let followed: string | undefined;
  let areas: Span[][] = [];
  let last = performance.now();
  let writtenAt = 0;
  let toldAt = 0;
  let next = 0;
  const frame = (time: number) => {
    next = requestAnimationFrame(frame);
    if (small && !scene.isTurning() && time - last < SMALL_FRAME) return;
    const now = Date.now();
    // More than one watch: the one that said something last.
    const [id, samples] = [...watches].sort(([, a], [, b]) => b.updatedAt - a.updatedAt)[0] ?? [];
    const live = samples !== undefined && now - samples.updatedAt < LIVE_MILLIS;
    const { signals, values, wave } = live ? reader.read(samples, now) : NOTHING;
    const rate = (live && breaths.get(id!)?.rate) || null;
    if (id !== followed) follower.forget();
    followed = id;
    const numbers = live ? follower.follow(samples, worn(), now) : null;
    const forced = asked.get('pose');
    const pose = forced
      ? poses.joints.map((name): Turn =>
          forced === 'lie'
            ? [1, 0, 0, 0, 0, -1, 0, 1, 0]
            : forced === 'side' ? [0, 1, 0, -1, 0, 0, 0, 0, 1]
            : /UpLeg/.test(name) ? [1, 0, 0, 0, 0.1, -0.995, 0, 0.995, 0.1]
            : /Arm|Hand/.test(name) ? (name.startsWith('Left') ? [0, -1, 0, 1, 0, 0, 0, 0, 1] : [0, 1, 0, -1, 0, 0, 0, 0, 1])
            : [1, 0, 0, 0, 1, 0, 0, 0, 1])
      : numbers && turnsOf(poses, numbers, worn().wrist);
    scene.draw(time, Math.min(0.1, (time - last) / 1_000), signals, rate, pose);
    last = time;
    tags(scene, values);
    if (small && !scene.isTurning() && time - toldAt > 500) {
      toldAt = time;
      // Where the body was a moment ago counts too, so that the areas don't change with each step.
      areas = [...areas.slice(-5), scene.rows(ROW)];
      tellFree(freeAreas(canvas, together(areas), document.querySelectorAll(TAPPED)));
    }
    drawWave(wave);
    if (time - writtenAt < 250) return;
    writtenAt = time;
    write(
      values,
      rate,
      pose && postureOf(poses, pose),
      !samples ? 'waiting' : !live ? 'stopped' : source.madeUp ? 'madeUp' : 'live',
    );
  };
  run = () => {
    cancelAnimationFrame(next);
    if (paused) return;
    last = performance.now();
    next = requestAnimationFrame(frame);
  };
  run();
}

type Span = [from: number, to: number];
/** For each row the widest that any of them is. */
function together(all: Span[][]) {
  const rows: Span[] = [];
  for (const one of all)
    one.forEach(([from, to], i) => {
      const row = (rows[i] ??= [from, to]);
      rows[i] = [Math.min(row[0], from), Math.max(row[1], to)];
    });
  return rows;
}

const NOTHING = {
  signals: { beats: [], wave: null, skin: null, movement: null, lift: null, light: null },
  values: {
    bpm: null,
    skin: null,
    movement: null,
    forearm: null,
    rotation: null,
    light: null,
    pressure: null,
  } satisfies Values,
  wave: [] as (number | null)[],
};

/** The two values that belong to a place on the body, each with a line to it. */
function tags(scene: ReturnType<typeof makeScene>, { bpm, skin }: Values) {
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  let lines = '';
  for (const [name, on, x, y] of [
    ['heart', bpm !== null, 12, 0.13],
    ['wrist', skin !== null, -12, 0.13],
  ] as const) {
    const tag = $(name);
    tag.hidden = !on;
    if (!on) continue;
    const left = x > 0 ? x : width + x - tag.offsetWidth;
    const top = small ? 12 : Math.max(COVERED + 2, height * y);
    tag.style.transform = `translate(${left}px, ${top}px)`;
    const to = scene.where(name);
    if (!to) continue;
    const from = { x: left + tag.offsetWidth / 2, y: top + tag.offsetHeight };
    const turn = Math.max(from.y + 12, Math.min(to.y, from.y + (to.y - from.y) * 0.5));
    const at = [from.x, from.y, turn, to.x, to.y].map((n) => n.toFixed(1));
    lines += `<path d="M${at[0]} ${at[1]}V${at[2]}L${at[3]} ${at[4]}"/><circle cx="${at[3]}" cy="${at[4]}" r="3.5"/>`;
  }
  $('lines').innerHTML = lines;
}

function drawWave(line: (number | null)[]) {
  const wave = $<HTMLCanvasElement>('wave');
  const known = line.filter((value) => value !== null);
  wave.hidden = known.length < 2;
  if (wave.hidden) return;
  const ratio = devicePixelRatio;
  const [width, height] = [wave.clientWidth, wave.clientHeight];
  if (wave.width !== Math.round(width * ratio)) wave.width = Math.round(width * ratio);
  if (wave.height !== Math.round(height * ratio)) wave.height = Math.round(height * ratio);
  const pen = wave.getContext('2d')!;
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, width, height);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const scale = (height - 6) / Math.max(200, high - low);
  pen.strokeStyle = '#18a06a';
  pen.lineWidth = 2;
  pen.lineJoin = 'round';
  pen.beginPath();
  let down = false;
  line.forEach((value, i) => {
    if (value === null) return void (down = false);
    const x = (i / (line.length - 1)) * width;
    const y = height / 2 - (value - (low + high) / 2) * scale;
    if (down) pen.lineTo(x, y);
    else pen.moveTo(x, y);
    down = true;
  });
  pen.stroke();
}

const STATES = {
  waiting: 'Waiting for your watch. It has to be recording.',
  stopped: 'The watch stopped sending',
  madeUp: 'Made-up values, to show how it looks',
  live: 'Measured by your watch now',
};

/** What is only drawn. Breathing is, unless its rate is known. */
const DRAWN = {
  '.long': [
    'Only drawn, not measured: the organs, the vessels, the breathing, and how fast the pulse travels.',
    'Only drawn: the organs, the vessels, and how fast the pulse travels. Breathing is estimated.',
  ],
  '.short': [
    'Organs, vessels and breathing are drawn, not measured.',
    'Organs and vessels are drawn. Breathing is estimated.',
  ],
};

const POSTURES: Record<Posture, string> = {
  upright: 'upright',
  sitting: 'sitting',
  low: 'bent or lying',
};

function write(
  values: Values,
  rate: number | null,
  posture: Posture | null,
  now: keyof typeof STATES,
) {
  const state = $('state');
  state.className = now;
  if (state.textContent !== STATES[now]) state.textContent = STATES[now];
  $('bpm').textContent = String(values.bpm ?? '');
  $('warmth').textContent = values.skin === null ? '' : `${values.skin.toFixed(1)} °C`;
  for (const [which, [unknown, known]] of Object.entries(DRAWN)) {
    const words = document.querySelector(`#drawn ${which}`)!;
    const next = (rate === null ? unknown : known)!;
    if (words.textContent !== next) words.textContent = next;
  }
  $('guessed').hidden = posture === null;
  if (posture) $('pose').textContent = POSTURES[posture];
  const rows = [
    ['Breaths/min', rate === null ? null : `about ${Math.round(rate)}`],
    ['Movement', values.movement === null ? null : `${values.movement.toFixed(2)} g`],
    ['Forearm', values.forearm === null ? null : `${values.forearm}°`],
    ['Rotation', values.rotation === null ? null : `${values.rotation} °/s`],
    ['Light', values.light === null ? null : `${values.light} lux`],
    ['Air', values.pressure === null ? null : `${values.pressure} hPa`],
  ].filter(([, value]) => value !== null);
  $('values').replaceChildren(
    ...rows.map(([label, value]) => {
      const row = document.createElement('div');
      const [dt, dd] = [document.createElement('dt'), document.createElement('dd')];
      [dt.textContent, dd.textContent] = [label!, value!];
      row.append(dt, dd);
      return row;
    }),
  );
}

const MOST_NAMES = 6;

function writeSets(sets: Sets) {
  const names = Object.entries(sets)
    .filter(([name]) => Object.hasOwn(MUSCLES, name))
    .sort(([, a], [, b]) => b - a)
    .map(([name, count]) => `${name} ${count}`.replaceAll(' ', '\u00a0'));
  const more = names.length - MOST_NAMES;
  $('trained').hidden = false;
  $('trained').textContent = names.length
    ? `Sets in 7 days: ${names.slice(0, MOST_NAMES).join(' · ')}${more > 0 ? ` and ${more} more` : ''}`
    : 'No muscles to light up: SparkyFitness has no sets by muscle from the last 7 days. If you track them in Hevy, sync it there first.';
}

function form(current: () => Shape | null, save: (shape: Shape) => Promise<void>) {
  const dialog = $<HTMLDialogElement>('edit');
  const fields = dialog.querySelector('form')!;
  const field = (name: string) => fields.elements.namedItem(name) as HTMLInputElement;
  const typed = () => {
    const values = Object.fromEntries(new FormData(fields)) as Record<keyof Shape, string>;
    return {
      gender: values.gender as Shape['gender'],
      wrist: values.wrist as Shape['wrist'],
      crown: values.crown as Shape['crown'],
      height: Number(values.height),
      weight: Number(values.weight),
      age: Number(values.age),
      bodyFat: values.bodyFat === '' ? null : Number(values.bodyFat),
    };
  };
  for (const wrist of dialog.querySelectorAll<HTMLInputElement>('[name=wrist]'))
    wrist.onchange = () => (field('crown').value = usualCrown(typed().wrist));
  const estimate = () => {
    const { gender, height, weight, age } = typed();
    field('bodyFat').placeholder =
      gender && height && weight && age
        ? `About ${estimateBodyFat({ gender, height, weight, age }).toFixed(0)}`
        : 'Calculated';
  };
  fields.oninput = estimate;
  const open = () => {
    for (const [name, value] of Object.entries(current() ?? {}))
      field(name).value = value === null ? '' : String(value);
    $('problem').textContent = '';
    estimate();
    dialog.showModal();
  };
  $('cancel').onclick = () => dialog.close();
  fields.onsubmit = async (event) => {
    event.preventDefault();
    const button = $<HTMLButtonElement>('save');
    button.disabled = true;
    try {
      await save(typed());
      dialog.close();
    } catch (error) {
      $('problem').textContent = error instanceof Error ? error.message : String(error);
    } finally {
      button.disabled = false;
    }
  };
  return open;
}

start().catch((error: unknown) => {
  $('state').textContent =
    `The body can't be shown. ${error instanceof Error ? error.message : String(error)}`;
});
