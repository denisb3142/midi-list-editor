// MIDI List Editor: logic that does not touch the DOM, so tests can exercise it against Luna.MockEngine.
//
// Everything here takes SDK objects (a Luna.Session, a Luna.Playlist, a Luna.Clip) and returns
// plain data or performs one undoable edit. main.js turns the data into DOM.
//
// Positions and lengths read like Logic Pro's Event List, in one of two Display formats:
// "bar beat 1/16 tick" (2 1 2 228: sixteenths 1-4, ticks 0-239) or "bar beat tick" (2 1 468:
// ticks 0-959 in the beat). Ticks are display ticks (960 per quarter note). Bars, beats and
// sixteenths of a position count from 1 ("1 1 1 0" is the session start), its ticks from 0;
// lengths count from 0 ("0 1 0 0" is one beat). The Display format does not depend on the grid,
// which only sets how far arrows and drags move.
//
// Besides notes the list shows the region's other MIDI events (Control, Aftertouch, Poly AT,
// Pitch Bend, Program, SysEx). They move with `clip.midi.moveEvents`; Control, Poly AT and Pitch
// Bend values change through LUNA's `change_velocity`, Aftertouch and Program values through its
// `set_controller_automation` (see EVENT_EDITABLE). Their number and channel cannot change.

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_OFFSETS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A refused input or edit, with a message for the user. */
class EditError extends Error {}

const D = () => Luna.TICKS_PER_DISPLAY_TICK;

function positiveInts(text, what, display = 'sixteenths') {
  const parts = String(text).trim().split(/[\s.:|,]+/).filter(Boolean);
  const ticks = AddOnLogic.isTicksDisplay(display);
  const max = ticks ? 3 : 4;
  const form = ticks ? 'bar beat tick' : 'bar beat 1/16 tick';
  if (!parts.length || parts.length > max) throw new EditError(`${what}: enter up to ${max} numbers (${form})`);
  return parts.map((p) => {
    if (!/^\d+$/.test(p)) throw new EditError(`${what}: "${p}" is not a whole number`);
    return Number(p);
  });
}

// Standard MIDI controller names (MIDI 1.0 Control Change table). Numbers without a standard
// name show as "CC 20".
const CC_NAMES = {
  0: 'Bank MSB', 1: 'Modulation', 2: 'Breath', 4: 'Foot Control', 5: 'Portamento Time',
  6: 'Data Entry', 7: 'Volume', 8: 'Balance', 10: 'Pan', 11: 'Expression',
  12: 'Effect Control 1', 13: 'Effect Control 2',
  16: 'General Purpose 1', 17: 'General Purpose 2', 18: 'General Purpose 3', 19: 'General Purpose 4',
  32: 'Bank LSB', 33: 'Modulation LSB', 34: 'Breath LSB', 36: 'Foot Control LSB', 37: 'Portamento Time LSB',
  38: 'Data Entry LSB', 39: 'Volume LSB', 40: 'Balance LSB', 42: 'Pan LSB', 43: 'Expression LSB',
  64: 'Sustain', 65: 'Portamento', 66: 'Sostenuto', 67: 'Soft Pedal', 68: 'Legato', 69: 'Hold 2',
  70: 'Sound Variation', 71: 'Resonance', 72: 'Release Time', 73: 'Attack Time', 74: 'Cutoff',
  75: 'Decay Time', 76: 'Vibrato Rate', 77: 'Vibrato Depth', 78: 'Vibrato Delay', 79: 'Sound Control 10',
  80: 'General Purpose 5', 81: 'General Purpose 6', 82: 'General Purpose 7', 83: 'General Purpose 8',
  84: 'Portamento Control', 88: 'High Res Velocity',
  91: 'Reverb', 92: 'Tremolo', 93: 'Chorus', 94: 'Detune', 95: 'Phaser',
  96: 'Data Increment', 97: 'Data Decrement', 98: 'NRPN LSB', 99: 'NRPN MSB', 100: 'RPN LSB', 101: 'RPN MSB',
  120: 'All Sound Off', 121: 'Reset Controllers', 122: 'Local Control', 123: 'All Notes Off',
  124: 'Omni Off', 125: 'Omni On', 126: 'Mono On', 127: 'Poly On',
};
// Shorter names, for the CC shortcut buttons.
const CC_SHORT = {
  1: 'Mod', 4: 'Foot', 5: 'Porta T', 7: 'Vol', 11: 'Expr', 64: 'Sust', 65: 'Porta', 66: 'Sost', 67: 'Soft',
  71: 'Reso', 72: 'Release', 73: 'Attack', 75: 'Decay',
};

// Per clip, the notes last paired by AddOnLogic.notes() and the rows they came from.
const notesCache = new WeakMap();

