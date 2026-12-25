import { createApp } from './app.js';
import { loadEnv } from './env.js';
import { canMail } from './mail.js';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT);
console.log(`Listening on ${env.PORT}`);
if (!canMail(env))
  console.log('"Forgot password" is off, because RESEND_API_KEY and MAIL_FROM are not both set.');
