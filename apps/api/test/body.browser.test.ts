import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { chrome, freePort, openBrowser } from './browser.js';
import { newDevice, newUser, PASSWORD, startApp } from './helpers.js';

const sample = JSON.parse(
  readFileSync(new URL('../public/body/sample.json', import.meta.url), 'utf8'),
) as number[][];
const text = (id: string) => `document.getElementById('${id}').textContent`;
const samples = (at: number) => ({
  sentAt: at,
  clock: 0,
  streams: {
    heart_rate: [[at, 73, 1]],
    skin_temperature: [[at, 33.25, 29, 0]],
    accelerometer: Array.from({ length: 5 }, (_, i) => [at - 160 + i * 40, 0, 0, 4_096]),
  },
});

test.skipIf(!chrome)(
  'the body takes the shape and shows what the watch sends, in a real browser',
  async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const app = await startApp({ PUBLIC_URL: origin });
    await app.listen(port);
    const browser = await openBrowser(chrome!);
    let sending: ReturnType<typeof setInterval> | undefined;
    try {
      const user = await newUser(app, 'body@example.com');
      const watch = await newDevice(app, user);
      await browser.open(`${origin}/body/`);
      await browser.until(`location.pathname === '/connect'`);
      await browser.run(`fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '${JSON.stringify({ email: 'body@example.com', password: PASSWORD })}',
      }).then(() => location.assign('/body/'))`);
      await browser.until(
        `location.pathname === '/body/' && ${text('state')}.startsWith('Waiting')`,
      );
      expect(await browser.run(text('measures'))).toContain('invented');
      expect(await browser.run(`document.getElementById('heart').hidden`)).toBe(true);

      await browser.run(`{
        document.getElementById('shape').click();
        const form = document.querySelector('form');
        const typed = { gender: 'female', height: 165, weight: 60, age: 30 };
        for (const [name, value] of Object.entries(typed)) form.elements[name].value = value;
        document.querySelector('[name=wrist][value=right]').click();
        document.getElementById('save').click();
      }`);
      await browser.until(`${text('measures')} === '165 cm · 60 kg · 28% fat, calculated'`);
      expect((await app.http.get('/v1/body').set(user)).body.shape).toEqual({
        gender: 'female',
        height: 165,
        weight: 60,
        age: 30,
        bodyFat: null,
        wrist: 'right',
        // Chosen with the wrist, as most people wear it there.
        crown: 'elbow',
      });

      const send = (message: object) =>
        void app.http
          .post(`/v1/watch/${watch.id}/samples`)
          .set('Authorization', `Bearer ${watch.token}`)
          .send(message)
          .catch(() => undefined);
      sending = setInterval(() => send(samples(Date.now())), 200);
      await browser.until(`${text('bpm')} === '73' && ${text('warmth')} === '33.3 °C'`);
      expect(await browser.run(text('state'))).toBe('Measured by your watch now');
      await browser.until(
        `${text('values')}.includes('0°Forearm') || ${text('values')}.includes('Forearm0°')`,
      );

      // Someone walks, with the watch on the left. The body goes with them, and says it's a guess.
      clearInterval(sending);
      await app.http
        .put('/v1/body')
        .set(user)
        .send({ gender: 'male', height: 178, weight: 76, bodyFat: null, age: 30, wrist: 'left' })
        .expect(204);
      await browser.run(`location.assign('/body/?walk')`);
      await browser.until(`location.search === '?walk' && ${text('state')}.startsWith('Waiting')`);
      const guessed = `document.getElementById('guessed').hidden`;
      expect(await browser.run(guessed)).toBe(true);
      let i = 0;
      sending = setInterval(() => {
        const now = Date.now();
        const five = Array.from({ length: 5 }, (_, k) => sample[(i + k) % 200]!);
        i += 5;
        const time = (k: number) => now - 160 + k * 40;
        const streams = {
          skin_temperature: [[now, 33.25, 29, 0]],
          accelerometer: five.map((s, k) => [time(k), ...s.slice(0, 3)]),
          gyroscope: five.map((s, k) => [time(k), ...s.slice(3).map((v) => v / 1_000)]),
        };
        send({ sentAt: now, clock: 0, streams });
      }, 200);
      await browser.until(`${text('values')}.includes('upright')`);
      expect(await browser.run(guessed)).toBe(false);
      // The line to the wrist goes where the wrist goes.
      const wristLine = `document.querySelector('#lines path')?.getAttribute('d')`;
      const first = await browser.run(wristLine);
      await browser.until(`(${wristLine} ?? '${first}') !== '${first}'`);

      // Inside the phone app it asks the app, and not the server.
      clearInterval(sending);
      await browser.before(`
        window.told = [];
        window.ReactNativeWebView = { postMessage: (said) => window.told.push(JSON.parse(said)) };
        window.say = (message) => window.postMessage(JSON.stringify(message), '*');
      `);
      await browser.open(`${origin}/body/?app`);
      await browser.until(`location.search === '?app' && window.told?.[0]?.type === 'ready'`);
      const shape = {
        gender: 'other',
        height: 180,
        weight: 80,
        bodyFat: 15,
        age: 50,
        wrist: 'left',
        crown: 'hand',
      };
      await browser.run(`window.say(${JSON.stringify({ type: 'shape', shape })})`);
      await browser.until(`${text('measures')} === '180 cm · 80 kg · 15% fat'`);
      expect(await browser.run(`document.getElementById('trained').hidden`)).toBe(true);
      await browser.run(
        `window.say({ type: 'muscles', sets: { triceps: 4, 'lower back': 6, cardio: 1 } })`,
      );
      await browser.until(
        `${text('trained')}.replaceAll('\u00a0', ' ') === 'Sets in 7 days: lower back 6 · triceps 4'`,
      );
      await browser.run(`window.say({ type: 'muscles', sets: {} })`);
      await browser.until(`${text('trained')}.startsWith('No muscles')`);
      const message = { watch: 'w', ...samples(Date.now()) };
      await browser.run(`window.say(${JSON.stringify({ type: 'live', message })})`);
      await browser.until(`${text('bpm')} === '73'`);
      await browser.run(
        `document.getElementById('shape').click(), document.getElementById('save').click()`,
      );
      await browser.until(`window.told[1]?.type === 'save'`);
      expect(await browser.run(`JSON.stringify(window.told[1].shape)`)).toBe(
        JSON.stringify({
          gender: 'other',
          wrist: 'left',
          crown: 'hand',
          height: 180,
          weight: 80,
          age: 50,
          bodyFat: 15,
        }),
      );
      await browser.run(`window.say({ type: 'saved', problem: 'No network' })`);
      await browser.until(`${text('problem')} === 'No network'`);
      await browser.run(`window.say({ type: 'saved', problem: null })`);

      // On the app's main page: smaller, and the whole screen is one press away.
      await browser.open(`${origin}/body/?small`);
      await browser.until(`location.search === '?small' && window.told?.[0]?.type === 'ready'`);
      await browser.run(`window.say(${JSON.stringify({ type: 'shape', shape })})`);
      await browser.until(`${text('measures')} === '180 cm · 80 kg · 15% fat'`);
      await browser.run(
        `document.getElementById('open').click(), document.getElementById('shape').click()`,
      );
      expect(
        await browser.run(`JSON.stringify(window.told.filter(({ type }) => type === 'open'))`),
      ).toBe(
        JSON.stringify([
          { type: 'open', edit: false },
          { type: 'open', edit: true },
        ]),
      );
      expect(await browser.run(`document.getElementById('edit').open`)).toBe(false);
      await browser.until(`${text('state')}.startsWith('Waiting')`);
      await browser.run(`window.say({ type: 'pause', paused: true })`);
      const later = { watch: 'w', ...samples(Date.now()) };
      await browser.run(`window.say(${JSON.stringify({ type: 'live', message: later })})`);
      await browser.run(`new Promise((done) => setTimeout(done, 500))`);
      expect(await browser.run(text('state'))).toMatch(/^Waiting/);
      await browser.run(`window.say({ type: 'pause', paused: false })`);
      await browser.until(`${text('bpm')} === '73'`);
      // The breathing is only drawn, until the app knows its rate.
      const drawn = `document.querySelector('#drawn .short').textContent`;
      expect(await browser.run(drawn)).toContain('breathing are drawn');
      // Sent anew where it matters: after a few quiet seconds the page shows no values.
      const sendNow = () => {
        const message = { watch: 'w', ...samples(Date.now()) };
        return browser.run(
          `window.say(${JSON.stringify({ type: 'live', breathing: 12.4, message })})`,
        );
      };
      await sendNow();
      await browser.until(`${drawn}.includes('Breathing is estimated')`);
      expect(await browser.run(text('values'))).toContain('about 12');
      // A finger on the body tilts it. Beside it and between the buttons, the app scrolls.
      const free = `JSON.stringify(window.told.findLast(({ type }) => type === 'free').areas)`;
      const isFree = async (x: number, y: number) =>
        (JSON.parse(String(await browser.run(free))) as number[][]).some(
          ([left, top, width, height]) =>
            x >= left! && x < left! + width! && y >= top! && y < top! + height!,
        );
      expect(await isFree(195, 250)).toBe(false);
      expect(await isFree(12, 500)).toBe(true);
      const button = `document.getElementById('open').getBoundingClientRect()`;
      const [x, y] = [await browser.run(`${button}.x`), await browser.run(`${button}.y`)];
      expect(await isFree(Number(x) + 10, Number(y) + 10)).toBe(false);
      const line = `document.querySelector('#lines path')?.getAttribute('d')`;
      await sendNow();
      await browser.until(line);
      const before = await browser.run(line);
      expect(before).toMatch(/^M/);
      await browser.drag([195, 300], [195, 220]);
      await browser.until(`(${line} ?? '${before}') !== '${before}'`);
      const lighter = { ...shape, weight: 75 };
      await browser.run(`window.say(${JSON.stringify({ type: 'shape', shape: lighter })})`);
      await browser.until(`${text('measures')} === '180 cm · 75 kg · 15% fat'`);
      await browser.open(`${origin}/body/?edit`);
      await browser.until(`location.search === '?edit' && window.told?.[0]?.type === 'ready'`);
      await browser.run(`window.say(${JSON.stringify({ type: 'shape', shape })})`);
      await browser.until(`document.getElementById('edit').open`);
    } finally {
      clearInterval(sending);
      await browser.close();
      await app.stop();
    }
  },
  120_000,
);
