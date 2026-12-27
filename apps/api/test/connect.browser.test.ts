import { createHash, randomBytes } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { chrome, freePort, openBrowser } from './browser.js';
import { newUser, PASSWORD, startApp } from './helpers.js';

test.skipIf(!chrome)(
  'a person connects an app and disconnects it, in a real browser',
  async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const client = {
      client_id: 'https://claude.ai/oauth/test',
      client_name: 'Test app',
      redirect_uris: ['http://localhost/health'],
      token_endpoint_auth_method: 'none',
      application_type: 'native',
    };
    const app = await startApp({ PUBLIC_URL: origin }, async () => Response.json(client));
    await app.listen(port);
    const browser = await openBrowser(chrome!);
    try {
      await newUser(app, 'browser@example.com');
      const verifier = randomBytes(32).toString('base64url');
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: client.client_id,
        redirect_uri: `${origin}/health`,
        scope: 'data:read labels:write offline_access',
        state: 'back',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        resource: `${origin}/mcp`,
      });
      await browser.open(`${origin}/api/auth/oauth2/authorize?${query}`);
      await browser.until(
        `location.pathname === '/connect' && !document.getElementById('sign-in').hidden`,
      );
      const signIn = (password: string) =>
        browser.run(`{
        const form = document.getElementById('sign-in');
        form.email.value = 'browser@example.com';
        form.password.value = ${JSON.stringify(password)};
        form.querySelector('button').click();
      }`);
      await signIn('not the password');
      await browser.until(`document.getElementById('problem').textContent.includes('Invalid')`);
      await signIn(PASSWORD);

      await browser.until(
        `location.pathname === '/connect/allow' && !document.getElementById('allow').disabled`,
      );
      const text = await browser.run('document.body.innerText');
      expect(text).toContain('Test app (claude.ai) wants to read your data and save labels');
      expect(text).toContain("It can't change or delete anything else");
      expect(text).toContain('browser@example.com');
      expect(text).toContain(`localhost:${port}`);
      await browser.run(`document.getElementById('allow').click()`);
      await browser.until(`location.pathname === '/health' && location.search.includes('code=')`);
      expect(await browser.run('location.search')).toContain('state=back');

      await browser.open(`${origin}/connect`);
      await browser.until(`document.querySelector('#connections li') !== null`);
      expect(await browser.run(`document.querySelector('#connections li').textContent`)).toContain(
        'also saves labels',
      );
      await browser.run(`document.querySelector('#connections li button').click()`);
      await browser.until(`document.querySelector('#connections ul').textContent === 'None.'`);
    } finally {
      await browser.close();
      await app.stop();
    }
  },
  60_000,
);

test.skipIf(!chrome)(
  'a person who forgot the password sets a new one, in a real browser',
  async () => {
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    const app = await startApp({
      PUBLIC_URL: origin,
      RESEND_API_KEY: 'test-key',
      MAIL_FROM: 'Bodystream <bodystream@example.com>',
    });
    await app.listen(port);
    const browser = await openBrowser(chrome!);
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    try {
      await newUser(app, 'browser@example.com');
      const text = (id: string) => browser.run(`document.getElementById('${id}').textContent`);
      await browser.open(`${origin}/connect`);
      await browser.until(
        `location.pathname === '/connect' && !document.getElementById('sign-in').hidden`,
      );
      await browser.run(`{
        document.getElementById('sign-in').email.value = 'browser@example.com';
        document.getElementById('forgot').click();
      }`);
      await browser.until(`document.getElementById('sent').textContent.includes('on its way')`);
      await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
      const mail = JSON.parse(String(fetched.mock.calls[0]![1]?.body)) as { text: string };
      const link = /http\S+#\S+/.exec(mail.text)![0];

      const set = (password: string, again: string) =>
        browser.run(`{
        const form = document.getElementById('reset');
        form.password.value = ${JSON.stringify(password)};
        form.again.value = ${JSON.stringify(again)};
        form.querySelector('button').click();
      }`);
      await browser.open(link);
      await browser.until(
        `location.pathname === '/connect/reset' && Boolean(document.getElementById('reset')?.onsubmit)`,
      );
      await set('a brand new battery', 'a brand new batter');
      await browser.until(
        `document.getElementById('problem').textContent.includes('not the same')`,
      );
      await set('a brand new battery', 'a brand new battery');
      await browser.until(`!document.getElementById('done').hidden`);
      expect(await text('problem')).toBe('');

      await browser.open('about:blank');
      await browser.open(link);
      await browser.until(
        `location.pathname === '/connect/reset' && Boolean(document.getElementById('reset')?.onsubmit)`,
      );
      await set('another new battery', 'another new battery');
      await browser.until(
        `document.getElementById('problem').textContent.includes('already used')`,
      );
      await app.http
        .post('/api/auth/sign-in/email')
        .send({ email: 'browser@example.com', password: 'a brand new battery' })
        .expect(200);
    } finally {
      fetched.mockRestore();
      await browser.close();
      await app.stop();
    }
  },
  60_000,
);
