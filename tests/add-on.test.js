// Runs against Luna.MockEngine: no LUNA needed. `npm test`.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installControllerCommand, installNoteCommands } from './mock-note-commands.js';

globalThis.Luna = Luna; // logic.js is a classic script that reads the Luna global
await import('../logic.js');
const logic = globalThis.AddOnLogic;

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: ['Keys', 'Bass', 'Vocal'] });
  const keysClip = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 3 * BAR, name: 'Keys 1' });
  // A second region on the same track. (The mock numbers MIDI clip uids per playlist, so a
  // MIDI clip on another track would share Keys 1's uid and MIDI table; LUNA's are unique.)
  const keys2Clip = engine.addMidiClip('abc', 'Keys', { startTick: 4 * BAR, stopTick: 5 * BAR, name: 'Keys 2' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await Promise.all([session.playlists.load(), session.musical.ready()]);
  const playlist = (name) => session.playlistFor(session.tracks.items.find((t) => t.name.value === name));
  const keys = playlist('Keys');
  const bass = playlist('Bass');
  await Promise.all([keys.clips.load(), bass.clips.load()]);
  const keysMidi = keys.clips.byId(keysClip);
  const keys2Midi = keys.clips.byId(keys2Clip);
  // Clip-relative ticks; written out of order on purpose.
  await keysMidi.addNotes([
    { pitch: 64, tick: B, lengthTicks: B, velocity: 80 },
    { pitch: 60, tick: 0, lengthTicks: B, velocity: 100 },
    { pitch: 67, tick: 0, lengthTicks: B, velocity: 90 },
    { pitch: 72, tick: BAR + 2 * B + B / 2, lengthTicks: B / 2, velocity: 127 },
  ]);
  await keys2Midi.addNotes([{ pitch: 36, tick: 0, lengthTicks: 2 * B, velocity: 70 }]);
  await Promise.all([keysMidi.midi.ready(), keys2Midi.midi.ready()]);
  await engine.settled();
  await luna.settled();
  return { engine, luna, session, keys, bass, keysMidi, keys2Midi };
}

/** What LUNA writes when the user clicks a clip: the piece's range and its playlist (fact 119). */
async function clickRegion(engine, luna, playlist, start, stop) {
  engine.setValue(CTX, 'selection_start', start);
  engine.setValue(CTX, 'selection_stop', stop);
  engine.setValue(CTX, 'selection_playlists', [playlist.id]);
  engine.setValue(CTX, 'selection_tracks', [playlist.trackUid.value]);
  await engine.settled();
  await luna.settled();
}

const DT = Luna.TICKS_PER_DISPLAY_TICK;
const cols = (rows) => rows.map((r) => [r.position, r.status, r.ch, r.num, r.val, r.length]);

async function selectedKeys() {
  const ctx = await connected();
  await clickRegion(ctx.engine, ctx.luna, ctx.keys, BAR, 3 * BAR);
  const region = await logic.selectedMidiRegion(ctx.session);
  return { ...ctx, region, rows: () => logic.rows(ctx.session, region) };
}

async function settle({ engine, luna }) {
  await engine.settled();
  await luna.settled();
}

describe('note names', () => {
  it('names notes with middle C as C3', () => {
    expect(logic.noteName(60)).toBe('C4');
    expect(logic.noteName(49)).toBe('C#3');
    expect(logic.noteName(0)).toBe('C-1');
    expect(logic.noteName(127)).toBe('G9');
  });

  it('reads a note name or number', () => {
    expect(logic.parseNote('C#3')).toBe(49);
    expect(logic.parseNote('c#3')).toBe(49);
    expect(logic.parseNote('Db3')).toBe(49);
    expect(logic.parseNote('49')).toBe(49);
    expect(logic.parseNote(' C4 ')).toBe(60);
    expect(logic.parseNote('C-1')).toBe(0);
    expect(logic.parseNote('G9')).toBe(127);
    expect(() => logic.parseNote('G#9')).toThrow(logic.EditError);
    expect(() => logic.parseNote('128')).toThrow(logic.EditError);
    expect(() => logic.parseNote('H3')).toThrow(logic.EditError);
  });

  it('reads velocity and channel', () => {
    expect(logic.parseVelocity('127')).toBe(127);
    expect(() => logic.parseVelocity('0')).toThrow(logic.EditError);
    expect(() => logic.parseVelocity('128')).toThrow(logic.EditError);
    expect(logic.parseChannel('1')).toBe(0);
    expect(logic.parseChannel('16')).toBe(15);
    expect(() => logic.parseChannel('17')).toThrow(logic.EditError);
  });
});

describe('positions and lengths, Logic style', () => {
  it('formats positions as bar beat 1/16 tick: 1/16 from 1, ticks from 0', async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    expect(logic.formatPosition(tl, 0)).toBe('1 1 1 0');
    expect(logic.formatPosition(tl, BAR + B)).toBe('2 2 1 0');
    expect(logic.formatPosition(tl, BAR + B / 4 + 228 * DT)).toBe('2 1 2 228'); // the example
    expect(logic.formatPosition(tl, BAR + B - DT)).toBe('2 1 4 239');
  });

  it('formats positions as bar beat tick, ticks 0-959 in the beat', async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    expect(logic.formatPosition(tl, 0, 'ticks')).toBe('1 1 0');
    expect(logic.formatPosition(tl, BAR + 468 * DT, 'ticks')).toBe('2 1 468'); // the example
    expect(logic.formatPosition(tl, BAR + B - DT, 'ticks')).toBe('2 1 959');
    expect(logic.formatLength(tl, 0, BAR + B + 300 * DT, 'ticks')).toBe('1 1 300');
    expect(logic.parseLength(tl, 0, '1 1 300', 'ticks')).toBe(BAR + B + 300 * DT);
    expect(logic.parsePosition(tl, '2 1 468', 'ticks')).toBe(BAR + 468 * DT);
    expect(logic.parsePosition(tl, '2 3', 'ticks')).toBe(BAR + 2 * B);
    expect(() => logic.parsePosition(tl, '2 1 2 228', 'ticks')).toThrow(/up to 3 numbers \(bar beat tick\)/);
    for (const tick of [0, BAR + 3 * B + 17 * DT, 7 * BAR + 959 * DT]) {
      expect(logic.parsePosition(tl, logic.formatPosition(tl, tick, 'ticks'), 'ticks')).toBe(tick);
    }
  });

  it('reads positions back, filling missing fields (1/16 with 1, ticks with 0)', async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    expect(logic.parsePosition(tl, '2 1 2 228')).toBe(BAR + B / 4 + 228 * DT);
    expect(logic.parsePosition(tl, '2 2 1 0')).toBe(BAR + B);
    expect(logic.parsePosition(tl, '3')).toBe(2 * BAR);
    expect(logic.parsePosition(tl, '3.3.2')).toBe(2 * BAR + 2 * B + B / 4);
    for (const tick of [0, BAR + 3 * B + 17 * DT, 7 * BAR + 239 * DT]) {
      expect(logic.parsePosition(tl, logic.formatPosition(tl, tick))).toBe(tick);
    }
    expect(() => logic.parsePosition(tl, '0 1 1 0')).toThrow(logic.EditError);
    expect(() => logic.parsePosition(tl, '2 x')).toThrow(logic.EditError);
  });

  it('formats and reads lengths, from 0', async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    expect(logic.formatLength(tl, 0, B)).toBe('0 1 0 0');
    expect(logic.formatLength(tl, 0, B / 2)).toBe('0 0 2 0');
    expect(logic.formatLength(tl, 0, BAR + B + B / 4 + 10 * DT)).toBe('1 1 1 10');
    expect(logic.parseLength(tl, 0, '1 1 1 10')).toBe(BAR + B + B / 4 + 10 * DT);
    expect(logic.parseLength(tl, 0, '0 2')).toBe(2 * B);
    expect(() => logic.parseLength(tl, 0, '0 0 0 0')).toThrow(logic.EditError);
  });

  it("offers LUNA's grids, with Dotted and Triplet", async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    expect(logic.GRIDS.map((g) => g.label)).toEqual(['Bar', 'Beat', '1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
    expect(logic.MODIFIERS.map((m) => m.value)).toEqual(['normal', 'dotted', 'triplet']);
    const step = (value, modifier = 'normal') => logic.gridTicks(tl, 0, { value, modifier });
    expect(step('bar')).toBe(BAR);
    expect(step('beat')).toBe(B);
    expect(step('1_2')).toBe(BAR / 2);
    expect(step('1_64')).toBe(BAR / 64);
    expect(step('1_8', 'dotted')).toBe((3 * B) / 4);
    expect(step('1_16', 'triplet')).toBe(B / 6);
    expect(step('beat', 'triplet')).toBe((2 * B) / 3);
    expect(logic.gridTicks(tl, 0, 32)).toBe(B / 8); // a plain denominator still works
    expect(logic.gridLabel({ value: '1_8', modifier: 'dotted' })).toBe('1/8 Dotted');
    expect(logic.toGrid({ value: 'nope', modifier: 'odd' })).toEqual({ value: '1_16', modifier: 'normal' });
  });

  it("reads LUNA's GRID and SNAP; Adaptive uses 1/64", () => {
    expect(logic.lunaGrid({ grid: '1_8', modifier: 'triplet', adaptive: false, enable: true }))
      .toEqual({ grid: { value: '1_8', modifier: 'triplet' }, snap: true, adaptive: false });
    expect(logic.lunaGrid({ grid: 'bar', modifier: 'dotted', adaptive: true, enable: false }))
      .toEqual({ grid: { value: '1_64', modifier: 'normal' }, snap: false, adaptive: true });
    // LUNA 3.1.3: `ruler` follows the zoom (no lines of its own), `swing` spaces lines as triplet.
    expect(logic.lunaGrid({ grid: 'ruler', modifier: 'normal', adaptive: false, enable: true }))
      .toEqual({ grid: { value: '1_64', modifier: 'normal' }, snap: true, adaptive: true });
    expect(logic.lunaGrid({ grid: '1_8', modifier: 'swing', adaptive: false, enable: true }).grid)
      .toEqual({ value: '1_8', modifier: 'triplet' });
  });

  it('follows the time signature', async () => {
    const { engine, luna, session } = await connected();
    await session.musical.setTimeSignature(3, 4);
    await settle({ engine, luna });
    const tl = session.musical.timeline;
    expect(logic.formatPosition(tl, 3 * B)).toBe('2 1 1 0');
    expect(logic.formatLength(tl, 0, 4 * B)).toBe('1 1 0 0');
  });
});

