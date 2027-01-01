// Notes of the same pitch and channel that overlap (the 1.1.0 bug): every edit changes the note
// it names and only that one, keeps the other's end, and never leaves doubles. The mock's `clear`
// and `move_notes` are as strict as LUNA's: a note named with a wrong end is not touched.
import { beforeEach, describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installNoteCommands, installStrictClear } from './mock-note-commands.js';

globalThis.Luna = Luna;
await import('../logic.js');
const logic = globalThis.AddOnLogic;

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const T = B / 100;

let engine, luna, session, region, clear;

// An outer note (0 to 90) and an inner one of the same pitch (10 to 80), plus one of another pitch.
beforeEach(async () => {
  engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
  const uid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 3 * BAR, name: 'Keys 1' });
  await engine.settled();
  luna = await Luna.connect({ port_: engine.port() });
  session = await luna.session();
  await Promise.all([session.playlists.load(), session.musical.ready()]);
  const playlist = session.playlistFor(session.tracks.items[0]);
  await Promise.all([playlist.clips.load(), playlist.compiledClips.load()]);
  const clip = playlist.clips.byId(uid);
  await clip.midi.ready();
  for (const n of [[56, 0, 90, 103], [56, 10, 80, 98], [40, 5, 50, 60]]) {
    await clip.addNotes([{ pitch: n[0], tick: n[1] * T, lengthTicks: (n[2] - n[1]) * T, velocity: n[3] }]);
  }
  engine.setValue('/sessions/abc/contexts/main', 'selection_start', BAR);
  engine.setValue('/sessions/abc/contexts/main', 'selection_stop', 3 * BAR);
  engine.setValue('/sessions/abc/contexts/main', 'selection_playlists', [playlist.id]);
  const at = { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR };
  installNoteCommands(engine, at);
  clear = installStrictClear(engine, at);
  await settled();
  region = await logic.selectedMidiRegion(session);
});

const settled = async () => {
  await engine.settled();
  await luna.settled();
};
const rows = () => logic.rows(session, region);
const notes = () => rows().map((r) => [r.pitch, (r.tick - BAR) / T, (r.tick - BAR + r.lengthTicks) / T, r.velocity, r.channel]);
const byVelocity = (v) => rows().find((r) => r.velocity === v);
const OUTER = [56, 0, 90, 103, 0];
const INNER = [56, 10, 80, 98, 0];
const OTHER = [40, 5, 50, 60, 0];
const sorted = (list) => [...list].sort((a, b) => a[1] - b[1] || a[0] - b[0]);

