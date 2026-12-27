import { Controller, Get, Header } from '@nestjs/common';
import { MAX_PASSWORD, MIN_PASSWORD, WRITE } from './auth.js';

/**
 * The pages a person sees while an app connects: sign in, then allow. better-auth sends them here
 * with the signed request in the address, and the script hands it back with every step.
 * The link in the mail for a forgotten password opens a page here too.
 */
const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="stylesheet" href="/connect/style.css">
<main>
${body}
<p id="problem" role="alert"></p>
</main>
<script type="module" src="/connect/script.js"></script>
</html>`;

const HOME = page(
  'Bodystream',
  `<h1>Bodystream</h1>
<form id="sign-in" hidden>
  <p>Sign in with the account you use in the phone app.</p>
  <label>Email <input name="email" type="email" autocomplete="username" required autofocus></label>
  <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
  <button>Sign in</button>
  <button id="forgot" type="button" class="quiet">Forgot password?</button>
  <p id="sent" role="status"></p>
</form>
<section id="connections" hidden>
  <p><a href="/body/">See your body in 3D</a>, with what your watch measures now.</p>
  <p>These apps can read your data. Disconnecting works at once.</p>
  <ul></ul>
  <button id="sign-out" class="quiet">Sign out</button>
</section>`,
);

const ALLOW = page(
  'Connect to Bodystream',
  `<h1><span id="app">An app</span> wants to read your data<span class="write" hidden> and save labels</span></h1>
<p>You are signed in as <b id="who"></b>.</p>
<p>It will be able to read:</p>
<ul>
  <li>averages of what your watch recorded, like heart rate, movement, steps and skin temperature</li>
  <li>your labels</li>
  <li>your notes, when you were at the places you named, and when your phone's screen was on</li>
</ul>
<p class="write" hidden>It will also be able to save labels for you, and to change and delete the ones that it saved. A label that you make or change in the app is yours, and it can't touch that.</p>
<p>It can't change or delete anything<span class="write" hidden> else</span>, and it doesn't get the raw samples or which apps you use.</p>
<p>It continues at <b id="where"></b>. You can disconnect it at any time on <a href="/connect" target="_blank">this server's page</a>.</p>
<button id="allow" disabled>Allow</button>
<button id="deny" class="quiet" disabled>Don't allow</button>`,
);

const NEW_PASSWORD = `type="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" maxlength="${MAX_PASSWORD}" required`;
const RESET = page(
  'Set a new password',
  `<h1>Set a new password</h1>
<form id="reset">
  <label>New password, at least ${MIN_PASSWORD} characters <input name="password" ${NEW_PASSWORD} autofocus></label>
  <label>The same again <input name="again" ${NEW_PASSWORD}></label>
  <button>Set password</button>
</form>
<section id="done" hidden>
  <p>Your new password is set. Every phone and browser was signed out, so sign in again with it, in the app or on <a href="/connect">this server's page</a>.</p>
  <p>Your watches keep recording, and connected apps stay connected.</p>
</section>`,
);

const STYLE = `:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif }
body { margin: 0; display: grid; place-items: center; min-height: 100vh }
main { max-width: 26rem; padding: 1.5rem; overflow-wrap: anywhere }
h1 { font-size: 1.5rem; line-height: 1.25 }
label { display: block; margin: 1rem 0 }
input { display: block; box-sizing: border-box; width: 100%; margin-top: .25rem; padding: .6rem; font: inherit }
button { padding: .6rem 1.2rem; font: inherit; cursor: pointer }
.quiet { background: none; border: 0; text-decoration: underline }
[hidden] { display: none }
#problem { color: #c0392b }
`;

