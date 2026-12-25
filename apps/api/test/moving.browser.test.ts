import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { chrome, freePort, openBrowser } from './browser.js';
import { newDevice, newUser, PASSWORD, startApp } from './helpers.js';

const text = (id: string) => `document.getElementById('${id}').textContent`;
const sample = JSON.parse(
  readFileSync(new URL('../public/body/sample.json', import.meta.url), 'utf8'),
) as number[][];

test.skipIf(!chrome)(
  'the body moves with a live watch, in a real browser',
  async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const app = await startApp({ PUBLIC_URL: origin });
    await app.listen(port);
    const browser = await openBrowser(chrome!);
    let sending: ReturnType<typeof setInterval> | undefined;
    try {
      const user = await newUser(app, 'moving@example.com');
      const watch = await newDevice(app, user);
      await browser.open(`${origin}/body/moving`);
      await browser.until(`location.pathname === '/connect'`);
      await browser.run(`fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '${JSON.stringify({ email: 'moving@example.com', password: PASSWORD })}',
      }).then(() => location.assign('/body/moving'))`);
      await browser.until(
        `location.pathname === '/body/moving/' && ${text('state')}.startsWith('Waiting')`,
      );
      expect(await browser.run(text('posture'))).toBe('–');

      let i = 0;
      sending = setInterval(() => {
        const now = Date.now();
        const five = Array.from({ length: 5 }, (_, k) => sample[(i + k) % 200]!);
        i += 5;
        const time = (k: number) => now - 160 + k * 40;
        void app.http
          .post(`/v1/watch/${watch.id}/samples`)
          .set('Authorization', `Bearer ${watch.token}`)
          .send({
            sentAt: now,
            clock: 0,
            streams: {
              accelerometer: five.map((s, k) => [time(k), ...s.slice(0, 3)]),
              gyroscope: five.map((s, k) => [time(k), ...s.slice(3).map((v) => v / 1_000)]),
            },
          })
          .catch(() => undefined);
      }, 200);
      await browser.until(`${text('state')} === 'Moving with your watch'`);
      await browser.until(`${text('posture')} === 'standing or walking'`);
      // The arm of someone who walks hangs down.
      await browser.until(`${text('forearm')}.endsWith('° down')`);

      // Worn the other way round it would point up, and that is remembered.
      await browser.run(`document.querySelector('[name=crown][value=elbow]').click()`);
      await browser.until(`${text('forearm')}.endsWith('° up')`);
      await browser.open(`${origin}/body/moving/?again`);
      await browser.until(`location.search === '?again' && ${text('forearm')}.endsWith('° up')`);
      expect(await browser.run(`document.querySelector('[value=elbow]').checked`)).toBe(true);

      clearInterval(sending);
      await browser.until(`${text('state')} === 'Your watch stopped sending'`);

      await browser.open(`${origin}/body/moving/?demo`);
      await browser.until(`${text('state')} === 'A recording of another person'`);
      expect(await browser.run(`document.querySelector('[value=hand]').checked`)).toBe(true);
    } finally {
      clearInterval(sending);
      await browser.close();
      await app.stop();
    }
  },
  90_000,
);
