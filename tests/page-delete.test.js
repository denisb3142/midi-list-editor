// @vitest-environment happy-dom
// Delete / Backspace on the selected rows, and the region kept while LUNA's MIDI editor lanes
// (CC, Pitch Bend, Aftertouch) move the selection to a point.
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
  { pitch: 67, tick: 2 * B, lengthTicks: B, velocity: 90 },
]);
await clip.addMidi([
  { tick: B / 2, status: 0xb0, data1: 64, data2: 127 },
  { tick: B / 2, status: 0xd0, data1: 30, data2: 30 },
  { tick: 3 * B, status: 0xe0, data1: 0, data2: 70 },
]);
await engine.settled();
installControllerCommand(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await pause(5);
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
const kinds = () => table().map((r) => `${r[1]} ${r[3]}`.trim());
const select = (props) => {
  for (const [k, v] of Object.entries(props)) engine.setValue(CTX, k, v);
};

describe('MIDI List Editor: delete, and keeping the region', () => {
  it('shows the region', async () => {
    select({ selection_start: BAR, selection_stop: 3 * BAR, selection_playlists: [lane.id], selection_tracks: ['Keys'] });
    await until(() => table().length === 6, 'six rows');
    expect(kinds()).toEqual(['Note C4', 'Control 64', 'Aftertouch', 'Note E4', 'Note G4', 'Pitch Bend']);
  });

  it('Delete removes the selected note and event together, as one undo step', async () => {
    click(1); // the Control
    click(3, 'position', { metaKey: true }); // E4
    const tx = engine.transactions.length;
    const ev = key($('table'), 'Delete');
    expect(ev).toBe(false); // preventDefault: LUNA does not delete its own selection too
    await until(() => table().length === 4, 'two rows fewer');
    expect(kinds()).toEqual(['Note C4', 'Aftertouch', 'Note G4', 'Pitch Bend']);
    expect(engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(selectedRows()).toEqual([1]); // the cursor moves on to the next row, the Aftertouch
  });

  it('Backspace removes the picked row', async () => {
    click(1); // the Aftertouch
    key($('table'), 'Backspace');
    await until(() => !kinds().includes('Aftertouch'), 'the Aftertouch gone');
    expect(kinds()).toEqual(['Note C4', 'Note G4', 'Pitch Bend']);
  });

  it('keeps the region while a lane click moves the selection to a point, even outside it', async () => {
    select({ selection_start: BAR + 2 * B, selection_stop: BAR + 2 * B }); // inside
    await pause(60);
    await until(() => table().length === 3, 'still the region');
    select({ selection_start: 5 * BAR, selection_stop: 5 * BAR }); // a lane click past the region
    await pause(60);
    await until(() => table().length === 3 && $('table').hidden === false, 'still the region');
    // And it keeps following its changes in real time.
    const bend = clip.midi.events.items.find((e) => (e.status & 0xf0) === 0xe0);
    engine.midiEdit(clip.path, 'deleted', [{ rowid: bend.rowid }]);
    engine.midiEdit(clip.path, 'added', [{ tick: bend.tick, status: 0xe0, data1: 0, data2: 99 }]);
    await until(() => table().at(-1)?.[4] === '4480', 'the new Pitch Bend value'); // MSB 99, LSB 0
  });

  it('keeps it through a selection caught half-written, and with no playlist named', async () => {
    select({ selection_start: 2 * BAR, selection_stop: BAR }); // start moved, stop not yet
    await pause(60);
    await until(() => table().length === 3, 'still the region');
    select({ selection_start: BAR, selection_stop: 3 * BAR, selection_playlists: [], selection_tracks: [] });
    await pause(60);
    await until(() => table().length === 3, 'still the region');
  });

  it('keeps the selected rows when the pieces are recompiled', async () => {
    select({ selection_start: BAR, selection_stop: 3 * BAR, selection_playlists: [lane.id], selection_tracks: ['Keys'] });
    await until(() => table().length === 3, 'the region');
    click(0);
    click(1, 'position', { metaKey: true });
    // LUNA rebuilds the compiled clips while a lane is edited: same clip, new piece object.
    const seg = `${lane.path}/compiled_clips`;
    const piece = engine.children(seg)[0];
    const props = Object.fromEntries(engine.propertyNames(`${seg}/${piece}`).map((p) => [p, engine.value(`${seg}/${piece}`, p)]));
    engine.removeNode(`${seg}/${piece}`);
    engine.addNode(`${seg}/${piece}x`, { properties: props });
    await pause(80);
    await until(() => table().length === 3, 'the region');
    expect(selectedRows()).toEqual([0, 1]);
  });

  it('lets the region go for a real selection elsewhere', async () => {
    const bass = otherSession.playlistFor(otherSession.tracks.byId('Bass'));
    select({ selection_start: BAR, selection_stop: 2 * BAR, selection_playlists: [bass.id], selection_tracks: ['Bass'] });
    await pause(60);
    await until(() => $('table').hidden && !$('empty').hidden, 'the empty state');
  });
});
