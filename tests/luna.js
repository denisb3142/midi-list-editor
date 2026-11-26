// The SDK for the tests: the same script-tag bundle the page loads (vendor/luna.global.js),
// which carries Luna.MockEngine. vitest.config.js maps '@uaudio/luna-builder-sdk' here, so the
// tests need no copy of the SDK package: `npm install && npm test` is enough.
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url'; // happy-dom replaces the global URL

const source = readFileSync(new NodeURL('../vendor/luna.global.js', import.meta.url), 'utf8');
// eslint-disable-next-line no-new-func
export const Luna = new Function(`${source}\nreturn Luna;`)();
