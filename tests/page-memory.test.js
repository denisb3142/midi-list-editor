// @vitest-environment happy-dom
// Memory: the page must not grow while LUNA plays (the playhead pushes ~35 times a second) or
// while the selection moves, and once hidden it must stop all its work and let go of LUNA:
// no subscriptions, no connection, no rows held. Measured on the JS heap after garbage
// collection (vitest.config.js runs the tests with --expose-gc).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const SESSION = '/sessions/abc';
const CTX = `${SESSION}/contexts/main`;

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
const clipUid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 9 * BAR, name: 'Keys 1' });
await engine.settled();

const connect = Luna.connect.bind(Luna);
const clients = [];
globalThis.Luna = new Proxy(Luna, {
  get: (t, k) => (k === 'connect' ? async () => {
    const c = await connect({ port_: engine.port() });
    clients.push(c);
    return c;
  } : t[k]),
});

const other = await connect({ port_: engine.port() });
const otherSession = await other.session();
await otherSession.playlists.load();
const lane = otherSession.playlistFor(otherSession.tracks.byId('Keys'));
await lane.clips.load();
const clip = lane.clips.byId(clipUid);
// 256 notes and 256 CCs: a busy region.
await clip.addNotes(Array.from({ length: 256 }, (_, i) => ({ pitch: 48 + (i % 24), tick: (i * B) / 8, lengthTicks: B / 8, velocity: 1 + (i % 127) })));
await clip.addMidi(Array.from({ length: 256 }, (_, i) => ({ tick: (i * B) / 8 + B / 16, status: 0xb0, data1: 1, data2: i % 128 })));
await engine.settled();

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(fn, what, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await tick();
    let ok = false;
    try {
      ok = fn();
    } catch {}
    if (ok) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}
const seek = (t) => engine.setValue(SESSION, 'location', engine.locationAt(SESSION, t));
const select = (start, stop) => {
  engine.setValue(CTX, 'selection_start', start);
  engine.setValue(CTX, 'selection_stop', stop);
  engine.setValue(CTX, 'selection_playlists', [lane.id]);
  engine.setValue(CTX, 'selection_tracks', ['Keys']);
};
const rowsShown = () => $('rows').children.length;
const setHidden = (hidden) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};
async function heapMB() {
  for (let i = 0; i < 4; i++) {
    globalThis.gc?.();
    await tick();
  }
  return process.memoryUsage().heapUsed / 2 ** 20;
}
/** Play for `pushes` playhead pushes, moving through the region, and wiggle the selection. */
async function play(pushes) {
  for (let i = 0; i < pushes; i++) {
    seek(BAR + ((i * B) / 4) % (8 * BAR));
    if (i % 250 === 0) select(BAR, 9 * BAR);
    if (i % 50 === 0) await engine.settled();
  }
  await engine.settled();
  await tick();
}

describe.skipIf(typeof globalThis.gc !== 'function')('memory', () => {
  it('does not grow while the playhead moves and the selection is clicked again', async () => {
    select(BAR, 9 * BAR);
    await until(() => rowsShown() === 512, 'the region');
    await play(2000); // warm up: caches, JIT
    const before = await heapMB();
    await play(10000);
    const after = await heapMB();
    console.log(`heap: ${before.toFixed(1)} MB -> ${after.toFixed(1)} MB after 10000 playhead pushes`);
    expect(after - before).toBeLessThan(3);
    expect(rowsShown()).toBe(512);
  });

  it('stops everything and lets go of LUNA when hidden, and comes back when shown', async () => {
    const before = await heapMB();
    const connected = clients.length;
    setHidden(true);
    await until(() => rowsShown() === 0 && $('playhead').hidden, 'the list released');
    expect($('status').textContent).toMatch(/paused/i);
    // The connection is closed: LUNA's pushes no longer reach the page.
    const placed = $('playhead').dataset.y;
    await play(3000);
    expect($('playhead').hidden).toBe(true);
    expect($('playhead').dataset.y).toBe(placed);
    const hidden = await heapMB();
    console.log(`heap: ${before.toFixed(1)} MB shown -> ${hidden.toFixed(1)} MB hidden`);
    expect(hidden).toBeLessThan(before);

    setHidden(false);
    await until(() => rowsShown() === 512, 'the region again, reconnected');
    expect(clients.length).toBe(connected + 1);
    seek(BAR + 2 * B);
    await until(() => !$('playhead').hidden, 'the playhead followed again');
  });

  it('defers the release while an edit runs, and releases once it is done', async () => {
    // A hide during a drag or a typed value must not drop the edit: the page waits.
    const td = $('rows').children[0].querySelector('td.val');
    td.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const input = td.querySelector('input');
    input.value = '99';
    setHidden(true);
    expect(rowsShown()).toBe(512); // the field stays while it is open
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => rowsShown() === 0, 'released after the edit');
    await clip.midi.ready();
    await clip.midi.refresh();
    expect(clip.midi.notes.items.find((n) => n.startTick === 0)?.velocity).toBe(99); // the edit reached LUNA
    setHidden(false);
    await until(() => rowsShown() === 512, 'shown again');
  });
});
