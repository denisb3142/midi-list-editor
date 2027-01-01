// @vitest-environment happy-dom
// Drag to adjust, as in Logic's Event List: hold on a value, drag up or down. Live in LUNA where
// one command expresses a step (continuous transaction), preview-then-write otherwise; one undo
// entry per drag either way.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installNoteCommands } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
const clipUid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 3 * BAR, name: 'Keys 1' });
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
await clip.addNotes([
  { pitch: 60, tick: 0, lengthTicks: B, velocity: 100 },
  { pitch: 64, tick: B, lengthTicks: B, velocity: 80 },
]);
await clip.addMidi([{ tick: 2 * B, status: 0xb0, data1: 1, data2: 40 }]);
await engine.settled();
const mockCmds = installNoteCommands(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
localStorage.setItem('com.denisb3142.midi-list-editor.audition', 'false'); // its own test: page-audition.test.js
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(fn, what, { idle = true, ms = 3000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await tick();
    let ok = false;
    try {
      ok = fn();
    } catch {}
    if (ok && (!idle || !document.body.classList.contains('busy'))) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; table: ${JSON.stringify(table())}`);
  }
}
const trs = () => [...$('rows').querySelectorAll('tr')];
const table = () => trs().map((tr) => [...tr.children].filter((td) => !td.classList.contains("mute")).map((td) => td.textContent));
const cell = (row, column) => trs()[row]?.querySelector(`td.${column}`);
const selectedRows = () => trs().map((tr, i) => (tr.classList.contains('selected') ? i : -1)).filter((i) => i >= 0);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...opts }));
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', { clientY: 300, ...opts });
  mouse(document, 'mouseup', opts);
};
const key = (el, k, opts = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());
const transactions = (from) => engine.requests.slice(from).filter((r) => /_transaction$/.test(r.path)).map((r) => [r.path.split('/').pop(), r.data?.is_continuous]);

/**
 * Press on a cell, move by `pixels` (up is positive) in `moves` steps, optionally release.
 * `opts` (Shift, Option) are held while moving, as in Logic; Shift at the press would extend
 * the selection instead.
 */
async function dragCell(row, column, pixels, { opts = {}, moves = 1, release = true } = {}) {
  const y0 = 300;
  mouse(cell(row, column), 'mousedown', { clientY: y0 });
  for (let i = 1; i <= moves; i++) {
    mouse(document, 'mousemove', { clientY: y0 - Math.round((pixels * i) / moves), ...opts });
    await tick();
  }
  if (release) mouse(document, 'mouseup', opts);
}

describe('drag to adjust', () => {
  it('shows the region', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 3, 'three rows');
    expect(table().map((r) => [r[0], r[1], r[3], r[4]])).toEqual([
      ['2 1 1 0', 'Note', 'C4', '100'],
      ['2 2 1 0', 'Note', 'E4', '80'],
      ['2 3 1 0', 'Control', '1', '40'],
    ]);
  });

  it('a click without moving only selects', async () => {
    const req = engine.requests.length;
    click(0, 'val');
    click(1, 'val', { metaKey: true });
    expect(selectedRows()).toEqual([0, 1]);
    click(0, 'val'); // a plain click on a row of the selection: just that row, on release
    expect(selectedRows()).toEqual([0]);
    expect(posts(req).filter((p) => !['set'].includes(p))).toEqual([]);
  });

  it('drags a velocity up, live in LUNA, as one continuous transaction', async () => {
    const req = engine.requests.length;
    await dragCell(0, 'val', 20, { moves: 5, release: false }); // 5 steps of 4 px
    expect(cell(0, 'val').textContent).toBe('105'); // the cell follows the mouse
    expect(document.body.classList.contains('dragging')).toBe(true);
    await until(() => clip.midi.notes.items.find((n) => n.pitch === 60)?.velocity === 105, 'LUNA at 105 mid-drag', { idle: false });
    mouse(document, 'mouseup');
    await until(() => table()[0][4] === '105', 'velocity 105');
    expect(transactions(req)).toEqual([['begin_transaction', true], ['commit_transaction', undefined]]);
    expect(posts(req).filter((p) => p === 'change_velocity').length).toBeGreaterThanOrEqual(1);
    expect(document.body.classList.contains('dragging')).toBe(false);
  });

  it('drags several notes by the same amount: Num, live with move_notes', async () => {
    click(0, 'num');
    click(1, 'num', { metaKey: true });
    const req = engine.requests.length;
    const calls = mockCmds.calls.length;
    await dragCell(0, 'num', 8, { moves: 2 }); // two semitones up
    await until(() => table()[0][3] === 'D4' && table()[1][3] === 'F#4', 'D4 and F#4');
    expect(transactions(req)).toEqual([['begin_transaction', true], ['commit_transaction', undefined]]);
    // Each step is written from the start (1, then 2; never 1 + 2), and quick steps may coalesce.
    const offsets = mockCmds.calls.slice(calls).map((c) => c.data.note_offset);
    expect(offsets.at(-1)).toBe(2);
    expect(offsets.every((o) => o >= 1 && o <= 2)).toBe(true);
    expect(selectedRows()).toEqual([0, 1]); // still selected, under their new row ids
  });

  it('takes bigger steps with Shift and finer with Option', async () => {
    const req = engine.requests.length;
    await dragCell(0, 'position', 4, { opts: { shiftKey: true } }); // one beat later, both notes
    await until(() => table()[0][0] === '2 2 1 0' && table()[1][0] === '2 3 1 0', 'both a beat later');
    expect(transactions(req)).toEqual([['begin_transaction', true], ['commit_transaction', undefined]]);
    await dragCell(0, 'length', 8, { opts: { altKey: true } }); // two ticks longer, live with trim_note_stop
    await until(() => table().filter((r) => r[1] === 'Note').every((r) => r[5] === '0 1 0 2'), 'two ticks longer');
  });

  it('previews what LUNA cannot follow live, and writes it once on release', async () => {
    // A note and the Control together: no single command moves both.
    const note = table().findIndex((r) => r[1] === 'Note');
    const control = table().findIndex((r) => r[1] === 'Control');
    const [noteAt, controlAt] = [table()[note][0], table()[control][0]];
    expect([noteAt, controlAt]).toEqual(['2 2 1 0', '2 3 1 0']);
    click(note, 'position');
    click(control, 'position', { metaKey: true });
    const before = table();
    const req = engine.requests.length;
    await dragCell(note, 'position', -4, { release: false }); // a division earlier
    expect(cell(note, 'position').textContent).toBe('2 1 4 0');
    expect(cell(control, 'position').textContent).toBe('2 2 4 0');
    expect(posts(req).filter((p) => p !== 'set')).toEqual([]); // nothing sent yet
    mouse(document, 'mouseup');
    await until(() => table().some((r) => r[1] === 'Control' && r[0] === '2 2 4 0') && table().some((r) => r[1] === 'Note' && r[0] === '2 1 4 0'), 'both moved');
    expect(transactions(req).map((t) => t[0])).toEqual(['begin_transaction', 'commit_transaction']);
    expect(transactions(req)[0][1]).toBe(false); // one batch: one undo entry
    expect(table().length).toBe(before.length);
  });

  it('drags a channel by preview, one write', async () => {
    const row = () => table().findIndex((r) => r[3] === 'F#4');
    click(row(), 'ch');
    const req = engine.requests.length;
    await dragCell(row(), 'ch', 12); // three channels up
    await until(() => table()[row()][2] === '4', 'channel 4');
    expect(transactions(req).map((t) => t[0])).toEqual(['begin_transaction', 'commit_transaction']);
  });

  it('Escape puts everything back', async () => {
    const row = () => table().findIndex((r) => r[1] === 'Control');
    click(row(), 'val');
    const value = table()[row()][4];
    await dragCell(row(), 'val', 40, { release: false });
    expect(cell(row(), 'val').textContent).toBe(String(Number(value) + 10));
    key($('table'), 'Escape');
    await until(() => table()[row()][4] === value && !document.body.classList.contains('dragging'), 'back to the start');
    mouse(document, 'mouseup');
    await until(() => clip.midi.events.items.find((e) => (e.status & 0xf0) === 0xb0)?.data2 === Number(value), 'LUNA back too');
  });

  it('dragging back to the start leaves the notes as they were', async () => {
    click(0, 'num');
    const before = table();
    mouse(cell(0, 'num'), 'mousedown', { clientY: 300 });
    mouse(document, 'mousemove', { clientY: 288 });
    await tick();
    mouse(document, 'mousemove', { clientY: 300 });
    await tick();
    mouse(document, 'mouseup');
    await until(() => JSON.stringify(table()) === JSON.stringify(before), 'unchanged');
  });

  it('finishes a drag when the window loses the focus (button released outside), and sorts', async () => {
    const control = () => table().findIndex((r) => r[1] === 'Control');
    click(control(), 'position');
    const ticks = () => trs().map((tr) => Number(tr.dataset.rowid));
    await dragCell(control(), 'position', 4 * 9, { release: false, moves: 9, opts: { shiftKey: true } }); // beats later
    expect(document.body.classList.contains('dragging')).toBe(true);
    window.dispatchEvent(new Event('blur'));
    await until(() => !document.body.classList.contains('dragging'), 'drag over');
    const positions = table().map((r) => r[0].split(' ').map(Number));
    const key = (p) => p[0] * 1e6 + p[1] * 1e4 + p[2] * 1e3 + p[3];
    expect(positions.every((p, i) => i === 0 || key(positions[i - 1]) <= key(p))).toBe(true);
    expect(ticks().length).toBe(trs().length);
  });

  it('redraws the list in position order if a redraw was missed', async () => {
    const before = table();
    $('rows').insertBefore($('rows').lastElementChild, $('rows').firstElementChild); // out of order
    expect(table()).not.toEqual(before);
    click(1, 'status');
    expect(table()).toEqual(before);
  });

  it("shows a Control's number in Num and its name in Length/Info, as Logic does", () => {
    const row = table().findIndex((r) => r[1] === 'Control');
    expect(cell(row, 'num').textContent).toBe('1');
    expect(cell(row, 'length').textContent).toBe('Modulation');
  });

  it('with Snap off, drags and arrows move Position and Length tick by tick', async () => {
    const snap = $('snap');
    expect(snap.getAttribute('aria-pressed')).toBe('true');
    snap.click();
    expect(snap.getAttribute('aria-pressed')).toBe('false');
    try {
      const row = () => table().findIndex((r) => r[3] === 'D4');
      click(row(), 'position');
      const at = table()[row()][0];
      const [bar, beat, div, t] = at.split(' ').map(Number);
      await dragCell(row(), 'position', 12, { moves: 3 }); // three steps: three ticks later, live
      await until(() => table()[row()]?.[0] === `${bar} ${beat} ${div} ${t + 3}`, 'three ticks later');
      key($('table'), 'ArrowDown'); // one tick back
      await until(() => table()[row()]?.[0] === `${bar} ${beat} ${div} ${t + 2}`, 'one tick back');
      click(row(), 'length');
      const len = table()[row()][5].split(' ').map(Number);
      key($('table'), 'ArrowUp');
      await until(() => table()[row()]?.[5] === `${len[0]} ${len[1]} ${len[2]} ${len[3] + 1}`, 'a tick longer');
    } finally {
      snap.click();
    }
    expect(snap.getAttribute('aria-pressed')).toBe('true');
  });

  it('refuses to drag what cannot change, with the reason', async () => {
    const row = table().findIndex((r) => r[1] === 'Control');
    const req = engine.requests.length;
    click(row, 'num'); // a Control's number
    await dragCell(row, 'num', 20);
    expect($('message').textContent).toMatch(/Num cannot be changed/);
    expect(table()[row][3]).toBe('1');
    expect(posts(req).filter((p) => p !== 'set')).toEqual([]);
  });
});
