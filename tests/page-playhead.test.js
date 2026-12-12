// @vitest-environment happy-dom
// The playhead line among the rows (always shown: playing, paused, stopped), Catch (keep it in
// view; a manual scroll or an edit pauses it), and revealing a note picked in LUNA's piano roll.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const SESSION = '/sessions/abc';
const CTX = `${SESSION}/contexts/main`;

// happy-dom has no layout: give rows 20 px, the header 24 px, the list 120 px of height.
const ROW = 20;
const HEADER = 24;
const VIEW = 120;
const define = (proto, name, get) => Object.defineProperty(proto, name, { configurable: true, get });
define(HTMLElement.prototype, 'offsetHeight', function () {
  if (this.tagName === 'TR') return this.parentElement?.tagName === 'THEAD' ? HEADER : ROW;
  if (this.tagName === 'THEAD') return HEADER;
  return 0;
});
define(HTMLElement.prototype, 'offsetTop', function () {
  if (this.tagName === 'TR' && this.parentElement?.tagName === 'TBODY') return HEADER + [...this.parentElement.children].indexOf(this) * ROW;
  return 0;
});
define(HTMLElement.prototype, 'clientHeight', function () {
  return this.tagName === 'MAIN' ? VIEW : 0;
});
const scrollTops = new WeakMap();
Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
  configurable: true,
  get() { return scrollTops.get(this) ?? 0; },
  set(v) { scrollTops.set(this, v); },
});

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
const clipUid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 5 * BAR, name: 'Keys 1' });
await engine.settled();

const connect = Luna.connect.bind(Luna);
const luna = await connect({ port_: engine.port() });
globalThis.Luna = new Proxy(Luna, { get: (t, k) => (k === 'connect' ? async () => luna : t[k]) });

const other = await connect({ port_: engine.port() });
const otherSession = await other.session();
await otherSession.playlists.load();
const lane = otherSession.playlistFor(otherSession.tracks.byId('Keys'));
await lane.clips.load();
const clip = lane.clips.byId(clipUid);
await clip.midi.ready();
// Sixteen notes, one a beat, from bar 2: the list is taller than its 120 px.
await clip.addNotes(Array.from({ length: 16 }, (_, i) => ({ pitch: 60 + (i % 12), tick: i * B, lengthTicks: B / 2, velocity: 90 })));
await engine.settled();

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
// Widths saved by version 0.10 (every column): Status at its old default, Num resized.
localStorage.setItem('com.denisb3142.midi-list-editor.widths', JSON.stringify({ position: 104, status: 84, ch: 36, num: 150, val: 44, length: 92 }));
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const main = () => document.querySelector('main');
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await tick();
    let ok = false;
    try {
      ok = fn();
    } catch {}
    if (ok && !document.body.classList.contains('busy')) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}
const trs = () => [...$('rows').querySelectorAll('tr')];
const line = () => $('playhead');
const lineIndex = () => (line().hidden ? null : Number(line().dataset.index));
const lineY = () => Number(line().dataset.y);
const seek = (t) => engine.setValue(SESSION, 'location', engine.locationAt(SESSION, t));
const catchState = () => [$('catch').getAttribute('aria-pressed'), $('catch').classList.contains('paused')];
const lineInView = () => lineY() >= main().scrollTop + HEADER && lineY() <= main().scrollTop + VIEW;

