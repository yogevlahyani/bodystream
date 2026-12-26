import { expect, test } from 'vitest';
import { chrome, freePort, openBrowser } from './browser.js';
import { newDevice, newUser, PASSWORD, startApp } from './helpers.js';

const text = (id: string) => `document.getElementById('${id}').textContent`;
const hidden = (id: string) => `document.getElementById('${id}').hidden`;
const click = (id: string) => `document.getElementById('${id}').click()`;

/** How strong each of these frequencies is in one second of the sound, and how evenly it pulses. */
const LISTEN = `import(new URL('sound.js', document.baseURI)).then(async ({ buildSound }) => {
  const context = new OfflineAudioContext(1, 48000, 48000);
  buildSound(context, context.destination).start();
  const sound = (await context.startRendering()).getChannelData(0);
  const strength = (hertz) => {
    let [a, b] = [0, 0];
    sound.forEach((value, i) => {
      a += value * Math.cos((2 * Math.PI * hertz * i) / 48000);
      b += value * Math.sin((2 * Math.PI * hertz * i) / 48000);
    });
    return Math.hypot(a, b) / 24000;
  };
  const loud = Array.from({ length: 80 }, (_, i) =>
    Math.max(...sound.subarray(i * 600, i * 600 + 600).map(Math.abs)));
  window.heard = JSON.stringify({ at: [40, 460, 500, 540].map(strength), loudest: Math.max(...loud) });
})`;

