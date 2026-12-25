import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { chrome, freePort, openBrowser } from './browser.js';
import { startApp } from './helpers.js';
test('shots', async () => {
  const port = await freePort();
  const app = await startApp({ PUBLIC_URL: `http://localhost:${port}` });
  await app.listen(port);
  const b = await openBrowser(chrome!);
  let i = 10;
  const shot = async () => writeFileSync(`/tmp/shot${i++}.jpg`, Buffer.from(String((await b.shot()).data), 'base64'));
  const wait = (n: number) => new Promise((r) => setTimeout(r, n));
  for (const q of ['demo', 'demo&pose=sit&small', 'demo&pose=lie&small', 'demo&pose=side&small', 'demo&small', 'demo&edit']) {
    await b.open(`http://localhost:${port}/body/?${q}`); await wait(5000); await shot();
    if (q.includes('pose')) { await b.run(`document.querySelector('[data-inside=no]').click()`); await wait(1500); await b.drag([195, 250], [120, 250]); await wait(1200); await shot(); }
  }
  await b.close();
  await app.stop();
}, 180_000);
