import { gzipSync } from 'node:zlib';
import { encodeBlock } from '@bodystream/blocks';
const B = 'http://localhost:3000';
const J = { 'content-type': 'application/json' };
const up = await fetch(B + '/api/auth/sign-up/email', { method: 'POST', headers: { ...J, Origin: B, 'x-signup-code': 'ci' }, body: JSON.stringify({ email: 'live@example.com', password: 'correcthorsebattery', name: 'x' }) });
if (!up.ok) throw new Error('sign up ' + (await up.text()));
const A = { Authorization: 'Bearer ' + up.headers.get('set-auth-token') };
const dev = await (await fetch(B + '/v1/devices', { method: 'POST', headers: { ...J, ...A }, body: JSON.stringify({ name: 'Galaxy Watch' }) })).json();
const now = Date.now(), H = 1_800_000;
const wave = (t, h) => Math.sin(((t / 3_600_000 - h) / 24) * 2 * Math.PI);
let steps = 1000, seq = 0, pulse = 0, breath = 0;
const M5 = 300_000, from = new Date().setHours(0, 0, 0, 0) - 9 * 3_600_000;
for (let start = from; start + M5 < now; start += M5) {
  const hour = ((start - from) / 3_600_000 + 15) % 24, n = seq;
  const asleep = hour < 7.5 || hour > 23, still = asleep ? n % 9 !== 4 : n % 7 === 0 || (hour > 9 && hour < 11 && n % 3);
  const T = (every) => Array.from({ length: M5 / every }, (_, i) => start + i * every);
  const r = (x) => (Math.random() - 0.5) * x;
  const s = T(1000), p = T(40), m = T(60_000);
  const g = still ? 4 : 330, rate = asleep ? 12.6 + 1.6 * Math.sin(start / 5_400_000) : 15.5 + 1.5 * Math.sin(start / 2_000_000), heart = asleep ? 52 : 70;
  const b = p.map(() => Math.sin(2 * Math.PI * (breath += (rate + r(3)) / 60 / 25)));
  const green = p.map((_, i) => { pulse += (heart * (1 + 0.04 * b[i])) / 60 / 25; return Math.round(2_000_000 + 700 * b[i] + 4500 * (1 - 0.13 * b[i]) * Math.max(0, Math.sin(2 * Math.PI * pulse)) ** 2 + r(200)); });
  const col = (...c) => c.map((x) => (Array.isArray(x) ? x : [x, 'i32']));
  const st = (name, t, columns, data) => ({ name, columns: [['t', 'i64'], ...columns], data: { t, ...data } });
  const block = gzipSync(encodeBlock([
    st('heart_rate', s, col('bpm', 'status'), { bpm: s.map(() => Math.round(heart + r(asleep ? 6 : 22))), status: s.map(() => 1) }),
    st('ppg', p, col('green', 'green_status'), { green, green_status: p.map(() => 0) }),
    st('accelerometer', p, col('x', 'y', 'z'), { x: p.map((_, i) => Math.round(6 * b[i] + r(g))), y: p.map((_, i) => Math.round(-4 * b[i] + r(g))), z: p.map(() => 4096 + Math.round(r(g))) }),
    st('skin_temperature', m, col(['object', 'f32'], ['ambient', 'f32'], 'status'), { object: m.map((t) => 33.2 - 0.9 * wave(t, 6) + r(0.2)), ambient: m.map((t) => 29.5 - wave(t, 6) + r(0.2)), status: m.map(() => 0) }),
    st('steps', m, col('since_boot'), { since_boot: m.map(() => (steps += asleep ? 0 : Math.round(Math.random() * 14))) }),
  ]));
  const res = await fetch(`${B}/v1/blocks/${dev.id}/abcdef0123456789/${seq++}`, { method: 'POST', headers: { Authorization: 'Bearer ' + dev.token, 'content-type': 'application/gzip' }, body: block });
  if (!res.ok) throw new Error(res.status + (await res.text()));
}
await fetch(B + '/v1/body', { method: 'PUT', headers: { ...J, ...A }, body: JSON.stringify({ gender: 'other', height: 171, weight: 72, bodyFat: null, age: 41, wrist: 'left' }) });
const { writeFileSync } = await import('node:fs');
writeFileSync('/tmp/seed.json', JSON.stringify({ dev, token: up.headers.get('set-auth-token') }));
console.log('seeded', seq);