const AddOnLogic = {
  EditError,
  CC_NAMES,

  /** A Control number as the Num column shows it: "Volume" (7), or "CC 20" without a standard name. */
  ccName(number) {
    return CC_NAMES[number] ?? `CC ${number}`;
  },

  /**
   * The grid values the Division menu offers: exactly LUNA's GRID menu, by the names LUNA stores
   * in its main context's `grid` (measured on LUNA 3.1.2.4699: "bar", "beat", "1_2" ... "1_64").
   */
  GRIDS: [
    { value: 'bar', label: 'Bar' },
    { value: 'beat', label: 'Beat' },
    { value: '1_2', label: '1/2' },
    { value: '1_4', label: '1/4' },
    { value: '1_8', label: '1/8' },
    { value: '1_16', label: '1/16' },
    { value: '1_32', label: '1/32' },
    { value: '1_64', label: '1/64' },
  ],
  /** LUNA's GRID modifiers, as `grid_modifier` stores them. */
  MODIFIERS: [
    { value: 'normal', label: 'Normal' },
    { value: 'dotted', label: 'Dotted' },
    { value: 'triplet', label: 'Triplet' },
  ],
  /**
   * A grid is { value, modifier } as LUNA names them. Functions that take a `division` also take
   * a plain note value denominator (16 is 1/16) or a grid value ('beat').
   */
  DEFAULT_DIVISION: Object.freeze({ value: '1_16', modifier: 'normal' }),
  /** The grid used when LUNA's GRID is Adaptive: the finest it offers. */
  ADAPTIVE_GRID: Object.freeze({ value: '1_64', modifier: 'normal' }),

  /** Any `division` argument → a valid { value, modifier }; unknown values give the default. */
  toGrid(division) {
    let g = division;
    if (typeof g === 'number') g = { value: `1_${g}` };
    else if (typeof g === 'string') g = { value: g };
    const value = AddOnLogic.GRIDS.some((x) => x.value === g?.value) ? g.value : AddOnLogic.DEFAULT_DIVISION.value;
    const modifier = AddOnLogic.MODIFIERS.some((x) => x.value === g?.modifier) ? g.modifier : 'normal';
    return { value, modifier };
  },

  isGrid(v) {
    return !!v && typeof v === 'object' && AddOnLogic.GRIDS.some((x) => x.value === v.value) && AddOnLogic.MODIFIERS.some((x) => x.value === v.modifier);
  },

  /** "1/16", "1/8 Dotted", "Beat Triplet". */
  gridLabel(division) {
    const g = AddOnLogic.toGrid(division);
    const label = AddOnLogic.GRIDS.find((x) => x.value === g.value).label;
    return g.modifier === 'normal' ? label : `${label} ${AddOnLogic.MODIFIERS.find((x) => x.value === g.modifier).label}`;
  },

  /**
   * The grid LUNA's GRID and SNAP name, from its main context's `grid`, `grid_modifier`,
   * `grid_adaptive` and `grid_enable`: { grid, snap, adaptive }. Adaptive uses 1/64, and so does
   * `ruler`, LUNA 3.1.3's grid that follows the zoom and has no lines of its own (fact 273).
   * `swing` spaces lines as triplet does in LUNA as shipped, so it reads as triplet.
   */
  lunaGrid({ grid, modifier, adaptive, enable }) {
    const follows = !!adaptive || grid === 'ruler';
    return {
      grid: follows ? { ...AddOnLogic.ADAPTIVE_GRID } : AddOnLogic.toGrid({ value: grid, modifier: modifier === 'swing' ? 'triplet' : modifier }),
      snap: enable !== false,
      adaptive: follows,
    };
  },

  /**
   * One grid step, in engine ticks, at `tick`: a bar or a beat of the meter there, or a note
   * value; dotted is half as long again, triplet two thirds.
   */
  gridTicks(timeline, tick, division = AddOnLogic.DEFAULT_DIVISION) {
    const g = AddOnLogic.toGrid(division);
    let base;
    if (g.value === 'bar' || g.value === 'beat') {
      const m = AddOnLogic.meterAt(timeline, tick);
      base = g.value === 'bar' ? m.barTicks : m.beatTicks;
    } else {
      base = Luna.WHOLE_NOTE / Number(g.value.slice(2));
    }
    if (g.modifier === 'dotted') return Math.round(base * 1.5);
    if (g.modifier === 'triplet') return Math.round((base * 2) / 3);
    return base;
  },

  // ---- Notes ---------------------------------------------------------------------------

  /** MIDI note number to name, with middle C (60) as C4, as LUNA's piano roll shows it: 49 → "C#3". */
  noteName(pitch) {
    return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
  },

  /** "C#3", "Db3", "c#3", "C-1" or a number "49" → 49 (C4 = 60). */
  parseNote(text) {
    const s = String(text).trim();
    let pitch;
    if (/^\d+$/.test(s)) pitch = Number(s);
    else {
      const m = /^([A-Ga-g])\s*(#|b|♯|♭)?\s*(-?\d+)$/.exec(s);
      if (!m) throw new EditError(`Note: "${s}" is not a note name (C#3) or number (49)`);
      const accidental = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
      pitch = (Number(m[3]) + 1) * 12 + NOTE_OFFSETS[m[1].toUpperCase()] + accidental;
    }
    if (!(pitch >= 0 && pitch <= 127)) throw new EditError(`Note: ${s} is outside C-1..G9 (0..127)`);
    return pitch;
  },

  parseVelocity(text) {
    const s = String(text).trim();
    if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 127) throw new EditError('Velocity: enter 1 to 127');
    return Number(s);
  },

  /** Channel as shown, 1..16 → LUNA's 0..15. */
  parseChannel(text) {
    const s = String(text).trim();
    if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 16) throw new EditError('Channel: enter 1 to 16');
    return Number(s) - 1;
  },

  // ---- Musical time ----------------------------------------------------------------------

  /** The bar and beat lengths, in engine ticks, of the bar `tick` falls in. */
  meterAt(timeline, tick) {
    const { bar } = timeline.barBeat(tick);
    const barStart = timeline.tickAt({ bar });
    const barTicks = timeline.tickAt({ bar: bar + 1 }) - barStart;
    const beat2 = timeline.tickAt({ bar, beat: 2 });
    const beatTicks = beat2 > barStart && beat2 - barStart <= barTicks ? beat2 - barStart : barTicks;
    return { bar, barStart, barTicks, beatTicks, beatsPerBar: Math.round(barTicks / beatTicks) };
  },


  /**
   * The engine ticks one arrow press or drag step moves a Position or Length by: a grid step
   * (Bar, Beat, 1/16 Triplet...), a beat with Shift ('large'), a display tick with Option ('fine'). With Snap off (free mode) the
   * plain step is a display tick too, so values move tick by tick; Shift still moves a beat.
   */
  timeStep(session, row, size = 'small', division = AddOnLogic.DEFAULT_DIVISION, snap = true) {
    if (size === 'fine') return D();
    if (size === 'large') return AddOnLogic.meterAt(session.musical.timeline, row.tick).beatTicks;
    return snap ? AddOnLogic.gridTicks(session.musical.timeline, row.tick, division) : D();
  },

  /** The position and length formats the Display menu offers. */
  DISPLAYS: [
    { value: 'sixteenths', label: 'Bar Beat 1/16 Tick' },
    { value: 'ticks', label: 'Bar Beat Tick' },
    { value: 'sixteenthsDots', label: '1. 1. 1. 1 (with dots)' },
    { value: 'ticksDots', label: '1. 1. 1 (with dots)' },
  ],

  /** The displays that count bar, beat and tick (no 1/16 field). */
  isTicksDisplay(display) {
    return display === 'ticks' || display === 'ticksDots';
  },

  /** Fields joined as the display shows them: "2 1 2 228", or "2. 1. 2. 228" with dots (Logic's look). */
  joinFields(fields, display) {
    return fields.join(display === 'sixteenthsDots' || display === 'ticksDots' ? '. ' : ' ');
  },
  DEFAULT_DISPLAY: 'sixteenths',

  /** Engine ticks of the sixteenth the "bar beat 1/16 tick" format counts in. */
  SIXTEENTH: () => Luna.WHOLE_NOTE / 16,

  /** Absolute engine tick → "2 1 2 228" (or "2 1 468" in the 'ticks' display). */
  formatPosition(timeline, tick, display = AddOnLogic.DEFAULT_DISPLAY) {
    const bb = timeline.barBeat(tick);
    if (!bb) return '';
    if (AddOnLogic.isTicksDisplay(display)) return AddOnLogic.joinFields([bb.bar, bb.beat, Math.floor(bb.tick / D())], display);
    const s16 = AddOnLogic.SIXTEENTH();
    const div = Math.floor(bb.tick / s16);
    return AddOnLogic.joinFields([bb.bar, bb.beat, div + 1, Math.floor((bb.tick - div * s16) / D())], display);
  },

  /** "2 1 2 228" ("2 1 468" in the 'ticks' display; fewer fields: "10", "10 3") → absolute engine tick. */
  parsePosition(timeline, text, display = AddOnLogic.DEFAULT_DISPLAY) {
    const ticksOnly = AddOnLogic.isTicksDisplay(display);
    const parts = positiveInts(text, 'Position', display);
    const [bar, beat = 1] = parts;
    const div = ticksOnly ? 1 : parts[2] ?? 1;
    const t = (ticksOnly ? parts[2] : parts[3]) ?? 0;
    if (bar < 1 || beat < 1 || div < 1) throw new EditError(`Position: bar, beat${ticksOnly ? '' : ' and 1/16'} start at 1`);
    return timeline.tickAt({ bar, beat }) + (div - 1) * AddOnLogic.SIXTEENTH() + t * D();
  },

  /** A length in engine ticks, measured in the meter where the note starts → "0 1 0 0" ("0 1 0"). */
  formatLength(timeline, startTick, lengthTicks, display = AddOnLogic.DEFAULT_DISPLAY) {
    if (typeof lengthTicks !== 'number') return '';
    const { barTicks, beatTicks } = AddOnLogic.meterAt(timeline, startTick);
    let rest = lengthTicks;
    const bars = Math.floor(rest / barTicks);
    rest -= bars * barTicks;
    const beats = Math.floor(rest / beatTicks);
    rest -= beats * beatTicks;
    if (AddOnLogic.isTicksDisplay(display)) return AddOnLogic.joinFields([bars, beats, Math.round(rest / D())], display);
    const s16 = AddOnLogic.SIXTEENTH();
    const divs = Math.floor(rest / s16);
    rest -= divs * s16;
    return AddOnLogic.joinFields([bars, beats, divs, Math.round(rest / D())], display);
  },

  /** "0 1 0 0" ("0 1 0" in the 'ticks' display; missing trailing fields are 0) → engine ticks. */
  parseLength(timeline, startTick, text, display = AddOnLogic.DEFAULT_DISPLAY) {
    const parts = positiveInts(text, 'Length', display);
    const [bars, beats = 0] = parts;
    const ticksOnly = AddOnLogic.isTicksDisplay(display);
    const divs = ticksOnly ? 0 : parts[2] ?? 0;
    const t = (ticksOnly ? parts[2] : parts[3]) ?? 0;
    const { barTicks, beatTicks } = AddOnLogic.meterAt(timeline, startTick);
    const ticks = bars * barTicks + beats * beatTicks + divs * AddOnLogic.SIXTEENTH() + t * D();
    if (ticks < D()) throw new EditError('Length: must be at least 1 tick');
    return ticks;
  },

  // ---- The selected region -----------------------------------------------------------------

  /**
   * The playlists LUNA's selection names: `selection_playlists`, else the active playlist of
   * each selected track.
   */
  selectedPlaylistUids(session) {
    const ctx = session.context;
    const playlists = ctx.selectionPlaylists.value;
    if (Array.isArray(playlists) && playlists.length) return playlists;
    const tracks = ctx.selectionTracks.value;
    if (!Array.isArray(tracks)) return [];
    return tracks.map((id) => session.tracks.byId(id)?.playlistUid.value).filter(Boolean);
  },

  /**
   * The selected MIDI region: the compiled piece of a MIDI clip that LUNA's selection range
   * covers on a selected playlist. A click on a clip in LUNA selects exactly that piece's range
   * (EVIDENCE fact 119), so an exact match wins; otherwise the first MIDI piece the range
   * overlaps. `null` when nothing MIDI is selected.
   *
   * While the user edits a controller lane in LUNA's MIDI editor (focus `midi_data`), LUNA
   * collapses the selection to a point, the edited spot (measured on 3.1.2): a point selects
   * the piece that contains it, ends included.
   */
  async selectedMidiRegion(session) {
    const ctx = session.context;
    const start = ctx.selectionStart.value;
    const stop = ctx.selectionStop.value;
    if (typeof start !== 'number' || typeof stop !== 'number' || stop < start) return null;
    const point = stop === start;

    let overlap = null;
    for (const uid of AddOnLogic.selectedPlaylistUids(session)) {
      const playlist = session.playlists.byId(uid);
      if (!playlist) continue;
      await Promise.all([playlist.clips.load(), playlist.compiledClips.load()]);
      for (const segment of playlist.compiledClips.inOrder()) {
        const segStart = segment.start.value;
        const segStop = segment.stop.value;
        if (point ? !(segStart <= start && start <= segStop) : !(segStart < stop && segStop > start)) continue;
        const clip = playlist.clips.byId(segment.clipUid.value);
        if (!clip || clip.clipType.value !== 'midi') continue;
        const region = { playlist, clip, segment, track: session.tracks.byId(playlist.trackUid.value) };
        if (point || (segStart === start && segStop === stop)) return region;
        overlap ??= region;
      }
    }
    return overlap;
  },

  /** A Pitch Bend's 14-bit value, -8192..8191 with 0 the centre: (MSB << 7 | LSB) - 8192. */
  pitchBendValue(data1, data2) {
    return (((data2 ?? 0) << 7) | (data1 ?? 0)) - 8192;
  },

  /** -8192..8191 → { data1: LSB, data2: MSB }. */
  pitchBendBytes(value) {
    const raw = value + 8192;
    return { data1: raw & 0x7f, data2: (raw >> 7) & 0x7f };
  },

  /** The range a row's Val can take: velocity 1-127, a Pitch Bend -8192..8191, else 0-127. */
  valueRange(row) {
    if (row.kind === 'note') return [1, 127];
    if (row.type === 'pitchbend') return [-8192, 8191];
    return [0, 127];
  },

  /**
   * How far one arrow press or drag step moves a Val: 1 (Shift 10); a Pitch Bend 64 (Shift
   * 1024, Option 1), so its whole range is a few hundred pixels of drag.
   */
  valueStep(row, size = 'small') {
    if (row.type === 'pitchbend') return size === 'large' ? 1024 : size === 'fine' ? 1 : 64;
    return size === 'large' ? 10 : 1;
  },

  /**
   * The Event List's Status, Num and Val for a MIDI row that is not a note, following Logic's
   * Event List: Control (Num = CC number), Aftertouch (channel pressure), Poly AT (Num = note),
   * Pitch Bend (one value, -8192..8191, 0 = centre; no Num), Program. `null` for note rows.
   */
  describeEvent(row) {
    const type = row.status & 0xf0;
    if (row.status === 0xf0 || row.sysex) return { type: 'sysex', status: 'SysEx', num: '', val: `${row.sysex?.length ?? 0} bytes`, order: 0 };
    switch (type) {
      case 0xc0: return { type: 'program', status: 'Program', num: '', val: String(row.data1), order: 1 };
      // Logic's Event List: Num is the controller number, Length/Info its name.
      case 0xb0: return { type: 'control', status: 'Control', num: String(row.data1), info: AddOnLogic.ccName(row.data1), val: String(row.data2), order: 2 };
      case 0xe0: {
        const v = AddOnLogic.pitchBendValue(row.data1, row.data2);
        return { type: 'pitchbend', status: 'Pitch Bend', num: '', val: String(v), valTitle: `LSB ${row.data1} · MSB ${row.data2}`, order: 3 };
      }
      case 0xd0: return { type: 'aftertouch', status: 'Aftertouch', num: '', val: String(row.data1), order: 4 };
      case 0xa0: return { type: 'polyat', status: 'Poly AT', num: AddOnLogic.noteName(row.data1), val: String(row.data2), order: 5 };
      default: return null; // note-on/off: listed as notes
    }
  },

  // ---- Notes, paired as LUNA pairs them --------------------------------------------------------

  /**
   * The notes of a clip, each with the end LUNA gives it. Use this, not the SDK's `midi.notes`:
   * the SDK gives the first note-on of a pitch the first note-off in time, so when a note lies
   * inside another of the same pitch and channel, it swaps their ends. LUNA takes the next
   * note-off of that pitch and channel in ROW ID order (measured on LUNA 3.1.4.4731, 2027-01-01), and
   * `clear`, `move_notes` and `trim_note_stop` silently do nothing for a note named with another
   * end. Same fields and order as the SDK's list.
   */
  notes(midi) {
    const rows = midi.events.items;
    const cached = notesCache.get(midi);
    if (cached?.rows === rows) return cached.notes;
    const keys = new Map(); // "channel:pitch" -> { ons, offs }
    for (const e of rows) {
      const kind = e.status & 0xf0;
      if (kind !== 0x90 && kind !== 0x80) continue;
      const key = `${e.channel}:${e.data1}`;
      if (!keys.has(key)) keys.set(key, { ons: [], offs: [] });
      keys.get(key)[kind === 0x90 && e.data2 > 0 ? 'ons' : 'offs'].push(e);
    }
    const notes = [];
    for (const { ons, offs } of keys.values()) {
      const byId = (a, b) => a.rowid - b.rowid;
      ons.sort(byId);
      offs.sort(byId);
      const ends = new Map();
      const used = new Set();
      let next = 0;
      for (const on of ons) {
        while (next < offs.length && offs[next].rowid < on.rowid) next++;
        const off = offs[next];
        if (!off || off.tick <= on.tick) continue;
        ends.set(on, off);
        used.add(off);
      }
      // Rows stored in another order: the first free note-off in time, as the SDK does.
      const free = offs.filter((e) => !used.has(e)).sort((a, b) => a.tick - b.tick);
      for (const on of ons.filter((e) => !ends.has(e)).sort((a, b) => a.tick - b.tick)) {
        const k = free.findIndex((e) => e.tick > on.tick);
        if (k >= 0) ends.set(on, free.splice(k, 1)[0]);
      }
      for (const on of ons) {
        const off = ends.get(on);
        notes.push(Object.freeze({
          rowid: on.rowid, offRowid: off?.rowid, pitch: on.data1, channel: on.channel, startTick: on.tick, stopTick: off?.tick,
          velocity: on.data2, offVelocity: off?.data2, muted: !on.enabled,
        }));
      }
    }
    notes.sort((a, b) => a.startTick - b.startTick || a.rowid - b.rowid);
    notesCache.set(midi, { rows, notes, byId: new Map(notes.map((n) => [n.rowid, n])) });
    return notes;
  },

  /** A note of the clip by row id, from {@link notes}. */
  noteById(midi, rowid) {
    AddOnLogic.notes(midi); // brings the cache up to date
    return notesCache.get(midi).byId.get(Number(rowid));
  },

  /** Notes of {@link notes} as LUNA's `selection_notes` names them: session ticks, real ends. */
  noteTuples(region, notes) {
    const clipStart = region.clip.start.value ?? 0;
    return notes.map((n) => [n.pitch, clipStart + n.startTick, clipStart + (n.stopTick ?? n.startTick), n.rowid]);
  },

  /**
   * Delete notes (of {@link notes}) with one `clear` over a selection of exactly them, and put
   * LUNA's selection back. The SDK's `midi.deleteNotes` names them with its own ends, and LUNA
   * then deletes nothing. LUNA does not say so: the caller checks the result.
   */
  async clearNotes(session, region, notes) {
    const ctx = session.context;
    await ctx.refreshSelection().catch(() => {});
    const saved = ctx.snapshot();
    await ctx.selectNotes(region.playlist.id, AddOnLogic.noteTuples(region, notes));
    try {
      await ctx.run('clear', { session_uid: session.uid });
    } finally {
      await ctx.restore(saved).catch(() => {});
    }
  },

  /**
   * One table row per note or MIDI event that plays in the region (inside the piece), sorted
   * by position, then events before notes (a Program or Control set up the note it shares a
   * tick with), then by number. Positions are on the session timeline. `lengthMode` 'end' shows
   * a note's end position in the Length column instead of its length (Logic's "End").
   */
  rows(session, region, display = AddOnLogic.DEFAULT_DISPLAY, lengthMode = 'length') {
    const clipStart = region.clip.start.value ?? 0;
    const from = region.segment.start.value;
    const to = region.segment.stop.value;
    const timeline = session.musical.timeline;
    const inside = (tick) => tick >= from && tick < to;
    const out = [];

    for (const note of AddOnLogic.notes(region.clip.midi)) {
      const tick = clipStart + note.startTick;
      if (!inside(tick)) continue;
      const lengthTicks = note.stopTick === undefined ? undefined : note.stopTick - note.startTick;
      out.push({
        kind: 'note',
        type: 'note',
        rowid: note.rowid,
        tick,
        lengthTicks,
        pitch: note.pitch,
        channel: note.channel,
        velocity: note.velocity,
        muted: note.muted,
        order: 9,
        sortNum: note.pitch,
        position: AddOnLogic.formatPosition(timeline, tick, display),
        status: 'Note',
        ch: String(note.channel + 1),
        num: AddOnLogic.noteName(note.pitch),
        val: String(note.velocity),
        length: AddOnLogic.lengthText(timeline, tick, lengthTicks, display, lengthMode),
        editable: lengthTicks === undefined ? ['position', 'ch', 'num', 'val'] : AddOnLogic.EDITABLE,
      });
    }

    for (const ev of region.clip.midi.events.items) {
      const shown = AddOnLogic.describeEvent(ev);
      if (!shown) continue;
      const tick = clipStart + ev.tick;
      if (!inside(tick)) continue;
      out.push({
        kind: 'event',
        rowid: ev.rowid,
        tick,
        lengthTicks: undefined,
        type: shown.type,
        statusByte: ev.status,
        channel: ev.channel,
        data1: ev.data1,
        data2: ev.data2,
        // What Val shows and edits: data1 for Aftertouch and Program, the 14-bit value of a
        // Pitch Bend, data2 otherwise.
        value: AddOnLogic.eventValue(shown.type, ev.data1, ev.data2),
        muted: ev.enabled === false,
        order: shown.order,
        // Aftertouch, Program and Pitch Bend have no number: order them by channel, not by value,
        // so a row keeps its place while its value is edited.
        sortNum: AddOnLogic.NUMBERLESS.has(shown.type) ? 0 : ev.data1,
        position: AddOnLogic.formatPosition(timeline, tick, display),
        status: shown.status,
        ch: shown.status === 'SysEx' ? '' : String(ev.channel + 1),
        num: shown.num,
        // The hover text of a cell, by column: a Control's exact number under its name, a Pitch
        // Bend's two bytes.
        titles: { ...(shown.numTitle ? { num: shown.numTitle } : {}), ...(shown.valTitle ? { val: shown.valTitle } : {}) },
        val: shown.val,
        length: shown.info ?? '',
        editable: AddOnLogic.EVENT_EDITABLE[shown.type],
      });
    }

    return out.sort((a, b) => a.tick - b.tick || a.order - b.order || a.sortNum - b.sortNum || a.channel - b.channel || a.rowid - b.rowid);
  },

  // ---- Editing -------------------------------------------------------------------------------

  /** Columns the user can edit, in table order. */
  EDITABLE: ['position', 'ch', 'num', 'val', 'length'],

  /**
   * What each event type can change (all measured on LUNA 3.1.2.4699, one undo entry per post):
   * - Control, Poly AT, Pitch Bend: Val is the row's second data byte, which `change_velocity`
   *   writes by row id (0-127; a Pitch Bend's MSB). The row keeps its id.
   * - Aftertouch, Program: Val is the first data byte. `set_controller_automation` over a
   *   zero-length range [t, t] with `control_id` = the type's status (0xD0, 0xC0) replaces every
   *   event of that type at tick t with the breakpoints given, as LUNA's own editor does: the rows
   *   come back under new ids. See {@link controllerWrite}.
   */
  EVENT_EDITABLE: {
    control: ['position', 'val'],
    polyat: ['position', 'val'],
    pitchbend: ['position', 'val'],
    aftertouch: ['position', 'val'],
    program: ['position', 'val'],
    sysex: ['position'],
  },

  /** Event types whose Val is the first data byte, written through set_controller_automation. */
  FIRST_BYTE_VALUE: new Set(['aftertouch', 'program']),

  /**
   * Event types whose Val is written by replacing the event at its tick: Aftertouch and Program
   * (set_controller_automation), Pitch Bend (set_pitch_bends, both bytes at once).
   */
  REPLACED_VALUE: new Set(['aftertouch', 'program', 'pitchbend']),

  /** Event types with no number, sorted by channel rather than by data1. */
  NUMBERLESS: new Set(['aftertouch', 'program', 'pitchbend']),

  /** What Val shows for an event of `type`. */
  eventValue(type, data1, data2) {
    if (type === 'pitchbend') return AddOnLogic.pitchBendValue(data1, data2);
    return AddOnLogic.FIRST_BYTE_VALUE.has(type) ? data1 : data2;
  },

  /** The data bytes an event of `type` gets for Val `value`, as LUNA's own editor writes them. */
  eventBytes(type, value) {
    if (type === 'pitchbend') return AddOnLogic.pitchBendBytes(value);
    if (type === 'aftertouch') return { data1: value, data2: value };
    if (type === 'program') return { data1: value, data2: 0 };
    return { data2: value };
  },

  /** The Length column's text: a length ("0 1 0 0"), or the end position in 'end' mode. */
  lengthText(timeline, startTick, lengthTicks, display = AddOnLogic.DEFAULT_DISPLAY, lengthMode = 'length') {
    if (typeof lengthTicks !== 'number') return '';
    if (lengthMode === 'end') return AddOnLogic.formatPosition(timeline, startTick + lengthTicks, display);
    return AddOnLogic.formatLength(timeline, startTick, lengthTicks, display);
  },

  /** The two ways the last column reads. */
  LENGTH_MODES: [
    { value: 'length', label: 'Length/Info' },
    { value: 'end', label: 'End/Info' },
  ],

  /**
   * A breakpoint `value` for set_controller_automation: the MIDI message packed one byte up,
   * `data2 << 24 | data1 << 16 | status << 8` (status with its channel). Measured: LUNA reads
   * byte 1 as the status, byte 2 as data1 and byte 3 as data2, and ignores byte 0.
   */
  packControllerValue(status, data1, data2) {
    return ((data2 << 24) | (data1 << 16) | (status << 8)) >>> 0;
  },

  /**
   * The command and payload that set the events of one replaced-value type at one tick:
   * `messages` ({ status, data1, data2 }) are every event of that type at `tick` (absolute) as
   * they should be. Aftertouch and Program go through set_controller_automation; a Pitch Bend
   * through set_pitch_bends, whose [t, t] write with one packed value replaces the Pitch Bend at
   * t, both bytes (measured on LUNA 3.1.2.4699: one "Set Pitch Bends" undo entry).
   */
  controllerWrite(session, region, type, tick, messages) {
    if (type === 'pitchbend') {
      return ['set_pitch_bends', {
        session_uid: session.uid,
        start: tick,
        stop: tick,
        playlist_uid: [region.playlist.id],
        track_uid: region.track ? [region.track.id] : undefined,
        values: messages.map((m) => ({ tick, value: AddOnLogic.packControllerValue(m.status, m.data1, m.data2) })),
      }];
    }
    return ['set_controller_automation', AddOnLogic.controllerPayload(session, region, type === 'aftertouch' ? 0xd0 : 0xc0, tick, messages)];
  },

  /**
   * The `control_id` set_controller_automation knows an event by: a Control's number, or its
   * type's status without channel (0xD0 Aftertouch, 0xC0 Program). `null` otherwise: Pitch Bend
   * has its own `set_pitch_bends`; Poly AT (0xA0 was tried: it deletes nothing), SysEx and notes
   * it cannot reach. Measured on LUNA 3.1.2.4699.
   */
  controlIdFor(ev) {
    const type = ev.status & 0xf0;
    if (type === 0xb0) return ev.data1;
    if (type === 0xd0 || type === 0xc0) return type;
    return null;
  },

  /** How LUNA can delete an event: 'controller', 'pitchbend', or null (Poly AT, SysEx). */
  deleteKind(ev) {
    if (AddOnLogic.controlIdFor(ev) !== null) return 'controller';
    if ((ev.status & 0xf0) === 0xe0) return 'pitchbend';
    return null;
  },

  /**
   * set_controller_automation over the zero-length range [tick, tick] (absolute): every event of
   * `controlId` at that tick is replaced by `messages` ({ status, data1, data2 }); none deletes.
   */
  controllerPayload(session, region, controlId, tick, messages) {
    const values = messages.map((m) => ({ tick, value: AddOnLogic.packControllerValue(m.status, m.data1, m.data2) }));
    return {
      session_uid: session.uid,
      start: tick,
      stop: tick,
      playlist_uid: [region.playlist.id],
      track_uid: region.track ? [region.track.id] : undefined,
      values: [{ control_id: controlId, playlist_uid: region.playlist.id, start: tick, stop: tick, values }],
    };
  },

  /**
   * Delete rows (notes and events) as ONE undo step:
   * - notes with `clear` ({@link clearNotes});
   * - a Control / Aftertouch / Program with set_controller_automation over [t, t] and no
   *   breakpoints, a Pitch Bend with `set_pitch_bends` the same way.
   * Those two reach an event by controller and tick, not by row, and when two events of one
   * controller share a tick they remove only one of them, not saying which (measured on 3.1.2:
   * twin Pitch Bends, Aftertouch on channels 1 and 2). Such events are kept, and so are Poly AT
   * and SysEx, which no LUNA command deletes: all counted in `skipped`.
   * Resolves to { deleted, skipped } once LUNA shows the result.
   */
  async deleteRows(session, region, rows) {
    const midi = region.clip.midi;
    const clipStart = region.clip.start.value ?? 0;
    const notes = rows.filter((r) => r.kind === 'note').map((r) => AddOnLogic.noteById(midi, r.rowid)).filter(Boolean);
    const events = rows.filter((r) => r.kind === 'event').map((r) => midi.events.byId(String(r.rowid))).filter(Boolean);
    const sameController = (a, b) => a.tick === b.tick && AddOnLogic.deleteKind(a) === AddOnLogic.deleteKind(b) &&
      (AddOnLogic.deleteKind(a) === 'pitchbend' || AddOnLogic.controlIdFor(a) === AddOnLogic.controlIdFor(b));
    const alone = (e) => midi.events.items.filter((x) => sameController(x, e)).length === 1;
    const reachable = events.filter((e) => AddOnLogic.deleteKind(e) !== null && alone(e));
    const skipped = events.length - reachable.length;
    const commands = (notes.length ? 1 : 0) + reachable.length;
    if (!commands) return { deleted: 0, skipped };
    const noteCount = AddOnLogic.notes(midi).length - notes.length;

    const run = async () => {
      if (notes.length) await AddOnLogic.clearNotes(session, region, notes);
      for (const e of reachable) {
        const tick = clipStart + e.tick;
        if (AddOnLogic.deleteKind(e) === 'controller') {
          await session.context.run('set_controller_automation', AddOnLogic.controllerPayload(session, region, AddOnLogic.controlIdFor(e), tick, []));
        } else {
          await session.context.run('set_pitch_bends', {
            session_uid: session.uid,
            start: tick,
            stop: tick,
            playlist_uid: [region.playlist.id],
            track_uid: region.track ? [region.track.id] : undefined,
            values: [],
          });
        }
      }
    };
    if (commands > 1) await session.transaction('Delete Events', run);
    else await run();

    // By count, not by row id: LUNA may hand a later row the id of a deleted one.
    await Luna.settle(
      () => AddOnLogic.notes(midi).length === noteCount && reachable.every((e) => !midi.events.items.some((x) => sameController(x, e))),
      'delete events',
      { refresh: () => midi.refresh() },
    );
    return { deleted: notes.length + reachable.length, skipped };
  },

  /** Why a cell cannot be edited, for the message the page shows. */
  readOnlyReason(row, column) {
    if (column === 'status') return 'Status cannot be changed';
    if (row.kind === 'event') {
      if (column === 'val') return `${row.status}: its value cannot be changed; only its Position`;
      return `${row.status}: ${column === 'ch' ? 'Ch' : column === 'num' ? 'Num' : 'Length'} cannot be changed; only ${row.editable.join(' and ').replace('position', 'Position').replace('val', 'Val')}`;
    }
    if (column === 'length') return 'This note has no end (note-off): its length cannot be changed';
    return `${column} cannot be edited`;
  },

  parseEventValue(text, type) {
    const s = String(text).trim();
    if (type === 'pitchbend') {
      if (!/^[-+−]?\d+$/.test(s)) throw new EditError('Pitch Bend: enter -8192 to 8191 (0 = centre)');
      const v = Number(s.replace('−', '-'));
      if (v < -8192 || v > 8191) throw new EditError('Pitch Bend: enter -8192 to 8191 (0 = centre)');
      return v;
    }
    if (!/^\d+$/.test(s) || Number(s) > 127) throw new EditError('Val: enter 0 to 127');
    return Number(s);
  },

  /** A typed end position ("End" mode) → the note's length in ticks. */
  parseEnd(timeline, startTick, text, display = AddOnLogic.DEFAULT_DISPLAY) {
    const end = AddOnLogic.parsePosition(timeline, text, display);
    if (end - startTick < D()) throw new EditError('End: must be after the note starts');
    return end - startTick;
  },

  /** Parse what the user typed into `column` into a change for that row (absolute values). */
  parseCell(session, row, column, text, display = AddOnLogic.DEFAULT_DISPLAY, lengthMode = 'length') {
    if (!row.editable.includes(column)) throw new EditError(AddOnLogic.readOnlyReason(row, column));
    const timeline = session.musical.timeline;
    switch (column) {
      case 'position': return { tick: AddOnLogic.parsePosition(timeline, text, display) };
      case 'ch': return { channel: AddOnLogic.parseChannel(text) };
      case 'num': return { pitch: AddOnLogic.parseNote(text) };
      case 'val': return row.kind === 'note' ? { velocity: AddOnLogic.parseVelocity(text) } : { value: AddOnLogic.parseEventValue(text, row.type) };
      case 'length':
        return { lengthTicks: lengthMode === 'end' ? AddOnLogic.parseEnd(timeline, row.tick, text, display) : AddOnLogic.parseLength(timeline, row.tick, text, display) };
      default: throw new EditError(`${column} cannot be edited`);
    }
  },

  /**
   * The change one arrow press makes to `column` (`dir` +1 or -1, or a sum of presses). `size`
   * is 'small' (plain arrow), 'large' (Shift) or 'fine' (Option). Position and Length step by a
   * division (a tick with Snap off), a beat with Shift, a tick with Option; Num by a semitone, an octave with Shift;
   * Val by 1, 10 with Shift; Ch by 1. Values clamp at their ends; `null` when nothing changes.
   */
  stepCell(session, row, column, dir, size = 'small', division = AddOnLogic.DEFAULT_DIVISION, snap = true) {
    if (!row.editable.includes(column)) return null;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const timeTick = () => AddOnLogic.timeStep(session, row, size, division, snap);
    const big = size === 'large';
    let change;
    switch (column) {
      case 'position': change = { tick: Math.max(0, row.tick + dir * timeTick()) }; break;
      case 'length':
        if (row.lengthTicks === undefined) return null;
        change = { lengthTicks: Math.max(D(), row.lengthTicks + dir * timeTick()) };
        break;
      case 'num': change = { pitch: clamp(row.pitch + dir * (big ? 12 : 1), 0, 127) }; break;
      case 'val': {
        const [lo, hi] = AddOnLogic.valueRange(row);
        const by = dir * AddOnLogic.valueStep(row, size);
        change = row.kind === 'note' ? { velocity: clamp(row.velocity + by, lo, hi) } : { value: clamp(row.value + by, lo, hi) };
        break;
      }
      case 'ch': change = { channel: clamp(row.channel + dir, 0, 15) }; break;
      default: return null;
    }
    const [key] = Object.keys(change);
    return change[key] === row[key] ? null : change;
  },

  /**
   * Plan a typed value for several rows: the same value for each (a Length is measured in each
   * note's own bar). Rows that cannot take the column are skipped and counted.
   */
  planSet(session, rows, column, text, display = AddOnLogic.DEFAULT_DISPLAY, lengthMode = 'length') {
    const takers = rows.filter((r) => r.editable.includes(column));
    if (!takers.length) throw new EditError(AddOnLogic.readOnlyReason(rows[0], column));
    const edits = takers.map((row) => ({ row, change: AddOnLogic.parseCell(session, row, column, text, display, lengthMode) }));
    return { edits, skipped: rows.length - takers.length };
  },

  /** Plan an arrow step for several rows: each moves by the same amount from its own value. */
  planStep(session, rows, column, dir, size = 'small', division = AddOnLogic.DEFAULT_DIVISION, snap = true) {
    const takers = rows.filter((r) => r.editable.includes(column));
    const edits = takers
      .map((row) => ({ row, change: AddOnLogic.stepCell(session, row, column, dir, size, division, snap) }))
      .filter((e) => e.change);
    return { edits, skipped: rows.length - takers.length };
  },

  /** Old and new notes side by side for this long: LUNA did not delete the old ones. */
  DOUBLED_MS: 600,

  /**
   * Apply edits ([{ row, change }], absolute values, rows from {@link rows}) as ONE undo step in
   * LUNA, and resolve to a Map from each edited row's id to its id afterwards.
   *
   * - Velocities and second-byte event values: one `change_velocity` post naming every row.
   * - Aftertouch and Program values: one `set_controller_automation` per type and tick; Pitch
   *   Bend values one `set_pitch_bends`. Refused for an event that shares its tick with another
   *   of its type (LUNA would change only one).
   * - Event positions: `moveEvents`, one post per distinct offset; rows keep their ids.
   * - Any other note change rewrites the notes: one `clear` and one `addNotes`.
   *   LUNA does not say when `clear` deleted nothing: if the old notes are still there beside the
   *   new ones, the edit is undone and refused, so it never leaves doubles.
   * More than one command goes in a batch transaction, which LUNA undoes as one entry (fact 74).
   * Rewritten notes that were muted are muted again afterwards: a second entry.
   * Everything is checked before anything is sent; a refusal sends nothing.
   */
  async applyEdits(session, region, edits) {
    const { clip, segment } = region;
    const midi = clip.midi;
    const clipStart = clip.start.value ?? 0;
    const from = segment.start.value;
    const to = segment.stop.value;
    const ids = new Map(edits.map((e) => [e.row.rowid, e.row.rowid]));

    const rewrites = []; // { note, next }
    const values = []; // { rowid, velocity } for change_velocity
    const moves = new Map(); // offset -> [MidiRow]
    const controllers = new Map(); // "type@tick" -> { type, tick, rows: Map(rowid -> value) }
    const expectValues = [];
    const expectMoves = [];

    for (const { row, change } of edits) {
      if (row.kind === 'note') {
        const note = AddOnLogic.noteById(midi, row.rowid);
        if (!note) throw new EditError('A note is gone; try again');
        const cur = {
          tick: clipStart + note.startTick,
          pitch: note.pitch,
          velocity: note.velocity,
          channel: note.channel,
          lengthTicks: note.stopTick === undefined ? undefined : note.stopTick - note.startTick,
        };
        const next = { ...cur, ...change };
        if (Object.keys(next).every((k) => next[k] === cur[k])) continue;
        if (Object.keys(change).every((k) => k === 'velocity')) {
          values.push({ rowid: note.rowid, velocity: AddOnLogic.parseVelocity(next.velocity) });
          expectValues.push(() => AddOnLogic.noteById(midi, note.rowid)?.velocity === next.velocity);
          continue;
        }
        if (cur.lengthTicks === undefined) throw new EditError('A note has no end (note-off): only its velocity can change');
        if (!Number.isInteger(next.tick) || next.tick < from || next.tick >= to) throw new EditError('Position: keep the notes inside the region');
        if (!Number.isInteger(next.lengthTicks) || next.lengthTicks < 1) throw new EditError('Length: must be at least 1 tick');
        if (!(next.pitch >= 0 && next.pitch <= 127)) throw new EditError('Note: 0 to 127');
        if (!(next.channel >= 0 && next.channel <= 15)) throw new EditError('Channel: 1 to 16');
        rewrites.push({ note, next });
      } else {
        const ev = midi.events.byId(String(row.rowid));
        if (!ev) throw new EditError('An event is gone; try again');
        const keys = Object.keys(change);
        if (keys.some((k) => k !== 'tick' && k !== 'value')) throw new EditError(AddOnLogic.readOnlyReason(row, keys.includes('channel') ? 'ch' : 'num'));
        if ('value' in change && !row.editable.includes('val')) throw new EditError(AddOnLogic.readOnlyReason(row, 'val'));
        if ('value' in change && change.value !== row.value) {
          const v = change.value;
          const [lo, hi] = AddOnLogic.valueRange(row);
          if (!(Number.isInteger(v) && v >= lo && v <= hi)) throw new EditError(`Val: ${lo} to ${hi}`);
          if (AddOnLogic.REPLACED_VALUE.has(row.type)) {
            if ('tick' in change && change.tick !== clipStart + ev.tick) throw new EditError(`${row.status}: change its Position and its Val one at a time`);
            const key = `${row.type}@${ev.tick}`;
            if (!controllers.has(key)) controllers.set(key, { type: row.type, tick: ev.tick, rows: new Map() });
            controllers.get(key).rows.set(ev.rowid, v);
          } else {
            values.push({ rowid: ev.rowid, velocity: v });
            expectValues.push(() => midi.events.byId(String(ev.rowid))?.data2 === v);
          }
        }
        if ('tick' in change) {
          const cur = clipStart + ev.tick;
          const t = change.tick;
          if (t !== cur) {
            if (!Number.isInteger(t) || t < from || t >= to) throw new EditError('Position: keep the events inside the region');
            const offset = t - cur;
            if (!moves.has(offset)) moves.set(offset, []);
            moves.get(offset).push(ev);
            const want = ev.tick + offset;
            expectMoves.push(() => midi.events.byId(String(ev.rowid))?.tick === want);
          }
        }
      }
    }

    // Aftertouch / Program / Pitch Bend: each write names every event of its type at its tick,
    // the edited ones with their new value and the others as they are, since LUNA replaces them all.
    const typeOf = (e) => ({ 0xd0: 'aftertouch', 0xc0: 'program', 0xe0: 'pitchbend' })[e.status & 0xf0] ?? null;
    const writes = [...controllers.values()].map(({ type, tick, rows }) => {
      const all = midi.events.items.filter((e) => typeOf(e) === type && e.tick === tick);
      // LUNA reaches these by type and tick, and with two at one tick it changes only one,
      // not saying which (measured): refuse rather than touch the wrong one.
      if (all.length > 1) {
        const name = { aftertouch: 'Aftertouch', program: 'Program', pitchbend: 'Pitch Bend' }[type];
        throw new EditError(`${name}: another ${name} shares its position; LUNA cannot change just one of them`);
      }
      const set = all.map((e) => {
        const value = rows.has(e.rowid) ? rows.get(e.rowid) : AddOnLogic.eventValue(type, e.data1, e.data2);
        return { rowid: e.rowid, status: e.status, ...AddOnLogic.eventBytes(type, value) };
      });
      return { type, tick, set };
    });
    const replaced = new Set(writes.flatMap((w) => w.set.map((r) => r.rowid)));
    const before = new Set(midi.events.items.map((e) => e.rowid));
    // The rows each write should leave, found afterwards by content among the new rows.
    const matchControllers = () => {
      const fresh = midi.events.items.filter((e) => !before.has(e.rowid));
      if (midi.events.items.some((e) => replaced.has(e.rowid))) return null;
      const claimed = new Set();
      const found = new Map();
      for (const w of writes) {
        for (const r of w.set) {
          const hit = fresh.find((e) => !claimed.has(e.rowid) && e.status === r.status && e.data1 === r.data1 && e.data2 === r.data2 && e.tick === w.tick);
          if (!hit) return null;
          claimed.add(hit.rowid);
          found.set(r.rowid, hit.rowid);
        }
      }
      return found;
    };

    // A rewrite is two posts (delete, add), so it always needs the batch to undo as one.
    const commands = (rewrites.length ? 2 : 0) + (values.length ? 1 : 0) + moves.size + writes.length;
    if (!commands) return ids;

    // Rewritten notes come back under new (or reused) row ids: find them by content.
    const same = (a, b) =>
      a.pitch === b.pitch && a.channel === b.channel && a.startTick === b.startTick && a.stopTick === b.stopTick;
    const rewritten = new Set(rewrites.map((r) => r.note.rowid));
    const kept = new Map(AddOnLogic.notes(midi).filter((n) => !rewritten.has(n.rowid)).map((n) => [n.rowid, n]));
    const noteCount = AddOnLogic.notes(midi).length;
    const wanted = rewrites.map(({ note, next }) => {
      const rel = next.tick - clipStart;
      return { from: note, startTick: rel, stopTick: rel + next.lengthTicks, pitch: next.pitch, channel: next.channel, velocity: next.velocity };
    });
    const matchRewrites = () => {
      const now = AddOnLogic.notes(midi);
      if (now.length !== noteCount) return null;
      const fresh = now.filter((n) => !(kept.has(n.rowid) && same(kept.get(n.rowid), n)));
      const claimed = new Set();
      const found = [];
      for (const w of wanted) {
        const hit = fresh.find((n) => !claimed.has(n.rowid) && same(n, w) && n.velocity === w.velocity);
        if (!hit) return null;
        claimed.add(hit.rowid);
        found.push(hit);
      }
      return found;
    };

    // The new notes came but old ones stayed: LUNA did not delete them. Only after a moment, as
    // the two changes may not show at the same time.
    let doubledSince = null;
    const doubled = () => {
      const now = rewrites.length ? AddOnLogic.notes(midi) : [];
      const stayed = rewrites.filter(({ note }) => now.some((n) => n.rowid === note.rowid && same(n, note))).length;
      if (!stayed || now.length !== noteCount + stayed) {
        doubledSince = null;
        return false;
      }
      doubledSince ??= Date.now();
      return Date.now() - doubledSince >= AddOnLogic.DOUBLED_MS;
    };

    const run = async () => {
      if (rewrites.length) {
        await AddOnLogic.clearNotes(session, region, rewrites.map((r) => r.note));
        await clip.addNotes(wanted.map((w) => ({ pitch: w.pitch, tick: w.startTick, lengthTicks: w.stopTick - w.startTick, velocity: w.velocity, channel: w.channel })));
      }
      if (values.length) {
        await session.context.run('change_velocity', { session_uid: session.uid, velocity_on: true, notes: values });
      }
      for (const [offset, evs] of moves) await midi.moveEvents(evs, offset);
      for (const w of writes) {
        await session.context.run(...AddOnLogic.controllerWrite(session, region, w.type, clipStart + w.tick, w.set));
      }
    };
    if (commands > 1) await session.transaction('Edit Events', run);
    else await run();

    let found = null;
    let foundControllers = null;
    let failed = false;
    await Luna.settle(
      () =>
        (failed = doubled()) ||
        expectValues.every((f) => f()) &&
        expectMoves.every((f) => f()) &&
        (!wanted.length || (found = matchRewrites())) &&
        (!writes.length || (foundControllers = matchControllers())),
      'edit events',
      { refresh: () => midi.refresh() },
    );
    if (failed) {
      await session.undo();
      await Luna.settle(() => AddOnLogic.notes(midi).length === noteCount, 'undo the edit', { refresh: () => midi.refresh() });
      throw new EditError('LUNA did not replace the note: the edit was undone, nothing changed');
    }
    if (foundControllers) for (const [from, to] of foundControllers) if (ids.has(from)) ids.set(from, to);
    if (found) {
      wanted.forEach((w, i) => ids.set(w.from.rowid, found[i].rowid));
      const remute = found.filter((n, i) => wanted[i].from.muted && !n.muted);
      if (remute.length) await midi.setMuted(remute, true);
    }
    return ids;
  },

  /** One row, one change: {@link applyEdits}. Resolves to the row's id afterwards. */
  async editRow(session, region, row, change) {
    const ids = await AddOnLogic.applyEdits(session, region, [{ row, change }]);
    return ids.get(row.rowid) ?? row.rowid;
  },

  /** A note by row id, one change: {@link applyEdits}. */
  async editNote(session, region, rowid, change) {
    const row = AddOnLogic.rows(session, region).find((r) => r.rowid === rowid);
    if (!row) throw new EditError('That note is gone');
    return AddOnLogic.editRow(session, region, row, change);
  },

  // ---- Mouse drag (Logic's Event List: hold on a value, drag up or down) -----------------------

  /** Pixels of vertical mouse travel per step. */
  DRAG_PIXELS: 4,

  /** The raw amount one drag step changes `column` by: ticks, semitones or values. */
  dragUnit(session, row, column, size = 'small', division = AddOnLogic.DEFAULT_DIVISION, snap = true) {
    if (column === 'position' || column === 'length') return AddOnLogic.timeStep(session, row, size, division, snap);
    if (column === 'num') return size === 'large' ? 12 : 1;
    if (column === 'val') return AddOnLogic.valueStep(row, size);
    return 1; // ch
  },

  /**
   * What a drag on `column` applies to, and how LUNA follows it. `live` names the one LUNA
   * command each step is (measured on LUNA 3.1.2 in a continuous transaction: every step
   * replaces the last and the gesture is one undo entry):
   * - 'velocity': `change_velocity` (note velocities, Control / Poly AT / Pitch Bend values);
   * - 'move' / 'transpose': `move_notes` with `offset` / `note_offset` (notes only);
   * - 'trim': `trim_note_stop` (note lengths).
   * Otherwise (`live` null: Ch, or events' Position) the page previews and writes once on release.
   */
  dragMode(rows, column) {
    const takers = rows.filter((r) => r.editable.includes(column));
    if (!takers.length) return null;
    const notesOnly = takers.every((r) => r.kind === 'note' && r.lengthTicks !== undefined);
    let live = null;
    // Aftertouch / Program values are a write per type and tick: more than one command per step,
    // so those drags preview and write once on release.
    // Pitch Bend values change both bytes, which change_velocity cannot: written on release too.
    if (column === 'val') live = takers.some((r) => AddOnLogic.REPLACED_VALUE.has(r.type)) ? null : 'velocity';
    else if (notesOnly && column === 'position') live = 'move';
    else if (notesOnly && column === 'num') live = 'transpose';
    else if (notesOnly && column === 'length') live = 'trim';
    return { takers, skipped: rows.length - takers.length, live };
  },

  /**
   * Clamp a drag amount so that every row stays valid together: inside the region (Position),
   * 0..127 (Num), at least one tick long (Length). Val and Ch clamp per row instead.
   */
  clampDrag(region, takers, column, amount) {
    let lo = -Infinity;
    let hi = Infinity;
    for (const r of takers) {
      if (column === 'position') {
        lo = Math.max(lo, region.segment.start.value - r.tick);
        hi = Math.min(hi, region.segment.stop.value - 1 - r.tick);
      } else if (column === 'num') {
        lo = Math.max(lo, -r.pitch);
        hi = Math.min(hi, 127 - r.pitch);
      } else if (column === 'length' && r.lengthTicks !== undefined) {
        lo = Math.max(lo, D() - r.lengthTicks);
      }
    }
    return Math.max(lo, Math.min(hi, amount));
  },

  /** Each row's change for a drag `amount`, from the rows as they were when the drag began. */
  dragChanges(takers, column, amount) {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const out = [];
    for (const row of takers) {
      let change;
      switch (column) {
        case 'position': change = { tick: row.tick + amount }; break;
        case 'length': change = { lengthTicks: row.lengthTicks + amount }; break;
        case 'num': change = { pitch: clamp(row.pitch + amount, 0, 127) }; break;
        case 'ch': change = { channel: clamp(row.channel + amount, 0, 15) }; break;
        case 'val': {
          const [lo, hi] = AddOnLogic.valueRange(row);
          change = row.kind === 'note' ? { velocity: clamp(row.velocity + amount, lo, hi) } : { value: clamp(row.value + amount, lo, hi) };
          break;
        }
        default: continue;
      }
      const [key] = Object.keys(change);
      if (change[key] !== row[key]) out.push({ row, change });
    }
    return out;
  },

  /** The text `column` shows for `row` after `change`: the live preview while dragging. */
  previewText(session, row, column, change, display = AddOnLogic.DEFAULT_DISPLAY, lengthMode = 'length') {
    const timeline = session.musical.timeline;
    if ('tick' in change) return AddOnLogic.formatPosition(timeline, change.tick, display);
    if ('lengthTicks' in change) return AddOnLogic.lengthText(timeline, row.tick, change.lengthTicks, display, lengthMode);
    if ('pitch' in change) return AddOnLogic.noteName(change.pitch);
    if ('channel' in change) return String(change.channel + 1);
    if ('velocity' in change) return String(change.velocity);
    if ('value' in change) return String(change.value);
    return row[column];
  },

  /**
   * Follow a drag in LUNA as it happens: a continuous transaction stays open for the gesture
   * and each `set(amount)` posts the one command for that amount from the starting state
   * (steps never add up: LUNA undoes the previous one first, fact 115). `end()` commits: the
   * whole drag is one undo entry. It resolves to a Map of row ids, old to new (`move_notes` and
   * `trim_note_stop` rewrite the notes under new ids).
   */
  liveDrag(session, region, takers, column, kind) {
    const midi = region.clip.midi;
    const clipStart = region.clip.start.value ?? 0;
    const ctx = session.context;
    const post = (name, data) => ctx.run(name, { session_uid: session.uid, ...data });
    const notes = takers.filter((r) => r.kind === 'note');
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const valueAt = (r, amount) => (r.kind === 'note' ? clamp(r.velocity + amount, 1, 127) : clamp(r.value + amount, 0, 127));

    let opened;
    const open = new Promise((r) => (opened = r));
    let finish;
    const finished = new Promise((r) => (finish = r));
    let wanted = 0; // the amount the mouse asks for
    let sent = 0; // the amount LUNA has
    let posting = null;
    let failure = null;

    const setup = (async () => {
      if (kind !== 'velocity') {
        // move_notes and trim_note_stop act on LUNA's note selection: the dragged notes.
        await ctx.selectNotes(region.playlist.id, notes.map((r) => [r.pitch, r.tick, r.tick + r.lengthTicks, r.rowid]));
      }
    })();
    const name = { velocity: 'Change Velocities', move: 'Move Notes', transpose: 'Transpose Notes', trim: 'Trim Notes' }[kind];
    const done = setup.then(() =>
      session.transaction(name, async () => {
        opened();
        await finished;
      }, { continuous: true }),
    );

    const step = (amount) => {
      switch (kind) {
        case 'velocity':
          // Every row, absolute from its starting value (0 puts them all back).
          return post('change_velocity', { velocity_on: true, notes: takers.map((r) => ({ rowid: r.rowid, velocity: valueAt(r, amount) })) });
        case 'move': return post('move_notes', { offset: amount, note_offset: 0 });
        case 'transpose': return post('move_notes', { offset: 0, note_offset: amount });
        case 'trim': return post('trim_note_stop', { offset: amount });
      }
    };
    const pump = async () => {
      await open;
      while (sent !== wanted && !failure) {
        const a = wanted;
        try {
          await step(a);
        } catch (e) {
          failure = e;
        }
        sent = a;
      }
      posting = null;
    };

    // What the notes look like once LUNA has the final amount, found by content (new row ids).
    const expected = (amount) =>
      notes.map((r) => {
        const rel = r.tick - clipStart;
        const len = r.lengthTicks;
        if (kind === 'move') return { from: r, pitch: r.pitch, startTick: rel + amount, stopTick: rel + amount + len };
        if (kind === 'transpose') return { from: r, pitch: r.pitch + amount, startTick: rel, stopTick: rel + len };
        return { from: r, pitch: r.pitch, startTick: rel, stopTick: rel + len + amount };
      });
    // The notes the drag does not touch, as they were when it began (rewritten notes come back
    // under new ids, so they are whatever is not one of these).
    const untouched = new Map(AddOnLogic.notes(midi).filter((n) => !notes.some((r) => r.rowid === n.rowid)).map((n) => [n.rowid, n]));
    const findNotes = (want) => {
      const others = untouched;
      const claimed = new Set();
      const found = [];
      for (const w of want) {
        const hit = AddOnLogic.notes(midi).find((n) => !claimed.has(n.rowid) && !others.has(n.rowid) && n.pitch === w.pitch && n.startTick === w.startTick && n.stopTick === w.stopTick);
        if (!hit) return null;
        claimed.add(hit.rowid);
        found.push(hit);
      }
      return found;
    };

    return {
      kind,
      set(amount) {
        wanted = amount;
        if (!posting) posting = pump();
      },
      async end() {
        if (posting) await posting;
        else await open;
        finish();
        await done;
        if (failure) throw failure;
        const ids = new Map(takers.map((r) => [r.rowid, r.rowid]));
        const refresh = { refresh: () => midi.refresh() };
        if (kind === 'velocity') {
          const want = new Map(takers.map((r) => [r.rowid, valueAt(r, sent)]));
          await Luna.settle(() => takers.every((r) => {
            const now = r.kind === 'note' ? AddOnLogic.noteById(midi, r.rowid)?.velocity : midi.events.byId(String(r.rowid))?.data2;
            return now === want.get(r.rowid);
          }), 'drag', refresh);
          return ids;
        }
        if (sent === 0) {
          // Back where it started. A zero step may not replace the one before it: if LUNA
          // still shows a step, undo it, so the drag leaves nothing behind.
          const back = () => findNotes(expected(0));
          try {
            await Luna.settle(() => !!back(), 'drag', { ...refresh, timeoutMs: 800 });
          } catch {
            await session.undo();
            await Luna.settle(() => !!back(), 'drag back', refresh);
          }
          back().forEach((n, i) => ids.set(notes[i].rowid, n.rowid));
          return ids;
        }
        let found = null;
        await Luna.settle(() => !!(found = findNotes(expected(sent))), 'drag', refresh);
        found.forEach((n, i) => ids.set(notes[i].rowid, n.rowid));
        return ids;
      },
    };
  },

  // ---- Quantize (Logic's Event List: a Quantize menu and a Q button) -------------------------

  /** The Quantize menu: Off, straight values, then triplets (a note value split in three). */
  QUANTIZE: [
    { value: 'off', label: 'Off' },
    { value: '4', label: '1/4' },
    { value: '8', label: '1/8' },
    { value: '16', label: '1/16' },
    { value: '32', label: '1/32' },
    { value: '64', label: '1/64' },
    { value: '6', label: '1/4 triplet' },
    { value: '12', label: '1/8 triplet' },
    { value: '24', label: '1/16 triplet' },
    { value: '48', label: '1/32 triplet' },
  ],
  DEFAULT_QUANTIZE: '16',

  /** The grid step of a Quantize value in engine ticks (`WHOLE_NOTE / n`), or null for Off. */
  quantizeTicks(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? Luna.WHOLE_NOTE / n : null;
  },

  /**
   * A Quantize value as LUNA's grid names it (fact 273): '16' is `1_16`, '12' (1/8 triplet) is
   * `1_8` triplet. Null for Off.
   */
  quantizeGrid(value) {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) return null;
    const triplet = n % 3 === 0;
    return { grid: `1_${triplet ? (n * 2) / 3 : n}`, modifier: triplet ? 'triplet' : 'normal' };
  },

  /**
   * The edits that quantize `rows`: each note's start moves to the nearest line of LUNA's own
   * grid (Timeline.gridTicks, as LUNA's Quantize uses it), and keeps its length, as Logic's Q
   * does. As in LUNA, the lines start again at every bar and the last step of a bar is cut short
   * at the next bar line, so in an odd meter (7/8 at 1/4) a note just before the bar line goes
   * to the bar line. Halfway between two lines goes to the later one. Events and notes already
   * on the grid are left alone; a note the grid would push out of the region is kept where it
   * is (counted in `outside`). Resolves nothing: give the edits to applyEdits (one undo entry).
   */
  quantizeEdits(session, region, rows, value) {
    const step = AddOnLogic.quantizeTicks(value);
    const g = AddOnLogic.quantizeGrid(value);
    if (!step || !g) throw new EditError('Quantize: choose a value in the Quantize menu first');
    const timeline = session.musical.timeline;
    const from = region.segment.start.value;
    const to = region.segment.stop.value;
    const notes = rows.filter((r) => r.kind === 'note');
    const edits = [];
    let outside = 0;
    for (const r of notes) {
      // The lines within a step on either side: the nearest one is among them.
      const lines = timeline.gridTicks(Math.max(0, r.tick - step), r.tick + step + 1, g.grid, g.modifier);
      let tick = r.tick;
      let best = Infinity;
      for (const line of lines) {
        const d = Math.abs(line - r.tick);
        if (d < best || (d === best && line > tick)) {
          best = d;
          tick = line;
        }
      }
      if (tick === r.tick) continue;
      if (tick < from || tick >= to) {
        outside++;
        continue;
      }
      edits.push({ row: r, change: { tick } });
    }
    return { edits, skipped: rows.length - notes.length, outside, notes: notes.length };
  },

  // ---- MIDI In (Logic's Event List: play a note or turn an encoder to edit) ------------------
  //
  // The page hears MIDI keyboards through Luna.MidiInput (LUNA's `midi_events` taps, fact 125):
  // no Web MIDI, nothing recorded. Measured on LUNA 3.1.2 (2026-12-12): notes, velocity, CC,
  // aftertouch and pitch bend all arrive; LUNA also plays the notes on the selected instrument
  // track, as Logic does, and that is accepted.

  /** The input choice that listens to every keyboard (control surfaces left out). */
  ALL_KEYBOARDS: 'keyboards',

  /** Note-ons closer than this (LUNA's MIDI clock, ms) are one chord: its lowest note counts. */
  CHORD_MS: 40,

  /** An encoder turn ends after this long without a message from it: one undo entry per turn. */
  ENCODER_IDLE_MS: 400,

  /**
   * The devices MIDI In can listen to: real devices with a MIDI in that are plain MIDI devices.
   * A control surface (`midi_device_type` other than `normal`, such as `mcu`) already drives
   * LUNA, so its faders and encoders would edit the list too: it is left out.
   */
  keyboardDevices(devices) {
    return devices.filter((d) => d.isPhysical && d.inputPort && d.midiDeviceType.value === 'normal');
  },

  /** The input menu: "All keyboards", then each keyboard by name (names survive a LUNA restart). */
  midiInputChoices(devices) {
    return [
      { value: AddOnLogic.ALL_KEYBOARDS, label: 'All keyboards' },
      ...AddOnLogic.keyboardDevices(devices).map((d) => ({ value: d.name.value, label: d.name.value })),
    ];
  },

  /**
   * The devices to listen to for a saved choice: every keyboard, or the one with that name.
   * Empty when that device is not connected now.
   */
  midiInputTargets(devices, choice) {
    const keyboards = AddOnLogic.keyboardDevices(devices);
    if (choice === AddOnLogic.ALL_KEYBOARDS) return keyboards;
    return keyboards.filter((d) => d.name.value === choice);
  },

  /** MIDI In listens only while a region is shown and LUNA is not recording. */
  midiInPaused({ recording }) {
    return recording ? 'recording' : null;
  },

  /**
   * Of the note-ons played together (within CHORD_MS of the first), the one that counts: the
   * lowest. `notes` are { note, velocity, time }.
   */
  chordNote(notes) {
    if (!notes.length) return null;
    const first = Math.min(...notes.map((n) => n.time));
    const together = notes.filter((n) => n.time - first <= AddOnLogic.CHORD_MS);
    return together.reduce((low, n) => (n.note < low.note ? n : low));
  },

  /**
   * The edits a played note makes: the note under the cursor takes the played pitch, every other
   * target note moves by the same interval (a chord keeps its shape), and all take the played
   * velocity. Refused, with nothing to send, when the cursor is not on a note or when the move
   * would take a note past 0..127.
   */
  noteInEdits(cursorRow, targets, note, velocity) {
    if (!cursorRow || cursorRow.kind !== 'note') {
      throw new EditError('MIDI In: put the cursor on a note to change it by playing');
    }
    const notes = targets.filter((r) => r.kind === 'note');
    if (!notes.some((r) => r.rowid === cursorRow.rowid)) notes.unshift(cursorRow);
    const interval = note - cursorRow.pitch;
    const vel = Math.max(1, Math.min(127, velocity));
    for (const r of notes) {
      const p = r.pitch + interval;
      if (p < 0 || p > 127) throw new EditError(`MIDI In: ${AddOnLogic.noteName(r.pitch)} would go past ${p < 0 ? 'C-1' : 'G9'}`);
    }
    // The pitch only when it changes: a velocity alone stays LUNA's in-place Change Velocities.
    const edits = notes
      .map((r) => ({ row: r, change: interval ? { pitch: r.pitch + interval, velocity: vel } : { velocity: vel } }))
      .filter((e) => interval || e.change.velocity !== e.row.velocity);
    return { edits, skipped: targets.filter((r) => r.kind !== 'note').length };
  },

  /** Columns an encoder sets to its value; the others (Position, Length, Ch) it steps. */
  ENCODER_ABSOLUTE: new Set(['val', 'num']),

  /**
   * For an absolute column, the value a CC sets on `row`: Num takes it as a note number, Val as
   * the value in the row's own range (a Pitch Bend's -8192..8191 is spread over 0..127; a
   * velocity stays at least 1).
   */
  encoderValue(row, column, cc) {
    if (column === 'num') return Math.max(0, Math.min(127, cc));
    const [lo, hi] = AddOnLogic.valueRange(row);
    if (hi - lo <= 127) return Math.max(lo, Math.min(hi, cc));
    return Math.round(lo + (cc / 127) * (hi - lo));
  },

  /**
   * The drag amount an encoder asks for, from the cursor row as it was when the turn began:
   * - Val / Num: the CC value becomes the cursor row's value; every target moves by the same
   *   amount (the drag rules then clamp each row, or the group for Num);
   * - Position / Length / Ch: each CC step (the change since the last message) is one step of
   *   the column, as an arrow key.
   */
  encoderAmount(cursorRow, column, cc, { previous, amount, unit }) {
    if (AddOnLogic.ENCODER_ABSOLUTE.has(column)) {
      const now = column === 'num' ? cursorRow.pitch : cursorRow.kind === 'note' ? cursorRow.velocity : cursorRow.value;
      return AddOnLogic.encoderValue(cursorRow, column, cc) - now;
    }
    if (previous === null || previous === undefined) return amount; // the first message only sets the reference
    return amount + (cc - previous) * unit;
  },

  /**
   * True when LUNA's selection is a real range that names no MIDI region: the user selected
   * something else, so the list should let its region go. A point, an empty or inverted range
   * (written half-way), note selections and no playlist at all are not that (see main.js).
   */
  selectionMovedAway(session, region) {
    const ctx = session.context;
    const start = ctx.selectionStart.value;
    const stop = ctx.selectionStop.value;
    if (typeof start !== 'number' || typeof stop !== 'number' || stop <= start) return false;
    const playlists = AddOnLogic.selectedPlaylistUids(session);
    if (!playlists.length) return false;
    // A range on other tracks: gone, whatever notes are still listed as selected.
    if (region && !playlists.includes(region.playlist.id)) return true;
    // On the region's own track: notes selected in it only narrow the range.
    return !ctx.notes.some((p) => p.playlist_uid === region?.playlist.id && p.notes.length);
  },

  // ---- Selection, shared with LUNA's piano roll ----------------------------------------------

  /**
   * The notes of `region` that LUNA's edit selection names (`selection_notes`, what the piano
   * roll highlights), as row ids.
   */
  lunaSelectedNotes(session, region) {
    const mine = session.context.notes.filter((p) => p.playlist_uid === region.playlist.id);
    const ids = new Set();
    for (const p of mine) for (const n of p.notes) ids.add(n[3]);
    const inRegion = new Set(region.clip.midi.notes.items.map((n) => n.rowid));
    return new Set([...ids].filter((id) => inRegion.has(id)));
  },

  /**
   * Show `rowids` (notes of the region; events are skipped, LUNA's selection has no place for
   * them) as LUNA's note selection. No undo entry. With no notes, select the region again, so
   * the list keeps following it.
   */
  async selectInLuna(session, region, rowids) {
    const notes = AddOnLogic.noteTuples(region, [...rowids].map((id) => AddOnLogic.noteById(region.clip.midi, id)).filter(Boolean));
    const ctx = session.context;
    if (notes.length) return ctx.selectNotes(region.playlist.id, notes);
    await ctx.selectionNotes.set([]);
    await ctx.select({
      startTick: region.segment.start.value,
      stopTick: region.segment.stop.value,
      playlistUids: [region.playlist.id],
      trackUids: region.track ? [region.track.id] : undefined,
      focus: 'timeline',
    });
  },

  // ---- Creating, copying, pasting -------------------------------------------------------------

  /** What the "+" menu creates, in its order. */
  NEW_TYPES: [
    { type: 'note', label: 'Note' },
    { type: 'control', label: 'Control' },
    { type: 'pitchbend', label: 'Pitch Bend' },
    { type: 'aftertouch', label: 'Aftertouch' },
    { type: 'program', label: 'Program' },
  ],

  /** The CCs the Control submenu lists first, after those already in the region, in this order. */
  COMMON_CCS: [1, 2, 7, 10, 11, 64, 66, 67],

  /** A new Control's value: pedals (Sustain, Sostenuto, Soft Pedal) 127, Pan 64, Volume 100, else 0. */
  ccDefault(cc) {
    if (cc === 64 || cc === 66 || cc === 67) return 127;
    if (cc === 10) return 64;
    if (cc === 7) return 100;
    return 0;
  },

  /**
   * The "+" menu's Control submenu, in three groups without repeats: the CC numbers already in
   * `rows` (by number), the common ones (Modulation, Breath, Volume, Pan, Expression, Sustain,
   * Sostenuto, Soft Pedal), then every other named CC by number. Each { cc, label }.
   */
  ccMenu(rows = []) {
    const item = (cc) => ({ cc, label: AddOnLogic.ccName(cc) });
    const present = [...new Set(rows.filter((r) => r.type === 'control').map((r) => r.data1))].sort((a, b) => a - b);
    const seen = new Set(present);
    const common = AddOnLogic.COMMON_CCS.filter((cc) => !seen.has(cc));
    for (const cc of common) seen.add(cc);
    const others = Object.keys(CC_NAMES).map(Number).filter((cc) => !seen.has(cc)).sort((a, b) => a - b);
    return { present: present.map(item), common: common.map(item), others: others.map(item) };
  },

  /** "Other CC...": a typed number 0-127. */
  parseCcNumber(text) {
    const s = String(text).trim();
    if (!/^\d+$/.test(s) || Number(s) > 127) throw new EditError('CC number: enter 0 to 127');
    return Number(s);
  },

  /**
   * A new row of `type` with its default values, as a clipboard item at offset 0: a Note C3
   * (48, middle C is C4) velocity 100 a sixteenth long; a Control of number `cc` (Sustain by
   * default) at {@link ccDefault}; Pitch Bend 0 (the centre); Aftertouch 64; Program 0.
   * `channel` 0-15.
   */
  newItem(type, channel = 0, cc = 64) {
    const ch = channel & 0x0f;
    switch (type) {
      case 'note': return { kind: 'note', offset: 0, pitch: 48, velocity: 100, lengthTicks: AddOnLogic.SIXTEENTH(), channel: ch };
      case 'control': return { kind: 'event', offset: 0, status: 0xb0 | ch, data1: cc & 0x7f, data2: AddOnLogic.ccDefault(cc & 0x7f) };
      case 'pitchbend': return { kind: 'event', offset: 0, status: 0xe0 | ch, ...AddOnLogic.pitchBendBytes(0) };
      case 'aftertouch': return { kind: 'event', offset: 0, status: 0xd0 | ch, data1: 64, data2: 64 };
      case 'program': return { kind: 'event', offset: 0, status: 0xc0 | ch, data1: 0, data2: 0 };
      default: throw new EditError(`Cannot create a ${type}`);
    }
  },

  /**
   * Rows as clipboard items: each at its offset from the first row, notes with their length,
   * events with their raw bytes. SysEx and notes with no end cannot be added back: counted in
   * `skipped`. `span` is how far the items reach (the last note's end or the last event).
   */
  copyItems(rows) {
    const sorted = [...rows].sort((a, b) => a.tick - b.tick);
    const items = [];
    let skipped = 0;
    const base = sorted[0]?.tick ?? 0;
    for (const r of sorted) {
      const offset = r.tick - base;
      if (r.kind === 'note') {
        if (r.lengthTicks === undefined) skipped++;
        else items.push({ kind: 'note', offset, pitch: r.pitch, velocity: r.velocity, lengthTicks: r.lengthTicks, channel: r.channel });
      } else if (r.type === 'sysex' || typeof r.statusByte !== 'number') {
        skipped++;
      } else {
        items.push({ kind: 'event', offset, status: r.statusByte, data1: r.data1, data2: r.data2 ?? 0 });
      }
    }
    return { items, skipped };
  },

  /**
   * Where Duplicate puts the copy, as an offset from the first selected row: right after the
   * selection, that is after its last note's end, and at least one grid step after its last
   * event (so a copied event never lands on its original).
   */
  duplicateOffset(items, step) {
    let reach = 0;
    for (const it of items) reach = Math.max(reach, it.kind === 'note' ? it.offset + it.lengthTicks : it.offset + step);
    return Math.max(reach, step);
  },

  /**
   * Add clipboard items at `at` (absolute tick of offset 0) in ONE `add_midi` post: one undo
   * entry ("Add MIDI", measured on LUNA 3.1.2.4699, notes and every event type together). Items
   * that would start outside the region are left out and counted in `skipped`. Resolves to
   * { ids, skipped }: the new rows' ids, in item order, once LUNA shows them.
   */
  async addItems(session, region, items, at) {
    const { clip, segment } = region;
    const midi = clip.midi;
    const clipStart = clip.start.value ?? 0;
    const from = segment.start.value;
    const to = segment.stop.value;
    const inside = items.filter((it) => Number.isInteger(at + it.offset) && at + it.offset >= from && at + it.offset < to);
    const skipped = items.length - inside.length;
    if (!inside.length) {
      throw new EditError(items.length === 1 ? 'Put the playhead inside the region first' : 'Nothing to add here: every row would fall outside the region');
    }
    const byte = (v, lo = 0) => Math.max(lo, Math.min(127, Math.round(v)));
    const wanted = inside.map((it) => {
      const tick = at + it.offset - clipStart;
      if (it.kind === 'note') {
        return { kind: 'note', tick, stopTick: tick + Math.max(D(), it.lengthTicks), pitch: byte(it.pitch), velocity: byte(it.velocity, 1), channel: it.channel & 0x0f };
      }
      return { kind: 'event', tick, status: it.status & 0xff, data1: byte(it.data1), data2: byte(it.data2 ?? 0) };
    });
    const events = wanted.flatMap((w) => w.kind === 'note'
      ? [{ tick: w.tick, status: 0x90 | w.channel, data1: w.pitch, data2: w.velocity }, { tick: w.stopTick, status: 0x80 | w.channel, data1: w.pitch, data2: 0 }]
      : [{ tick: w.tick, status: w.status, data1: w.data1, data2: w.data2 }]);
    const before = new Set([...midi.notes.items.map((n) => n.rowid), ...midi.events.items.map((e) => e.rowid)]);
    await clip.addMidi(events);

    const find = () => {
      const claimed = new Set();
      const ids = [];
      for (const w of wanted) {
        const hit = w.kind === 'note'
          ? AddOnLogic.notes(midi).find((n) => !before.has(n.rowid) && !claimed.has(n.rowid) && n.pitch === w.pitch && n.channel === w.channel && n.startTick === w.tick && n.stopTick === w.stopTick)
          : midi.events.items.find((e) => !before.has(e.rowid) && !claimed.has(e.rowid) && e.status === w.status && e.data1 === w.data1 && e.data2 === w.data2 && e.tick === w.tick);
        if (!hit) return null;
        claimed.add(hit.rowid);
        ids.push(hit.rowid);
      }
      return ids;
    };
    let ids = null;
    await Luna.settle(() => !!(ids = find()), 'add events', { refresh: () => midi.refresh() });
    return { ids, skipped };
  },

  // ---- Advanced filters ---------------------------------------------------------------------------

  /** The "More filters" settings as the page stores them: empty strings and nulls filter nothing. */
  DEFAULT_ADVANCED: { cc: null, channel: null, noteFrom: '', noteTo: '', valFrom: '', valTo: '', locators: false },

  /**
   * A multiple choice (the CC and channel filters) made safe: `null` is All (no filter), `[]` is
   * None, otherwise the chosen values, sorted, each once. A single number is how 1.0.1 stored
   * its one choice: it becomes a list of one. Every value chosen is All again.
   */
  normalizeChoice(v, max) {
    const ok = (n) => Number.isInteger(n) && n >= 0 && n <= max;
    let list;
    if (ok(v)) list = [v];
    else if (Array.isArray(v)) list = [...new Set(v.filter(ok))].sort((a, b) => a - b);
    else return null;
    return list.length === max + 1 ? null : list;
  },

  /** The closed menu of a multiple choice: "CC" for All, "CC (2)" for two values, "CC (0)" for None. */
  choiceLabel(name, list) {
    return list === null ? name : `${name} (${list.length})`;
  },

  /** Stored advanced filters, made safe: unknown keys dropped, bad values reset. */
  normalizeAdvanced(v) {
    const out = { ...AddOnLogic.DEFAULT_ADVANCED };
    if (!v || typeof v !== 'object') return out;
    out.cc = AddOnLogic.normalizeChoice(v.cc, 127);
    out.channel = AddOnLogic.normalizeChoice(v.channel, 15);
    for (const k of ['noteFrom', 'noteTo', 'valFrom', 'valTo']) if (typeof v[k] === 'string') out[k] = v[k];
    out.locators = v.locators === true;
    return out;
  },

  /**
   * The advanced filters ready to apply: note and value bounds parsed (a field that does not
   * parse filters nothing and is named in `errors`), and how many filters are on.
   */
  compileAdvanced(adv) {
    const a = AddOnLogic.normalizeAdvanced(adv);
    const errors = {};
    const parse = (key, fn) => {
      const text = a[key].trim();
      if (!text) return null;
      try {
        return fn(text);
      } catch (e) {
        errors[key] = e.message;
        return null;
      }
    };
    const value = (text) => {
      if (!/^[-+−]?\d+$/.test(text)) throw new EditError(`Val: "${text}" is not a whole number`);
      return Number(text.replace('−', '-'));
    };
    const c = {
      cc: a.cc,
      channel: a.channel,
      noteLo: parse('noteFrom', AddOnLogic.parseNote),
      noteHi: parse('noteTo', AddOnLogic.parseNote),
      valLo: parse('valFrom', value),
      valHi: parse('valTo', value),
      locators: a.locators,
      errors,
    };
    c.count = [c.cc !== null, c.channel !== null, c.noteLo !== null || c.noteHi !== null, c.valLo !== null || c.valHi !== null, c.locators].filter(Boolean).length;
    return c;
  },

  /**
   * Whether `row` passes the advanced filters (compiled). They combine (all must pass):
   * - CC numbers: Control rows of numbers not chosen are hidden (other types are not Control:
   *   kept); None hides every Control row;
   * - channels: rows on channels not chosen are hidden, and SysEx (no channel); None hides all;
   * - note range: notes and Poly AT outside it are hidden (other rows have no note: kept);
   * - Val range: rows whose Val is outside it are hidden, and SysEx (no value); a note's Val is
   *   its velocity, a Pitch Bend's its -8192..8191 value;
   * - locators only: rows outside LUNA's locators [start, end) are hidden; none when unset.
   */
  passesAdvanced(row, c, locators) {
    if (!c) return true;
    if (c.cc !== null && row.type === 'control' && !c.cc.includes(row.data1)) return false;
    if (c.channel !== null && (row.type === 'sysex' || !c.channel.includes(row.channel))) return false;
    const pitch = row.kind === 'note' ? row.pitch : row.type === 'polyat' ? row.data1 : null;
    if (pitch !== null && ((c.noteLo !== null && pitch < c.noteLo) || (c.noteHi !== null && pitch > c.noteHi))) return false;
    if (c.valLo !== null || c.valHi !== null) {
      const v = row.kind === 'note' ? row.velocity : row.type === 'sysex' ? null : row.value;
      if (v === null || v === undefined) return false;
      if ((c.valLo !== null && v < c.valLo) || (c.valHi !== null && v > c.valHi)) return false;
    }
    if (c.locators) {
      if (!locators || !(locators.stop > locators.start)) return false;
      if (row.tick < locators.start || row.tick >= locators.stop) return false;
    }
    return true;
  },

  /** Rows that the type buttons and the advanced filters let through. */
  filterRows(rows, hidden, compiled = null, locators = null) {
    return rows.filter((r) => !hidden.has(r.type) && AddOnLogic.passesAdvanced(r, compiled, locators));
  },

  /** Every CC number with its name, for the CC filter menu: "64 Sustain", "20 CC 20". */
  ccOptions() {
    return Array.from({ length: 128 }, (_, n) => ({ value: n, label: CC_NAMES[n] ? `${n} ${CC_NAMES[n]}` : `${n}` }));
  },

  // ---- CC shortcuts ----------------------------------------------------------------------------
  //
  // The row of CC buttons beside the type buttons. They have no state of their own: a button is
  // lit when its number is in the CC filter (`advanced.cc`), the list More filters shows too.

  /** The CC numbers of the shortcut buttons, until the user replaces some. */
  DEFAULT_CC_SHORTCUTS: [1, 2, 7, 10, 11, 64],

  /** Whether `v` is a usable set of shortcuts: as many as the default, each a CC number, no repeat. */
  isCcShortcuts(v) {
    return Array.isArray(v) && v.length === AddOnLogic.DEFAULT_CC_SHORTCUTS.length && new Set(v).size === v.length && v.every((n) => Number.isInteger(n) && n >= 0 && n <= 127);
  },

  /** A CC number on a button: "Mod", "Cutoff", or "CC 20" when no name is short enough. */
  ccShortName(cc) {
    const name = CC_SHORT[cc] ?? CC_NAMES[cc];
    return name && name.length <= 7 ? name : `CC ${cc}`;
  },

  /** The shortcuts with button `index` showing `cc`; a number another button has swaps places. */
  replaceCcShortcut(list, index, cc) {
    const out = [...list];
    const other = out.indexOf(cc);
    if (other >= 0) out[other] = out[index];
    out[index] = cc;
    return out;
  },

  /**
   * The CC filter once `cc` is switched on or off. From All (`null`), switching one on shows it
   * alone; switching the last one off goes back to All.
   */
  toggleCc(list, cc) {
    const next = new Set(list ?? []);
    if (!next.delete(cc)) next.add(cc);
    return next.size ? AddOnLogic.normalizeChoice([...next], 127) : null;
  },

  /**
   * The chip beside the CC shortcuts: with few numbers shown, those without a button (`+`); with
   * most shown, those hidden without a button (`−`). All and None: no number.
   */
  ccExtra(list, shortcuts) {
    if (list === null || !list.length) return { sign: '+', numbers: [] };
    const has = new Set(shortcuts);
    if (list.length <= 64) return { sign: '+', numbers: list.filter((n) => !has.has(n)) };
    const shown = new Set(list);
    return { sign: '−', numbers: Array.from({ length: 128 }, (_, n) => n).filter((n) => !shown.has(n) && !has.has(n)) };
  },

  // ---- Filters ---------------------------------------------------------------------------------

  /** The Event List's filter buttons, in Logic's order: the full name, and the button's short one. */
  FILTERS: [
    { type: 'note', label: 'Notes', short: 'Notes' },
    { type: 'control', label: 'Control', short: 'Ctrl' },
    { type: 'aftertouch', label: 'Aftertouch', short: 'AT' },
    { type: 'polyat', label: 'Poly AT', short: 'Poly' },
    { type: 'pitchbend', label: 'Pitch Bend', short: 'Bend' },
    { type: 'program', label: 'Program', short: 'Prog' },
    { type: 'sysex', label: 'SysEx', short: 'SysEx' },
  ],

  /**
   * Where the playhead line goes among `rows` (sorted by tick): the number of rows at or before
   * `tick`, so the line sits after every event the playhead has reached. 0 puts it above the
   * first row, rows.length below the last.
   */
  playheadIndex(rows, tick) {
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].tick <= tick) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  },

  /** "5 notes · 4 events". */
  countText(rows) {
    const notes = rows.filter((r) => r.kind === 'note').length;
    const events = rows.length - notes;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    return `${plural(notes, 'note')} · ${plural(events, 'event')}`;
  },

  /** The filter types that have at least one row. */
  presentTypes(rows) {
    return new Set(rows.map((r) => r.type));
  },

  /** Rows whose type is not hidden. SysEx has no button and always shows. */
  visibleRows(rows, hidden) {
    return rows.filter((r) => !hidden.has(r.type));
  },

  /** The velocity bar's hue (degrees): blue when soft, then green, yellow, orange, and red at 127. */
  velocityHue(velocity) {
    const stops = [[0, 220], [25, 205], [50, 130], [72, 52], [100, 28], [127, 0]]; // [velocity, hue]
    const v = Math.max(0, Math.min(127, velocity));
    const i = stops.findIndex(([top]) => v <= top);
    if (i === 0) return stops[0][1];
    const [[v0, h0], [v1, h1]] = [stops[i - 1], stops[i]];
    return Math.round(h0 + ((h1 - h0) * (v - v0)) / (v1 - v0));
  },

  // ---- Audition: hear a note from the list ------------------------------------------------------

  /** A note is heard for its own length, at most this long... */
  AUDITION_MAX_MS: 500,
  /** ...and at least this long, so an instrument has time to start a very short one. */
  AUDITION_MIN_MS: 30,

  /** While a drag changes the velocity, a note is heard at most once in this time. */
  AUDITION_EVERY_MS: 150,

  /** How long to hold an auditioned note, in milliseconds (the longest when it has no end). */
  auditionMs(timeline, row) {
    const { AUDITION_MIN_MS: min, AUDITION_MAX_MS: max } = AddOnLogic;
    if (typeof row.lengthTicks !== 'number') return max;
    try {
      const ms = (timeline.seconds(row.tick + row.lengthTicks) - timeline.seconds(row.tick)) * 1000;
      return Number.isFinite(ms) ? Math.max(min, Math.min(max, ms)) : max;
    } catch {
      return max; // the tempo map is not loaded
    }
  },

  /**
   * Play (or release) a note live on a track, through its instrument: nothing is written to a clip
   * and LUNA records no undo step (SDK fact 108). Posted raw, because SendMidi.sendMidi always
   * sets `record_enabled`, which also plays the note on every record-enabled track, and
   * sendNoteToTracks, which can leave it off, only sends on channel 1.
   */
  sendLiveNote(client, { sessionUid, trackUid, channel, pitch, velocity }, on) {
    return client.raw.post('/sessions/send_midi', {
      session_uid: sessionUid,
      track_uid: trackUid,
      byte_0: (on ? 0x90 : 0x80) | channel,
      byte_1: pitch,
      byte_2: on ? Math.max(1, velocity) : 0, // a note-on of velocity 0 would be a note-off
      record_enabled: false,
    });
  },

  // ---- Settings that outlive an update ---------------------------------------------------------
  //
  // An update of the Add On starts with empty web storage (docs/MANIFEST.md, "Keeping data across
  // updates"). The page keeps reading and writing its settings in localStorage, as before, and
  // mirrors them as one object, `settings`, in luna.storage.context(SETTINGS_CONTEXT), kept in
  // LUNA's preferences on this computer.

  /** The luna.storage context: the Add On's id. */
  SETTINGS_CONTEXT: 'com.denisb3142.midi-list-editor',

  /** The remembered settings, by their localStorage name. */
  SETTINGS: ['grid', 'followLuna', 'snap', 'display', 'lengthMode', 'hidden', 'advanced', 'catch', 'sync', 'collapsed', 'quantize', 'midiInput', 'midiInCc', 'midiAdvance', 'moreOpen', 'widths', 'ccShortcuts', 'helpOpen', 'audition'],

  /** JSON with object keys sorted, to compare values whatever order LUNA gives their keys back in. */
  stableJson(value) {
    const sort = (v) => {
      if (Array.isArray(v)) return v.map(sort);
      if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
      return v;
    };
    return JSON.stringify(sort(value));
  },

  /**
   * What to do once connected, from this page's settings (`local`), LUNA's copy (`remote`, the
   * stored object or undefined) and whether a local change has not reached LUNA yet (`unsent`):
   * - 'push': LUNA's copy is missing, older or partial: send ours.
   * - 'adopt': LUNA's copy differs (an update, or another install wrote it): take it.
   * - 'none': they agree.
   * A change made here that has not reached LUNA yet always wins.
   */
  settingsPlan(local, remote, unsent) {
    const names = AddOnLogic.SETTINGS;
    const has = (o, n) => Object.prototype.hasOwnProperty.call(o, n) && o[n] !== undefined && o[n] !== null;
    const anyLocal = names.some((n) => has(local, n));
    if (unsent) return 'push';
    if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return anyLocal ? 'push' : 'none';
    const differs = names.some((n) => has(remote, n) && AddOnLogic.stableJson(remote[n]) !== AddOnLogic.stableJson(local[n]));
    if (differs) return 'adopt';
    return names.some((n) => has(local, n) && !has(remote, n)) ? 'push' : 'none';
  },

  /** The known settings of LUNA's copy, without anything else stored beside them. */
  knownSettings(remote) {
    const out = {};
    if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return out;
    for (const n of AddOnLogic.SETTINGS) if (remote[n] !== undefined && remote[n] !== null) out[n] = remote[n];
    return out;
  },
};

globalThis.AddOnLogic = AddOnLogic;
