// @vitest-environment happy-dom
// Settings that outlive an update (1.0.3): the page mirrors its settings to
// luna.storage.context('com.denisb3142.midi-list-editor'), key `settings`. Here LUNA has no
// copy yet (the first run of 1.0.3): the page sends its own, then each change.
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

const KEY = (name) => `com.denisb3142.midi-list-editor.${name}`;
const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
sessionStorage.clear();
// Settings a 1.0.2 page left in this install's web storage.
localStorage.setItem(KEY('quantize'), JSON.stringify('8'));
localStorage.setItem(KEY('hidden'), JSON.stringify(['cc']));
localStorage.setItem(KEY('midiAdvance'), 'true'); // the option now called Step Input
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await pause(5);
    let ok = false;
    try {
      ok = await fn();
    } catch {}
    if (ok) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}
const choose = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('settings kept in luna.storage', () => {
  it('sends the settings already in web storage when LUNA has none', async () => {
    await until(async () => (await store.get('settings'))?.quantize === '8', 'the first copy in LUNA');
    expect(await store.get('settings')).toMatchObject({ quantize: '8', hidden: ['cc'] });
    expect($('quantize').value).toBe('8');
  });

  it('a choice saved as Advance ticks Step Input, and unticking it is saved', async () => {
    expect($('midiStep').checked).toBe(true);
    expect($('midiStep').closest('label').textContent.trim()).toBe('Step Input');
    $('midiStep').click();
    await until(async () => (await store.get('settings'))?.midiAdvance === false, 'the change in LUNA');
  });

  it('sends a change after a short pause, as one value', async () => {
    const before = engine.requests.length;
    choose($('quantize'), '32');
    expect(localStorage.getItem(KEY('settingsUnsent'))).toBe('1');
    await until(async () => (await store.get('settings'))?.quantize === '32', 'the change in LUNA');
    expect(localStorage.getItem(KEY('settingsUnsent'))).toBeNull();
    choose($('quantize'), '64');
    choose($('quantize'), '16');
    await until(async () => (await store.get('settings'))?.quantize === '16', 'the last change in LUNA');
    const writes = engine.requests.slice(before).filter((r) => r.verb === 'set' && r.path.endsWith('/preferences/com.denisb3142.midi-list-editor/settings'));
    expect(writes.length).toBeGreaterThanOrEqual(1);
    expect(writes.length).toBeLessThanOrEqual(2); // 32, then 64 and 16 together
  });

});
