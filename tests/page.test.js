// @vitest-environment happy-dom
// The page itself (index.html + main.js) against Luna.MockEngine: double-click to edit, Enter,
// Escape, arrows, and following LUNA's selection.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installControllerCommand } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys', 'Bass'] });
const clipUid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 3 * BAR, name: 'Keys 1' });
await engine.settled();

// The page connects with no arguments, as inside LUNA; point it at the mock.
const connect = Luna.connect.bind(Luna);
const luna = await connect({ port_: engine.port() });
globalThis.Luna = new Proxy(Luna, { get: (t, k) => (k === 'connect' ? async () => luna : t[k]) });

// Notes go in through a second client, as if played in LUNA.
const other = await connect({ port_: engine.port() });
const otherSession = await other.session();
await otherSession.playlists.load();
const lane = otherSession.playlistFor(otherSession.tracks.byId('Keys'));
await lane.clips.load();
await lane.clips.byId(clipUid).addNotes([
  { pitch: 60, tick: 0, lengthTicks: B, velocity: 100 },
  { pitch: 64, tick: B, lengthTicks: B, velocity: 80 },
]);
await engine.settled();
installControllerCommand(engine, { sessionUid: 'abc', clipPath: lane.clips.byId(clipUid).path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
localStorage.setItem('com.denisb3142.midi-list-editor.audition', 'false'); // its own test: page-audition.test.js
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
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
    } catch {} // the table can be mid-rebuild
    if (ok && !document.body.classList.contains('busy')) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; table: ${JSON.stringify(table())}`);
  }
}
const table = () => [...$('rows').querySelectorAll('tr')].map((tr) => [...tr.children].filter((td) => !td.classList.contains("mute")).map((td) => td.textContent));
const cell = (row, column) => $('rows').querySelectorAll('tr')[row]?.querySelector(`td.${column}`);
const mouse = (el, type) => el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
const key = (el, k, opts = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
function edit(row, column, text, finish = 'Enter') {
  const td = cell(row, column);
  mouse(td, 'mousedown');
  mouse(document, 'mouseup');
  mouse(td, 'dblclick');
  const input = td.querySelector('input');
  expect(input, `an input in ${column}`).toBeTruthy();
  input.value = text;
  key(input, finish);
}

async function clickKeysRegion() {
  engine.setValue(CTX, 'selection_start', BAR);
  engine.setValue(CTX, 'selection_stop', 3 * BAR);
  engine.setValue(CTX, 'selection_playlists', [lane.id]);
  engine.setValue(CTX, 'selection_tracks', ['Keys']);
  await until(() => table().length === 2, 'the Keys notes');
}

describe('MIDI List Editor page', () => {
  it('asks for a region until one is selected, then lists it', async () => {
    await until(() => $('status').textContent === 'Demo', 'the session');
    expect($('empty').hidden).toBe(false);
    await clickKeysRegion();
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['M', 'Position', 'Status', 'Ch', 'Num', 'Val', 'Length/Info']);
    expect(table()).toEqual([
      ['2 1 1 0', 'Note', '1', 'C4', '100', '0 1 0 0'],
      ['2 2 1 0', 'Note', '1', 'E4', '80', '0 1 0 0'],
    ]);
  });

  it('edits a note name with Enter, as one undo step', async () => {
    const tx = engine.transactions.length;
    edit(0, 'num', 'C#3');
    await until(() => table()[0][3] === 'C#3', 'C#3');
    expect(engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    edit(0, 'num', '62');
    await until(() => table()[0][3] === 'D4', 'D4');
  });

  it('cancels with Escape, sending nothing', async () => {
    const req = engine.requests.length;
    edit(1, 'val', '12', 'Escape');
    await tick();
    expect(cell(1, 'val').querySelector('input')).toBeNull();
    expect(table()[1][4]).toBe('80');
    expect(engine.requests.slice(req).filter((r) => r.verb === 'post')).toEqual([]);
  });

  it('keeps the field open and says why when the input is wrong', async () => {
    edit(1, 'num', 'H10');
    await tick();
    expect(cell(1, 'num').querySelector('input')).toBeTruthy();
    expect($('message').hidden).toBe(false);
    expect($('message').textContent).toMatch(/not a note name/);
    key(cell(1, 'num').querySelector('input'), 'Escape');
  });

  it('edits position, velocity, length and channel', async () => {
    edit(1, 'position', '2 3');
    await until(() => table()[1][0] === '2 3 1 0', 'the move');
    edit(1, 'val', '33');
    await until(() => table()[1][4] === '33', 'the velocity');
    edit(1, 'length', '0 0 2');
    await until(() => table()[1][5] === '0 0 2 0', 'the length');
    edit(1, 'ch', '3');
    await until(() => table()[1][2] === '3', 'the channel');
    expect(table()[1]).toEqual(['2 3 1 0', 'Note', '3', 'E4', '33', '0 0 2 0']);
  });

  it('adjusts the picked value with the arrow keys', async () => {
    const td = cell(1, 'val');
    mouse(td, 'mousedown');
    key($('table'), 'ArrowUp');
    await until(() => table()[1][4] === '34', 'velocity 34');
    key($('table'), 'ArrowUp', { shiftKey: true });
    await until(() => table()[1][4] === '44', 'velocity 44');
    // Pitch: the pick moves left one column to Num, which is rewritten (a new row id) and stays picked.
    key($('table'), 'ArrowLeft');
    key($('table'), 'ArrowDown');
    await until(() => table()[1][3] === 'D#4', 'D#4');
    key($('table'), 'ArrowDown');
    await until(() => table()[1][3] === 'D4', 'D4');
    expect(cell(1, 'num').classList.contains('picked')).toBe(true);
  });

  it('adds up arrow presses made while an edit runs', async () => {
    mouse(cell(1, 'val'), 'mousedown');
    const req = engine.requests.length;
    for (let i = 0; i < 4; i++) key($('table'), 'ArrowUp');
    await until(() => table()[1][4] === '48', 'velocity 48');
    const posts = engine.requests.slice(req).filter((r) => r.path.endsWith('/change_velocity'));
    expect(posts.length).toBeLessThan(4); // the first press goes out; the rest go as one
  });

  it('loses no arrow press made while LUNA takes the selection back after an edit', async () => {
    const real = AddOnLogic.selectInLuna;
    AddOnLogic.selectInLuna = async (...args) => {
      await new Promise((r) => setTimeout(r, 80));
      return real(...args);
    };
    try {
      key($('table'), 'ArrowDown');
      await until(() => table()[1][4] === '47', 'the first press');
      for (let i = 0; i < 3; i++) key($('table'), 'ArrowUp'); // in the gap after it
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      AddOnLogic.selectInLuna = real;
    }
    await until(() => table()[1][4] === '50', 'all three presses');
    key($('table'), 'ArrowDown');
    key($('table'), 'ArrowDown');
    await until(() => table()[1][4] === '48', 'back');
  });

  it('shows Position and Length in the Display format, whatever the grid', async () => {
    const display = $('display');
    expect([...display.options].map((o) => o.textContent)).toEqual(['Bar Beat 1/16 Tick', 'Bar Beat Tick', '1. 1. 1. 1 (with dots)', '1. 1. 1 (with dots)']);
    const before = table()[1];
    display.value = 'ticks';
    display.dispatchEvent(new Event('change'));
    await tick();
    const [bar, beat, s16, t] = before[0].split(' ').map(Number);
    expect(table()[1][0]).toBe(`${bar} ${beat} ${(s16 - 1) * 240 + t}`);
    expect(table()[1][5]).toBe('0 0 480'); // an eighth
    expect(localStorage.getItem('com.denisb3142.midi-list-editor.display')).toBe('"ticks"');
    // Typed values read in the shown format.
    edit(1, 'length', '0 0 600');
    await until(() => table()[1][5] === '0 0 600', 'typed length in ticks');
    edit(1, 'length', '0 0 480');
    await until(() => table()[1][5] === '0 0 480', 'back to an eighth');
    display.value = 'sixteenths';
    display.dispatchEvent(new Event('change'));
    await tick();
    expect(table()[1][5]).toBe('0 0 2 0');
    // The grid changes only what arrows and drags do.
    const division = $('division');
    const modifier = $('modifier');
    expect([...division.options].map((o) => o.textContent)).toEqual(['Follow LUNA', 'Bar', 'Beat', '1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
    expect([...modifier.options].map((o) => o.textContent)).toEqual(['Normal', 'Dotted', 'Triplet']);
    division.value = '1_8';
    division.dispatchEvent(new Event('change'));
    modifier.value = 'triplet';
    modifier.dispatchEvent(new Event('change'));
    await tick();
    expect(table()[1]).toEqual(before);
    modifier.value = 'normal';
    modifier.dispatchEvent(new Event('change'));
    division.value = '1_16';
    division.dispatchEvent(new Event('change'));
  });

  it("follows LUNA's GRID and SNAP; Adaptive is 1/64", async () => {
    const division = $('division');
    const snap = $('snap');
    engine.setValue(CTX, 'grid', '1_8');
    engine.setValue(CTX, 'grid_modifier', 'triplet');
    engine.setValue(CTX, 'grid_adaptive', false);
    engine.setValue(CTX, 'grid_enable', false);
    await until(() => true, 'pushes');
    division.value = 'follow';
    division.dispatchEvent(new Event('change'));
    await tick();
    expect($('lunaGrid').textContent).toBe('(1/8 Triplet)');
    expect([snap.disabled, snap.getAttribute('aria-pressed'), $('modifier').disabled, $('modifier').value]).toEqual([true, 'false', true, 'triplet']);
    engine.setValue(CTX, 'grid_enable', true); // LUNA's SNAP on
    engine.setValue(CTX, 'grid_modifier', 'normal');
    await until(() => snap.getAttribute('aria-pressed') === 'true' && $('lunaGrid').textContent === '(1/8)', 'snap on, 1/8');
    engine.setValue(CTX, 'grid_adaptive', true);
    await until(() => $('lunaGrid').textContent === '(Adaptive: 1/64)', 'adaptive');
    division.value = '1_16'; // back to the page's own grid and snap
    division.dispatchEvent(new Event('change'));
    await tick();
    expect([snap.disabled, $('lunaGrid').hidden]).toEqual([false, true]);
  });

  it('has compact columns, resizable from the header edge, remembered', async () => {
    const col = (c) => $('table').querySelector(`col[data-column="${c}"]`);
    const px = (c) => parseInt(col(c).style.width, 10);
    expect(px('ch')).toBeLessThanOrEqual(48);
    expect(px('val')).toBeLessThanOrEqual(64); // room for a Pitch Bend's -8192, still compact
    expect(px('num')).toBeLessThanOrEqual(60); // a note name or a CC number (the name is in Length/Info)
    const sum = ['mute', 'position', 'status', 'ch', 'num', 'val', 'length'].reduce((a, c) => a + px(c), 0);
    expect($('table').style.width).toBe(`${sum}px`); // no column takes up the slack
    const grip = $('table').querySelector('th.num .grip');
    grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 200 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 230 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 230 }));
    expect(px('num')).toBe(82);
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.widths')).num).toBe(82);
    grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(px('num')).not.toBe(142); // fitted to its contents
    expect(px('num')).toBeGreaterThanOrEqual(28);
  });

  it('shows an Aftertouch and a Control among the notes, with what each can edit', async () => {
    await lane.clips.byId(clipUid).addMidi([
      { tick: B / 2, status: 0xb0, data1: 64, data2: 127 },
      { tick: B / 2 + B / 8, status: 0xd0, data1: 30 },
    ]);
    await until(() => table().some((r) => r[1] === 'Control') && table().some((r) => r[1] === 'Aftertouch'), 'the event rows');
    const at = (status) => table().findIndex((r) => r[1] === status);
    expect(table()[at('Control')]).toEqual(['2 1 3 0', 'Control', '1', '64', '127', 'Sustain']);

    // A Control's number cannot change: no field opens and nothing is sent.
    const req = engine.requests.length;
    mouse(cell(at('Control'), 'num'), 'mousedown');
    mouse(document, 'mouseup');
    mouse(cell(at('Control'), 'num'), 'dblclick');
    expect(cell(at('Control'), 'num').querySelector('input')).toBeNull();
    expect($('message').textContent).toMatch(/Num cannot be changed/);
    expect(engine.requests.slice(req).filter((r) => r.verb === 'post')).toEqual([]);

    // An Aftertouch value goes through set_controller_automation.
    edit(at('Aftertouch'), 'val', '99');
    await until(() => table()[at('Aftertouch')]?.[4] === '99', 'aftertouch 99');

    edit(at('Control'), 'val', '0');
    await until(() => table()[at('Control')]?.[4] === '0', 'sustain off');
    edit(at('Control'), 'position', '2 3');
    await until(() => table()[at('Control')]?.[0] === '2 3 1 0', 'the Control moved');
    expect(engine.requests.slice(req).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop())).toEqual(['set_controller_automation', 'change_velocity', 'move_midi_events']);
  });

  it("follows LUNA's controller lane edits: the selection collapses to a point, rows are replaced", async () => {
    // What LUNA's MIDI editor does while the user drags an Aftertouch in its lane (watched live):
    // the main selection becomes the edited spot, then the rows of the stretch are replaced.
    engine.setValue(CTX, 'selection_start', BAR + B);
    engine.setValue(CTX, 'selection_stop', BAR + B);
    await until(() => true, 'the point selection');
    expect(table().some((r) => r[1] === 'Aftertouch')).toBe(true); // the list keeps the region
    const clip = lane.clips.byId(clipUid);
    await clip.midi.ready();
    const at = clip.midi.events.items.find((e) => (e.status & 0xf0) === 0xd0);
    engine.midiEdit(clip.path, 'deleted', [{ rowid: at.rowid }]);
    engine.midiEdit(clip.path, 'added', [{ tick: at.tick, status: 0xd0, data1: 42, data2: 42 }]);
    await until(() => table().find((r) => r[1] === 'Aftertouch')?.[4] === '42', 'the list shows 42');
    // Back to the region's range when the user leaves the lane.
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    await until(() => table().find((r) => r[1] === 'Aftertouch')?.[4] === '42', 'still there');
  });

  it('empties when the selection leaves the region', async () => {
    engine.setValue(CTX, 'selection_playlists', [otherSession.playlistFor(otherSession.tracks.byId('Bass')).id]);
    engine.setValue(CTX, 'selection_tracks', ['Bass']);
    await until(() => $('table').hidden && !$('empty').hidden, 'the empty state');
  });
});
