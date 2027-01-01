// @vitest-environment happy-dom
// MIDI In's Step Input, exactly as the README and the tooltip describe it: only notes are visited
// (events and filtered-out notes are skipped), a chord moves as one and then a single note is
// selected, the last note keeps the cursor, and a refused edit does not move it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installStrictClear } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
engine.addMidiDevice('Keystation', { uid: 'keys' });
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
  { pitch: 60, tick: 0, lengthTicks: B, velocity: 100 }, // C4
  { pitch: 64, tick: B, lengthTicks: B, velocity: 100 }, // E4
  { pitch: 67, tick: 2 * B, lengthTicks: B, velocity: 100 }, // G4 \ a chord
  { pitch: 71, tick: 2 * B, lengthTicks: B, velocity: 100 }, // B4 /
  { pitch: 36, tick: 3 * B, lengthTicks: B, velocity: 100 }, // C2: hidden by a note filter later
  { pitch: 74, tick: 4 * B, lengthTicks: B, velocity: 100 }, // D5: the last note
]);
await clip.addMidi([
  { tick: B / 2, status: 0xb0, data1: 64, data2: 127 }, // Sustain, between C4 and E4
  { tick: B + B / 2, status: 0xe0, data1: 0, data2: 64 }, // Pitch Bend, between E4 and the chord
]);
await engine.settled();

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
const table = () => trs().map((tr) => [...tr.children].filter((td) => !td.classList.contains('mute')).map((td) => td.textContent));
const cell = (row, column) => trs()[row]?.querySelector(`td.${column}`);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...opts }));
const click = (row, column = 'num', opts = {}) => {
  mouse(cell(row, column), 'mousedown', opts);
  mouse(document, 'mouseup', opts);
};
const at = (name) => table().findIndex((r) => r[1] === 'Note' && r[3] === name);
const cursorNote = () => {
  const td = $('rows').querySelector('td.picked');
  return td ? table()[trs().indexOf(td.parentElement)][3] : null;
};
const selectedNotes = () => trs().map((tr, i) => (tr.classList.contains('selected') ? table()[i][3] : null)).filter(Boolean);
async function play(note, velocity = 90) {
  engine.receiveMidi('keys', [[0x90, note, velocity], [0x80, note, 0]]);
  await pause(80); // the chord window
}

