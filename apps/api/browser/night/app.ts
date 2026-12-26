import type { LiveMessage } from '@bodystream/live';
import type { Source, Watch } from './watch.js';

interface App {
  postMessage: (message: string) => void;
}

/** What the phone app sends into the page. The page never gets the login. */
type FromApp =
  | { type: 'live'; message: LiveMessage }
  | { type: 'answer'; id: number; value?: unknown; problem?: string };

/** Everything from the phone app that shows this page. */
export interface InApp extends Source {
  /** From the start of a night until its morning: nothing else on the screen, and the screen on. */
  dark: (on: boolean) => void;
  /** Lets the person choose where a copy goes. */
  copy: (text: string) => void;
}

/** Null in a browser. */
export function phoneApp(): InApp | null {
  const app = (window as { ReactNativeWebView?: App }).ReactNativeWebView;
  if (!app) return null;
  const tell = (message: object) => app.postMessage(JSON.stringify(message));
  const waiting = new Map<number, (said: { value?: unknown; problem?: string }) => void>();
  let asked = 0;
  let take: ((message: LiveMessage) => void) | null = null;

  const call = (question: object) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++asked;
      waiting.set(id, ({ value, problem }) => {
        waiting.delete(id);
        if (problem === undefined) resolve(value);
        else reject(new Error(problem));
      });
      tell({ ...question, id });
    });

  const listen = ({ data }: MessageEvent) => {
    const said = JSON.parse(String(data)) as FromApp;
    if (said.type === 'live') take?.(said.message);
    else if (said.type === 'answer') waiting.get(said.id)?.(said);
  };
  window.addEventListener('message', listen);
  // Android sends to the document.
  document.addEventListener('message', listen as unknown as EventListener);

  return {
    now: Date.now,
    listen(next) {
      take = next;
      tell({ type: 'listen', on: true });
      return () => {
        if (take !== next) return;
        take = null;
        tell({ type: 'listen', on: false });
      };
    },
    ask: () => call({ type: 'ask' }) as Promise<Watch | null>,
    vibrate: (strength) => call({ type: 'vibrate', strength }) as Promise<boolean>,
    dark: (on) => tell({ type: 'dark', on }),
    copy: (text) => tell({ type: 'copy', text }),
  };
}