describe('selected MIDI region', () => {
  it('is null when nothing is selected', async () => {
    const { session } = await connected();
    expect(await logic.selectedMidiRegion(session)).toBeNull();
  });

  it('lists the notes in Event List columns, in time order', async () => {
    const { region, rows, keysMidi } = await selectedKeys();
    expect(region.clip.id).toBe(keysMidi.id);
    expect(cols(rows())).toEqual([
      ['2 1 1 0', 'Note', '1', 'C4', '100', '0 1 0 0'],
      ['2 1 1 0', 'Note', '1', 'G4', '90', '0 1 0 0'],
      ['2 2 1 0', 'Note', '1', 'E4', '80', '0 1 0 0'],
      ['3 3 3 0', 'Note', '1', 'C5', '127', '0 0 2 0'],
    ]);
  });

  it('follows the selection to another region', async () => {
    const { engine, luna, session, keys, keys2Midi } = await selectedKeys();
    await clickRegion(engine, luna, keys, 4 * BAR, 5 * BAR);
    const region = await logic.selectedMidiRegion(session);
    expect(region.clip.id).toBe(keys2Midi.id);
    expect(cols(logic.rows(session, region))).toEqual([['5 1 1 0', 'Note', '1', 'C2', '70', '0 2 0 0']]);
  });

  it('finds the region from the selected track when no playlist is named', async () => {
    const { engine, luna, session, keys, keys2Midi } = await connected();
    engine.setValue(CTX, 'selection_start', 4 * BAR);
    engine.setValue(CTX, 'selection_stop', 5 * BAR);
    engine.setValue(CTX, 'selection_tracks', [keys.trackUid.value]);
    await settle({ engine, luna });
    expect((await logic.selectedMidiRegion(session)).clip.id).toBe(keys2Midi.id);
  });

  it('ignores a selection on a track with no MIDI there', async () => {
    const { engine, luna, session, bass } = await connected();
    await clickRegion(engine, luna, bass, BAR, 3 * BAR);
    expect(await logic.selectedMidiRegion(session)).toBeNull();
  });
});

describe('editing', () => {
  const rowOf = (rows, num) => rows.find((r) => r.num === num);

  /** One undo step: exactly one batch transaction, committed. */
  const oneBatch = (engine, from) => expect(engine.transactions.slice(from)).toEqual(['begin', 'commit']);

  it('changes a velocity with LUNA\'s own Change Velocities, keeping the note', async () => {
    const ctx = await selectedKeys();
    const c3 = rowOf(ctx.rows(), 'C4');
    const tx = ctx.engine.transactions.length;
    const req = ctx.engine.requests.length;
    const id = await logic.editNote(ctx.session, ctx.region, c3.rowid, logic.parseCell(ctx.session, c3, 'val', '42'));
    await settle(ctx);
    expect(id).toBe(c3.rowid);
    expect(rowOf(ctx.rows(), 'C4').val).toBe('42');
    expect(ctx.engine.transactions.slice(tx)).toEqual([]);
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post');
    expect(posts.map((r) => r.path.split('/').pop())).toEqual(['change_velocity']);
  });

  it('moves a note as one undo step', async () => {
    const ctx = await selectedKeys();
    const e3 = rowOf(ctx.rows(), 'E4');
    const tx = ctx.engine.transactions.length;
    const change = logic.parseCell(ctx.session, e3, 'position', '2 3 2 0');
    const id = await logic.editNote(ctx.session, ctx.region, e3.rowid, change);
    await settle(ctx);
    oneBatch(ctx.engine, tx);
    const moved = ctx.rows().find((r) => r.rowid === id);
    expect([moved.position, moved.num, moved.val, moved.length]).toEqual(['2 3 2 0', 'E4', '80', '0 1 0 0']);
    expect(ctx.rows()).toHaveLength(4);
  });

  it('changes the note by name or number', async () => {
    const ctx = await selectedKeys();
    const c3 = rowOf(ctx.rows(), 'C4');
    let id = await logic.editNote(ctx.session, ctx.region, c3.rowid, logic.parseCell(ctx.session, c3, 'num', 'C#3'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ num: 'C#3', pitch: 49, val: '100', position: '2 1 1 0' });
    const row = ctx.rows().find((r) => r.rowid === id);
    id = await logic.editNote(ctx.session, ctx.region, id, logic.parseCell(ctx.session, row, 'num', '61'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id).num).toBe('C#4');
  });

  it('changes length and channel', async () => {
    const ctx = await selectedKeys();
    const g3 = rowOf(ctx.rows(), 'G4');
    let id = await logic.editNote(ctx.session, ctx.region, g3.rowid, logic.parseCell(ctx.session, g3, 'length', '0 2 1 0'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id).length).toBe('0 2 1 0');
    const row = ctx.rows().find((r) => r.rowid === id);
    id = await logic.editNote(ctx.session, ctx.region, id, logic.parseCell(ctx.session, row, 'ch', '10'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ ch: '10', channel: 9, length: '0 2 1 0', num: 'G4' });
  });

  it('keeps a muted note muted', async () => {
    const ctx = await selectedKeys();
    const c3 = rowOf(ctx.rows(), 'C4');
    await ctx.region.clip.midi.setMuted([c3.rowid], true);
    await settle(ctx);
    const id = await logic.editNote(ctx.session, ctx.region, c3.rowid, { pitch: 62 });
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ num: 'D4', muted: true });
  });

  it('puts the user\'s selection back after an edit', async () => {
    const ctx = await selectedKeys();
    const before = JSON.stringify(ctx.session.context.snapshot());
    const e3 = rowOf(ctx.rows(), 'E4');
    await logic.editNote(ctx.session, ctx.region, e3.rowid, { pitch: 65 });
    await settle(ctx);
    expect(JSON.stringify(ctx.session.context.snapshot())).toBe(before);
    expect((await logic.selectedMidiRegion(ctx.session)).clip.id).toBe(ctx.region.clip.id);
  });

  it('refuses a move outside the region, sending nothing', async () => {
    const ctx = await selectedKeys();
    const c3 = rowOf(ctx.rows(), 'C4');
    const req = ctx.engine.requests.length;
    for (const text of ['1 4 4 239', '3 4 4 239', '4']) {
      const change = logic.parseCell(ctx.session, c3, 'position', text);
      if (change.tick >= BAR && change.tick < 3 * BAR) continue;
      await expect(logic.editNote(ctx.session, ctx.region, c3.rowid, change)).rejects.toThrow(logic.EditError);
    }
    await expect(logic.editNote(ctx.session, ctx.region, c3.rowid, { tick: 3 * BAR })).rejects.toThrow(/inside the region/);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
    expect(cols(ctx.rows())[0]).toEqual(['2 1 1 0', 'Note', '1', 'C4', '100', '0 1 0 0']);
  });

  it('does nothing when the value is unchanged', async () => {
    const ctx = await selectedKeys();
    const c3 = rowOf(ctx.rows(), 'C4');
    const req = ctx.engine.requests.length;
    expect(await logic.editNote(ctx.session, ctx.region, c3.rowid, logic.parseCell(ctx.session, c3, 'position', c3.position))).toBe(c3.rowid);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
  });

  it('names standard controllers, keeps the number of the others, and shows it on hover', () => {
    expect(logic.ccName(1)).toBe('Modulation');
    expect(logic.ccName(7)).toBe('Volume');
    expect(logic.ccName(10)).toBe('Pan');
    expect(logic.ccName(11)).toBe('Expression');
    expect(logic.ccName(64)).toBe('Sustain');
    expect(logic.ccName(20)).toBe('CC 20');
    // Logic's Event List: Num is the number, Length/Info the name.
    expect(logic.describeEvent({ status: 0xb3, data1: 7, data2: 90 })).toMatchObject({ num: '7', info: 'Volume' });
    expect(logic.describeEvent({ status: 0xb0, data1: 20, data2: 5 })).toMatchObject({ num: '20', info: 'CC 20' });
  });

  it('steps values with the arrow keys', async () => {
    const { session, rows } = await selectedKeys();
    const c3 = rows().find((r) => r.num === 'C4');
    expect(logic.stepCell(session, c3, 'num', 1)).toEqual({ pitch: 61 });
    expect(logic.stepCell(session, c3, 'num', -1, 'large')).toEqual({ pitch: 48 });
    expect(logic.stepCell(session, c3, 'val', 1)).toEqual({ velocity: 101 });
    expect(logic.stepCell(session, c3, 'val', -1, 'large')).toEqual({ velocity: 90 });
    expect(logic.stepCell(session, c3, 'ch', -1)).toBeNull(); // already channel 1
    expect(logic.stepCell(session, c3, 'ch', 1)).toEqual({ channel: 1 });
    expect(logic.stepCell(session, c3, 'position', 1)).toEqual({ tick: c3.tick + B / 4 });
    expect(logic.stepCell(session, c3, 'position', 1, 'large')).toEqual({ tick: c3.tick + B });
    expect(logic.stepCell(session, c3, 'position', 1, 'fine')).toEqual({ tick: c3.tick + DT });
    expect(logic.stepCell(session, c3, 'length', -1)).toEqual({ lengthTicks: B - B / 4 });
    const c4 = rows().find((r) => r.num === 'C5');
    expect(logic.stepCell(session, c4, 'val', 1)).toBeNull(); // already 127
  });

  it('steps Position and Length by a tick with Snap off (free mode)', async () => {
    const { session, rows } = await selectedKeys();
    const c3 = rows().find((r) => r.num === 'C4');
    const free = (column, dir, size) => logic.stepCell(session, c3, column, dir, size, 16, false);
    expect(free('position', 1)).toEqual({ tick: c3.tick + DT });
    expect(free('position', 3)).toEqual({ tick: c3.tick + 3 * DT });
    expect(free('length', -1)).toEqual({ lengthTicks: B - DT });
    expect(free('position', 1, 'large')).toEqual({ tick: c3.tick + B }); // Shift: still a beat
    expect(free('num', 1)).toEqual({ pitch: 61 }); // other columns as before
    expect(logic.dragUnit(session, c3, 'position', 'small', 16, false)).toBe(DT);
    expect(logic.dragUnit(session, c3, 'position', 'small', 16, true)).toBe(B / 4);
    expect(logic.planStep(session, [c3], 'length', 2, 'small', 16, false).edits[0].change).toEqual({ lengthTicks: B + 2 * DT });
  });

  it('shows a note edited in LUNA', async () => {
    const ctx = await selectedKeys();
    const first = ctx.region.clip.midi.notes.items.find((n) => n.pitch === 60);
    await ctx.region.clip.midi.setVelocities([{ note: first, velocity: 42 }]);
    await settle(ctx);
    expect(rowOf(ctx.rows(), 'C4').val).toBe('42');
  });
});

