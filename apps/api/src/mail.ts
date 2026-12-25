import type { Env } from './env.js';

/** Without both of these the server sends nothing, and says so to whoever asks for a mail. */
export const canMail = (env: Env) => env.RESEND_API_KEY !== '' && env.MAIL_FROM !== '';

export async function sendMail(env: Env, mail: { to: string; subject: string; text: string }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: env.MAIL_FROM, ...mail }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.ok) return;
  const { message = '' } = (await response.json().catch(() => ({}))) as { message?: string };
  // This ends up in the log, and Resend likes to repeat addresses.
  throw new Error(
    `Resend answered ${response.status}: ${message.replace(/\S+@\S+/g, '(address)')}`,
  );
}
