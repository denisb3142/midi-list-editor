// @vitest-environment happy-dom
// The page against Luna.MockEngine: header counts, filter buttons, multiple selection, group
// edits as one undo step, and the selection shared with LUNA's piano roll (selection_notes).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installControllerCommand } from './mock-note-commands.js';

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

// The MIDI goes in through a second client, as if played in LUNA.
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
  { pitch: 67, tick: 2 * B, lengthTicks: B, velocity: 90 },
]);
await clip.addMidi([
  { tick: 0, status: 0xb0, data1: 64, data2: 127 },
  { tick: B / 2, status: 0xd0, data1: 30 },
]);
await engine.settled();
installControllerCommand(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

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
    } catch {}
    if (ok && !document.body.classList.contains('busy')) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; table: ${JSON.stringify(table())}`);
  }
}
const trs = () => [...$('rows').querySelectorAll('tr')];
const table = () => trs().map((tr) => [...tr.children].filter((td) => !td.classList.contains("mute")).map((td) => td.textContent));
const cell = (row, column) => trs()[row]?.querySelector(`td.${column}`);
const selectedRows = () => trs().map((tr, i) => (tr.classList.contains('selected') ? i : -1)).filter((i) => i >= 0);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...opts }));
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', opts);
  mouse(document, 'mouseup', opts);
};
const key = (el, k, opts = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const filter = (type) => $('filters').querySelector(`button[data-type="${type}"]`);
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());
const lunaNotes = () => (engine.value(CTX, 'selection_notes') ?? []).flatMap((p) => p.notes.map((n) => n[0]));

describe('MIDI List Editor: filters, selection, group edits', () => {
  it('lists notes and events, and counts them apart', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 5, 'five rows');
    expect(table().map((r) => [r[1], r[3]])).toEqual([
      ['Control', '64'],
      ['Note', 'C4'],
      ['Aftertouch', ''],
      ['Note', 'E4'],
      ['Note', 'G4'],
    ]);
    expect($('count').textContent).toBe('3 notes · 2 events');
  });

  it('lights the filter buttons of the types in the region', () => {
    const lit = [...$('filters').querySelectorAll('button')].map((b) => [b.textContent, b.classList.contains('present')]);
    expect(lit).toEqual([['Notes', true], ['Ctrl', true], ['AT', true], ['Poly', false], ['Bend', false], ['Prog', false], ['SysEx', false]]);
    expect([...$('filters').querySelectorAll('button')].every((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
  });

  it('hides and shows a type with its button', async () => {
    filter('control').click();
    await tick();
    expect(table().map((r) => r[1])).toEqual(['Note', 'Aftertouch', 'Note', 'Note']);
    expect(filter('control').getAttribute('aria-pressed')).toBe('false');
    expect($('count').textContent).toBe('3 notes · 2 events'); // the region still has them
    filter('note').click();
    await tick();
    expect(table().map((r) => r[1])).toEqual(['Aftertouch']);
    filter('note').click();
    filter('control').click();
    await tick();
    expect(table()).toHaveLength(5);
  });

  it('selects with click, Shift+click, Cmd+click and Cmd+A', async () => {
    click(1);
    expect(selectedRows()).toEqual([1]);
    click(4, 'position', { shiftKey: true });
    expect(selectedRows()).toEqual([1, 2, 3, 4]);
    click(2, 'position', { metaKey: true });
    expect(selectedRows()).toEqual([1, 3, 4]);
    click(0, 'position', { metaKey: true });
    expect(selectedRows()).toEqual([0, 1, 3, 4]);
    key($('table'), 'a', { metaKey: true });
    expect(selectedRows()).toEqual([0, 1, 2, 3, 4]);
    expect($('selection').textContent).toBe('5 selected');
    key($('table'), 'Escape');
    expect(selectedRows()).toEqual([]);
  });

  it("shows the selected notes in LUNA's piano roll", async () => {
    click(1);
    click(3, 'position', { metaKey: true });
    await until(() => JSON.stringify(lunaNotes()) === '[60,64]', 'C4 and E4 in selection_notes');
    expect(engine.value(CTX, 'selection_notes')[0].playlist_uid).toBe(lane.id);
    // The list still shows the region while LUNA's selection narrows to the notes.
    expect(table()).toHaveLength(5);
    // An event alone selects no note: LUNA gets the region back.
    click(0);
    await until(() => lunaNotes().length === 0, 'no note selected in LUNA');
    expect(engine.value(CTX, 'selection_start')).toBe(BAR);
    expect(table()).toHaveLength(5);
  });

  it('two quick clicks leave LUNA on the last one, even when the first is slow to write', async () => {
    const real = AddOnLogic.selectInLuna;
    let calls = 0;
    AddOnLogic.selectInLuna = async (...args) => {
      if (calls++ === 0) await new Promise((r) => setTimeout(r, 100));
      return real(...args);
    };
    try {
      click(1); // C4
      click(0); // the Control, at once
      await new Promise((r) => setTimeout(r, 250));
    } finally {
      AddOnLogic.selectInLuna = real;
    }
    await until(() => true, 'idle');
    expect(lunaNotes()).toEqual([]);
    expect(selectedRows()).toEqual([0]);
  });

  it("follows notes selected in LUNA's piano roll", async () => {
    const g4 = clip.midi.notes.items.find((n) => n.pitch === 67);
    engine.setValue(CTX, 'selection_notes', [{ playlist_uid: lane.id, notes: [[67, BAR + g4.startTick, BAR + g4.stopTick, g4.rowid]] }]);
    await until(() => JSON.stringify(selectedRows()) === '[0,4]', 'G4 selected (the Control stays)');
  });

  it('types one value into every selected row, notes and Aftertouch, as one undo step', async () => {
    click(1);
    click(4, 'position', { shiftKey: true }); // C4, Aftertouch, E4, G4
    const req = engine.requests.length;
    const tx = engine.transactions.length;
    mouse(cell(3, 'val'), 'mousedown'); // the first click of a double-click collapses...
    mouse(document, 'mouseup');
    mouse(cell(3, 'val'), 'dblclick'); // ...and the double-click edits the whole selection
    const input = cell(3, 'val').querySelector('input');
    expect(input.placeholder).toBe('4 rows');
    input.value = '50';
    key(input, 'Enter');
    await until(() => table().slice(1, 5).every((r) => r[4] === '50'), 'every selected row at 50');
    expect(posts(req).filter((p) => p !== 'set' && !/transaction/.test(p))).toEqual(['change_velocity', 'set_controller_automation']);
    expect(engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(table()[2][1]).toBe('Aftertouch');
    // The Aftertouch was rewritten under a new row id and stays selected.
    expect(selectedRows()).toEqual([1, 2, 3, 4]);
  });

  it('steps every selected note with the arrows, as one undo step', async () => {
    click(1);
    click(3, 'num', { metaKey: true });
    click(4, 'num', { metaKey: true });
    const tx = engine.transactions.length;
    key($('table'), 'ArrowUp');
    await until(() => JSON.stringify(table().filter((r) => r[1] === 'Note').map((r) => r[3])) === '["C#4","F4","G#4"]', 'all up a semitone');
    expect(engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    // The rewritten notes stay selected under their new row ids, here and in LUNA.
    expect(selectedRows()).toEqual([1, 3, 4]);
    await until(() => JSON.stringify(lunaNotes()) === '[61,65,68]', 'LUNA follows the new notes');
  });

  it('moves a selected Control and notes together by a beat', async () => {
    click(0); // the Control at 2 1 1 1
    click(1, 'position', { metaKey: true }); // C#4 at 2 1 1 1
    const tx = engine.transactions.length;
    key($('table'), 'ArrowUp', { shiftKey: true });
    await until(() => table().filter((r) => r[0] === '2 2 1 0').length === 3, 'Control, C#4 and F4 at 2 2 1 1');
    expect(engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
  });
});