describe('other MIDI events', () => {
  async function withEvents() {
    const ctx = await selectedKeys();
    // Clip-relative ticks, out of order on purpose.
    await ctx.keysMidi.addMidi([
      { tick: B, status: 0xe0, data1: 0, data2: 96 }, // pitch bend, ch 1
      { tick: 0, status: 0xb0, data1: 64, data2: 127 }, // sustain on
      { tick: B / 2, status: 0xb1, data1: 1, data2: 40 }, // modulation, ch 2
      { tick: 2 * B, status: 0xd0, data1: 55 }, // aftertouch
      { tick: 2 * B, status: 0xa0, data1: 61, data2: 33 }, // poly AT on C#4
      { tick: 0, status: 0xc0, data1: 5 }, // program 5
      { tick: 3 * B, status: 0xb0, data1: 11, data2: 90 }, // expression
    ]);
    await ctx.keysMidi.midi.ready();
    await settle(ctx);
    return ctx;
  }

  it('lists events between the notes, sorted by position, Logic style', async () => {
    const { rows } = await withEvents();
    expect(cols(rows())).toEqual([
      ['2 1 1 0', 'Program', '1', '', '5', ''],
      ['2 1 1 0', 'Control', '1', '64', '127', 'Sustain'],
      ['2 1 1 0', 'Note', '1', 'C4', '100', '0 1 0 0'],
      ['2 1 1 0', 'Note', '1', 'G4', '90', '0 1 0 0'],
      ['2 1 3 0', 'Control', '2', '1', '40', 'Modulation'],
      ['2 2 1 0', 'Pitch Bend', '1', '', '4096', ''], // MSB 96, LSB 0: (96 << 7) - 8192
      ['2 2 1 0', 'Note', '1', 'E4', '80', '0 1 0 0'],
      ['2 3 1 0', 'Aftertouch', '1', '', '55', ''],
      ['2 3 1 0', 'Poly AT', '1', 'C#4', '33', ''],
      ['2 4 1 0', 'Control', '1', '11', '90', 'Expression'],
      ['3 3 3 0', 'Note', '1', 'C5', '127', '0 0 2 0'],
    ]);
  });

  it('moves an event as one Move MIDI Events step, keeping its row', async () => {
    const ctx = await withEvents();
    const mod = ctx.rows().find((r) => r.status === 'Control' && r.num === '1');
    const tx = ctx.engine.transactions.length;
    const req = ctx.engine.requests.length;
    const id = await logic.editRow(ctx.session, ctx.region, mod, logic.parseCell(ctx.session, mod, 'position', '2 4 2 0'));
    await settle(ctx);
    expect(id).toBe(mod.rowid);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ position: '2 4 2 0', status: 'Control', num: '1', val: '40', ch: '2' });
    expect(ctx.engine.transactions.slice(tx)).toEqual([]);
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post');
    expect(posts.map((r) => r.path.split('/').pop())).toEqual(['move_midi_events']);
  });

  it('steps an event with the arrows: Position, and Val where LUNA can write it', async () => {
    const ctx = await withEvents();
    const bend = ctx.rows().find((r) => r.status === 'Pitch Bend');
    expect(logic.stepCell(ctx.session, bend, 'position', -1)).toEqual({ tick: bend.tick - B / 4 });
    expect(logic.stepCell(ctx.session, bend, 'val', 1)).toEqual({ value: 4160 }); // 64 a press
    expect(logic.stepCell(ctx.session, bend, 'val', -1, 'large')).toEqual({ value: 3072 }); // Shift: 1024
    expect(logic.stepCell(ctx.session, bend, 'val', 1, 'fine')).toEqual({ value: 4097 }); // Option: 1
    expect(logic.stepCell(ctx.session, { ...bend, value: 8190 }, 'val', 1)).toEqual({ value: 8191 }); // clamps
    expect(logic.stepCell(ctx.session, bend, 'num', 1)).toBeNull();
    const at = ctx.rows().find((r) => r.status === 'Aftertouch');
    expect(logic.stepCell(ctx.session, at, 'val', 1)).toEqual({ value: 56 }); // its value is data1 (55)
    const id = await logic.editRow(ctx.session, ctx.region, bend, logic.stepCell(ctx.session, bend, 'position', -1));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id).position).toBe('2 1 4 0');
  });

  it('changes a Control or Poly AT value with change_velocity, keeping the row', async () => {
    const ctx = await withEvents();
    const sustain = ctx.rows().find((r) => r.status === 'Control' && r.num === '64');
    const req = ctx.engine.requests.length;
    const id = await logic.editRow(ctx.session, ctx.region, sustain, logic.parseCell(ctx.session, sustain, 'val', '0'));
    await settle(ctx);
    expect(id).toBe(sustain.rowid);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ status: 'Control', num: '64', val: '0' });
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post');
    expect(posts.map((r) => [r.path.split('/').pop(), r.data.notes])).toEqual([['change_velocity', [{ rowid: sustain.rowid, velocity: 0 }]]]);
    const poly = ctx.rows().find((r) => r.status === 'Poly AT');
    await logic.editRow(ctx.session, ctx.region, poly, logic.parseCell(ctx.session, poly, 'val', '127'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === poly.rowid).val).toBe('127');
  });

  it('shows a Pitch Bend as one value, -8192..8191 with 0 the centre, and no Num', () => {
    expect(logic.describeEvent({ status: 0xe0, data1: 0, data2: 64 })).toMatchObject({ num: '', val: '0', valTitle: 'LSB 0 · MSB 64' });
    expect(logic.describeEvent({ status: 0xe0, data1: 0, data2: 0 })).toMatchObject({ val: '-8192' });
    expect(logic.describeEvent({ status: 0xe0, data1: 127, data2: 127 })).toMatchObject({ val: '8191' });
    expect(logic.pitchBendBytes(0)).toEqual({ data1: 0, data2: 64 });
    expect(logic.pitchBendBytes(-8192)).toEqual({ data1: 0, data2: 0 });
    expect(logic.pitchBendBytes(8191)).toEqual({ data1: 127, data2: 127 });
    expect(logic.pitchBendBytes(-1)).toEqual({ data1: 127, data2: 63 });
    expect(logic.parseEventValue('-8192', 'pitchbend')).toBe(-8192);
    expect(logic.parseEventValue('+100', 'pitchbend')).toBe(100);
    expect(() => logic.parseEventValue('8192', 'pitchbend')).toThrow(logic.EditError);
    expect(() => logic.parseEventValue('-1', 'control')).toThrow(logic.EditError);
  });

  it('writes a Pitch Bend value, both bytes, with one set_pitch_bends', async () => {
    const ctx = await withEvents();
    installControllerCommand(ctx.engine, { sessionUid: 'abc', clipPath: ctx.keysMidi.path, clipStart: BAR });
    const bend = ctx.rows().find((r) => r.status === 'Pitch Bend');
    const req = ctx.engine.requests.length;
    const tx = ctx.engine.transactions.length;
    const id = await logic.editRow(ctx.session, ctx.region, bend, logic.parseCell(ctx.session, bend, 'val', '-1234'));
    await settle(ctx);
    const now = ctx.rows().find((r) => r.rowid === id);
    expect(now).toMatchObject({ status: 'Pitch Bend', val: '-1234', position: bend.position });
    expect(logic.pitchBendValue(now.data1, now.data2)).toBe(-1234);
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post');
    expect(posts.map((r) => r.path.split('/').pop())).toEqual(['set_pitch_bends']);
    expect(posts[0].data).toMatchObject({ start: bend.tick, stop: bend.tick, values: [{ tick: bend.tick, value: logic.packControllerValue(0xe0, ...Object.values(logic.pitchBendBytes(-1234))) }] });
    expect(ctx.engine.transactions.slice(tx)).toEqual([]); // one command: one undo entry
    // A drag on it is written once on release (change_velocity cannot change both bytes).
    expect(logic.dragMode([now], 'val').live).toBeNull();
    expect(logic.dragUnit(ctx.session, now, 'val')).toBe(64);
  });

  it('refuses what LUNA cannot change on an event, sending nothing', async () => {
    const ctx = await withEvents();
    const sustain = ctx.rows().find((r) => r.status === 'Control' && r.num === '64');
    const at = ctx.rows().find((r) => r.status === 'Aftertouch');
    const prog = ctx.rows().find((r) => r.status === 'Program');
    const req = ctx.engine.requests.length;
    for (const column of ['num', 'ch', 'length', 'status']) {
      expect(() => logic.parseCell(ctx.session, sustain, column, '1')).toThrow(logic.EditError);
    }
    expect(() => logic.parseCell(ctx.session, sustain, 'val', '128')).toThrow(logic.EditError);
    for (const column of ['num', 'ch', 'length']) {
      expect(() => logic.parseCell(ctx.session, at, column, '1')).toThrow(logic.EditError);
      expect(() => logic.parseCell(ctx.session, prog, column, '1')).toThrow(logic.EditError);
    }
    await expect(logic.editRow(ctx.session, ctx.region, at, { channel: 3 })).rejects.toThrow(/Ch cannot be changed/);
    await expect(logic.editRow(ctx.session, ctx.region, sustain, { tick: 3 * BAR })).rejects.toThrow(/inside the region/);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
  });

  it('still edits notes fully among events', async () => {
    const ctx = await withEvents();
    const e4 = ctx.rows().find((r) => r.num === 'E4');
    const id = await logic.editRow(ctx.session, ctx.region, e4, logic.parseCell(ctx.session, e4, 'num', 'F4'));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ num: 'F4', pitch: 65, position: '2 2 1 0' });
    expect(ctx.rows().filter((r) => r.kind === 'event')).toHaveLength(7);
  });
});

