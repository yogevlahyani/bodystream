import { expect, test } from 'vitest';
import { chrome, freePort, openBrowser } from './browser.js';
import { newDevice, newUser, PASSWORD, startApp } from './helpers.js';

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
        const typed = { gender: 'female', height: 165, weight: 60, age: 30, wrist: 'right' };
        for (const [name, value] of Object.entries(typed)) form.elements[name].value = value;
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
      });

      sending = setInterval(
        () =>
          void app.http
            .post(`/v1/watch/${watch.id}/samples`)
            .set('Authorization', `Bearer ${watch.token}`)
            .send(samples(Date.now()))
            .catch(() => undefined),
        200,
      );
      await browser.until(`${text('bpm')} === '73' && ${text('warmth')} === '33.3 °C'`);
      expect(await browser.run(text('state'))).toBe('Measured by your watch now');
      await browser.until(
        `${text('values')}.includes('0°Forearm') || ${text('values')}.includes('Forearm0°')`,
      );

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
      expect(await browser.run(`JSON.stringify(window.told.slice(1))`)).toBe(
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
      // A finger on the body tilts it. One beside it is for the page around this one.
      const line = `document.querySelector('#lines path').getAttribute('d')`;
      await browser.run(`{
        window.taken = [];
        const body = document.getElementById('body');
        body.addEventListener('touchstart', (event) => taken.push(event.defaultPrevented));
      }`);
      const before = await browser.run(line);
      expect(before).toMatch(/^M/);
      await browser.drag([12, 400], [40, 250]);
      await new Promise((done) => setTimeout(done, 300));
      expect(await browser.run(line)).toBe(before);
      await browser.drag([195, 300], [195, 220]);
      await browser.until(`${line} !== '${before}'`);
      expect(await browser.run(`taken.join()`)).toBe('false,true');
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
  90_000,
);
