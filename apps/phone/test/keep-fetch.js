// React Native's Jest setup replaces fetch with one that needs a phone. server.test.ts wants Node's.
globalThis.nodeFetch ??= globalThis.fetch;