describe('several rows at once', () => {
  async function withEvents() {
    const ctx = await selectedKeys();
    await ctx.keysMidi.addMidi([
      { tick: 0, status: 0xb0, data1: 64, data2: 127 }, // sustain
      { tick: B / 2, status: 0xd0, data1: 55 }, // aftertouch
      { tick: 3 * B, status: 0xb0, data1: 1, data2: 20 }, // modulation
    ]);
    await settle(ctx);
    return ctx;
  }
  const posts = (engine, from) => engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());

  it('counts notes and events', async () => {
    const { rows } = await withEvents();
    expect(logic.countText(rows())).toBe('4 notes · 3 events');
    expect(logic.countText([])).toBe('0 notes · 0 events');
    expect(logic.countText(rows().filter((r) => r.kind === 'note').slice(0, 1))).toBe('1 note · 0 events');
  });

  it('knows which types are present and filters them', async () => {
    const { rows } = await withEvents();
    expect([...logic.presentTypes(rows())].sort()).toEqual(['aftertouch', 'control', 'note']);
    expect(logic.visibleRows(rows(), new Set(['note', 'aftertouch'])).map((r) => r.status)).toEqual(['Control', 'Control']);
    expect(logic.FILTERS.map((f) => f.label)).toEqual(['Notes', 'Control', 'Aftertouch', 'Poly AT', 'Pitch Bend', 'Program', 'SysEx']);
  });

  it('types one Val into notes and Controls as one change_velocity post', async () => {
    const ctx = await withEvents();
    const targets = ctx.rows().filter((r) => r.num === 'C4' || r.num === 'G4' || r.status === 'Control');
    const req = ctx.engine.requests.length;
    const tx = ctx.engine.transactions.length;
    const plan = logic.planSet(ctx.session, targets, 'val', '64');
    expect(plan.skipped).toBe(0);
    await logic.applyEdits(ctx.session, ctx.region, plan.edits);
    await settle(ctx);
    expect(posts(ctx.engine, req)).toEqual(['change_velocity']);
    expect(ctx.engine.transactions.slice(tx)).toEqual([]);
    expect(ctx.rows().filter((r) => targets.some((t) => t.rowid === r.rowid)).map((r) => r.val)).toEqual(['64', '64', '64', '64']);
  });

  it('skips the rows that cannot take a value and says how many', async () => {
    const ctx = await withEvents();
    const targets = ctx.rows().filter((r) => r.status === 'Aftertouch' || r.num === 'E4');
    const plan = logic.planSet(ctx.session, targets, 'num', 'F4');
    expect(plan.skipped).toBe(1);
    expect(plan.edits.map((e) => e.row.num)).toEqual(['E4']);
    expect(() => logic.planSet(ctx.session, targets.filter((r) => r.status === 'Aftertouch'), 'num', '10')).toThrow(/Num cannot be changed/);
  });

  it('moves notes and events to one typed position as one undo step', async () => {
    const ctx = await withEvents();
    const targets = ctx.rows().filter((r) => r.num === 'E4' || r.num === 'C5' || (r.status === 'Control' && r.num === '1'));
    const tx = ctx.engine.transactions.length;
    const req = ctx.engine.requests.length;
    const ids = await logic.applyEdits(ctx.session, ctx.region, logic.planSet(ctx.session, targets, 'position', '2 3 3').edits);
    await settle(ctx);
    expect(ctx.engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(posts(ctx.engine, req).filter((p) => !/transaction/.test(p))).toEqual(['clear', 'add_midi', 'move_midi_events']);
    const moved = targets.map((t) => ctx.rows().find((r) => r.rowid === ids.get(t.rowid)));
    expect(moved.map((r) => [r.position, r.status, r.num])).toEqual([
      ['2 3 3 0', 'Note', 'E4'],
      ['2 3 3 0', 'Control', '1'],
      ['2 3 3 0', 'Note', 'C5'],
    ]);
  });

  it('steps every selected row by the same amount, as one undo step', async () => {
    const ctx = await withEvents();
    const notes = ctx.rows().filter((r) => r.kind === 'note');
    const tx = ctx.engine.transactions.length;
    const plan = logic.planStep(ctx.session, notes, 'num', 1);
    const ids = await logic.applyEdits(ctx.session, ctx.region, plan.edits);
    await settle(ctx);
    expect(ctx.engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(notes.map((n) => ctx.rows().find((r) => r.rowid === ids.get(n.rowid)).num)).toEqual(['C#4', 'G#4', 'F4', 'C#5']);

    // Positions: each moves from its own place; two Controls by a beat in one move post.
    const controls = ctx.rows().filter((r) => r.status === 'Control');
    const req = ctx.engine.requests.length;
    await logic.applyEdits(ctx.session, ctx.region, logic.planStep(ctx.session, controls, 'position', 1, 'large').edits);
    await settle(ctx);
    expect(posts(ctx.engine, req)).toEqual(['move_midi_events']);
    expect(ctx.rows().filter((r) => r.status === 'Control').map((r) => r.position)).toEqual(['2 2 1 0', '3 1 1 0']);
  });

  it('refuses the whole edit when one row would leave the region, sending nothing', async () => {
    const ctx = await withEvents();
    const notes = ctx.rows().filter((r) => r.kind === 'note');
    const req = ctx.engine.requests.length;
    const plan = logic.planStep(ctx.session, notes, 'position', 4, 'large'); // a bar later: C5 leaves
    await expect(logic.applyEdits(ctx.session, ctx.region, plan.edits)).rejects.toThrow(/inside the region/);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
  });
});

describe("LUNA's note selection", () => {
  it('writes the selected notes to selection_notes and reads them back', async () => {
    const ctx = await selectedKeys();
    const [c4, g4] = ctx.rows().filter((r) => r.num === 'C4' || r.num === 'G4');
    await logic.selectInLuna(ctx.session, ctx.region, [c4.rowid, g4.rowid]);
    await settle(ctx);
    const stored = ctx.engine.value(CTX, 'selection_notes');
    expect(stored[0].playlist_uid).toBe(ctx.keys.id);
    expect(stored[0].notes.map((n) => [n[0], n[1], n[3]])).toEqual([[60, BAR, c4.rowid], [67, BAR, g4.rowid]]);
    expect([...logic.lunaSelectedNotes(ctx.session, ctx.region)].sort()).toEqual([c4.rowid, g4.rowid].sort());
    // The narrower range still finds the region.
    expect((await logic.selectedMidiRegion(ctx.session)).clip.id).toBe(ctx.keysMidi.id);
  });

  it('selects the region again when no note is selected', async () => {
    const ctx = await selectedKeys();
    const [c4] = ctx.rows();
    await logic.selectInLuna(ctx.session, ctx.region, [c4.rowid]);
    await logic.selectInLuna(ctx.session, ctx.region, []);
    await settle(ctx);
    expect(ctx.engine.value(CTX, 'selection_notes')).toEqual([]);
    expect([ctx.engine.value(CTX, 'selection_start'), ctx.engine.value(CTX, 'selection_stop')]).toEqual([BAR, 3 * BAR]);
    expect(logic.lunaSelectedNotes(ctx.session, ctx.region).size).toBe(0);
  });

  it('ignores notes LUNA selected in another region', async () => {
    const ctx = await selectedKeys();
    ctx.engine.setValue(CTX, 'selection_notes', [{ playlist_uid: ctx.keys.id, notes: [[36, 4 * BAR, 4 * BAR + B, 999]] }]);
    await settle(ctx);
    expect(logic.lunaSelectedNotes(ctx.session, ctx.region).size).toBe(0);
  });
});

describe('mouse drag', () => {
  async function withEvents() {
    const ctx = await selectedKeys();
    await ctx.keysMidi.addMidi([
      { tick: B / 2, status: 0xd0, data1: 55 }, // aftertouch
      { tick: 3 * B, status: 0xb0, data1: 1, data2: 20 }, // modulation
    ]);
    await settle(ctx);
    return ctx;
  }

  it('says how each column follows LUNA', async () => {
    const { rows } = await withEvents();
    const notes = rows().filter((r) => r.kind === 'note');
    const cc = rows().filter((r) => r.status === 'Control');
    const mixed = [...notes, ...cc];
    expect(logic.dragMode(notes, 'val').live).toBe('velocity');
    expect(logic.dragMode(mixed, 'val').live).toBe('velocity');
    expect(logic.dragMode(notes, 'position').live).toBe('move');
    expect(logic.dragMode(notes, 'num').live).toBe('transpose');
    expect(logic.dragMode(notes, 'length').live).toBe('trim');
    expect(logic.dragMode(notes, 'ch').live).toBeNull();
    expect(logic.dragMode(mixed, 'position').live).toBeNull(); // notes and events: preview
    expect(logic.dragMode(mixed, 'num')).toMatchObject({ live: 'transpose', skipped: 1 });
    expect(logic.dragMode(rows().filter((r) => r.status === 'Aftertouch'), 'val')).toMatchObject({ live: null }); // preview, one write
    expect(logic.dragMode(rows().filter((r) => r.status === 'Aftertouch'), 'num')).toBeNull();
  });

  it('steps by a division, a beat with Shift, a tick with Option', async () => {
    const { session, rows } = await withEvents();
    const c4 = rows().find((r) => r.num === 'C4');
    expect(logic.dragUnit(session, c4, 'position')).toBe(B / 4);
    expect(logic.dragUnit(session, c4, 'position', 'large')).toBe(B);
    expect(logic.dragUnit(session, c4, 'length', 'fine')).toBe(DT);
    expect(logic.dragUnit(session, c4, 'num', 'large')).toBe(12);
    expect(logic.dragUnit(session, c4, 'val', 'large')).toBe(10);
    expect(logic.dragUnit(session, c4, 'ch', 'large')).toBe(1);
  });

  it('steps by the grid: a bar, a beat, a dotted or triplet value', async () => {
    const { session, rows } = await withEvents();
    const c4 = rows().find((r) => r.num === 'C4');
    expect(logic.dragUnit(session, c4, 'position', 'small', { value: 'bar', modifier: 'normal' })).toBe(BAR);
    expect(logic.dragUnit(session, c4, 'position', 'small', { value: 'beat', modifier: 'normal' })).toBe(B);
    expect(logic.stepCell(session, c4, 'position', 1, 'small', { value: '1_8', modifier: 'dotted' })).toEqual({ tick: c4.tick + (3 * B) / 4 });
    expect(logic.stepCell(session, c4, 'length', 1, 'small', { value: '1_8', modifier: 'triplet' })).toEqual({ lengthTicks: c4.lengthTicks + B / 3 });
    expect(logic.stepCell(session, c4, 'position', 1, 'small', { value: 'bar', modifier: 'normal' }, false)).toEqual({ tick: c4.tick + DT }); // Snap off
  });

  it('keeps the group together at the edges', async () => {
    const { region, rows } = await withEvents();
    const notes = rows().filter((r) => r.kind === 'note');
    expect(logic.clampDrag(region, notes, 'position', -B)).toBe(0); // C4 is at the region start
    expect(logic.clampDrag(region, notes, 'num', 100)).toBe(127 - 72); // C5 reaches G9 first
    expect(logic.clampDrag(region, notes, 'length', -10 * B)).toBe(DT - B / 2); // the shortest note keeps a tick
    // Val clamps per row instead.
    const changes = logic.dragChanges(notes, 'val', 30);
    expect(changes.map((c) => [c.row.num, c.change.velocity])).toEqual([['C4', 127], ['G4', 120], ['E4', 110]]); // C5 is at 127 already
  });

  it('previews a dragged value as the cell will show it', async () => {
    const { session, rows } = await withEvents();
    const c4 = rows().find((r) => r.num === 'C4');
    expect(logic.previewText(session, c4, 'position', { tick: c4.tick + B / 4 })).toBe('2 1 2 0');
    expect(logic.previewText(session, c4, 'num', { pitch: 61 })).toBe('C#4');
    expect(logic.previewText(session, c4, 'length', { lengthTicks: B + DT })).toBe('0 1 0 1');
  });

  it('drags velocities live: each step from the start, one continuous transaction', async () => {
    const ctx = await withEvents();
    const targets = ctx.rows().filter((r) => r.num === 'C4' || r.status === 'Control');
    const req = ctx.engine.requests.length;
    const drag = logic.liveDrag(ctx.session, ctx.region, targets, 'val', 'velocity');
    drag.set(-5);
    drag.set(-10);
    await drag.end();
    await settle(ctx);
    const begin = ctx.engine.requests.slice(req).filter((r) => r.path.endsWith('_transaction'));
    expect(begin.map((r) => [r.path.split('/').pop(), r.data.is_continuous])).toEqual([['begin_transaction', true], ['commit_transaction', undefined]]);
    const posted = ctx.engine.requests.slice(req).filter((r) => r.path.endsWith('/change_velocity')).map((r) => r.data.notes.map((n) => n.velocity));
    expect(posted.at(-1)).toEqual([90, 10]); // C4 100-10, modulation 20-10: from the start, not -15
    expect(ctx.rows().filter((r) => targets.some((t) => t.rowid === r.rowid)).map((r) => r.val)).toEqual(['90', '10']);
  });

  it('drags note positions live with move_notes and finds them under their new ids', async () => {
    const ctx = await withEvents();
    const mock = installNoteCommands(ctx.engine, { sessionUid: 'abc', clipPath: ctx.keysMidi.path, clipStart: BAR });
    const notes = ctx.rows().filter((r) => r.num === 'E4' || r.num === 'C5');
    const drag = logic.liveDrag(ctx.session, ctx.region, notes, 'position', 'move');
    drag.set(-B / 4);
    drag.set(-B / 2);
    const ids = await drag.end();
    await settle(ctx);
    expect(mock.calls.at(-1).data).toMatchObject({ offset: -B / 2, note_offset: 0 });
    const moved = notes.map((n) => ctx.rows().find((r) => r.rowid === ids.get(n.rowid)));
    expect(moved.map((r) => [r.num, r.position])).toEqual([['E4', '2 1 3 0'], ['C5', '3 3 1 0']]);
    expect(ctx.rows()).toHaveLength(6);
  });

  it('a drag that ends where it began changes nothing', async () => {
    const ctx = await withEvents();
    installNoteCommands(ctx.engine, { sessionUid: 'abc', clipPath: ctx.keysMidi.path, clipStart: BAR });
    const before = cols(ctx.rows());
    const notes = ctx.rows().filter((r) => r.num === 'E4');
    const drag = logic.liveDrag(ctx.session, ctx.region, notes, 'num', 'transpose');
    drag.set(2);
    await new Promise((r) => setTimeout(r, 20));
    drag.set(0);
    await drag.end();
    await settle(ctx);
    expect(cols(ctx.rows())).toEqual(before);
  });
});

describe('Aftertouch and Program values (set_controller_automation)', () => {
  async function withControllers() {
    const ctx = await selectedKeys();
    await ctx.keysMidi.addMidi([
      { tick: B / 2, status: 0xd0, data1: 55, data2: 55 }, // aftertouch, as LUNA stores it
      { tick: B / 2, status: 0xd1, data1: 20, data2: 20 }, // aftertouch ch 2, same tick
      { tick: 2 * B, status: 0xd0, data1: 70, data2: 70 },
      { tick: 0, status: 0xc0, data1: 5 }, // program 5
      { tick: 3 * B, status: 0xb0, data1: 1, data2: 20 }, // modulation
    ]);
    await settle(ctx);
    const mock = installControllerCommand(ctx.engine, { sessionUid: 'abc', clipPath: ctx.keysMidi.path, clipStart: BAR });
    return { ...ctx, mock };
  }
  const events = (ctx) => ctx.rows().filter((r) => r.kind === 'event').map((r) => [r.position, r.status, r.ch, r.val]);

  it('packs the message one byte up, as LUNA reads it', () => {
    expect(logic.packControllerValue(0xd0, 99, 99)).toBe(0x6363d000);
    expect(logic.packControllerValue(0xc0, 17, 0)).toBe(0x0011c000);
    expect(logic.packControllerValue(0xd1, 127, 127)).toBe(0x7f7fd100);
  });

  it('changes an Aftertouch value over a zero-length range, one post', async () => {
    const ctx = await withControllers();
    const at = ctx.rows().find((r) => r.status === 'Aftertouch' && r.position === '2 3 1 0');
    expect(at.val).toBe('70');
    const req = ctx.engine.requests.length;
    const id = await logic.editRow(ctx.session, ctx.region, at, logic.parseCell(ctx.session, at, 'val', '99'));
    await settle(ctx);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop())).toEqual(['set_controller_automation']);
    const sent = ctx.mock.calls.at(-1);
    expect([sent.start, sent.stop, sent.values[0].control_id]).toEqual([BAR + 2 * B, BAR + 2 * B, 0xd0]);
    expect(sent.values[0].values.map((v) => v.value)).toEqual([logic.packControllerValue(0xd0, 99, 99)]);
    expect(id).not.toBe(at.rowid); // rewritten under a new id, as LUNA's editor does
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ status: 'Aftertouch', val: '99', ch: '1', position: '2 3 1 0', data1: 99, data2: 99 });
  });

  it('refuses an Aftertouch that shares its tick with another, sending nothing', async () => {
    // Measured: with two Aftertouch at one tick, LUNA changes only one of them, not saying which.
    const ctx = await withControllers();
    const at = ctx.rows().find((r) => r.status === 'Aftertouch' && r.position === '2 1 3 0' && r.ch === '1');
    const req = ctx.engine.requests.length;
    await expect(logic.editRow(ctx.session, ctx.region, at, { value: 99 })).rejects.toThrow(/shares its position/);
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
    expect(events(ctx)).toEqual([
      ['2 1 1 0', 'Program', '1', '5'],
      ['2 1 3 0', 'Aftertouch', '1', '55'],
      ['2 1 3 0', 'Aftertouch', '2', '20'],
      ['2 3 1 0', 'Aftertouch', '1', '70'],
      ['2 4 1 0', 'Control', '1', '20'],
    ]);
  });

  it('changes a Program number', async () => {
    const ctx = await withControllers();
    const prog = ctx.rows().find((r) => r.status === 'Program');
    const id = await logic.editRow(ctx.session, ctx.region, prog, logic.parseCell(ctx.session, prog, 'val', '17'));
    await settle(ctx);
    expect(ctx.mock.calls.at(-1).values[0].control_id).toBe(0xc0);
    expect(ctx.rows().find((r) => r.rowid === id)).toMatchObject({ status: 'Program', val: '17', data2: 0 });
  });

  it('edits notes, a Control and Aftertouches together as one undo step', async () => {
    const ctx = await withControllers();
    const targets = ctx.rows().filter((r) => r.num === 'C4' || r.status === 'Control' || (r.status === 'Aftertouch' && r.position === '2 3 1 0') || r.status === 'Program');
    const tx = ctx.engine.transactions.length;
    const req = ctx.engine.requests.length;
    const ids = await logic.applyEdits(ctx.session, ctx.region, logic.planSet(ctx.session, targets, 'val', '64').edits);
    await settle(ctx);
    expect(ctx.engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop()).filter((p) => !/transaction/.test(p));
    expect(posts).toEqual(['change_velocity', 'set_controller_automation', 'set_controller_automation']); // the Program, the Aftertouch
    expect(targets.map((t) => ctx.rows().find((r) => r.rowid === ids.get(t.rowid))?.val)).toEqual(['64', '64', '64', '64']);
  });

  it('steps an Aftertouch with the arrows and previews its drag', async () => {
    const ctx = await withControllers();
    const at = ctx.rows().find((r) => r.status === 'Aftertouch' && r.position === '2 3 1 0');
    expect(logic.stepCell(ctx.session, at, 'val', 1, 'large')).toEqual({ value: 80 });
    expect(logic.dragChanges([at], 'val', -100)).toEqual([{ row: at, change: { value: 0 } }]);
    const id = await logic.editRow(ctx.session, ctx.region, at, logic.stepCell(ctx.session, at, 'val', -1));
    await settle(ctx);
    expect(ctx.rows().find((r) => r.rowid === id).val).toBe('69');
  });
});

