import { Controller, Get, Header } from '@nestjs/common';

/**
 * The pages a person sees while an app connects: sign in, then allow. better-auth sends them here
 * with the signed request in the address, and the script hands it back with every step.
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
</form>
<section id="connections" hidden>
  <p>These apps can read your data. Disconnecting works at once.</p>
  <ul></ul>
  <button id="sign-out" class="quiet">Sign out</button>
</section>`,
);

const ALLOW = page(
  'Connect to Bodystream',
  `<h1><span id="app">An app</span> wants to read your data</h1>
<p>You are signed in as <b id="who"></b>.</p>
<p>It will be able to read:</p>
<ul>
  <li>averages of what your watch recorded, like heart rate, movement, steps and skin temperature</li>
  <li>your labels</li>
  <li>your notes, when you were at the places you named, and when your phone's screen was on</li>
</ul>
<p>It can't change or delete anything, and it doesn't get the raw samples or which apps you use.</p>
<p>It continues at <b id="where"></b>. You can disconnect it at any time on <a href="/connect" target="_blank">this server's page</a>.</p>
<button id="allow" disabled>Allow</button>
<button id="deny" class="quiet" disabled>Don't allow</button>`,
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
    ...connections.map(({ id, name, client }) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.textContent = 'Disconnect';
      button.className = 'quiet';
      button.onclick = attempt(async () => {
        await call('DELETE', '/v1/connections/' + encodeURIComponent(id));
        await home();
      });
      item.append((name ?? 'App') + ' (' + new URL(client).host + ') ', button);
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
  $('sign-out').onclick = attempt(async () => {
    await call('POST', '/api/auth/sign-out', {});
    await home();
  });
  await attempt(home)();
} else {
  await attempt(async () => {
    if (!request) throw new Error('Start in the app that you want to connect.');
    const client = query.get('client_id');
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
