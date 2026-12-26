import { phoneApp } from './app.js';
import { demo } from './demo.js';
import { Minutes } from './minutes.js';
import {
  compare,
  counted,
  keep,
  load,
  type Night,
  NEW,
  nextKind,
  planned,
  type Test,
} from './plan.js';
import { Player, RULES, type Turn } from './player.js';
import { type Model, Rem } from './rem.js';
import { louder, nightLevel, Sound } from './sound.js';
import { server } from './watch.js';

const MINUTE = 60_000;
const isDemo = new URLSearchParams(location.search).has('demo');
const phone = isDemo ? null : phoneApp();
const source = isDemo ? demo() : (phone ?? server);
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const show = (id: string, shown: boolean) => ($(id).hidden = !shown);
const say = (id: string, text: string) => ($(id).textContent = text);

/** Without new samples for this long the sound stops, as nobody knows what goes on. */
const SILENCE_MILLIS = 90_000;
const ASK_MILLIS = 10 * MINUTE;
/** The recording matters more than one night of this. */
const LOW_BATTERY = 25;
/** The motor shakes the watch's own sensors. */
const SHAKES_MILLIS = 6_000;

const test: Test = isDemo ? structuredClone({ ...NEW, barely: 0.01 }) : load();
const save = () => {
  if (!isDemo) keep(test);
};
const sound = new Sound();
const model = fetch('rem.json').then((response) => response.json() as Promise<Model>);
let running: Running | null = null;

/** Keeps the screen on, and with it the page. */
async function stayOn() {
  if (phone) {
    phone.dark(true);
    return () => phone.dark(false);
  }
  try {
    const lock = await navigator.wakeLock.request('screen');
    return () => void lock.release();
  } catch {
    say('trouble', "This browser can't keep the screen on. Set the screen to stay on yourself.");
    return () => undefined;
  }
}

class Running {
  private readonly minutes = new Minutes();
  private readonly player = new Player(Math.floor(source.now() / MINUTE));
  private readonly rem: Rem;
  private readonly from = source.now() + (isDemo ? 0 : RULES.listenAfter * MINUTE);
  private readonly timer: ReturnType<typeof setInterval>;
  private stopListening: (() => void) | null = null;
  private letGo: () => void = () => undefined;
  private heardAt = Date.now();
  private askedAt = Date.now();
  private movedAt = -Infinity;
  private ended = false;

  constructor(
    model: Model,
    readonly night: Night,
  ) {
    this.rem = new Rem(model);
    this.timer = setInterval(() => void this.tick(), 5_000);
    void this.tick();
    void this.hold();
  }

  /** Android lets the screen go off once the page was hidden. */
  async hold() {
    this.letGo();
    this.letGo = await stayOn();
  }

  private async tick() {
    if (this.ended) return;
    if (!this.stopListening && source.now() >= this.from) {
      this.heardAt = Date.now();
      this.stopListening = source.listen((message) => {
        this.heardAt = Date.now();
        for (const minute of this.minutes.add(message)) {
          this.night.listened++;
          const chance = this.rem.add(minute);
          if (chance !== null) this.night.known++;
          this.act(this.player.minute(minute.minute + 1, chance));
        }
        if (this.minutes.movedAt > this.movedAt) {
          this.movedAt = this.minutes.movedAt;
          this.act(this.player.moved(this.movedAt / MINUTE));
        }
      });
    }
    if (this.stopListening && !isDemo && Date.now() - this.heardAt > SILENCE_MILLIS)
      this.act(this.player.lost(source.now() / MINUTE));
    if (!this.stopListening || Date.now() - this.askedAt < ASK_MILLIS) return;
    this.askedAt = Date.now();
    const watch = await source.ask().catch(() => null);
    if (!watch || watch.battery === null) return;
    this.night.battery[1] = watch.battery;
    save();
    if (watch.battery > LOW_BATTERY || watch.charging) return;
    this.act(this.player.lost(source.now() / MINUTE));
    this.stopListening?.();
    this.ended = true;
    say('dark-note', 'Stopped listening, to save your watch.');
  }