describe('a selection collapsed to a point (LUNA editing a controller lane)', () => {
  it('still names the region the point is in, ends included', async () => {
    const ctx = await connected();
    for (const tick of [BAR + B, BAR, 3 * BAR]) {
      ctx.engine.setValue(CTX, 'selection_start', tick);
      ctx.engine.setValue(CTX, 'selection_stop', tick);
      ctx.engine.setValue(CTX, 'selection_playlists', [ctx.keys.id]);
      await settle(ctx);
      expect((await logic.selectedMidiRegion(ctx.session))?.clip.id).toBe(ctx.keysMidi.id);
    }
    ctx.engine.setValue(CTX, 'selection_start', 4 * BAR + B);
    ctx.engine.setValue(CTX, 'selection_stop', 4 * BAR + B);
    await settle(ctx);
    expect((await logic.selectedMidiRegion(ctx.session))?.clip.id).toBe(ctx.keys2Midi.id); // a point in the other region
    ctx.engine.setValue(CTX, 'selection_start', 3 * BAR + B);
    ctx.engine.setValue(CTX, 'selection_stop', 3 * BAR + B);
    await settle(ctx);
    expect(await logic.selectedMidiRegion(ctx.session)).toBeNull(); // between regions
  });
});

describe('deleting rows', () => {
  async function withEverything() {
    const ctx = await selectedKeys();
    await ctx.keysMidi.addMidi([
      { tick: B / 2, status: 0xd0, data1: 55, data2: 55 }, // aftertouch ch 1
      { tick: B / 2, status: 0xd1, data1: 20, data2: 20 }, // aftertouch ch 2, same tick
      { tick: B, status: 0xb0, data1: 64, data2: 127 }, // sustain
      { tick: B, status: 0xb0, data1: 1, data2: 30 }, // modulation, same tick
      { tick: 2 * B, status: 0xe0, data1: 0, data2: 80 }, // pitch bend
      { tick: 3 * B, status: 0xa0, data1: 60, data2: 33 }, // poly AT on C4
      { tick: 3 * B, status: 0xa0, data1: 64, data2: 44 }, // poly AT on E4, same tick
      { tick: 0, status: 0xc0, data1: 5 }, // program
    ]);
    await settle(ctx);
    const mock = installControllerCommand(ctx.engine, { sessionUid: 'abc', clipPath: ctx.keysMidi.path, clipStart: BAR });
    return { ...ctx, mock };
  }
  const list = (ctx) => ctx.rows().map((r) => `${r.position} ${r.status} ${r.ch} ${r.num} ${r.val}`);
  const posts = (ctx, from) => ctx.engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());

  it('names each event the way set_controller_automation does', () => {
    expect(logic.controlIdFor({ status: 0xb3, data1: 64 })).toBe(64);
    expect(logic.controlIdFor({ status: 0xd1, data1: 9 })).toBe(0xd0);
    expect(logic.controlIdFor({ status: 0xc0, data1: 9 })).toBe(0xc0);
    expect(logic.controlIdFor({ status: 0xe5, data1: 0 })).toBeNull(); // set_pitch_bends instead
    expect(logic.deleteKind({ status: 0xe5, data1: 0 })).toBe('pitchbend');
    expect(logic.deleteKind({ status: 0xa0, data1: 60 })).toBeNull(); // no LUNA command reaches it
    expect(logic.deleteKind({ status: 0xf0, data1: 0 })).toBeNull();
  });

  it('deletes one Control with one post, keeping the other Control at that tick', async () => {
    const ctx = await withEverything();
    const sustain = ctx.rows().find((r) => r.status === 'Control' && r.num === '64');
    const req = ctx.engine.requests.length;
    const tx = ctx.engine.transactions.length;
    expect(await logic.deleteRows(ctx.session, ctx.region, [sustain])).toEqual({ deleted: 1, skipped: 0 });
    await settle(ctx);
    expect(posts(ctx, req)).toEqual(['set_controller_automation']);
    expect(ctx.engine.transactions.slice(tx)).toEqual([]);
    const sent = ctx.mock.calls.at(-1);
    expect([sent.start, sent.stop, sent.values[0].control_id, sent.values[0].values]).toEqual([BAR + B, BAR + B, 64, []]);
    expect(list(ctx).filter((r) => r.includes('Control'))).toEqual(['2 2 1 0 Control 1 1 30']);
  });

  it('deletes notes and events together as one undo step, keeping what LUNA cannot delete', async () => {
    const ctx = await withEverything();
    const doomed = ctx.rows().filter(
      (r) => (r.kind === 'note' && r.num === 'E4') || (r.status === 'Aftertouch' && r.ch === '1') || r.status === 'Pitch Bend' || (r.status === 'Poly AT' && r.num === 'C4') || r.status === 'Program',
    );
    expect(doomed).toHaveLength(5);
    const tx = ctx.engine.transactions.length;
    const req = ctx.engine.requests.length;
    // Kept: the Poly AT (no command) and the Aftertouch that shares its tick with channel 2's.
    expect(await logic.deleteRows(ctx.session, ctx.region, doomed)).toEqual({ deleted: 3, skipped: 2 });
    await settle(ctx);
    expect(ctx.engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(posts(ctx, req).filter((p) => !/transaction/.test(p) && p !== 'set').sort()).toEqual(['clear', 'set_controller_automation', 'set_pitch_bends']);
    expect(ctx.mock.calls.map((c) => (c.pitchBends ? 'pb' : c.values[0].control_id)).sort()).toEqual([0xc0, 'pb'].sort());
    expect(list(ctx)).toEqual([
      '2 1 1 0 Note 1 C4 100',
      '2 1 1 0 Note 1 G4 90',
      '2 1 3 0 Aftertouch 1  55',
      '2 1 3 0 Aftertouch 2  20',
      '2 2 1 0 Control 1 1 30',
      '2 2 1 0 Control 1 64 127',
      '2 4 1 0 Poly AT 1 C4 33',
      '2 4 1 0 Poly AT 1 E4 44',
      '3 3 3 0 Note 1 C5 127',
    ]);
  });

  it('keeps a Pitch Bend that has a twin at its tick (LUNA would delete only one of them)', async () => {
    const ctx = await withEverything();
    await ctx.keysMidi.addMidi([{ tick: 2 * B, status: 0xe0, data1: 0, data2: 80 }]);
    await settle(ctx);
    const twins = ctx.rows().filter((r) => r.status === 'Pitch Bend');
    expect(twins).toHaveLength(2);
    const req = ctx.engine.requests.length;
    expect(await logic.deleteRows(ctx.session, ctx.region, [twins[0]])).toEqual({ deleted: 0, skipped: 1 });
    expect(ctx.engine.requests.slice(req).filter((r) => r.verb !== 'get')).toEqual([]);
    expect(ctx.rows().filter((r) => r.status === 'Pitch Bend')).toHaveLength(2);
  });

  it('only deletes notes when only notes are selected', async () => {
    const ctx = await withEverything();
    const notes = ctx.rows().filter((r) => r.kind === 'note' && r.num !== 'C5');
    const req = ctx.engine.requests.length;
    await logic.deleteRows(ctx.session, ctx.region, notes);
    await settle(ctx);
    expect(posts(ctx, req).filter((p) => p !== 'set')).toEqual(['clear']);
    expect(ctx.rows().filter((r) => r.kind === 'note').map((r) => r.num)).toEqual(['C5']);
    expect(ctx.rows().filter((r) => r.kind === 'event')).toHaveLength(8);
  });
});

