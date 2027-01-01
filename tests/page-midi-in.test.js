// @vitest-environment happy-dom
// MIDI In, as in Logic's Event List: a note played on a MIDI keyboard sets the pitch and velocity
// of the note under the cursor (other selected notes move by the same interval); the learned
// encoder sets or steps the value under the cursor, one undo entry per turn; paused while LUNA
// records. The keyboard is simulated with MockEngine.addMidiDevice / receiveMidi (fact 125).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installNoteCommands } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
engine.addMidiDevice('Keystation', { uid: 'keys' });
engine.addMidiDevice('MCU Pro', { uid: 'mcu', deviceType: 'mcu' });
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
  { pitch: 67, tick: 2 * B, lengthTicks: B, velocity: 70 },
]);
await clip.addMidi([{ tick: 3 * B, status: 0xb0, data1: 1, data2: 40 }]);
await engine.settled();
installNoteCommands(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
localStorage.setItem('com.denisb3142.midi-list-editor.audition', 'false'); // its own test: page-audition.test.js
await import('../logic.js');
await import('../main.js');

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, { idle = true, ms = 3000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    await engine.settled();
    await luna.settled();
    await pause(5);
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
const pickedCell = () => {
  const td = $('rows').querySelector('td.picked');
  return td ? [trs().indexOf(td.parentElement), td.dataset.column] : null;
};
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...opts }));
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', { clientY: 300, ...opts });
  mouse(document, 'mouseup', opts);
};
const transactions = (from) => engine.requests.slice(from).filter((r) => /_transaction$/.test(r.path)).map((r) => [r.path.split('/').pop(), r.data?.is_continuous]);
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post' && !/_transaction$/.test(r.path)).map((r) => r.path.split('/').pop());
const notes = () => table().filter((r) => r[1] === 'Note').map((r) => `${r[3]} ${r[4]}`);
/** Play on the simulated keyboard (or the control surface); resolves once the page settled. */
async function play(device, messages) {
  engine.receiveMidi(device, messages);
  await pause(80); // the chord window
}