  private act(turn: Turn) {
    const { night, player } = this;
    Object.assign(night, { plays: player.plays, played: player.played, stirred: player.stirred });
    if (turn === null || night.check) return;
    save();
    if (night.kind === 'sound') {
      if (turn === 'start') sound.play(nightLevel(test.barely ?? 0));
      else sound.stop();
    } else if (night.kind === 'vibration' && turn === 'start') {
      this.minutes.leaveOut(this.minutes.now, this.minutes.now + SHAKES_MILLIS);
      void source.vibrate(test.strength).catch(() => false);
    }
  }

  /** Nothing more tonight. The night still counts, as it had what it had. */
  quiet() {
    this.ended = true;
    this.stopListening?.();
    sound.stop(0.2);
  }

  end() {
    this.quiet();
    clearInterval(this.timer);
    this.letGo();
  }
}

function home() {
  const done = counted(test).length;
  const total = planned(test);
  const started = test.nights.length > 0;
  for (const id of ['home', 'dark', 'morning', 'results']) show(id, id === 'home');
  say(
    'progress',
    started
      ? `${done} of ${total} nights that count. ${test.nights.length} in all.`
      : 'The first night only checks that your watch gets through. It stays quiet.',
  );
  $<HTMLInputElement>('sound-on').checked = test.sound;
  $<HTMLInputElement>('vibration-on').checked = test.vibration;
  $<HTMLInputElement>('strength').value = String(test.strength);
  // Changing what is tested halfway would mix two tests.
  for (const id of ['sound-on', 'vibration-on']) $<HTMLInputElement>(id).disabled = started;
  show('level-set', test.barely !== null);
  show('see', done >= total || test.open);
  show('early', started && done < total && !test.open);
  const last = test.nights.at(-1);
  const waits = last !== undefined && !last.report;
  show('start', !waits);
  show('finish', waits);
  show('last', Boolean(last?.report));
  if (!last?.report) return;
  const [from, to] = last.battery;
  const share = last.listened > 0 ? Math.round((100 * last.known) / last.listened) : 0;
  say(
    'last',
    `Last night: ${last.plays} ${last.plays === 1 ? 'moment' : 'moments'} that looked like dream sleep. ` +
      `Your watch got through ${share}% of the time` +
      (from !== null && to !== null ? `, and its battery went from ${from}% to ${to}%.` : '.'),
  );
}

async function start() {
  say('trouble', '');
  if (!test.sound && !test.vibration) return say('trouble', 'Turn on at least one of the two.');
  if (test.sound && test.barely === null) return say('trouble', 'Set how loud first.');
  if (!(await sound.allow()) && test.sound)
    return say('trouble', "This browser doesn't let the page play sound. Press again.");
  const watch = await source.ask().catch(() => null);
  if (!watch) return say('trouble', "Your watch can't be reached. Check its Wi-Fi.");
  if (!watch.recording) return say('trouble', "Your watch isn't recording. Start it there first.");
  if (watch.charging) return say('trouble', 'Your watch is on its charger. Put it on first.');
  const check = test.nights.length === 0 && !isDemo;
  const night: Night = {
    startedAt: source.now(),
    check,
    kind: check ? 'nothing' : isDemo ? 'sound' : nextKind(test),
    plays: 0,
    played: 0,
    stirred: 0,
    known: 0,
    listened: 0,
    battery: [watch.battery, null],
    report: null,
  };
  test.nights.push(night);
  save();
  show('home', false);
  show('dark', true);
  say('dark-note', 'Good night.');
  running = new Running(await model, night);
  if (!phone) document.documentElement.requestFullscreen?.().catch(() => undefined);
}

function morning() {
  running?.end();
  running = null;
  if (document.fullscreenElement) void document.exitFullscreen();
  for (const id of ['home', 'dark', 'results']) show(id, false);
  $<HTMLFormElement>('report').reset();
  say('vivid-says', '5');
  show('about', false);
  show('morning', true);
}