describe('when the selection moves away', () => {
  it('lets the region go only for a real range elsewhere', async () => {
    const ctx = await connected();
    await clickRegion(ctx.engine, ctx.luna, ctx.keys, BAR, 3 * BAR);
    const region = await logic.selectedMidiRegion(ctx.session);
    const set = async (props) => {
      for (const [k, v] of Object.entries(props)) ctx.engine.setValue(CTX, k, v);
      await settle(ctx);
    };
    await set({ selection_start: BAR, selection_stop: 3 * BAR, selection_playlists: [ctx.bass.id] });
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(true); // a range on another track
    await set({ selection_start: 2 * BAR, selection_stop: 2 * BAR }); // a point (a lane click)
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(false);
    await set({ selection_start: 2 * BAR, selection_stop: BAR }); // half-written
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(false);
    await set({ selection_start: BAR, selection_stop: 3 * BAR, selection_playlists: [], selection_tracks: [] });
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(false); // nothing named
    // On the region's own track, notes selected in it keep it.
    await set({ selection_start: 4 * BAR, selection_stop: 5 * BAR, selection_playlists: [ctx.keys.id], selection_notes: [{ playlist_uid: ctx.keys.id, notes: [[60, BAR, BAR + B, 1]] }] });
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(false);
    await set({ selection_notes: [] });
    expect(logic.selectionMovedAway(ctx.session, region)).toBe(true);
  });
});

describe('playhead', () => {
  it('goes after every row at or before it', () => {
    const rows = [{ tick: 0 }, { tick: 10 }, { tick: 10 }, { tick: 20 }];
    expect(logic.playheadIndex(rows, -1)).toBe(0);
    expect(logic.playheadIndex(rows, 0)).toBe(1);
    expect(logic.playheadIndex(rows, 10)).toBe(3);
    expect(logic.playheadIndex(rows, 15)).toBe(3);
    expect(logic.playheadIndex(rows, 99)).toBe(4);
    expect(logic.playheadIndex([], 5)).toBe(0);
  });
});

describe('End mode (the last column as an end position)', () => {
  it('shows and reads a note end in the Display format', async () => {
    const { session, region } = await selectedKeys();
    const rows = logic.rows(session, region, 'sixteenths', 'end');
    const c4 = rows.find((r) => r.num === 'C4'); // bar 2, one beat long
    expect(c4.length).toBe('2 2 1 0');
    expect(logic.rows(session, region, 'ticks', 'end').find((r) => r.num === 'C4').length).toBe('2 2 0');
    expect(logic.parseCell(session, c4, 'length', '2 3 1 0', 'sixteenths', 'end')).toEqual({ lengthTicks: 2 * B });
    expect(() => logic.parseCell(session, c4, 'length', '2 1 1 0', 'sixteenths', 'end')).toThrow(logic.EditError);
    expect(logic.previewText(session, c4, 'length', { lengthTicks: B / 2 }, 'sixteenths', 'end')).toBe('2 1 3 0');
    // Arrows still move the end by a grid step (the length changes by the same amount).
    expect(logic.stepCell(session, c4, 'length', 1)).toEqual({ lengthTicks: B + B / 4 });
  });
});

