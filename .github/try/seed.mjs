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
let steps = 1000, seq = 0;
for (let start = Math.floor((now - 7 * 86_400_000) / H) * H; start + H < now; start += H) {
  const hour = (start / 3_600_000) % 24, day = Math.floor(start / 86_400_000);
  if ((hour >= 5 && hour < 6.5) || (day % 5 === 0 && hour < 9)) continue; // charging
  const awake = hour > 7 && hour < 23;
  const run = hour >= 9 && hour < 10;
  const T = (every) => Array.from({ length: H / every }, (_, i) => start + i * every);
  const r = (x) => (Math.random() - 0.5) * x;
  const s = T(2000), a = T(400), m = T(60_000);
  const g = run ? 1500 : awake ? 260 : 8;
  const col = (...c) => c.map((x) => (Array.isArray(x) ? x : [x, 'i32']));
  const st = (name, t, columns, data) => ({ name, columns: [['t', 'i64'], ...columns], data: { t, ...data } });
  const block = gzipSync(encodeBlock([
    st('heart_rate', s, col('bpm', 'status'), { bpm: s.map((t) => Math.round((run ? 138 : awake ? 74 : 54) + 5 * wave(t, 9) + r(awake ? 22 : 6))), status: s.map(() => 1) }),
    st('accelerometer', a, col('x', 'y', 'z'), { x: a.map(() => Math.round(r(g))), y: a.map(() => Math.round(r(g))), z: a.map(() => 4096 + Math.round(r(g))) }),
    st('gyroscope', a, col(['x', 'f32'], ['y', 'f32'], ['z', 'f32']), { x: a.map(() => r(g / 400)), y: a.map(() => r(g / 400)), z: a.map(() => r(g / 400)) }),
    st('skin_temperature', m, col(['object', 'f32'], ['ambient', 'f32'], 'status'), { object: m.map((t) => 33.2 - 0.9 * wave(t, 6) + r(0.2)), ambient: m.map((t) => 29.5 - wave(t, 6) + r(0.2)), status: m.map(() => 0) }),
    st('light', m, col(['lux', 'f32']), { lux: m.map(() => (awake ? 280 + r(300) + (run ? 9000 : 0) : 0)) }),
    st('pressure', s, col(['hpa', 'f32']), { hpa: s.map((t) => 1009 + 1.4 * wave(2 * t, 4) + r(0.1)) }),
    st('beats', s, col('interval_ms', 'status'), { interval_ms: s.map(() => Math.round(860 + r(70))), status: s.map(() => 0) }),
    st('steps', m, col('since_boot'), { since_boot: m.map(() => (steps += run ? 140 : awake ? Math.round(Math.random() * 14) : 0)) }),
  ]));
  const res = await fetch(`${B}/v1/blocks/${dev.id}/abcdef0123456789/${seq++}`, { method: 'POST', headers: { Authorization: 'Bearer ' + dev.token, 'content-type': 'application/gzip' }, body: block });
  if (!res.ok) throw new Error(res.status + (await res.text()));
}
await fetch(B + '/v1/body', { method: 'PUT', headers: { ...J, ...A }, body: JSON.stringify({ gender: 'other', height: 171, weight: 72, bodyFat: null, age: 41, wrist: 'left' }) });
const { writeFileSync } = await import('node:fs');
writeFileSync('/tmp/seed.json', JSON.stringify({ dev, token: up.headers.get('set-auth-token') }));
console.log('seeded', seq);
