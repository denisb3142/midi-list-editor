// Luna.MockEngine has no `move_notes` or `trim_note_stop`. These handlers model them as they
// were measured on LUNA 3.1.2.4699 (in a test session, 2026-11-25):
// - they act on the notes named by the edit context's `selection_notes`;
// - they rewrite those notes under new row ids;
// - inside a continuous transaction each call first undoes the previous one, so the gesture
//   keeps only the last step (fact 115); outside one each call stands alone.

/** The note-off LUNA gives a note-on: the next one of its pitch and channel in row id order (measured 2027-01-01). */
const lunaNoteOff = (rows, on) => rows
  .filter((r) => (r.status & 0xf0) === 0x80 && (r.status & 0x0f) === (on.status & 0x0f) && r.data1 === on.data1 && r.rowid > on.rowid)
  .sort((x, y) => x.rowid - y.rowid)[0];

const unpack = (v) => ({ status: (v >> 16) & 0xff, data1: (v >> 8) & 0xff, data2: v & 0xff });

export function installNoteCommands(engine, { sessionUid, clipPath, clipStart }) {
  const ctx = `/sessions/${sessionUid}/contexts/main`;
  let gesture = null; // { begins, originals, added }
  let nextId = 100000;
  const calls = [];

  const table = () => {
    const t = engine.value(`${clipPath}/midi/table`, 'row_data');
    return t.row_ids.map((rowid, i) => ({ rowid, tick: t.tick[i], enabled: t.enabled?.[i] ?? true, ...unpack(t.midi_data[i]) }));
  };
  const continuous = () => {
    const begins = engine.requests.filter((r) => r.path.endsWith('/begin_transaction'));
    const last = begins.at(-1);
    const open = engine.transactions.at(-1) === 'begin';
    return open && last?.data?.is_continuous ? begins.length : null;
  };

  function selectedNotes() {
    const rows = table();
    const sel = (engine.value(ctx, 'selection_notes') ?? []).flatMap((p) => p.notes);
    return sel.map(([pitch, start, stop, rowid]) => {
      const on = rows.find((r) => r.rowid === rowid);
      const off = on && lunaNoteOff(rows, on);
      // LUNA finds a note by its exact start, end and row id (measured 2027-01-01).
      const named = off && on.data1 === pitch && on.tick === start - clipStart && off.tick === stop - clipStart;
      return named ? { on, off } : {};
    }).filter((n) => n.on && n.off);
  }

  function apply(name, data) {
    calls.push({ name, data });
    const id = continuous();
    if (id !== null && gesture?.begins === id) {
      // Undo the previous step of this gesture: its rows out, the originals back.
      engine.midiEdit(clipPath, 'deleted', gesture.added.map((rowid) => ({ rowid })));
      engine.midiEdit(clipPath, 'added', gesture.originals.flatMap((n) => [n.on, n.off]));
    } else {
      gesture = { begins: id, originals: selectedNotes(), added: [] };
    }
    const notes = gesture.originals;
    engine.midiEdit(clipPath, 'deleted', notes.flatMap((n) => [{ rowid: n.on.rowid }, { rowid: n.off.rowid }]));
    const added = [];
    for (const { on, off } of notes) {
      let { tick: onTick, data1: pitch } = on;
      let offTick = off.tick;
      if (name === 'move_notes') {
        onTick += data.offset ?? 0;
        offTick += data.offset ?? 0;
        pitch += data.note_offset ?? 0;
      } else {
        offTick += data.offset ?? 0;
      }
      const a = { ...on, rowid: nextId++, tick: onTick, data1: pitch };
      const b = { ...off, rowid: nextId++, tick: offTick, data1: pitch };
      added.push(a, b);
    }
    engine.midiEdit(clipPath, 'added', added);
    gesture.added = added.map((r) => r.rowid);
    if (id === null) gesture = null;
    return null;
  }

  // overrideCommand only replaces a command the mock has, so add these two to the context's
  // command folder directly (the mock's own node table; test-only).
  const folder = engine.nodes.get(`${ctx}/commands`);
  if (!folder) throw new Error(`no command folder at ${ctx}/commands`);
  folder.commands.set('move_notes', (data) => apply('move_notes', data));
  folder.commands.set('trim_note_stop', (data) => apply('trim_note_stop', data));
  return { calls };
}