describe('creating, copying and duplicating rows', () => {
  it('gives each new type its default values', () => {
    expect(logic.NEW_TYPES.map((t) => t.label)).toEqual(['Note', 'Control', 'Pitch Bend', 'Aftertouch', 'Program']);
    expect(logic.newItem('note')).toMatchObject({ kind: 'note', pitch: 48, velocity: 100, lengthTicks: BAR / 16, channel: 0 });
    expect(logic.noteName(logic.newItem('note').pitch)).toBe('C3');
    expect(logic.newItem('control')).toMatchObject({ status: 0xb0, data1: 64, data2: 127 });
    expect(logic.newItem('pitchbend')).toMatchObject({ status: 0xe0, data1: 0, data2: 64 }); // 0
    expect(logic.newItem('program', 2)).toMatchObject({ status: 0xc2, data1: 0 });
    expect(logic.newItem('control', 0, 7)).toMatchObject({ status: 0xb0, data1: 7, data2: 100 });
  });

  it('gives each CC its default value and lists the region\'s CCs first', () => {
    expect([64, 66, 67, 10, 7, 1, 11, 20].map((cc) => logic.ccDefault(cc))).toEqual([127, 127, 127, 64, 100, 0, 0, 0]);
    const rows = [{ type: 'control', data1: 74 }, { type: 'control', data1: 7 }, { type: 'control', data1: 74 }, { type: 'note', data1: undefined }];
    const menu = logic.ccMenu(rows);
    expect(menu.present).toEqual([{ cc: 7, label: 'Volume' }, { cc: 74, label: 'Cutoff' }]);
    expect(menu.common.map((i) => i.label)).toEqual(['Modulation', 'Breath', 'Pan', 'Expression', 'Sustain', 'Sostenuto', 'Soft Pedal']);
    const all = [...menu.present, ...menu.common, ...menu.others].map((i) => i.cc);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(Object.keys(logic.CC_NAMES).length);
    expect(logic.ccMenu([]).present).toEqual([]);
    expect(logic.parseCcNumber(' 20 ')).toBe(20);
    expect(() => logic.parseCcNumber('128')).toThrow(logic.EditError);
    expect(() => logic.parseCcNumber('x')).toThrow(logic.EditError);
  });

  it('adds rows of every type with ONE add_midi post (one undo entry) and returns their ids', async () => {
    const ctx = await selectedKeys();
    const req = ctx.engine.requests.length;
    const tx = ctx.engine.transactions.length;
    const at = BAR + 3 * B; // bar 2 beat 4
    const items = logic.NEW_TYPES.map((t) => logic.newItem(t.type));
    const { ids, skipped } = await logic.addItems(ctx.session, ctx.region, items, at);
    await settle(ctx);
    expect(skipped).toBe(0);
    expect(ids).toHaveLength(5);
    const posts = ctx.engine.requests.slice(req).filter((r) => r.verb === 'post');
    expect(posts.map((r) => r.path.split('/').pop())).toEqual(['add_midi']);
    expect(ctx.engine.transactions.slice(tx)).toEqual([]);
    const added = ids.map((id) => ctx.rows().find((r) => r.rowid === id));
    expect(cols(added)).toEqual([
      ['2 4 1 0', 'Note', '1', 'C3', '100', '0 0 1 0'],
      ['2 4 1 0', 'Control', '1', '64', '127', 'Sustain'],
      ['2 4 1 0', 'Pitch Bend', '1', '', '0', ''],
      ['2 4 1 0', 'Aftertouch', '1', '', '64', ''],
      ['2 4 1 0', 'Program', '1', '', '0', ''],
    ]);
  });

  it('refuses to add outside the region, and leaves out pasted rows that fall outside', async () => {
    const ctx = await selectedKeys();
    await expect(logic.addItems(ctx.session, ctx.region, [logic.newItem('control')], 0)).rejects.toThrow('playhead inside the region');
    const items = [logic.newItem('control'), { ...logic.newItem('control'), offset: BAR }];
    const { ids, skipped } = await logic.addItems(ctx.session, ctx.region, items, 2 * BAR + 3 * B); // the second lands past the end
    expect(ids).toHaveLength(1);
    expect(skipped).toBe(1);
  });

  it('copies rows with their spacing, and duplicates right after them', async () => {
    const ctx = await selectedKeys();
    const rows = ctx.rows();
    const pick = rows.filter((r) => r.num === 'C4' || r.num === 'E4'); // beat 1 and beat 2, a beat each
    const { items, skipped } = logic.copyItems(pick);
    expect(skipped).toBe(0);
    expect(items.map((i) => [i.offset, i.pitch, i.lengthTicks])).toEqual([[0, 60, B], [B, 64, B]]);
    expect(logic.duplicateOffset(items, B / 4)).toBe(2 * B); // after E4's end
    // A lone event: one grid step later, never on top of itself.
    expect(logic.duplicateOffset([{ kind: 'event', offset: 0 }], B / 4)).toBe(B / 4);
    // Pasting at a tick keeps the spacing.
    const { ids } = await logic.addItems(ctx.session, ctx.region, items, BAR + 2 * B);
    await settle(ctx);
    const pasted = ids.map((id) => ctx.rows().find((r) => r.rowid === id));
    expect(pasted.map((r) => [r.position, r.num, r.val, r.length])).toEqual([['2 3 1 0', 'C4', '100', '0 1 0 0'], ['2 4 1 0', 'E4', '80', '0 1 0 0']]);
  });
});

describe('advanced filters', () => {
  const row = (o) => ({ kind: 'event', tick: 0, channel: 0, ...o });
  const note = (pitch, velocity, extra = {}) => ({ kind: 'note', type: 'note', tick: 0, channel: 0, pitch, velocity, ...extra });

  it('stores safe values and counts what is on', () => {
    // A single number is how 1.0.1 stored its one choice: it becomes a list of one.
    expect(logic.normalizeAdvanced({ cc: 300, channel: 3, noteFrom: 'C3', bogus: 1, locators: 'yes' })).toEqual({ ...logic.DEFAULT_ADVANCED, channel: [3], noteFrom: 'C3' });
    const c = logic.compileAdvanced({ cc: 64, noteFrom: 'C3', noteTo: 'zz', valFrom: '10' });
    expect(c).toMatchObject({ cc: [64], noteLo: 48, noteHi: null, valLo: 10, count: 3 });
    expect(Object.keys(c.errors)).toEqual(['noteTo']);
    expect(logic.compileAdvanced(logic.DEFAULT_ADVANCED).count).toBe(0);
  });

  it('combines CC, channel, note range, Val range and locators', () => {
    const sustain = row({ type: 'control', data1: 64, value: 127 });
    const mod = row({ type: 'control', data1: 1, value: 20 });
    const bend = row({ type: 'pitchbend', value: -300, channel: 1 });
    const sysex = row({ type: 'sysex' });
    const c3 = note(48, 100);
    const c5 = note(72, 30, { tick: 500 });
    const all = [sustain, mod, bend, sysex, c3, c5];
    const only = (adv, loc) => logic.filterRows(all, new Set(), logic.compileAdvanced(adv), loc);
    expect(only({ cc: 64 })).toEqual([sustain, bend, sysex, c3, c5]); // other CCs only
    expect(only({ channel: 1 })).toEqual([bend]);
    expect(only({ noteFrom: 'C3', noteTo: 'C4' })).toEqual([sustain, mod, bend, sysex, c3]);
    expect(only({ valFrom: '0', valTo: '100' })).toEqual([mod, c3, c5]);
    expect(only({ valFrom: '-8192', valTo: '-1' })).toEqual([bend]);
    expect(only({ cc: 64, noteFrom: 'C5' })).toEqual([sustain, bend, sysex, c5]);
    expect(only({ locators: true }, { start: 100, stop: 600 })).toEqual([c5]);
    expect(only({ locators: true }, { start: 100, stop: 100 })).toEqual([]); // not set: nothing
    // The type buttons still apply.
    expect(logic.filterRows(all, new Set(['note']), logic.compileAdvanced({ cc: 64 }))).toEqual([sustain, bend, sysex]);
  });

  it('chooses several CCs and channels, All and None', () => {
    expect(logic.normalizeChoice([64, 1, 64, 300, -1, 'x'], 127)).toEqual([1, 64]);
    expect(logic.normalizeChoice([], 15)).toEqual([]); // None
    expect(logic.normalizeChoice(null, 15)).toBeNull(); // All
    expect(logic.normalizeChoice(Array.from({ length: 16 }, (_, i) => i), 15)).toBeNull(); // every channel is All
    expect(logic.choiceLabel('CC', null)).toBe('CC');
    expect(logic.choiceLabel('CC', [1, 64])).toBe('CC (2)');
    expect(logic.choiceLabel('Channel', [])).toBe('Channel (0)');
    const sustain = row({ type: 'control', data1: 64, value: 127 });
    const mod = row({ type: 'control', data1: 1, value: 20 });
    const vol = row({ type: 'control', data1: 7, value: 90, channel: 2 });
    const bend = row({ type: 'pitchbend', value: -300, channel: 1 });
    const c3 = note(48, 100);
    const all = [sustain, mod, vol, bend, c3];
    const only = (adv) => logic.filterRows(all, new Set(), logic.compileAdvanced(adv));
    expect(only({ cc: [1, 64] })).toEqual([sustain, mod, bend, c3]); // Modulation + Sustain
    expect(only({ cc: [] })).toEqual([bend, c3]); // None: no Control row
    expect(only({ channel: [1, 2] })).toEqual([vol, bend]);
    expect(only({ channel: [] })).toEqual([]);
    expect(logic.compileAdvanced({ cc: [], channel: [0] }).count).toBe(2);
  });

  it('lists every CC with its name for the menu', () => {
    const opts = logic.ccOptions();
    expect(opts).toHaveLength(128);
    expect(opts[64]).toEqual({ value: 64, label: '64 Sustain' });
    expect(opts[20]).toEqual({ value: 20, label: '20' });
  });
});

describe('MIDI In logic', () => {
  const device = (name, type = 'normal', { physical = true, input = true } = {}) => ({
    name: { value: name },
    midiDeviceType: { value: type },
    isPhysical: physical,
    inputPort: input ? {} : undefined,
  });
  const devices = [
    device('All', null, { physical: false }),
    device('None', null, { physical: false }),
    device('MCU Pro USB v3.0 Port 1', 'mcu'),
    device('ESI-M8U Port 1'),
    device('Out only', 'normal', { input: false }),
  ];

  it('lists keyboards only: no control surface, no All/None, no output-only device', () => {
    expect(logic.keyboardDevices(devices).map((d) => d.name.value)).toEqual(['ESI-M8U Port 1']);
    expect(logic.midiInputChoices(devices).map((c) => c.value)).toEqual([logic.ALL_KEYBOARDS, 'ESI-M8U Port 1']);
    expect(logic.midiInputTargets(devices, logic.ALL_KEYBOARDS).map((d) => d.name.value)).toEqual(['ESI-M8U Port 1']);
    expect(logic.midiInputTargets(devices, 'ESI-M8U Port 1')).toHaveLength(1);
    expect(logic.midiInputTargets(devices, 'Unplugged keyboard')).toEqual([]);
  });

  it('pauses while LUNA records', () => {
    expect(logic.midiInPaused({ recording: true })).toBe('recording');
    expect(logic.midiInPaused({ recording: false })).toBeNull();
  });

  it('keeps the lowest note of a chord played together', () => {
    expect(logic.chordNote([])).toBeNull();
    expect(logic.chordNote([{ note: 64, velocity: 90, time: 0 }, { note: 60, velocity: 80, time: 12 }, { note: 67, velocity: 70, time: 30 }])).toEqual({ note: 60, velocity: 80, time: 12 });
    // A note well after the first is not part of the chord.
    expect(logic.chordNote([{ note: 64, velocity: 90, time: 0 }, { note: 40, velocity: 80, time: 200 }]).note).toBe(64);
  });

  it('turns a played note into pitch and velocity edits, the chord kept', async () => {
    const { rows } = await selectedKeys();
    const [c4, g4] = rows().filter((r) => r.num === 'C4' || r.num === 'G4');
    // One note: the played pitch and velocity.
    expect(logic.noteInEdits(c4, [c4], 62, 90).edits.map((e) => e.change)).toEqual([{ pitch: 62, velocity: 90 }]);
    // Several: the cursor note takes the played pitch, the others move by the same interval.
    expect(logic.noteInEdits(c4, [c4, g4], 62, 90).edits.map((e) => [e.row.num, e.change])).toEqual([
      ['C4', { pitch: 62, velocity: 90 }],
      ['G4', { pitch: 69, velocity: 90 }],
    ]);
    // The same pitch: the velocity alone (an in-place Change Velocities in LUNA).
    expect(logic.noteInEdits(c4, [c4], 60, 33).edits.map((e) => e.change)).toEqual([{ velocity: 33 }]);
    expect(logic.noteInEdits(c4, [c4], 60, 100).edits).toEqual([]); // nothing changes
    expect(logic.noteInEdits(c4, [c4], 60, 0).edits.map((e) => e.change)).toEqual([{ velocity: 1 }]);
    expect(() => logic.noteInEdits(c4, [c4, g4], 127, 90)).toThrow(/G4 would go past G9/); // +67 takes G4 to 134
    expect(() => logic.noteInEdits(undefined, [], 60, 90)).toThrow(/cursor on a note/);
  });

  it('maps an encoder to a value, or to steps', async () => {
    const { rows } = await selectedKeys();
    const c4 = rows().find((r) => r.num === 'C4'); // velocity 100
    expect(logic.encoderValue(c4, 'val', 0)).toBe(1); // a velocity stays at least 1
    expect(logic.encoderValue(c4, 'num', 72)).toBe(72);
    const bend = { kind: 'event', type: 'pitchbend', value: 0 };
    expect(logic.encoderValue(bend, 'val', 0)).toBe(-8192);
    expect(logic.encoderValue(bend, 'val', 127)).toBe(8191);
    // Absolute: the amount that brings the cursor row to the CC value.
    expect(logic.encoderAmount(c4, 'val', 64, { previous: null, amount: 0, unit: 1 })).toBe(-36);
    expect(logic.encoderAmount(c4, 'num', 62, { previous: null, amount: 0, unit: 1 })).toBe(2);
    // Steps: the first message is the reference, then each CC step is one unit.
    expect(logic.encoderAmount(c4, 'position', 60, { previous: null, amount: 0, unit: 5 })).toBe(0);
    expect(logic.encoderAmount(c4, 'position', 63, { previous: 60, amount: 0, unit: 5 })).toBe(15);
    expect(logic.encoderAmount(c4, 'ch', 59, { previous: 60, amount: 1, unit: 1 })).toBe(0);
  });
});