describe('MIDI In: Step Input', () => {
  it('starts with MIDI In and Step on', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 8, 'eight rows');
    expect(table().map((r) => `${r[1]} ${r[3]}`)).toEqual(['Note C4', 'Control 64', 'Note E4', 'Pitch Bend ', 'Note G4', 'Note B4', 'Note C2', 'Note D5']);
    $('midiIn').click();
    $('midiStep').click();
    expect($('midiStep').checked).toBe(true);
    expect($('midiStep').closest('label').title).toMatch(/correct a melody note by note/);
  });

  it('skips the events: from C4 past the Sustain to E4', async () => {
    click(at('C4'));
    await play(62); // C4 -> D4
    await until(() => at('D4') >= 0 && cursorNote() === 'E4', 'D4, then the cursor on E4');
    expect(selectedNotes()).toEqual(['E4']);
  });

  it('skips the Pitch Bend too, and lands on the chord’s first note', async () => {
    await play(65); // E4 -> F4
    await until(() => at('F4') >= 0 && cursorNote() === 'G4', 'F4, then G4');
  });

  it('moves a selected chord as one, then selects only the next note after it', async () => {
    click(at('B4'), 'num', { metaKey: true }); // G4 + B4 selected, cursor on B4
    click(at('G4'), 'num', { metaKey: true }); // toggle G4 off and on: cursor on G4
    click(at('G4'), 'num', { metaKey: true });
    expect(selectedNotes().sort()).toEqual(['B4', 'G4']);
    await play(69, 77); // G4 -> A4: +2, so B4 -> C#5, both at 77
    await until(() => at('A4') >= 0 && at('C#5') >= 0 && cursorNote() === 'C2', 'the chord moved, then C2');
    expect(table()[at('A4')][4]).toBe('77');
    expect(table()[at('C#5')][4]).toBe('77');
    expect(selectedNotes()).toEqual(['C2']); // a single note again
  });

  it('skips notes the filters hide', async () => {
    // Show only notes from C4 up: C2 is hidden, so from A4 the next is D5 (C#5 was the chord).
    $('noteFrom').value = 'C4';
    $('noteFrom').dispatchEvent(new Event('input'));
    await until(() => at('C2') < 0, 'C2 hidden');
    click(at('A4'));
    await play(67); // A4 -> G4
    await until(() => at('G4') >= 0 && cursorNote() === 'C#5', 'G4, then C#5 (the next shown note)');
    await play(71); // C#5 -> B4
    await until(() => cursorNote() === 'D5', 'D5: C2 is skipped');
  });

  it('at the last note: the note changes, the cursor stays, and a message says so', async () => {
    await play(76); // D5 -> E5
    await until(() => at('E5') >= 0, 'E5');
    expect(cursorNote()).toBe('E5');
    expect($('message').textContent).toMatch(/that was the last note/);
    await play(77); // again: E5 -> F5, still there
    await until(() => at('F5') >= 0 && cursorNote() === 'F5', 'F5, cursor still on it');
  });

  it('a refused edit does not move the cursor', async () => {
    click(at('B4'));
    const before = cursorNote();
    // LUNA refuses the next edit: the note rewrite's first command answers an error, so the
    // note is untouched (the mock does not roll back a half-done batch, as LUNA's abort does).
    engine.fail('/sessions/abc/contexts/main/commands/clear', 'uasrv.invalid_value');
    await play(72);
    await until(() => /refused|invalid/i.test($('message').textContent), 'the refusal');
    await pause(50);
    expect(at('B4')).toBeGreaterThanOrEqual(0); // unchanged
    expect(cursorNote()).toBe(before);
  });

  // LUNA takes a moment to take the selection back after each edit. Made long here, so what
  // happens in that gap does not depend on how fast this computer is.
  async function withSlowSelection(ms, fn) {
    const real = AddOnLogic.selectInLuna;
    AddOnLogic.selectInLuna = async (...args) => {
      await pause(ms);
      return real(...args);
    };
    try {
      await fn();
    } finally {
      AddOnLogic.selectInLuna = real;
    }
  }
  const shown = () => table().filter((r) => r[1] === 'Note').map((r) => r[3]);

  it('a note played right after an edit goes to the next note, not to the one just edited', async () => {
    click(0); // D4, then F4
    await pause(50);
    expect(shown().slice(0, 2)).toEqual(['D4', 'F4']);
    await withSlowSelection(250, async () => {
      await play(64); // D4 -> E4
      await until(() => shown()[0] === 'E4', 'the first edit');
      await play(69); // F4 -> A4, while LUNA still takes the selection
      await pause(700);
    });
    await until(() => true, 'idle');
    expect(shown().slice(0, 2)).toEqual(['E4', 'A4']);
  });

  it('the cursor is on the next note as soon as the edit shows, and a click then is kept', async () => {
    click(0);
    await pause(50);
    await withSlowSelection(250, async () => {
      await play(62); // E4 -> D4
      await until(() => shown()[0] === 'D4', 'the edit');
      expect(cursorNote()).toBe('A4');
      click(at('B4')); // the user goes elsewhere meanwhile
      await pause(700);
      expect(cursorNote()).toBe('B4');
    });
  });

  it('notes played faster than LUNA edits are all used, in order', async () => {
    click(0);
    await pause(50);
    const from = shown();
    await withSlowSelection(250, async () => {
      for (const note of [60, 64, 65]) await play(note); // three notes within one edit
      await pause(1400);
    });
    await until(() => true, 'idle');
    expect([from.slice(0, 3), shown().slice(0, 3)]).toEqual([['D4', 'A4', 'G4'], ['C4', 'E4', 'F4']]);
  });

  it('a note corrected to the pitch of one it overlaps: the next notes still go in, no doubles', async () => {
    // The 1.1.0 bug: C2 then C1 inside it, both corrected to G#3, then a third note.
    installStrictClear(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });
    await clip.addNotes([{ pitch: 36, tick: 5 * B, lengthTicks: B, velocity: 103 }]);
    await clip.addNotes([{ pitch: 24, tick: 5 * B + B / 8, lengthTicks: B / 2, velocity: 124 }]);
    await clip.addNotes([{ pitch: 26, tick: 5 * B + B / 4, lengthTicks: B / 2, velocity: 125 }]);
    $('noteFrom').value = '';
    $('noteFrom').dispatchEvent(new Event('input'));
    await until(() => at('C1') >= 0 && at('D1') >= 0, 'the overlapping notes');
    const count = shown().length;
    click(at('C1') - 1);
    await pause(50);
    for (const note of [56, 56, 54]) await play(note);
    await until(() => at('F#3') >= 0, 'the third note');
    expect(shown().slice(-3)).toEqual(['G#3', 'G#3', 'F#3']);
    expect(shown()).toHaveLength(count);
  });
});