describe('playhead line and Catch', () => {
  it('draws Status wide enough by default, keeping a width the user chose', () => {
    const px = (c) => parseInt(document.querySelector(`col[data-column="${c}"]`).style.width, 10);
    expect(px('status')).toBe(92); // the old default 84 was not a choice
    expect(px('num')).toBe(150); // a resized column stays
    expect(px('val')).toBe(58); // wide enough for a Pitch Bend's -8192 (the old 44 was a default)
  });

  it('draws a thin playhead line', () => {
    expect(getComputedStyle(line()).height).toBe('1px');
  });

  it('makes the line one physical pixel on a Retina screen, on the device pixel grid', async () => {
    const was = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    try {
      engine.setValue(CTX, 'selection_start', BAR);
      engine.setValue(CTX, 'selection_stop', 5 * BAR);
      engine.setValue(CTX, 'selection_playlists', [lane.id]);
      engine.setValue(CTX, 'selection_tracks', ['Keys']);
      await until(() => trs().length === 16, 'sixteen rows');
      seek(BAR);
      await until(() => lineIndex() === 1, 'after the first note');
      expect(line().style.getPropertyValue('--hair')).toBe('0.5px');
      const y = Number(/translateY\((-?[\d.]+)px\)/.exec(line().style.transform)?.[1]);
      expect((y * 2) % 1).toBe(0);
      expect(Math.abs(y - lineY())).toBeLessThanOrEqual(0.25);
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: was, configurable: true });
    }
  });

  it('shows the line between the rows, after every row the playhead has reached', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 5 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => trs().length === 16, 'sixteen rows');
    seek(0); // before the region: above the first row
    await until(() => lineIndex() === 0, 'line on top');
    expect(lineY()).toBe(HEADER);
    seek(BAR); // on the first note: after it
    await until(() => lineIndex() === 1, 'after the first note');
    expect(lineY()).toBe(HEADER + ROW);
    seek(BAR + B + B / 2); // between the second and third notes
    await until(() => lineIndex() === 2, 'after two notes');
    expect(line().hidden).toBe(false);
  });

  it('stays shown and follows the playhead while stopped, and Catch keeps it in view', async () => {
    expect(otherSession.transport.location.value?.playing ?? false).toBe(false);
    expect(catchState()).toEqual(['true', false]); // on by default
    seek(BAR + 12 * B); // far below the visible rows
    await until(() => lineIndex() === 13, 'after thirteen notes');
    expect(main().scrollTop).toBeGreaterThan(0);
    expect(lineInView()).toBe(true);
    seek(BAR); // back up
    await until(() => lineIndex() === 1, 'back near the top');
    expect(lineInView()).toBe(true);
  });

  it('pauses Catch on a manual scroll until the button is pressed again', async () => {
    main().dispatchEvent(new Event('wheel'));
    expect(catchState()).toEqual(['false', true]);
    expect($('catch').textContent).toMatch(/❚❚/);
    const top = main().scrollTop;
    seek(BAR + 14 * B);
    await until(() => lineIndex() === 15, 'line moved');
    expect(main().scrollTop).toBe(top); // paused: no scroll
    $('catch').click(); // resume: scrolls to the line at once
    expect(catchState()).toEqual(['true', false]);
    expect(lineInView()).toBe(true);
    // A scroll the page did not make (the scroll bar) pauses it too.
    main().scrollTop = 0;
    main().dispatchEvent(new Event('scroll'));
    expect(catchState()).toEqual(['false', true]);
    $('catch').click();
  });

  it('pauses Catch when a value is edited', async () => {
    expect(catchState()).toEqual(['true', false]);
    const td = trs()[15].querySelector('td.val');
    td.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    $('table').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    await until(() => trs()[15].querySelector('td.val').textContent === '91', 'velocity 91');
    expect(catchState()).toEqual(['false', true]);
    $('catch').click();
  });

  it('turns Catch off and on, remembered', async () => {
    $('catch').click(); // on → off
    expect(catchState()).toEqual(['false', false]);
    expect(localStorage.getItem('com.denisb3142.midi-list-editor.catch')).toBe('false');
    const top = main().scrollTop;
    seek(BAR);
    await until(() => lineIndex() === 1, 'line moved');
    expect(main().scrollTop).toBe(top);
    $('catch').click(); // off → on
    expect(localStorage.getItem('com.denisb3142.midi-list-editor.catch')).toBe('true');
    expect(lineInView()).toBe(true);
  });

  it("keeps one resize grip per column and one Catch handler when LUNA's GRID changes", async () => {
    for (const g of ['1_8', 'beat', '1_32']) engine.setValue(CTX, 'grid', g);
    engine.setValue(CTX, 'grid_enable', false);
    await until(() => true, 'grid pushes');
    expect([...document.querySelectorAll('thead th')].map((th) => th.querySelectorAll('.grip').length)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    const before = catchState();
    $('catch').click();
    $('catch').click();
    expect(catchState()).toEqual(before); // two clicks: off and back on, not four toggles
  });

  it("scrolls to a note selected in LUNA's piano roll when it is out of view", async () => {
    $('catch').click(); // off, so only the selection moves the list
    const first = clip.midi.notes.items.find((n) => n.startTick === 0);
    engine.setValue(CTX, 'selection_notes', [{ playlist_uid: lane.id, notes: [[first.pitch, BAR, BAR + first.stopTick, first.rowid]] }]);
    await until(() => trs()[0].classList.contains('selected'), 'the first row selected');
    scrollTops.set(main(), 0);
    const last = clip.midi.notes.items.find((n) => n.startTick === 15 * B);
    engine.setValue(CTX, 'selection_notes', [{ playlist_uid: lane.id, notes: [[last.pitch, BAR + last.startTick, BAR + last.stopTick, last.rowid]] }]);
    await until(() => trs()[15].classList.contains('selected'), 'the last row selected');
    const y = HEADER + 15 * ROW;
    expect(y).toBeGreaterThanOrEqual(main().scrollTop + HEADER);
    expect(y + ROW).toBeLessThanOrEqual(main().scrollTop + VIEW);
    // One already in view: no scroll.
    const top = main().scrollTop;
    const near = clip.midi.notes.items.find((n) => n.startTick === 14 * B);
    engine.setValue(CTX, 'selection_notes', [{ playlist_uid: lane.id, notes: [[near.pitch, BAR + near.startTick, BAR + near.stopTick, near.rowid]] }]);
    await until(() => trs()[14].classList.contains('selected'), 'row 15 selected');
    expect(main().scrollTop).toBe(top);
    $('catch').click();
  });
});