describe('Logic look: dots, Length/Info, SysEx filter', () => {
  it('shows positions and lengths with dots on demand, and reads them back', async () => {
    const { session } = await connected();
    const tl = session.musical.timeline;
    const t = BAR + B + B / 4 + 7 * DT;
    expect(logic.formatPosition(tl, t, 'sixteenthsDots')).toBe('2. 2. 2. 7');
    expect(logic.formatPosition(tl, t, 'ticksDots')).toBe('2. 2. 247');
    expect(logic.formatLength(tl, 0, B + B / 4, 'sixteenthsDots')).toBe('0. 1. 1. 0');
    expect(logic.parsePosition(tl, '2. 2. 2. 7', 'sixteenthsDots')).toBe(t);
    expect(logic.parsePosition(tl, '2. 2. 247', 'ticksDots')).toBe(t);
    expect(logic.parseLength(tl, 0, '0. 1. 1. 0', 'sixteenthsDots')).toBe(B + B / 4);
    expect(logic.formatPosition(tl, t)).toBe('2 2 2 7'); // the plain display is unchanged
  });

  it("puts a Control's number in Num and its name in Length/Info", () => {
    expect(logic.describeEvent({ status: 0xb0, data1: 64, data2: 127 })).toMatchObject({ num: '64', info: 'Sustain' });
    expect(logic.FILTERS.at(-1)).toEqual({ type: 'sysex', label: 'SysEx', short: 'SysEx' });
  });
});

describe('Quantize', () => {
  async function offGrid() {
    const ctx = await selectedKeys();
    const n = ctx.region.clip.midi.notes.items;
    // Move two notes off the grid: C4 by +17 display ticks, E4 by -40.
    await logic.applyEdits(ctx.session, ctx.region, [
      { row: ctx.rows().find((r) => r.num === 'C4'), change: { tick: BAR + 17 * DT } },
      { row: ctx.rows().find((r) => r.num === 'E4'), change: { tick: BAR + B - 40 * DT } },
    ]);
    await settle(ctx);
    expect(n.length).toBe(4);
    return ctx;
  }

  it('lists straight values and triplets', () => {
    expect(logic.QUANTIZE.map((q) => q.label)).toEqual(['Off', '1/4', '1/8', '1/16', '1/32', '1/64', '1/4 triplet', '1/8 triplet', '1/16 triplet', '1/32 triplet']);
    expect(logic.quantizeTicks('16')).toBe(Luna.WHOLE_NOTE / 16);
    expect(logic.quantizeTicks('12')).toBe(Luna.WHOLE_NOTE / 12); // 1/8 triplet
    expect(logic.quantizeTicks('off')).toBeNull();
  });

  it('snaps note starts to the nearest grid line, keeps lengths, one undo step', async () => {
    const ctx = await offGrid();
    const notes = ctx.rows().filter((r) => r.kind === 'note');
    const plan = logic.quantizeEdits(ctx.session, ctx.region, notes, '16');
    expect(plan.edits.map((e) => [e.row.num, e.change.tick])).toEqual([
      ['C4', BAR], // +17 ticks: back to the downbeat
      ['E4', BAR + B], // -40 ticks: on to the beat
    ]);
    const tx = ctx.engine.transactions.length;
    await logic.applyEdits(ctx.session, ctx.region, plan.edits);
    await settle(ctx);
    expect(ctx.engine.transactions.slice(tx)).toEqual(['begin', 'commit']);
    expect(ctx.rows().filter((r) => r.kind === 'note').map((r) => [r.num, r.position, r.length])).toEqual([
      ['C4', '2 1 1 0', '0 1 0 0'],
      ['G4', '2 1 1 0', '0 1 0 0'],
      ['E4', '2 2 1 0', '0 1 0 0'],
      ['C5', '3 3 3 0', '0 0 2 0'],
    ]);
    // Already on the grid: nothing to do.
    expect(logic.quantizeEdits(ctx.session, ctx.region, ctx.rows(), '16').edits).toEqual([]);
  });

  it('quantizes to triplets and leaves events alone', async () => {
    const ctx = await offGrid();
    await ctx.keysMidi.addMidi([{ tick: 13 * DT, status: 0xb0, data1: 1, data2: 30 }]);
    await settle(ctx);
    const plan = logic.quantizeEdits(ctx.session, ctx.region, ctx.rows(), '12'); // 1/8 triplet = 320 ticks
    expect(plan.skipped).toBe(1); // the Control
    const e4 = plan.edits.find((e) => e.row.num === 'E4');
    expect(e4.change.tick).toBe(BAR + 960 * DT); // 920 ticks is nearest 960 (a beat = 3 triplet eighths)
    expect(() => logic.quantizeEdits(ctx.session, ctx.region, ctx.rows(), 'off')).toThrow(/Quantize menu/);
  });

  it('names each value as LUNA\'s grid does', () => {
    expect(logic.quantizeGrid('16')).toEqual({ grid: '1_16', modifier: 'normal' });
    expect(logic.quantizeGrid('6')).toEqual({ grid: '1_4', modifier: 'triplet' });
    expect(logic.quantizeGrid('48')).toEqual({ grid: '1_32', modifier: 'triplet' });
    expect(logic.quantizeGrid('off')).toBeNull();
    for (const q of logic.QUANTIZE.filter((x) => x.value !== 'off')) expect(logic.quantizeGrid(q.value).grid).toMatch(/^1_(4|8|16|32|64)$/);
  });

  it('uses LUNA\'s grid lines in an odd meter: the bar line is the last line of a bar', async () => {
    const ctx = await selectedKeys();
    await ctx.session.musical.setTimeSignature(7, 8);
    await settle(ctx);
    // In 7/8 the bars start at 0, 3.5, 7 and 10.5 beats. At 1/4, bar 2's lines are 3.5, 4.5, 5.5
    // and 6.5 beats, then bar 3 starts at 7. A note at 6.9 beats belongs to bar 2, yet its nearest
    // line is the bar line at 7 beats (a count from bar 2's start alone would give 6.5).
    const c4 = ctx.rows().find((r) => r.num === 'C4');
    await logic.applyEdits(ctx.session, ctx.region, [{ row: c4, change: { tick: Math.round(6.9 * B) } }]);
    await settle(ctx);
    const row = ctx.rows().find((r) => r.num === 'C4');
    expect(logic.quantizeEdits(ctx.session, ctx.region, [row], '4').edits.map((e) => e.change.tick)).toEqual([7 * B]);
    // Just past the middle of a step goes to the later line; at 6.4 beats, back to 6.5.
    await logic.applyEdits(ctx.session, ctx.region, [{ row, change: { tick: Math.round(6.4 * B) } }]);
    await settle(ctx);
    const again = ctx.rows().find((r) => r.num === 'C4');
    expect(logic.quantizeEdits(ctx.session, ctx.region, [again], '4').edits.map((e) => e.change.tick)).toEqual([6.5 * B]);
  });
});

describe('settings that outlive an update', () => {
  it('sends ours when LUNA has none, or only part of them', () => {
    expect(logic.settingsPlan({ quantize: '8' }, undefined, false)).toBe('push');
    expect(logic.settingsPlan({ quantize: '8', snap: false }, { quantize: '8' }, false)).toBe('push');
    expect(logic.settingsPlan({}, undefined, false)).toBe('none');
  });

  it('takes LUNA\'s copy when it differs, whatever order its keys come back in', () => {
    expect(logic.settingsPlan({}, { quantize: '8' }, false)).toBe('adopt');
    expect(logic.settingsPlan({ quantize: '16' }, { quantize: '8' }, false)).toBe('adopt');
    expect(logic.settingsPlan({ widths: { num: 1, val: 2 } }, { widths: { val: 2, num: 1 } }, false)).toBe('none');
    expect(logic.settingsPlan({ quantize: '8' }, { quantize: '8', notOurs: 3 }, false)).toBe('none');
  });

  it('keeps a change not sent yet over LUNA\'s copy', () => {
    expect(logic.settingsPlan({ quantize: '4' }, { quantize: '16' }, true)).toBe('push');
  });

  it('ignores a copy that is not an object', () => {
    expect(logic.settingsPlan({ quantize: '4' }, 'junk', false)).toBe('push');
    expect(logic.knownSettings(['x'])).toEqual({});
    expect(logic.knownSettings({ quantize: '8', snap: null, other: 1 })).toEqual({ quantize: '8' });
  });
});
