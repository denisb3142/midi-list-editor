// @vitest-environment happy-dom
// Settings that outlive an update (1.0.3): after an update the install's web storage is empty,
// while LUNA still holds the settings. The page takes LUNA's copy and reloads once.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
await engine.settled();

const connect = Luna.connect.bind(Luna);
const luna = await connect({ port_: engine.port() });
globalThis.Luna = new Proxy(Luna, { get: (t, k) => (k === 'connect' ? async () => luna : t[k]) });
const other = await connect({ port_: engine.port() });
const store = other.storage.context('com.denisb3142.midi-list-editor');
const kept = { quantize: '24', hidden: ['pitchbend'], widths: { num: 120 }, collapsed: true, notOurs: 1 };
await store.set('settings', kept);

let reloads = 0;
Object.defineProperty(window, 'location', { value: { ...window.location, search: '', reload: () => reloads++ }, configurable: true });

const KEY = (name) => `com.denisb3142.midi-list-editor.${name}`;
const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear(); // a fresh install
sessionStorage.clear();
await import('../logic.js');
await import('../main.js');

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await pause(5);
    if (fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}

describe('settings taken back from LUNA after an update', () => {
  it('writes LUNA\'s copy into web storage and reloads once', async () => {
    await until(() => reloads === 1, 'the reload');
    expect(JSON.parse(localStorage.getItem(KEY('quantize')))).toBe('24');
    expect(JSON.parse(localStorage.getItem(KEY('hidden')))).toEqual(['pitchbend']);
    expect(JSON.parse(localStorage.getItem(KEY('widths')))).toEqual({ num: 120 });
    expect(JSON.parse(localStorage.getItem(KEY('collapsed')))).toBe(true);
    expect(localStorage.getItem(KEY('notOurs'))).toBeNull(); // only the known settings
    expect(sessionStorage.getItem(KEY('settingsAdopted'))).toBe('1');
    expect(await store.get('settings')).toEqual(kept); // LUNA's copy untouched
  });
});