// `clear` with focus `notes`, as measured on LUNA 3.1.4.4731 (2027-01-01): it deletes a selected note
// only when the selection names its exact start and end, its end being lunaNoteOff(); otherwise it
// answers the same and deletes nothing. (The mock's own `clear` looks at the row id alone.)
// `broken: true` never deletes, to test what the page does then.
export function installStrictClear(engine, { sessionUid, clipPath, clipStart }) {
  const ctx = `/sessions/${sessionUid}/contexts/main`;
  const state = { broken: false };
  engine.nodes.get(`${ctx}/commands`).commands.set('clear', () => {
    if (state.broken) return null;
    const t = engine.value(`${clipPath}/midi/table`, 'row_data');
    const rows = t.row_ids.map((rowid, i) => ({ rowid, tick: t.tick[i], ...unpack(t.midi_data[i]) }));
    const gone = new Set();
    for (const [pitch, start, stop, rowid] of (engine.value(ctx, 'selection_notes') ?? []).flatMap((p) => p.notes)) {
      const on = rows.find((r) => r.rowid === rowid);
      const off = on && lunaNoteOff(rows, on);
      if (off && on.data1 === pitch && on.tick === start - clipStart && off.tick === stop - clipStart) gone.add(on.rowid).add(off.rowid);
    }
    if (gone.size) engine.midiEdit(clipPath, 'deleted', [...gone].map((id) => ({ rowid: id })));
    return null;
  });
  return state;
}

// `set_controller_automation`, as measured on LUNA 3.1.2.4699 (2026-11-25): it replaces the
// events of one controller over [start, stop] (ends included) with the breakpoints given.
// `control_id` is a CC number (0-127) or a type's status without channel (0xD0 Aftertouch,
// 0xC0 Program); each breakpoint is { tick, value } with the MIDI message packed one byte up
// (data2 << 24 | data1 << 16 | status << 8). Over a range longer than a point LUNA also writes
// the value the controller had before at `stop`, so it holds there.
export function installControllerCommand(engine, { sessionUid, clipPath, clipStart }) {
  const ctx = `/sessions/${sessionUid}/contexts/main`;
  const calls = [];
  let nextId = 200000;
  const table = () => {
    const t = engine.value(`${clipPath}/midi/table`, 'row_data');
    return t.row_ids.map((rowid, i) => ({ rowid, tick: t.tick[i], enabled: t.enabled?.[i] ?? true, ...unpack(t.midi_data[i]) }));
  };
  const folder = engine.nodes.get(`${ctx}/commands`);
  folder.commands.set('set_controller_automation', (data) => {
    calls.push(data);
    for (const entry of data.values ?? []) {
      const id = entry.control_id;
      const from = (entry.start ?? data.start) - clipStart;
      const to = (entry.stop ?? data.stop) - clipStart;
      // Measured: 0xD0 and 0xC0 reach their type; other ids above 127 (0xA0 tried) reach nothing.
      const ofIt = (r) => (id >= 0x80 ? (id === 0xd0 || id === 0xc0) && (r.status & 0xf0) === id : (r.status & 0xf0) === 0xb0 && r.data1 === id);
      let old = table().filter((r) => ofIt(r) && r.tick >= from && r.tick <= to).sort((a, b) => a.tick - b.tick);
      // Measured: over a point, two events of the controller at that tick lose only one.
      if (from === to && old.length > 1) old = [old.at(-1)];
      engine.midiEdit(clipPath, 'deleted', old.map((r) => ({ rowid: r.rowid })));
      const added = (entry.values ?? []).map((bp) => ({
        rowid: nextId++,
        tick: bp.tick - clipStart,
        status: (bp.value >>> 8) & 0xff,
        data1: (bp.value >>> 16) & 0xff,
        data2: (bp.value >>> 24) & 0xff,
        enabled: true,
      }));
      if (to > from && old.length) added.push({ ...old.at(-1), rowid: nextId++, tick: to });
      engine.midiEdit(clipPath, 'added', added);
    }
    return null;
  });
  // `set_pitch_bends` (measured on 3.1.2.4699, 2026-11-26): over [t, t] it replaces the Pitch
  // Bend at t with the values given ({ tick, value } packed as above, both bytes), under a new
  // row id; with no values it deletes it.
  folder.commands.set('set_pitch_bends', (data) => {
    calls.push({ pitchBends: true, ...data });
    const from = data.start - clipStart;
    const to = data.stop - clipStart;
    let old = table().filter((r) => (r.status & 0xf0) === 0xe0 && r.tick >= from && r.tick <= to);
    if (from === to && old.length > 1) old = [old.at(-1)]; // measured: twins at a point lose one
    engine.midiEdit(clipPath, 'deleted', old.map((r) => ({ rowid: r.rowid })));
    engine.midiEdit(clipPath, 'added', (data.values ?? []).map((bp) => ({
      rowid: nextId++,
      tick: bp.tick - clipStart,
      status: (bp.value >>> 8) & 0xff,
      data1: (bp.value >>> 16) & 0xff,
      data2: (bp.value >>> 24) & 0xff,
      enabled: true,
    })));
    return null;
  });
  return { calls };
}
