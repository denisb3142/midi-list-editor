// @vitest-environment happy-dom
// Audition: a note selected in the list, or whose Num changes, is played live by its track's
// instrument (MockEngine.midiSent), for its length up to 0.5 s; never while LUNA plays or records,
// and never written to the region.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installNoteCommands } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const SESSION = '/sessions/abc';
const CTX = `${SESSION}/contexts/main`;

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Drums'] });
engine.addMidiDevice('Keystation', { uid: 'keys' });
const clipUid = engine.addMidiClip('abc', 'Drums', { startTick: BAR, stopTick: 3 * BAR, name: 'Drums 1' });
await engine.settled();
const connect = Luna.connect.bind(Luna);
const luna = await connect({ port_: engine.port() });
globalThis.Luna = new Proxy(Luna, { get: (t, k) => (k === 'connect' ? async () => luna : t[k]) });
const other = await connect({ port_: engine.port() });
const otherSession = await other.session();
await otherSession.playlists.load();
const lane = otherSession.playlistFor(otherSession.tracks.byId('Drums'));
await lane.clips.load();
const clip = lane.clips.byId(clipUid);
await clip.midi.ready();
await clip.addNotes([
  { pitch: 36, tick: 0, lengthTicks: 4 * B, velocity: 100, channel: 9 }, // 2 s at 120 BPM
  { pitch: 40, tick: 4 * B, lengthTicks: B / 4, velocity: 80 }, // 125 ms
  { pitch: 42, tick: 5 * B, lengthTicks: B / 4, velocity: 70 },
]);
await clip.addMidi([{ tick: 6 * B, status: 0xb0, data1: 1, data2: 40 }]);
await engine.settled();
installNoteCommands(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await pause(5);
    let ok = false;
    try { ok = fn(); } catch {}
    if (ok && !document.body.classList.contains('busy')) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; sent ${JSON.stringify(engine.midiSent)}`);
  }
}
const trs = () => [...$('rows').querySelectorAll('tr')];
const cell = (row, column) => trs()[row].querySelector(`td.${column}`);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...opts }));
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', { clientY: 300, ...opts });
  mouse(document, 'mouseup', opts);
};
const key = (k, opts = {}) => $('table').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const ons = () => engine.midiSent.filter((m) => m.bytes[0] >> 4 === 9).map((m) => m.bytes);
const offs = () => engine.midiSent.filter((m) => m.bytes[0] >> 4 === 8).map((m) => m.bytes);
const quiet = () => until(() => ons().length === offs().length, 'every note released');

engine.setValue(CTX, 'selection_start', BAR);
engine.setValue(CTX, 'selection_stop', 3 * BAR);
engine.setValue(CTX, 'selection_playlists', [lane.id]);
engine.setValue(CTX, 'selection_tracks', ['Drums']);
await until(() => trs().length === 4, 'the rows');

beforeEach(async () => {
  await quiet();
  engine.midiSent.length = 0;
});

describe('audition', () => {
  it('a click plays the note on its track, channel and velocity, for its length', async () => {
    const t0 = performance.now();
    click(1);
    await quiet();
    await until(() => offs().length === 1, 'the release');
    const held = performance.now() - t0;
    expect(engine.midiSent).toEqual([
      { sessionUid: 'abc', trackUid: 'Drums', bytes: [0x90, 40, 80], recordEnabled: false },
      { sessionUid: 'abc', trackUid: 'Drums', bytes: [0x80, 40, 0], recordEnabled: false },
    ]);
    expect(held).toBeGreaterThan(110);
    expect(held).toBeLessThan(400);
  });

  it('holds a long note 0.5 s, on its own channel', async () => {
    const t0 = performance.now();
    click(0);
    await until(() => offs().length === 1, 'the release');
    expect(ons()).toEqual([[0x99, 36, 100]]);
    expect(performance.now() - t0).toBeGreaterThan(480);
    expect(performance.now() - t0).toBeLessThan(900);
  });

  it('Page Down plays the next note and releases the one before; a Control row is silent', async () => {
    click(0);
    key('PageDown');
    key('PageDown');
    key('PageDown');
    await quiet();
    expect(ons().map((b) => b[1])).toEqual([36, 40, 42]);
    expect(engine.midiSent.slice(0, 4).map((m) => m.bytes[0] >> 4)).toEqual([9, 8, 9, 8]);
  });

  it('a double-click plays once, and Cmd+click taking a row out plays nothing', async () => {
    click(1);
    click(1, 'position', { detail: 2 });
    click(1, 'position', { metaKey: true });
    await quiet();
    expect(ons()).toHaveLength(1);
  });

  it('selecting writes nothing to the region and makes no transaction', async () => {
    const from = engine.requests.length;
    click(1);
    click(2);
    await quiet();
    await pause(50);
    const posts = engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path);
    expect(new Set(posts)).toEqual(new Set(['/sessions/send_midi']));
  });

  it('plays the new pitch at each arrow on Num, and at a typed Num', async () => {
    click(1, 'num');
    key('ArrowUp');
    await until(() => ons().length === 2, 'the arrow');
    await until(() => cell(1, 'num').textContent === 'F1' || cell(1, 'num').textContent === 'F2', 'the edit');
    mouse(cell(1, 'num'), 'dblclick');
    const input = cell(1, 'num').querySelector('input');
    input.value = '45';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => ons().length === 3, 'the typed pitch');
    await quiet();
    expect(ons().map((b) => b[1])).toEqual([40, 41, 45]);
  });

  it('plays each pitch a drag on Num goes through; a position edit is silent', async () => {
    mouse(cell(1, 'num'), 'mousedown', { clientY: 300 });
    const px = AddOnLogic.DRAG_PIXELS;
    mouse(document, 'mousemove', { clientY: 300 - px });
    mouse(document, 'mousemove', { clientY: 300 - 2 * px });
    mouse(document, 'mouseup');
    await quiet();
    expect(ons().map((b) => b[1])).toEqual([45, 46, 47]);
    click(0, 'position');
    const was = cell(0, 'position').textContent;
    key('ArrowUp');
    await until(() => cell(0, 'position').textContent !== was, 'the move');
    key('ArrowDown');
    await until(() => cell(0, 'position').textContent === was, 'the move back');
    await quiet();
    expect(ons()).toHaveLength(4); // the click alone
  });

  it('plays the new velocity at each arrow on Val, and at a typed Val', async () => {
    click(1, 'val');
    key('ArrowUp');
    await until(() => cell(1, 'val').textContent === '81', 'the arrow');
    mouse(cell(1, 'val'), 'dblclick');
    const input = cell(1, 'val').querySelector('input');
    input.value = '30';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => cell(1, 'val').textContent === '30', 'the typed velocity');
    await quiet();
    expect(ons().map((b) => b[2])).toEqual([80, 81, 30]);
  });

  it('a drag on Val is heard at most every 150 ms, then at its final value on release', async () => {
    const px = AddOnLogic.DRAG_PIXELS;
    mouse(cell(1, 'val'), 'mousedown', { clientY: 300 });
    const from = performance.now();
    for (let i = 1; i <= 30; i++) {
      mouse(document, 'mousemove', { clientY: 300 - i * px });
      await pause(10);
    }
    const took = performance.now() - from;
    mouse(document, 'mouseup');
    await until(() => cell(1, 'val').textContent === '60', 'the drag');
    await quiet();
    const heard = ons().map((b) => b[2]);
    expect(heard.shift()).toBe(30); // the press
    expect(heard[0]).toBe(31);
    expect(heard.at(-1)).toBe(60);
    expect(heard.length).toBeGreaterThanOrEqual(3);
    expect(heard.length).toBeLessThanOrEqual(Math.floor(took / 150) + 2); // the first, and the release
  });

  it('a value heard just before the release is not hit twice', async () => {
    mouse(cell(1, 'val'), 'mousedown', { clientY: 300 });
    mouse(document, 'mousemove', { clientY: 300 - AddOnLogic.DRAG_PIXELS });
    mouse(document, 'mouseup');
    await until(() => cell(1, 'val').textContent === '61', 'the drag');
    key('ArrowDown');
    await until(() => cell(1, 'val').textContent === '60', 'the way back');
    await quiet();
    expect(ons().map((b) => b[2])).toEqual([60, 61, 60]); // press, drag, arrow
  });

  it('a drag on Val held still is heard at the value it stopped on; Esc plays nothing more', async () => {
    const px = AddOnLogic.DRAG_PIXELS;
    mouse(cell(1, 'val'), 'mousedown', { clientY: 300 });
    for (let i = 1; i <= 3; i++) mouse(document, 'mousemove', { clientY: 300 - i * px });
    await pause(220);
    await engine.settled();
    expect(ons().map((b) => b[2])).toEqual([60, 61, 63]);
    key('Escape');
    await until(() => cell(1, 'val').textContent === '60', 'the cancel');
    mouse(document, 'mouseup');
    await quiet();
    expect(ons()).toHaveLength(3);
  });

  it('several notes: only the first is heard, by arrow and by drag', async () => {
    click(1, 'val');
    click(2, 'val', { shiftKey: true });
    await quiet();
    engine.midiSent.length = 0;
    const pitch = 47; // row 1, left there by the Num drag
    key('ArrowUp');
    await until(() => cell(2, 'val').textContent === '71', 'the arrow');
    await quiet();
    expect(ons()).toEqual([[0x90, pitch, 61]]);
    engine.midiSent.length = 0;
    mouse(cell(2, 'val'), 'mousedown', { clientY: 300 }); // pressing the second one
    mouse(document, 'mousemove', { clientY: 300 - AddOnLogic.DRAG_PIXELS });
    await pause(200);
    mouse(document, 'mouseup');
    await until(() => cell(2, 'val').textContent === '72', 'the drag');
    await quiet();
    expect(ons()).toEqual([[0x90, pitch, 62], [0x90, pitch, 62]]); // moving, then released
    // Without a drag, the click selects that note alone and plays it.
    engine.midiSent.length = 0;
    click(2, 'val');
    await quiet();
    expect(ons()).toEqual([[0x90, 42, 72]]);
  });

  it('a velocity change is silent while LUNA plays, and with the button off', async () => {
    click(1, 'val');
    await quiet();
    engine.midiSent.length = 0;
    engine.setValue(SESSION, 'playing', true);
    await pause(20);
    key('ArrowUp');
    await until(() => cell(1, 'val').textContent === '63', 'the edit while playing');
    engine.setValue(SESSION, 'playing', false);
    await pause(20);
    $('audition').click();
    key('ArrowUp');
    await until(() => cell(1, 'val').textContent === '64', 'the edit with the button off');
    $('audition').click();
    expect(engine.midiSent).toEqual([]);
  });

  it('a note played through MIDI In is not played twice, nor the one Advance moves to', async () => {
    click(1);
    await quiet();
    engine.midiSent.length = 0;
    $('midiAdvance').click();
    $('midiIn').click();
    await pause(20);
    engine.receiveMidi('keys', [[0x90, 50, 99]]);
    await until(() => trs()[2].classList.contains('selected'), 'the advance');
    $('midiIn').click();
    $('midiAdvance').click();
    expect(engine.midiSent).toEqual([]);
  });

  it('is silent while LUNA plays or records, and playback releases the held note', async () => {
    click(0);
    await until(() => ons().length === 1, 'the note');
    engine.setValue(`${SESSION}`, 'playing', true);
    await until(() => offs().length === 1, 'the release', 300);
    click(1);
    engine.setValue(`${SESSION}`, 'playing', false);
    engine.setValue(`${SESSION}`, 'record_enabled', true);
    await pause(20);
    click(2);
    await pause(20);
    engine.setValue(`${SESSION}`, 'record_enabled', false);
    await pause(20);
    expect(ons()).toHaveLength(1);
  });

  it('the button turns it off, remembered', async () => {
    expect($('audition').getAttribute('aria-pressed')).toBe('true');
    $('audition').click();
    expect($('audition').getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('com.denisb3142.midi-list-editor.audition')).toBe('false');
    click(1);
    await pause(30);
    expect(engine.midiSent).toEqual([]);
    $('audition').click();
  });

  it('releases the held note when the page is hidden', async () => {
    click(0);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    await until(() => $('status').textContent.includes('paused') && offs().length === 1, 'the release', 450);
  });
});