describe('MIDI In', () => {
  it('lists the keyboards, not the control surface, and starts off', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 4, 'four rows');
    await until(() => $('midiInput').options.length === 2, 'the input menu');
    expect([...$('midiInput').options].map((o) => o.textContent)).toEqual(['All keyboards', 'Keystation']);
    expect($('midiIn').getAttribute('aria-pressed')).toBe('false');
    expect($('midiLearn').textContent).toBe('Learn CC');
    // Off: a played note changes nothing, and nothing listens (LUNA publishes on no port).
    click(0, 'num');
    const req = engine.requests.length;
    expect(engine.receiveMidi('keys', [[0x90, 72, 100]])).toBe(0);
    await pause(80);
    expect(notes()).toEqual(['C4 100', 'E4 80', 'G4 70']);
    expect(posts(req).filter((p) => p !== 'set')).toEqual([]);
  });

  it('a played note gives the note under the cursor its pitch and velocity, one undo step', async () => {
    $('midiIn').click();
    await until(() => $('midiIn').getAttribute('aria-pressed') === 'true', 'MIDI In on');
    click(0, 'num');
    const tx = engine.requests.length;
    await play('keys', [[0x90, 62, 90], [0x80, 62, 0]]);
    await until(() => notes()[0] === 'D4 90', 'D4 at 90');
    expect(transactions(tx)).toEqual([['begin_transaction', false], ['commit_transaction', undefined]]);
    expect(pickedCell()).toEqual([0, 'num']); // the cursor follows the rewritten note
  });

  it('the velocity alone changes in place when the same note is played', async () => {
    const req = engine.requests.length;
    await play('keys', [[0x90, 62, 33]]);
    await until(() => notes()[0] === 'D4 33', 'D4 at 33');
    expect(posts(req).filter((p) => p !== 'set')).toEqual(['change_velocity']);
  });

  it('with several notes selected, the others move by the same interval and take the velocity', async () => {
    click(0, 'num'); // D4
    click(2, 'num', { metaKey: true }); // G4
    click(0, 'num', { metaKey: true }); // keep D4 selected (toggle off and on), cursor on it
    click(0, 'num', { metaKey: true });
    expect(selectedRows()).toEqual([0, 2]);
    const tx = engine.requests.length;
    await play('keys', [[0x90, 64, 111]]); // D4 -> E4: +2
    await until(() => JSON.stringify(notes()) === JSON.stringify(['E4 111', 'E4 80', 'A4 111']), 'E4 and A4 at 111');
    expect(transactions(tx)).toEqual([['begin_transaction', false], ['commit_transaction', undefined]]);
    expect(selectedRows()).toEqual([0, 2]);
  });

  it('a chord counts as its lowest note', async () => {
    click(2, 'num'); // A4 alone
    engine.receiveMidi('keys', [[0x90, 76, 90], [0x90, 69, 90], [0x90, 72, 90]], { stepMs: 5 });
    await pause(80);
    await until(() => notes()[2] === 'A4 90', 'A4 at 90 (the lowest of A4 C5 E5)');
  });

  it('refuses a note that would go past G9, and a cursor on an event', async () => {
    click(2, 'num');
    const req = engine.requests.length;
    click(0, 'num', { metaKey: true }); // E4 and A4, cursor on E4
    await play('keys', [[0x90, 127, 90]]); // +63: A4 would pass G9
    await until(() => /past G9/.test($('message').textContent), 'the refusal');
    click(3, 'val'); // the Control
    await play('keys', [[0x90, 60, 90]]);
    await until(() => /put the cursor on a note/.test($('message').textContent), 'the hint');
    expect(posts(req).filter((p) => p !== 'set')).toEqual([]);
  });

  it('ignores the control surface and keys released', async () => {
    click(1, 'num');
    const before = notes();
    await play('mcu', [[0x90, 50, 90]]);
    await play('keys', [[0x80, 50, 0]]);
    expect(notes()).toEqual(before);
  });

  it('Learn takes the next encoder; only that CC edits, one undo entry per turn', async () => {
    $('midiLearn').click();
    expect($('midiLearn').textContent).toBe('Turn an encoder…');
    await play('keys', [[0xb0, 74, 10]]);
    await until(() => $('midiLearn').textContent === 'CC 74', 'CC 74 learned');
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.midiInCc'))).toBe(74);

    click(1, 'val'); // E4 at 80
    const tx = engine.requests.length;
    await play('keys', [[0xb0, 1, 127]]); // the mod wheel: ignored
    expect(notes()[1]).toBe('E4 80');
    engine.receiveMidi('keys', [[0xb0, 74, 40], [0xb0, 74, 45], [0xb0, 74, 50]]);
    await until(() => cell(1, 'val').textContent === '50', 'the preview at 50', { idle: false });
    await until(() => notes()[1] === 'E4 50', 'E4 at 50 once the turn ends', { ms: 4000 });
    // One continuous transaction for the whole turn: LUNA followed live, one undo entry.
    expect(transactions(tx)).toEqual([['begin_transaction', true], ['commit_transaction', undefined]]);
  });

  it('steps Position and Length by the grid, one step per encoder step', async () => {
    click(1, 'position'); // E4 at 2 2 1 1
    const tx = engine.requests.length;
    engine.receiveMidi('keys', [[0xb0, 74, 60], [0xb0, 74, 61], [0xb0, 74, 62]]); // first sets the reference, then +2
    await until(() => table().some((r) => r[3] === 'E4' && r[0] === '2 2 3 0'), 'two 1/16 later', { ms: 4000 });
    expect(transactions(tx).map((t) => t[1])).toEqual([true, undefined]);
  });

  it('Advance moves the cursor to the next note after each played note', async () => {
    $('midiAdvance').click();
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.midiAdvance'))).toBe(true);
    click(0, 'num');
    await play('keys', [[0x90, 65, 100]]);
    await until(() => notes()[0] === 'F4 100', 'F4');
    await until(() => pickedCell()?.[0] === 1, 'the cursor on the next note');
    await play('keys', [[0x90, 67, 100]]);
    await until(() => table()[1][3] === 'G4' || table().some((r, i) => i > 0 && r[3] === 'G4' && r[4] === '100'), 'the next note played into');
    $('midiAdvance').click();
  });

  it('Advance goes to the note that followed before the edit, even when the edit re-sorts', async () => {
    // Two notes at one position: D3 then E3 (rows sort by position, then pitch).
    await clip.addNotes([{ pitch: 50, tick: 5 * B, lengthTicks: B, velocity: 64 }, { pitch: 52, tick: 5 * B, lengthTicks: B, velocity: 64 }]);
    await until(() => table().some((r) => r[3] === 'D3') && table().some((r) => r[3] === 'E3'), 'D3 and E3');
    const at = (name) => table().findIndex((r) => r[3] === name && r[1] === 'Note');
    $('midiAdvance').click();
    click(at('D3'), 'num');
    await play('keys', [[0x90, 55, 100]]); // D3 -> G3: it now sorts after E3
    await until(() => at('G3') > at('E3') && at('G3') >= 0, 'G3 after E3');
    await until(() => pickedCell()?.[0] === at('E3'), 'the cursor on E3, the note that followed D3');
    await play('keys', [[0x90, 53, 100]]); // E3 -> F3
    await until(() => at('F3') >= 0, 'E3 became F3');
    $('midiAdvance').click();
  });

  it('pauses while LUNA records and comes back after', async () => {
    engine.setValue('/sessions/abc', 'record_enabled', true);
    await until(() => /paused: recording/.test($('midiIn').getAttribute('aria-label')), 'paused');
    expect($('midiIn').dataset.state).toBe('paused');
    expect(engine.receiveMidi('keys', [[0x90, 40, 100]])).toBe(0); // nothing listens
    engine.setValue('/sessions/abc', 'record_enabled', false);
    await until(() => $('midiIn').getAttribute('aria-label') === 'MIDI In: on', 'back');
    expect($('midiIn').dataset.state).toBe('on');
    expect(engine.receiveMidi('keys', [[0x80, 40, 0]])).toBeGreaterThan(0);
  });

  it('turning it off stops listening', async () => {
    $('midiIn').click();
    await until(() => $('midiIn').getAttribute('aria-pressed') === 'false', 'off');
    expect(engine.receiveMidi('keys', [[0x90, 40, 100]])).toBe(0);
  });
});