function report(event: Event) {
  event.preventDefault();
  const form = new FormData($<HTMLFormElement>('report'));
  const remembers = form.get('dream') === 'yes';
  test.nights.at(-1)!.report = {
    vivid: remembers ? Number(form.get('vivid')) : null,
    lucid: remembers && form.get('lucid') === 'yes',
    noticed: form.get('noticed') as 'no' | 'unsure' | 'yes',
    text: remembers ? String(form.get('text')).slice(0, 4_000) : '',
  };
  save();
  home();
}

const NAMES = { nothing: 'Quiet nights', sound: 'Sound', vibration: 'Vibration' };

function results() {
  test.open = true;
  save();
  const rows = compare(test).map(({ kind, nights, lucid, vivid, luck }) => {
    const row = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = NAMES[kind];
    const chance = (part: number) =>
      `luck alone does this ${Math.max(1, Math.round(part * 100))}% of the time`;
    row.append(
      name,
      ` ${nights} ${nights === 1 ? 'night' : 'nights'}. Knew they were dreaming: ${lucid}${luck ? ` (${chance(luck.lucid)})` : ''}. ` +
        `Vividness: ${vivid === null ? 'no dreams' : vivid.toFixed(1)}${luck && vivid !== null ? ` (${chance(luck.vivid)})` : ''}.`,
    );
    return row;
  });
  $('rows').replaceChildren(...rows);
  for (const id of ['home', 'dark', 'morning']) show(id, false);
  show('results', true);
}

function copy() {
  const text = JSON.stringify(test, null, 1);
  if (phone) return phone.copy(text);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = 'nights.json';
  link.click();
  URL.revokeObjectURL(link.href);
}

/** Louder and quieter in small steps, while it plays. */
let trying = 0.004;
async function tryLevel(db: number) {
  trying = Math.min(0.3, Math.max(0.0002, louder(trying, db)));
  await sound.allow();
  sound.play(trying, 0.2);
  show('barely', true);
}

const on = (id: string, does: () => unknown) => $(id).addEventListener('click', () => void does());
on('start', start);
on('finish', morning);
on('wake', morning);
on('hush', () => {
  running?.quiet();
  say('dark-note', 'Quiet for the rest of the night.');
});
on('play', () => tryLevel(0));
on('louder', () => tryLevel(3));
on('quieter', () => tryLevel(-3));
on('barely-this', async () => {
  test.barely = trying;
  save();
  show('barely', false);
  // So that nobody meets it for the first time asleep.
  sound.play(nightLevel(trying), 0.5);
  say('level-says', 'This is how loud it gets at night.');
  setTimeout(() => {
    sound.stop();
    home();
  }, 6_000);
});
on('buzz', async () => {
  say('buzz-says', 'Asking your watch. This can take 10 seconds.');
  const stop = source.listen(() => undefined);
  const arrived = await source.vibrate(test.strength).catch(() => false);
  stop();
  say(
    'buzz-says',
    arrived ? 'Your watch got it.' : "Your watch didn't answer. It may need the newer watch app.",
  );
});
on('see', results);
on('early', () => $<HTMLDialogElement>('sure').showModal());
on('really', results);
on('back', home);
on('copy', copy);
$('report').addEventListener('submit', report);
for (const radio of document.querySelectorAll<HTMLInputElement>('[name=dream]'))
  radio.addEventListener('change', () => show('about', radio.value === 'yes'));
$('vivid').addEventListener('input', () => say('vivid-says', $<HTMLInputElement>('vivid').value));
for (const [id, name] of [
  ['sound-on', 'sound'],
  ['vibration-on', 'vibration'],
] as const)
  $(id).addEventListener('change', () => {
    test[name] = $<HTMLInputElement>(id).checked;
    test.dealt = [];
    save();
    home();
  });
$('strength').addEventListener('change', () => {
  test.strength = Number($<HTMLInputElement>('strength').value);
  save();
});
document.addEventListener('visibilitychange', () => {
  if (!phone && document.visibilityState === 'visible') void running?.hold();
});
// The app has its own title above the page.
show('title', !phone);
if (!isDemo) {
  void navigator.storage?.persist?.();
  // A browser goes to the login now, and not when somebody is about to sleep.
  void source.ask().catch(() => null);
}
home();
