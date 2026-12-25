import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { chrome, freePort, openBrowser } from './browser.js';
import { startApp } from './helpers.js';
test('shots', async () => {
  const port = await freePort();
  const app = await startApp({ PUBLIC_URL: `http://localhost:${port}` });
  await app.listen(port);
  const b = await openBrowser(chrome!);
  await b.open(`http://localhost:${port}/body/moving/?demo`);
  await b.until(`document.getElementById('state').textContent === 'A recording of another person'`);
  for (let i = 0; i < 9; i++) {
    writeFileSync(`/tmp/shot${i}.jpg`, Buffer.from(String((await b.shot()).data), 'base64'));
    await new Promise((r) => setTimeout(r, 2_600));
  }
  await b.close();
  await app.stop();
}, 120_000);