describe('overlapping notes of the same pitch', () => {
  it('each note is listed with its own end', () => {
    expect(notes()).toEqual(sorted([OUTER, INNER, OTHER]));
  });

  const changes = [
    ['pitch', { pitch: 54 }, (n) => [54, n[1], n[2], n[3], n[4]]],
    ['position', { tick: BAR + 20 * T }, (n) => [n[0], 20, 20 + n[2] - n[1], n[3], n[4]]],
    ['length', { lengthTicks: 30 * T }, (n) => [n[0], n[1], n[1] + 30, n[3], n[4]]],
    ['channel', { channel: 4 }, (n) => [n[0], n[1], n[2], n[3], 4]],
    ['pitch and velocity (MIDI In)', { pitch: 54, velocity: 117 }, (n) => [54, n[1], n[2], 117, n[4]]],
  ];
  for (const [what, change, after] of changes) {
    for (const [which, note, rest] of [['outer', OUTER, INNER], ['inner', INNER, OUTER]]) {
      it(`changes the ${what} of the ${which} note, and nothing else`, async () => {
        const row = byVelocity(note[3]);
        const ids = await logic.applyEdits(session, region, [{ row, change }]);
        expect(sorted(notes())).toEqual(sorted([after(note), rest, OTHER]));
        expect(rows().find((r) => r.rowid === ids.get(row.rowid))).toBeTruthy(); // the cursor can follow
      });
    }
  }

  it('changes both at once', async () => {
    await logic.applyEdits(session, region, rows().filter((r) => r.pitch === 56).map((row) => ({ row, change: { pitch: 54 } })));
    expect(sorted(notes())).toEqual(sorted([[54, 0, 90, 103, 0], [54, 10, 80, 98, 0], OTHER]));
  });

  it('a note that becomes the same pitch as one around it is recognised (Step Input in 1.1.0)', async () => {
    await logic.applyEdits(session, region, [{ row: byVelocity(60), change: { pitch: 56, velocity: 61 } }]);
    await logic.applyEdits(session, region, [{ row: byVelocity(61), change: { pitch: 30 } }]);
    expect(sorted(notes())).toEqual(sorted([OUTER, INNER, [30, 5, 50, 61, 0]]));
  });

  for (const [which, note, rest] of [['outer', OUTER, INNER], ['inner', INNER, OUTER]]) {
    it(`deletes the ${which} note only`, async () => {
      expect(await logic.deleteRows(session, region, [byVelocity(note[3])])).toEqual({ deleted: 1, skipped: 0 });
      expect(sorted(notes())).toEqual(sorted([rest, OTHER]));
    });

    for (const [kind, column, amount, after] of [
      ['transpose', 'num', -2, [54, note[1], note[2], note[3], 0]],
      ['move', 'position', 5 * T, [56, note[1] + 5, note[2] + 5, note[3], 0]],
      ['trim', 'length', -5 * T, [56, note[1], note[2] - 5, note[3], 0]],
    ]) {
      it(`drags the ${column} of the ${which} note`, async () => {
        const drag = logic.liveDrag(session, region, [byVelocity(note[3])], column, kind);
        drag.set(amount);
        await drag.end();
        await settled();
        expect(sorted(notes())).toEqual(sorted([after, rest, OTHER]));
      });
    }

    it(`selects the ${which} note in LUNA with its own end`, async () => {
      await logic.selectInLuna(session, region, [byVelocity(note[3]).rowid]);
      await settled();
      expect(session.context.notes[0].notes[0].slice(0, 3)).toEqual([56, BAR + note[1] * T, BAR + note[2] * T]);
    });
  }

  it('pastes a note inside another of the same pitch', async () => {
    const item = { kind: 'note', offset: 0, pitch: 56, velocity: 77, channel: 0, lengthTicks: 10 * T };
    const { ids } = await logic.addItems(session, region, [item], BAR + 20 * T);
    expect(rows().find((r) => r.rowid === ids[0])).toMatchObject({ velocity: 77, lengthTicks: 10 * T });
  });

  it('keeps channels apart', async () => {
    await logic.applyEdits(session, region, [{ row: byVelocity(98), change: { channel: 3 } }]);
    await logic.applyEdits(session, region, [{ row: byVelocity(103), change: { pitch: 57 } }]);
    expect(sorted(notes())).toEqual(sorted([[57, 0, 90, 103, 0], [56, 10, 80, 98, 3], OTHER]));
  });

  it('undoes and refuses an edit whose old note LUNA did not delete: no doubles', async () => {
    clear.broken = true;
    let undone = 0;
    const before = new Set(rows().map((r) => r.rowid));
    // The mock has no undo of MIDI rows: take the added ones out, as LUNA's undo does.
    session.undo = async () => {
      undone++;
      const extra = region.clip.midi.events.items.filter((e) => e.data1 === 54);
      engine.midiEdit(region.clip.path, 'deleted', extra.map((e) => ({ rowid: e.rowid })));
    };
    await expect(logic.applyEdits(session, region, [{ row: byVelocity(98), change: { pitch: 54 } }])).rejects.toThrow('the edit was undone');
    expect(undone).toBe(1);
    expect(notes()).toEqual(sorted([OUTER, INNER, OTHER]));
    expect(rows().every((r) => before.has(r.rowid))).toBe(true);
  });
});
