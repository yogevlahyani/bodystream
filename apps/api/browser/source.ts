import type { LiveMessage } from '@bodystream/live';
import { demo, DEMO_SETS, DEMO_SHAPE } from './demo.js';
import type { Sets } from './muscles.js';
import type { Measures } from './shape.js';

export interface Shape extends Measures {
  /** Where the watch is. */
  wrist: 'left' | 'right';
}

export interface Source {
  /** Null if the person hasn't said it yet. */
  shape: Shape | null;
  save: (shape: Shape) => Promise<void>;
  madeUp?: true;
}

interface App {
  postMessage: (message: string) => void;
}

/** What the phone app sends into the page. The page never gets the login. */
type FromApp =
  | { type: 'shape'; shape: Shape | null }
  | { type: 'muscles'; sets: Sets }
  | { type: 'live'; message: LiveMessage }
  | { type: 'saved'; problem: string | null };

async function call(path: string, body?: object) {
  const response = await fetch(path, {
    ...(body && {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 401) location.assign('/connect');
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return response;
}

type Take = (message: LiveMessage) => void;

/**
 * From the app that shows this page, from this browser's own login, or made up. Only the app knows
 * the muscles, from SparkyFitness.
 */
export function openSource(take: Take, train: (sets: Sets) => void): Promise<Source> {
  if (new URLSearchParams(location.search).has('demo')) {
    demo(take);
    train(DEMO_SETS);
    return Promise.resolve({ shape: DEMO_SHAPE, save: () => Promise.resolve(), madeUp: true });
  }
  const app = (window as { ReactNativeWebView?: App }).ReactNativeWebView;
  return app ? fromApp(app, take, train) : fromServer(take);
}

function fromApp(app: App, take: Take, train: (sets: Sets) => void) {
  return new Promise<Source>((resolve, reject) => {
    // Better than to load forever.
    setTimeout(() => reject(new Error("The app doesn't answer.")), 20_000);
    let saved: ((problem: string | null) => void) | undefined;
    const listen = ({ data }: MessageEvent) => {
      const said = JSON.parse(String(data)) as FromApp;
      if (said.type === 'live') take(said.message);
      else if (said.type === 'saved') saved?.(said.problem);
      else if (said.type === 'muscles') train(said.sets);
      else if (said.type === 'shape')
        resolve({
          shape: said.shape,
          save: (shape) =>
            new Promise((done, fail) => {
              saved = (problem) => (problem ? fail(new Error(problem)) : done());
              app.postMessage(JSON.stringify({ type: 'save', shape }));
            }),
        });
    };
    window.addEventListener('message', listen);
    // Android sends to the document.
    document.addEventListener('message', listen as unknown as EventListener);
    app.postMessage(JSON.stringify({ type: 'ready' }));
  });
}

async function fromServer(take: Take): Promise<Source> {
  const { shape } = (await (await call('/v1/body')).json()) as { shape: Shape | null };
  const events = new EventSource('/v1/live/stream');
  events.onmessage = ({ data }) => take(JSON.parse(String(data)) as LiveMessage);
  return { shape, save: async (next) => void (await call('/v1/body', next)) };
}