const SCRIPT = `const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);

/** Only what the server signed. Anything that was added to the address since stays out. */
function signedRequest() {
  if (!query.has('sig')) return undefined;
  const names = new Set([...query.getAll('ba_param'), 'ba_param', 'sig']);
  return new URLSearchParams([...query].filter(([name]) => names.has(name))).toString();
}

async function call(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const answer = await response.json().catch(() => null);
  if (response.ok) return answer;
  if (response.status === 429) throw new Error('Too many tries. Wait a minute.');
  if (answer?.code === 'INVALID_TOKEN')
    throw new Error('This link was already used or is too old. Press "Forgot password?" where you sign in to get a new one.');
  throw new Error(answer?.message ?? answer?.error_description ?? 'That did not work. Go back to the app and connect again.');
}

const attempt = (work) => async (event) => {
  event?.preventDefault();
  $('problem').textContent = '';
  try {
    await work(event);
  } catch (error) {
    $('problem').textContent = error.message;
  }
};

const request = signedRequest();
const session = () => call('GET', '/api/auth/get-session');

async function home() {
  const signedIn = request ? null : await session();
  $('sign-in').hidden = Boolean(signedIn);
  $('connections').hidden = !signedIn;
  if (!signedIn) return;
  const { connections } = await call('GET', '/v1/connections');
  const list = $('connections').querySelector('ul');
  list.replaceChildren(
    ...connections.map(({ id, name, client, savesLabels }) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.textContent = 'Disconnect';
      button.className = 'quiet';
      button.onclick = attempt(async () => {
        await call('DELETE', '/v1/connections/' + encodeURIComponent(id));
        await home();
      });
      item.append((name ?? 'App') + ' (' + new URL(client).host + (savesLabels ? ', also saves labels' : '') + ') ', button);
      return item;
    }),
  );
  if (connections.length === 0) list.textContent = 'None.';
}

if ($('sign-in')) {
  $('sign-in').onsubmit = attempt(async () => {
    const { email, password } = Object.fromEntries(new FormData($('sign-in')));
    const answer = await call('POST', '/api/auth/sign-in/email', {
      email,
      password,
      rememberMe: false,
      ...(request && { oauth_query: request }),
    });
    if (request && answer?.url) location.assign(answer.url);
    else await home();
  });
  $('forgot').onclick = attempt(async () => {
    $('sent').textContent = '';
    const { email } = $('sign-in');
    if (!email.reportValidity()) return;
    await call('POST', '/api/auth/request-password-reset', { email: email.value });
    $('sent').textContent = 'If this email has an account, a link to set a new password is on its way. It works once, for an hour.';
  });
  $('sign-out').onclick = attempt(async () => {
    await call('POST', '/api/auth/sign-out', {});
    await home();
  });
  await attempt(home)();
} else if ($('reset')) {
  $('reset').onsubmit = attempt(async () => {
    const { password, again } = Object.fromEntries(new FormData($('reset')));
    if (password !== again) throw new Error('Those are not the same.');
    await call('POST', '/api/auth/reset-password', { newPassword: password, token: location.hash.slice(1) });
    $('reset').hidden = true;
    $('done').hidden = false;
  });
} else {
  await attempt(async () => {
    if (!request) throw new Error('Start in the app that you want to connect.');
    const client = query.get('client_id');
    // An app that names nothing gets everything there is.
    const scopes = new URLSearchParams(request).get('scope')?.split(' ');
    for (const words of document.querySelectorAll('.write'))
      words.hidden = scopes !== undefined && !scopes.includes('${WRITE}');
    const [signedIn, app] = await Promise.all([
      session(),
      call('GET', '/api/auth/oauth2/public-client?client_id=' + encodeURIComponent(client)),
    ]);
    if (!signedIn) throw new Error('You are signed out. Go back to the app and connect again.');
    $('app').textContent = (app.client_name ?? 'An app') + ' (' + new URL(client).host + ')';
    $('who').textContent = signedIn.user.email;
    $('where').textContent = new URL(query.get('redirect_uri')).host;
    for (const [id, accept] of [['allow', true], ['deny', false]]) {
      $(id).disabled = false;
      $(id).onclick = attempt(async () => {
        const { url } = await call('POST', '/api/auth/oauth2/consent', { accept, oauth_query: request });
        location.assign(url);
      });
    }
  })();
}
`;

@Controller('connect')
export class ConnectController {
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  home() {
    return HOME;
  }

  @Get('allow')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  allow() {
    return ALLOW;
  }

  @Get('reset')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  reset() {
    return RESET;
  }

  @Get('style.css')
  @Header('Content-Type', 'text/css; charset=utf-8')
  style() {
    return STYLE;
  }

  @Get('script.js')
  @Header('Content-Type', 'text/javascript; charset=utf-8')
  script() {
    return SCRIPT;
  }
}