test.skipIf(!chrome)(
  'a whole night, in a real browser',
  async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const app = await startApp({ PUBLIC_URL: origin });
    await app.listen(port);
    const browser = await openBrowser(chrome!);
    let sending: ReturnType<typeof setInterval> | undefined;
    try {
      // Made-up data, sixty minutes in a few seconds, and all the way to the results.
      await browser.open(`${origin}/night/?demo`);
      await browser.until(`${text('progress')}.startsWith('The first night')`);
      await browser.run(LISTEN);
      await browser.until('window.heard');
      const { at, loudest } = JSON.parse(String(await browser.run('window.heard'))) as {
        at: number[];
        loudest: number;
      };
      // A 500 Hz tone that swells 40 times a second has 460 and 540 in it, but nothing at 40.
      [0, 0.25, 0.5, 0.25].forEach((expected, i) => expect(at[i]).toBeCloseTo(expected, 2));
      expect(loudest).toBeLessThanOrEqual(1);
      await browser.press('start');
      await browser.until(`!${hidden('dark')}`);
      await new Promise((resolve) => setTimeout(resolve, 28_000));
      await browser.run(click('wake'));
      await browser.until(`!${hidden('morning')}`);
      await browser.run(`document.querySelector('[name=dream][value=yes]').click()`);
      expect(await browser.run(hidden('about'))).toBe(false);
      await browser.run(`{
        document.querySelector('[name=lucid][value=yes]').click();
        document.querySelector('[name=noticed][value=no]').click();
        document.querySelector('#report .main').click();
      }`);
      await browser.until(`${text('last')}.startsWith('Last night: ')`);
      expect(await browser.run(text('last'))).toMatch(/Last night: [1-9]\d* moments?/);
      expect(await browser.run(text('progress'))).toBe('1 of 60 nights that count. 1 in all.');
      await browser.run(`${click('early')}, ${click('really')}`);
      await browser.until(`${text('rows')}.includes('Sound 1 night. Knew they were dreaming: 1')`);

      // With a login and a watch.
      await browser.open(`${origin}/night/`);
      await browser.until(`location.pathname === '/connect'`);
      const user = await newUser(app, 'night@example.com');
      const watch = await newDevice(app, user);
      await browser.run(`fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '${JSON.stringify({ email: 'night@example.com', password: PASSWORD })}',
      }).then(() => location.assign('/night/'))`);
      await browser.until(`location.pathname === '/night/' && ${text('progress')}`);
      await browser.press('start');
      await browser.until(`${text('trouble')} === 'Set how loud first.'`);
      await browser.run(`${click('play')}, ${click('louder')}`);
      await browser.until(`!${hidden('barely')}`);
      await browser.run(click('barely-this'));
      await browser.until(`!${hidden('level-set')}`);
      await browser.press('start');
      await browser.until(`${text('trouble')}.startsWith("Your watch can't be reached")`);

      let shaken = 0;
      const asWatch = (path: string, body: object) =>
        app.http.post(path).set('Authorization', `Bearer ${watch.token}`).send(body);
      sending = setInterval(() => {
        const samples = { sentAt: Date.now(), clock: 0, streams: {}, vibrates: true };
        asWatch(`/v1/watch/${watch.id}/samples`, samples).then(
          ({ body }) => void (shaken = body.vibrate ?? shaken),
          () => undefined,
        );
      }, 500);
      await asWatch(`/v1/watch/${watch.id}`, {
        recording: true,
        problem: null,
        values: { watch: [83, 0, 0, 0, 30] },
        labels: [],
      }).expect(200);
      await browser.run(click('buzz'));
      await browser.until(`${text('buzz-says')} === 'Your watch got it.'`);
      expect(shaken).toBe(80);
      await browser.press('start');
      await browser.until(`!${hidden('dark')}`);
      // Kept, so that a phone that restarts at night still asks in the morning.
      await browser.open(`${origin}/night/`);
      await browser.until(`!${hidden('home')} && !${hidden('finish')}`);
      const kept = `JSON.parse(localStorage.getItem('bodystream.night')).nights`;
      expect(JSON.parse(String(await browser.run(`JSON.stringify(${kept})`)))).toMatchObject([
        { check: true, kind: 'nothing', battery: [83, null], report: null },
      ]);

      // Inside the phone app it asks the app, and not the server.
      await browser.before(`
        window.told = [];
        window.ReactNativeWebView = {
          postMessage: (text) => {
            const said = JSON.parse(text);
            window.told.push(said);
            const answers = {
              ask: { recording: true, battery: 90, charging: false },
              vibrate: true,
            };
            if (said.type in answers)
              window.postMessage(
                JSON.stringify({ type: 'answer', id: said.id, value: answers[said.type] }), '*');
          },
        };
      `);
      const told = (type: string) => `window.told?.filter((said) => said.type === '${type}')`;
      await browser.open(`${origin}/night/?app`);
      await browser.until(`location.search === '?app' && ${told('ask')}?.length === 1`);
      expect(await browser.run(hidden('title'))).toBe(true);
      await browser.run(click('buzz'));
      await browser.until(`${text('buzz-says')} === 'Your watch got it.'`);
      expect(await browser.run(`JSON.stringify(${told('listen')}.map(({ on }) => on))`)).toBe(
        '[true,false]',
      );
      await browser.run(click('copy'));
      await browser.until(`JSON.parse(${told('copy')}[0].text).nights.length === 1`);
      await browser.run(click('finish'));
      await browser.run(`{
        document.querySelector('[name=dream][value=no]').click();
        document.querySelector('[name=noticed][value=no]').click();
        document.querySelector('#report .main').click();
      }`);
      await browser.press('start');
      await browser.until(`!${hidden('dark')} && ${told('dark')}.at(-1).on`);
      await browser.run(click('wake'));
      await browser.until(`!${hidden('morning')} && !${told('dark')}.at(-1).on`);
    } finally {
      clearInterval(sending);
      await browser.close();
      await app.stop();
    }
  },
  120_000,
);

test('serves the page for the night without a login', async () => {
  const app = await startApp();
  try {
    await app.http.get('/night').expect(301).expect('Location', '/night/');
    const page = await app.http.get('/night/').expect(200).expect('Content-Type', /html/);
    const base = /<base href="(\/night\/[0-9a-f]{16}\/)"/.exec(page.text)![1]!;
    const names = ['night', 'minutes', 'rem', 'player', 'plan', 'sound', 'watch', 'app', 'demo'];
    for (const file of ['style.css', 'rem.json', ...names.map((name) => `${name}.js`)])
      await app.http.get(base + file).expect(200);
    await app.http.get(`${base}page.js`).expect(404);
  } finally {
    await app.stop();
  }
});
