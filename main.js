// MIDI List Editor: DOM wiring. Connects to LUNA, follows the focused session and LUNA's
// selection, renders the notes and events of the selected MIDI region as logic.js computes
// them, and lets the user select and edit them in place. Every edit, of one row or many, is one
// call into AddOnLogic.applyEdits, which LUNA records as one undo step (Cmd+Z in LUNA).
//
// Selection: click, Shift+click (range), Cmd+click (add/remove), Cmd+A. Selected notes are
// mirrored to LUNA's note selection (what its piano roll highlights) and follow it back.
//
// Mouse drag, as in Logic's Event List: hold on a value and drag up or down (Shift: larger
// steps, Option: finer). All target rows move by the same amount; LUNA follows live when one
// command can express a step, and the whole drag is one undo entry either way.
//
// MIDI In, as in Logic's Event List: a note played on a MIDI keyboard gives the note under the
// cursor its pitch and velocity (other selected notes move by the same interval); the learned
// encoder sets or steps the value under the cursor, one undo entry per turn. Paused while LUNA
// records; heard through LUNA's selected instrument track, as in Logic.

const $ = (id) => document.getElementById(id);
const KEY = (name) => `com.denisb3142.midi-list-editor.${name}`;
const COLUMNS = ['position', 'status', 'ch', 'num', 'val', 'length'];

let luna;
let session;
let sessionReleases = [];
let regionReleases = [];
const releaseAll = (list) => {
  for (const u of list.splice(0)) u();
};

let region = null;
let allRows = []; // every row of the region
let rows = []; // the rows the filters let through, in table order
let lookup = 0; // drops a stale lookup when the selection moves on before it resolves

// The grid the user picked ({ value, modifier }, LUNA's names), and whether to follow LUNA's
// GRID and SNAP instead. `division` and `snapOn` are what is in effect: the user's, or LUNA's.
let gridSetting = load('grid', { ...AddOnLogic.DEFAULT_DIVISION }, AddOnLogic.isGrid);
let followLuna = load('followLuna', false, (v) => typeof v === 'boolean');
// Snap off (free mode): arrows and drags move Position and Length by one tick, not a grid step.
let snapSetting = load('snap', true, (v) => typeof v === 'boolean');
let division = gridSetting;
let snapOn = snapSetting;
let lunaGrid = null; // LUNA's { grid, snap, adaptive }, while a session is bound
// How Position and Length read: 'sixteenths' (bar beat 1/16 tick) or 'ticks' (bar beat tick).
let display = load('display', AddOnLogic.DEFAULT_DISPLAY, (v) => AddOnLogic.DISPLAYS.some((d) => d.value === v));
// The last column: the note's 'length', or its 'end' position (Logic's End).
let lengthMode = load('lengthMode', 'length', (v) => AddOnLogic.LENGTH_MODES.some((m) => m.value === v));
let hidden = new Set(load('hidden', [], Array.isArray));
// "More filters": CC number, channel, note range, Val range, locators only. Remembered.
let advanced = AddOnLogic.normalizeAdvanced(load('advanced', null, (v) => v && typeof v === 'object'));
let compiled = AddOnLogic.compileAdvanced(advanced);
// The CC numbers on the shortcut buttons, remembered.
let ccShortcuts = load('ccShortcuts', AddOnLogic.DEFAULT_CC_SHORTCUTS, AddOnLogic.isCcShortcuts);
// Copied rows (Cmd+C): clipboard items with offsets from the first row; kept while the page is open.
let clipboard = null;
// Catch (as in Logic): scroll the list to keep the playhead line in view. A manual scroll or an
// edit pauses it until the button is pressed again; the pause is not remembered.
let catchOn = load('catch', true, (v) => typeof v === 'boolean');
let catchPaused = false;
let syncOn = load('sync', true, (v) => typeof v === 'boolean');

// Selection: row ids, the Shift+click anchor, and the cursor cell { rowid, column }.
let selected = new Set();
let anchor = null;
let picked = null;
let beforeClick = null; // the selection as it was before the first click of a double-click

let editor = null; // the open text field: { rowid, column, input }
let pending = null; // a mouse press that may become a drag: { y, rowid, column, collapse }
let drag = null; // the drag in progress
// An edit in flight. While it runs the SDK borrows LUNA's selection, so selection changes are
// ignored until it is done, and arrow presses queue up in `steps`.
let busy = false;
let steps = [];
let stepping = false; // the loop that empties `steps` is running
let syncing = false; // writing our selection to LUNA
let syncRun = null; // that write, as a promise
let syncAgain = null; // { force }: the selection changed meanwhile, write it again after
// Hidden (panel or window closed, page in the background): the page lets go of LUNA, see suspend().
let suspended = false;
let suspendWanted = false; // hidden while an edit was running: suspend once it is done
let generation = 0; // bumps on each suspend, so work started before it stops there
let keys = null; // LUNA's shortcuts, bound to the connection
let lunaReleases = []; // the connection's own subscriptions
let stash = null; // the selection and scroll kept over a pause, to put back on resume
let followPending = false; // LUNA's selection moved while we were writing ours: look again after
let lastSynced = null; // the note selection (sorted row ids) LUNA and the list last agreed on

// The settings and the filters folded away (only the title and the column headers stay), remembered.
let collapsed = load('collapsed', false, (v) => typeof v === 'boolean');

// The help on clicks and shortcuts below the list (the "?" button): hidden at first, remembered.
let helpOpen = load('helpOpen', false, (v) => typeof v === 'boolean');

// Audition (the loudspeaker button): selected notes, and notes whose Num or Val changes, are heard; remembered.
let auditionOn = load('audition', true, (v) => typeof v === 'boolean');
let sounding = null; // the auditioned note being held: { client, note, timer }

// Quantize (the Q button): the grid it snaps note starts to, remembered.
let quantize = load('quantize', AddOnLogic.DEFAULT_QUANTIZE, (v) => AddOnLogic.QUANTIZE.some((q) => q.value === v));

// MIDI In. Off at each opening; the input, the learned encoder CC and Step are remembered.
let midiOn = false;
let midiChoice = load('midiInput', AddOnLogic.ALL_KEYBOARDS, (v) => typeof v === 'string' && v.length > 0);
let learnedCc = load('midiInCc', null, (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 127));
// The Step Input option, called Advance until 1.0.7: its setting keeps that name, so a saved choice stays.
let stepOn = load('midiAdvance', false, (v) => typeof v === 'boolean');
let learning = false;
let recording = false; // LUNA's session is recording: MIDI In pauses
let midiInput = null; // Luna.MidiInput, per connection
let midiStops = []; // one listener per device listened to
let midiListening = null; // the choice listened to now, or null
let midiMissing = false; // the chosen keyboard is not connected
let chordBuffer = []; // note-ons arriving together
let chordTimer = null;
let pendingNotes = []; // played notes waiting for the edit in flight (only the last one, without Step)
let applyingNotes = false; // applyPlayedNotes() is at work
let encoderTimer = null; // ends an encoder turn after a pause

function load(name, fallback, ok) {
  try {
    const raw = localStorage.getItem(KEY(name));
    if (raw !== null) {
      const v = JSON.parse(raw);
      if (ok(v)) return v;
    }
  } catch {}
  return fallback;
}
function save(name, value) {
  try {
    localStorage.setItem(KEY(name), JSON.stringify(value));
    localStorage.setItem(UNSENT, '1');
  } catch {}
  settingsEdits++;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => pushSettings(), PUSH_MS);
}

// ---- Settings that outlive an update (AddOnLogic.settingsPlan) -------------------------------
//
// localStorage stays the page's working copy (read synchronously at load). Each change is also
// sent to luna.storage, at most every PUSH_MS since LUNA writes each value to disk at once. A
// change not sent yet (page hidden, LUNA gone, closed within PUSH_MS) is marked UNSENT and sent
// at the next connection. When LUNA's copy differs at connection (after an update, the new
// install's web storage is empty), the page takes it into localStorage and reloads once.

const UNSENT = KEY('settingsUnsent');
const ADOPTED = KEY('settingsAdopted'); // sessionStorage: this tab already reloaded to adopt
const PUSH_MS = 500;
let pushTimer = null;
let settingsEdits = 0;

function localSettings() {
  const out = {};
  for (const name of AddOnLogic.SETTINGS) {
    try {
      const raw = localStorage.getItem(KEY(name));
      if (raw !== null) out[name] = JSON.parse(raw);
    } catch {}
  }
  return out;
}

async function pushSettings(client = luna) {
  clearTimeout(pushTimer);
  pushTimer = null;
  if (!client) return;
  const edits = settingsEdits;
  try {
    await client.storage.context(AddOnLogic.SETTINGS_CONTEXT).set('settings', localSettings());
    if (edits === settingsEdits) localStorage.removeItem(UNSENT);
  } catch {}
}

/** At connection: agree with LUNA's copy of the settings (see AddOnLogic.settingsPlan). */
async function syncSettings(client) {
  let remote;
  try {
    remote = await client.storage.context(AddOnLogic.SETTINGS_CONTEXT).get('settings');
  } catch {
    return;
  }
  if (luna !== client) return;
  let unsent = false;
  try {
    unsent = localStorage.getItem(UNSENT) === '1';
  } catch {}
  const plan = AddOnLogic.settingsPlan(localSettings(), remote, unsent);
  let adopted = false;
  try {
    adopted = sessionStorage.getItem(ADOPTED) === '1';
    if (plan !== 'adopt') sessionStorage.removeItem(ADOPTED);
  } catch {}
  // Adopted once already in this tab and still not equal: keep ours rather than reload again.
  if (plan === 'push' || (plan === 'adopt' && adopted)) return pushSettings(client);
  if (plan !== 'adopt') return;
  try {
    for (const [name, value] of Object.entries(AddOnLogic.knownSettings(remote))) localStorage.setItem(KEY(name), JSON.stringify(value));
    sessionStorage.setItem(ADOPTED, '1');
  } catch {
    return;
  }
  location.reload();
}

function setStatus(text) {
  $('status').textContent = text;
  $('status').title = text; // whole, when a narrow bar cuts it
}

let messageTimer;
function showMessage(text, isError = true) {
  const el = $('message');
  el.textContent = text;
  el.className = isError ? 'error' : '';
  el.hidden = !text;
  clearTimeout(messageTimer);
  if (text) messageTimer = setTimeout(() => (el.hidden = true), 4000);
}

function setBusy(on) {
  busy = on;
  document.body.classList.toggle('busy', on);
}

const rowById = (id) => allRows.find((r) => r.rowid === id);

// ---- Rendering --------------------------------------------------------------------------------

function renderFilters() {
  const present = AddOnLogic.presentTypes(allRows);
  for (const btn of $('filters').querySelectorAll('button')) {
    const type = btn.dataset.type;
    btn.classList.toggle('present', present.has(type));
    btn.setAttribute('aria-pressed', String(!hidden.has(type)));
    // The tooltip says what the look says: in the region or not, shown or hidden.
    const label = btn.dataset.label ?? btn.textContent;
    const where = present.has(type) ? 'in this region' : 'not in this region';
    btn.title = hidden.has(type)
      ? `${label}: hidden (grey), ${where}. Click to show.`
      : `${label}: shown (${present.has(type) ? 'yellow' : 'yellow outline'}), ${where}. Click to hide.`;
  }
  paintCcShortcuts();
}

function showEmpty(message) {
  allRows = [];
  rows = [];
  $('region').textContent = '';
  $('count').textContent = '';
  $('rows').replaceChildren();
  $('empty').textContent = message;
  $('empty').hidden = false;
  $('table').hidden = true;
  renderFilters();
  placePlayhead();
}

/** LUNA's locators (the loop range), or null with no session. */
function locators() {
  const t = session?.transport;
  if (!t) return null;
  const start = t.loopStart.value;
  const stop = t.loopStop.value;
  return typeof start === 'number' && typeof stop === 'number' ? { start, stop } : null;
}

/** The region's rows, and those the type buttons and More filters let through. */
function computeRows() {
  const all = AddOnLogic.rows(session, region, display, lengthMode);
  return { all, shown: AddOnLogic.filterRows(all, hidden, compiled, locators()) };
}

function emptyText() {
  if (!allRows.length) return 'This region has no events.';
  if (compiled.locators && !(locators()?.stop > locators()?.start)) return "No rows: Locators only is on, and LUNA's locators are not set.";
  if (compiled.count) return 'No row matches the filters. Reset More filters to see them all.';
  return 'Every type in this region is hidden by the filters.';
}

function render() {
  // Never rebuild under an open text field (it would throw away what the user is typing) or
  // under a drag (its rows show the preview; the drag renders when it ends).
  if (editor || drag || suspended) return;
  if (!region) return showEmpty('Select a MIDI region in the Timeline.');
  ({ all: allRows, shown: rows } = computeRows());
  const trackName = region.track?.name.value ?? '';
  const clipName = region.clip.name.value ?? '';
  $('region').textContent = [trackName, clipName].filter(Boolean).join(' · ');
  $('count').textContent = AddOnLogic.countText(allRows);
  renderFilters();

  // Mid-edit a note is briefly gone (rewritten under a new row id): keep it for runEdits.
  if (!busy) {
    const ids = new Set(rows.map((r) => r.rowid));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    if (picked && !ids.has(picked.rowid)) picked = null;
    if (anchor !== null && !ids.has(anchor)) anchor = null;
  }

  if (!rows.length) {
    $('rows').replaceChildren();
    $('table').hidden = true;
    $('empty').textContent = emptyText();
    $('empty').hidden = false;
    placePlayhead();
    return;
  }
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.dataset.rowid = String(row.rowid);
    tr.classList.add(row.kind);
    if (row.muted) tr.classList.add('muted');
    if (selected.has(row.rowid)) tr.classList.add('selected');
    // M: a click mutes or unmutes a note (LUNA's SDK mutes notes only). Not a column of the
    // cursor: arrows and Tab skip it.
    const m = document.createElement('td');
    m.className = 'mute';
    m.dataset.column = 'mute';
    m.textContent = row.muted ? 'M' : '';
    m.classList.toggle('on', !!row.muted);
    if (row.kind === 'note') m.classList.add('editable');
    m.title = row.kind === 'note' ? (row.muted ? 'Muted: click to unmute' : 'Click to mute') : row.muted ? 'Muted in LUNA' : 'Only notes can be muted from the list';
    tr.appendChild(m);
    for (const column of COLUMNS) {
      const td = document.createElement('td');
      td.className = column;
      td.dataset.column = column;
      td.textContent = row[column];
      if (row.titles?.[column]) td.title = row.titles[column];
      if (column === 'val' && row.kind === 'note') setVelocityBar(td, row.velocity);
      if (row.editable.includes(column)) td.classList.add('editable');
      if (picked && picked.rowid === row.rowid && picked.column === column) td.classList.add('picked');
      tr.appendChild(td);
    }
    frag.appendChild(tr);
  }
  $('rows').replaceChildren(frag);
  $('empty').hidden = true;
  $('table').hidden = false;
  noteOwnScroll(); // a shorter table may have moved the scroll: not the user
  placePlayhead();
}

/** The bar behind a note's velocity: as long as the velocity is high (127 = full cell), and coloured by it. */
function setVelocityBar(td, velocity) {
  td.classList.add('velocity');
  td.style.setProperty('--vel', `${Math.round((velocity / 127) * 1000) / 10}%`);
  td.style.setProperty('--vel-hue', String(AddOnLogic.velocityHue(velocity)));
}

/** Repaint selection and cursor without rebuilding the table. */
function paintSelection({ scroll = false } = {}) {
  for (const tr of $('rows').children) {
    const id = Number(tr.dataset.rowid);
    tr.classList.toggle('selected', selected.has(id));
    for (const td of tr.children) td.classList.toggle('picked', !!picked && picked.rowid === id && picked.column === td.dataset.column);
  }
  if (scroll && picked) revealRow(picked.rowid);
  const n = selected.size;
  $('selection').textContent = n > 1 ? `${n} selected` : '';
}

function cellFor(rowid, column) {
  return $('rows').querySelector(`tr[data-rowid="${rowid}"] td[data-column="${column}"]`);
}

// ---- Selection ----------------------------------------------------------------------------------

function selectionChanged(opts) {
  ensureSorted();
  paintSelection(opts);
  syncToLuna();
}

/**
 * The table always shows the rows in position order once an edit is over: if what is drawn is
 * not in the order the region's rows sort to (a redraw was skipped while a field or a drag was
 * open), draw it again.
 */
function ensureSorted() {
  if (editor || drag || !region) return;
  const drawn = [...$('rows').children].map((tr) => Number(tr.dataset.rowid));
  const sorted = computeRows().shown.map((r) => r.rowid);
  if (drawn.length !== sorted.length || drawn.some((id, i) => id !== sorted[i])) render();
}

function selectOnly(rowid, column) {
  selected = new Set([rowid]);
  anchor = rowid;
  picked = { rowid, column };
  selectionChanged();
}

function toggleRow(rowid, column) {
  if (selected.has(rowid)) selected.delete(rowid);
  else selected.add(rowid);
  anchor = rowid;
  picked = { rowid, column };
  selectionChanged();
}

function selectRange(rowid, column) {
  const from = rows.findIndex((r) => r.rowid === (anchor ?? rowid));
  const to = rows.findIndex((r) => r.rowid === rowid);
  const [a, b] = from <= to ? [from, to] : [to, from];
  selected = new Set(rows.slice(Math.max(a, 0), b + 1).map((r) => r.rowid));
  picked = { rowid, column };
  selectionChanged();
}

function selectAll() {
  selected = new Set(rows.map((r) => r.rowid));
  if (!picked && rows.length) picked = { rowid: rows[0].rowid, column: 'position' };
  selectionChanged();
}

function clearSelection() {
  selected = new Set();
  picked = null;
  anchor = null;
  selectionChanged();
}

/** The rows an edit of `rowid` applies to: the whole selection when the row is part of one. */
function targetsFor(rowid) {
  if (selected.has(rowid) && selected.size > 1) return rows.filter((r) => selected.has(r.rowid));
  const row = rowById(rowid);
  return row ? [row] : [];
}

const noteKey = (ids) => JSON.stringify([...ids].sort((a, b) => a - b));

/**
 * Mirror the selected notes to LUNA's note selection (its piano roll). One write is several
 * messages, so two at once could mix and leave LUNA on the older selection: a change made during
 * a write waits for its end. Resolves once LUNA has the latest selection.
 */
function syncToLuna({ force = false } = {}) {
  if (!syncOn || busy || !region) return Promise.resolve();
  if (syncRun) {
    syncAgain = { force: force || !!syncAgain?.force };
    return syncRun;
  }
  syncRun = writeSelection(force);
  return syncRun;
}

async function writeSelection(force) {
  await null; // so syncRun is set before this can end
  for (let next = { force }; next; next = syncAgain) {
    syncAgain = null;
    if (!syncOn || busy || !region) break; // an edit started: it writes the selection when it ends
    const notes = [...selected].filter((id) => rowById(id)?.kind === 'note');
    const key = noteKey(notes);
    if (!next.force && key === lastSynced) continue;
    lastSynced = key;
    syncing = true;
    try {
      await AddOnLogic.selectInLuna(session, region, notes);
    } catch (e) {
      console.warn('MIDI List Editor: could not select in LUNA', e);
    } finally {
      syncing = false;
    }
  }
  syncRun = null;
  syncAgain = null;
  if (followPending) followSelection();
}

/** Take LUNA's note selection (made in its piano roll) into the list. Events stay as they are. */
function adoptFromLuna() {
  if (!syncOn || busy || syncing || !region) return;
  const ids = AddOnLogic.lunaSelectedNotes(session, region);
  const key = noteKey(ids);
  if (key === lastSynced) return;
  lastSynced = key;
  const events = [...selected].filter((id) => rowById(id)?.kind === 'event');
  selected = new Set([...events, ...ids]);
  const first = rows.find((r) => ids.has(r.rowid));
  if (first) {
    picked = { rowid: first.rowid, column: picked?.column ?? 'position' };
    anchor = first.rowid;
  }
  paintSelection({ scroll: true });
}

// ---- Audition -----------------------------------------------------------------------------------
//
// Called from the user's own gestures in the list only, not from selectOnly(): a selection taken
// from LUNA's piano roll stays silent, and so do MIDI In's played notes (LUNA already plays them)
// and the note Step moves to.

const transportRuns = () => session?.transport.playing.value === true || session?.transport.recordEnabled.value === true;

/** Play `row` on its track's instrument, with the pitch or velocity `change` gives it. Writes nothing. */
function audition(row, change) {
  if (!auditionOn || !luna || !region?.track || row?.kind !== 'note' || transportRuns()) return;
  stopAudition(); // one note at a time
  const client = luna;
  const note = { sessionUid: session.uid, trackUid: region.track.id, channel: row.channel, pitch: change?.pitch ?? row.pitch, velocity: change?.velocity ?? row.velocity };
  AddOnLogic.sendLiveNote(client, note, true).catch((e) => console.warn('MIDI List Editor: could not play the note', e));
  sounding = { client, note, timer: setTimeout(stopAudition, AddOnLogic.auditionMs(session.musical.timeline, row)) };
}

/** Release the auditioned note, if one is held. */
function stopAudition() {
  if (!sounding) return null;
  const { client, note, timer } = sounding;
  sounding = null;
  clearTimeout(timer);
  return AddOnLogic.sendLiveNote(client, note, false).catch(() => {});
}

/** The note under the cursor. */
function auditionPicked() {
  if (picked) audition(rowById(picked.rowid));
}

/**
 * Of the rows a change applies to, the one to hear: for Num the note under the cursor, for Val the
 * first note. Other columns are silent.
 */
function auditionRow(list, column) {
  const notes = list.filter((r) => r.kind === 'note');
  if (column === 'num') return notes.find((r) => r.rowid === picked?.rowid) ?? notes[0];
  return column === 'val' ? notes[0] : undefined;
}

/** A planned change of Num or Val: hear the note as it will be, without waiting for LUNA. */
function auditionPlan(plan, column) {
  const row = auditionRow(plan.edits.map((e) => e.row), column);
  if (row) audition(row, plan.edits.find((e) => e.row === row).change);
}

/** Hear the dragged note at the value it has now. */
function auditionDrag(d) {
  clearTimeout(d.auditionTimer);
  d.auditionTimer = null;
  const row = auditionRow(d.takers, d.column);
  if (!row) return;
  d.heardAt = performance.now();
  d.heardAmount = d.amount;
  // Back at its start, the row has no change.
  audition(row, AddOnLogic.dragChanges(d.takers, d.column, d.amount).find((c) => c.row.rowid === row.rowid)?.change);
}

/** The drag moved: Num is heard at each pitch, Val at most every AUDITION_EVERY_MS (the latest value). */
function auditionDragMoved(d) {
  const wait = d.column === 'val' && d.heardAt !== undefined ? d.heardAt + AddOnLogic.AUDITION_EVERY_MS - performance.now() : 0;
  if (wait <= 0) auditionDrag(d);
  else d.auditionTimer ??= setTimeout(() => auditionDrag(d), wait);
}

function paintAudition() {
  const btn = $('audition');
  btn.setAttribute('aria-pressed', String(auditionOn));
  btn.title = auditionOn
    ? 'Listen: on. A note you select, or whose Num or velocity you change, is played by its track\'s instrument (not while LUNA plays or records). Click to turn off.'
    : 'Listen: off. Click to hear the notes you select, and the pitches and velocities you choose.';
}

function wireAudition() {
  const btn = $('audition');
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // the list keeps the keyboard
  btn.addEventListener('click', () => {
    auditionOn = !auditionOn;
    save('audition', auditionOn);
    if (!auditionOn) stopAudition();
    paintAudition();
  });
  paintAudition();
}

// ---- Editing ----------------------------------------------------------------------------------

/** Run a planned edit, follow the edited rows to their new ids, and report what was skipped. */
/**
 * Resolves to true when the edit went through (or there was nothing to change), false if refused.
 * `then` moves the selection after an edit that went through: it runs as the edit shows, before
 * waiting for LUNA to take the selection, so nothing (a click, the next played note) finds the
 * cursor on the old row meanwhile.
 */
async function runEdits(plan, column, then) {
  pauseCatch();
  if (!plan.edits.length) {
    if (plan.skipped) showMessage(skippedText(plan, column), false);
    if (then) {
      then();
      await syncToLuna();
    }
    return true;
  }
  setBusy(true);
  let ok = true;
  try {
    await syncRun; // the edit borrows LUNA's selection: let ours finish being written first
    const ids = await AddOnLogic.applyEdits(session, region, plan.edits);
    const remap = (id) => ids.get(id) ?? id;
    selected = new Set([...selected].map(remap));
    if (picked) picked = { ...picked, rowid: remap(picked.rowid) };
    if (anchor !== null) anchor = remap(anchor);
    if (plan.skipped) showMessage(skippedText(plan, column), false);
  } catch (e) {
    ok = false;
    showMessage(e instanceof AddOnLogic.EditError ? e.message : `LUNA refused the edit: ${e.message}`);
    steps = [];
  } finally {
    setBusy(false);
    render();
    paintSelection();
    if (ok) then?.();
    // The SDK borrowed LUNA's selection for the edit and put the old one back, with the old row
    // ids: show ours again, then look the region up once (changes during the edit were ours).
    await syncToLuna({ force: true });
    followSelection();
  }
  return ok;
}

function skippedText(plan, column) {
  const name = { position: 'Position', ch: 'Ch', num: 'Num', val: 'Val', length: 'Length' }[column] ?? column;
  return `${plan.skipped} selected row${plan.skipped === 1 ? '' : 's'} skipped: ${name} cannot be changed there`;
}

function openEditor(rowid, column) {
  const row = rowById(rowid);
  const td = cellFor(rowid, column);
  if (!row || !td || busy) return;
  const targets = targetsFor(rowid);
  if (!targets.some((r) => r.editable.includes(column))) {
    picked = { rowid, column };
    paintSelection();
    showMessage(AddOnLogic.readOnlyReason(row, column), false);
    return;
  }
  picked = { rowid, column };
  paintSelection();
  pauseCatch();
  const input = document.createElement('input');
  input.value = row.editable.includes(column) ? row[column] : '';
  input.spellcheck = false;
  input.setAttribute('aria-label', column);
  if (targets.length > 1) input.placeholder = `${targets.length} rows`;
  td.replaceChildren(input);
  td.classList.add('editing');
  editor = { rowid, column, input, group: targets.length > 1 };
  input.focus();
  input.select();

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitEditor();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commitEditor(e.shiftKey ? -1 : 1);
    }
    e.stopPropagation(); // the field's own keys: not the table's arrows, not LUNA's shortcuts
  });
  input.addEventListener('blur', () => {
    if (editor?.input === input) commitEditor();
  });
}

function closeEditor() {
  if (!editor) return;
  editor = null;
  render();
  paintSelection();
  $('table').focus({ preventScroll: true });
}

/** Commit the open field, to every selected row; `move` then picks the next or previous column. */
async function commitEditor(move = 0) {
  if (!editor) return;
  const { rowid, column, input, group } = editor;
  const row = rowById(rowid);
  const text = input.value;
  if (!row || (!group && text.trim() === row[column]) || (group && !text.trim())) {
    closeEditor();
  } else {
    let plan;
    try {
      plan = AddOnLogic.planSet(session, targetsFor(rowid), column, text, display, lengthMode);
    } catch (e) {
      showMessage(e.message);
      input.focus();
      input.select();
      return; // stay in the field so the user can fix it
    }
    closeEditor();
    auditionPlan(plan, column);
    await runEdits(plan, column);
  }
  if (move && picked) tabTo(move, group);
}

/**
 * Tab / Shift+Tab after a commit: open the next (previous) editable cell. A single row goes on
 * to the next row's first value at the end of its own; several selected rows stay on their
 * columns, wrapping, so the group keeps being edited together.
 */
function tabTo(move, group) {
  const order = AddOnLogic.EDITABLE;
  let i = rows.findIndex((r) => r.rowid === picked.rowid);
  if (i < 0) return;
  let c = order.indexOf(picked.column);
  for (let guard = 0; guard < order.length * (rows.length + 1); guard++) {
    c += move;
    if (c < 0 || c >= order.length) {
      c = c < 0 ? order.length - 1 : 0;
      if (!group) {
        i += move;
        if (i < 0 || i >= rows.length) return;
      }
    }
    const row = rows[i];
    const column = order[c];
    const editable = group ? targetsFor(picked.rowid).some((r) => r.editable.includes(column)) : row.editable.includes(column);
    if (!editable) continue;
    if (!group && row.rowid !== picked.rowid) {
      selected = new Set([row.rowid]);
      anchor = row.rowid;
      audition(row);
    }
    picked = { rowid: row.rowid, column };
    selectionChanged({ scroll: true });
    openEditor(row.rowid, column);
    return;
  }
}

/** Delete or Backspace: delete the selected rows (or the picked one), as one undo step. */
async function deleteSelected() {
  if (busy || !region) return;
  const targets = selected.size ? rows.filter((r) => selected.has(r.rowid)) : picked ? targetsFor(picked.rowid) : [];
  if (!targets.length) return;
  // Where the cursor goes afterwards: the first row after the deleted ones, else the one before.
  const first = rows.findIndex((r) => targets.includes(r));
  const after = rows.slice(first).find((r) => !targets.includes(r)) ?? rows.slice(0, first).reverse().find((r) => !targets.includes(r));
  const column = picked?.column ?? 'position';
  pauseCatch();
  setBusy(true);
  try {
    const { deleted, skipped } = await AddOnLogic.deleteRows(session, region, targets);
    selected = new Set();
    anchor = null;
    picked = null;
    if (skipped) showMessage(`${skipped} event${skipped === 1 ? '' : 's'} kept: LUNA cannot delete a Poly AT, a SysEx, or an event that shares its position with another of its kind`, false);
    if (deleted && after) {
      // Its row id may have changed if it was rewritten next to a deleted event: find it by place.
      render();
      const again = rows.find((r) => r.rowid === after.rowid) ?? rows.find((r) => r.tick === after.tick && r.status === after.status && r.ch === after.ch);
      if (again) {
        selected = new Set([again.rowid]);
        anchor = again.rowid;
        picked = { rowid: again.rowid, column };
      }
    }
  } catch (e) {
    showMessage(e instanceof AddOnLogic.EditError ? e.message : `LUNA refused the delete: ${e.message}`);
  } finally {
    setBusy(false);
    render();
    paintSelection();
    await syncToLuna({ force: true });
    followSelection();
  }
}

/**
 * M column: mute or unmute the clicked note, or every selected note when it is part of the
 * selection, as ONE "Mute Notes" undo entry (LUNA's mute_notes, through the SDK's setMuted).
 */
async function toggleMute(rowid) {
  if (busy || !region) return;
  const row = rowById(rowid);
  if (!row) return;
  if (row.kind !== 'note') return showMessage('Only notes can be muted from the list: LUNA cannot mute other events', false);
  const targets = (selected.has(rowid) && selected.size > 1 ? rows.filter((r) => selected.has(r.rowid)) : [row]).filter((r) => r.kind === 'note');
  const mute = !row.muted;
  pauseCatch();
  setBusy(true);
  try {
    await region.clip.midi.setMuted(targets.map((r) => r.rowid), mute);
  } catch (e) {
    showMessage(`LUNA refused the edit: ${e.message}`);
  } finally {
    setBusy(false);
    render();
    paintSelection();
    await syncToLuna({ force: true });
    followSelection();
  }
}

/** Q: quantize the selected notes (or the one under the cursor) as ONE undo entry. */
async function quantizeSelected() {
  if (busy || !region) return;
  const targets = selectedRows();
  if (!targets.length) return showMessage('Quantize: select the notes to quantize', false);
  let plan;
  try {
    plan = AddOnLogic.quantizeEdits(session, region, targets, quantize);
  } catch (e) {
    return showMessage(e.message, false);
  }
  if (!plan.notes) return showMessage('Quantize: only notes are quantized; select some notes', false);
  if (!plan.edits.length) {
    return showMessage(plan.outside ? 'Quantize: the grid would move these notes out of the region' : 'Quantize: the notes are already on the grid', false);
  }
  await runEdits({ edits: plan.edits, skipped: 0 }, 'position');
  if (plan.outside) showMessage(`Quantize: ${plan.outside} note${plan.outside === 1 ? '' : 's'} kept in place (the grid is outside the region)`, false);
}

/** Fold the settings and filters away, or show them again; remembered. */
function paintCollapse() {
  document.body.classList.toggle('collapsed', collapsed);
  const btn = $('collapse');
  btn.setAttribute('aria-expanded', String(!collapsed));
  btn.title = collapsed ? 'Show the settings and filters' : 'Hide the settings and filters (only the title and the column headers stay)';
  $('midiBadge').hidden = !(collapsed && midiOn);
  applyWidths();
}

function wireCollapse() {
  $('collapse').addEventListener('click', () => {
    collapsed = !collapsed;
    save('collapsed', collapsed);
    paintCollapse();
  });
  paintCollapse();
}

/** Show or hide the help below the list; hidden, its height goes to the list. */
function paintHelp() {
  $('helpText').hidden = !helpOpen;
  const btn = $('help');
  btn.setAttribute('aria-expanded', String(helpOpen));
  btn.title = helpOpen ? 'Hide the clicks and shortcuts' : 'Show the clicks and shortcuts';
}

function wireHelp() {
  const btn = $('help');
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // the list keeps the keyboard
  btn.addEventListener('click', () => {
    helpOpen = !helpOpen;
    save('helpOpen', helpOpen);
    paintHelp();
  });
  paintHelp();
}

function wireQuantize() {
  const select = $('quantize');
  for (const q of AddOnLogic.QUANTIZE) select.appendChild(Object.assign(document.createElement('option'), { value: q.value, textContent: q.label }));
  select.value = quantize;
  const paint = () => {
    $('quantizeBtn').disabled = quantize === 'off';
  };
  select.addEventListener('change', () => {
    quantize = select.value;
    save('quantize', quantize);
    paint();
  });
  $('quantizeBtn').addEventListener('click', () => {
    quantizeSelected();
    $('table').focus({ preventScroll: true });
  });
  paint();
}

/** Arrow up/down: every target row moves by the same step. Presses made mid-edit add up. */
async function step(dir, size) {
  if (!picked || !region) return;
  const last = steps.at(-1);
  if (last && last.size === size) last.dir += dir;
  else steps.push({ dir, size });
  // One loop at a time: a press while LUNA takes the selection back (no longer busy) waits too, or
  // two edits would start from the same value and one press would be lost.
  if (busy || stepping) return;
  stepping = true;
  try {
    while (steps.length && picked && region) {
      const { dir: n, size: s } = steps.shift();
      const plan = AddOnLogic.planStep(session, targetsFor(picked.rowid), picked.column, n, s, division, snapOn);
      auditionPlan(plan, picked.column);
      await runEdits(plan, picked.column);
    }
  } finally {
    steps = [];
    stepping = false;
  }
}

// ---- Creating, copying, pasting ---------------------------------------------------------------

/** The selected rows (or the picked one), in table order. */
function selectedRows() {
  if (selected.size) return rows.filter((r) => selected.has(r.rowid));
  return picked ? targetsFor(picked.rowid) : [];
}

/** Add clipboard items at `at` as ONE undo entry, then select what was added. */
async function addAndSelect(items, at, column) {
  if (busy || !region) return;
  pauseCatch();
  setBusy(true);
  let added = null;
  try {
    const { ids, skipped } = await AddOnLogic.addItems(session, region, items, at);
    added = ids;
    if (skipped) showMessage(`${skipped} row${skipped === 1 ? '' : 's'} left out: outside the region`, false);
  } catch (e) {
    showMessage(e instanceof AddOnLogic.EditError ? e.message : `LUNA refused to add: ${e.message}`);
  } finally {
    setBusy(false);
    render();
    if (added?.length) {
      // A new row hidden by the filters could not be seen: show its type again.
      const types = new Set(added.map((id) => rowById(id)?.type).filter(Boolean));
      if ([...types].some((t) => hidden.has(t))) {
        for (const t of types) hidden.delete(t);
        save('hidden', [...hidden]);
        render();
      }
      const shown = added.filter((id) => rows.some((r) => r.rowid === id));
      if (shown.length < added.length) showMessage('Added, but More filters hide some of the new rows', false);
      selected = new Set(shown);
      anchor = shown[0] ?? null;
      picked = shown.length ? { rowid: shown[0], column: column ?? picked?.column ?? 'position' } : null;
    }
    paintSelection({ scroll: true });
    $('table').focus({ preventScroll: true });
    await syncToLuna({ force: true });
    followSelection();
  }
}

/** The "+" menu: a new row of `type` (a Control of number `cc`) at the playhead, with its default values. */
function createAtPlayhead(type, cc) {
  const tick = session?.transport.location.value?.tick;
  if (typeof tick !== 'number') return showMessage('No playhead position yet');
  if (!region) return showMessage('Select a MIDI region in the Timeline first');
  addAndSelect([AddOnLogic.newItem(type, 0, cc)], tick, type === 'note' ? 'num' : 'val');
}

function copySelected() {
  const chosen = selectedRows();
  if (!chosen.length) return;
  const { items, skipped } = AddOnLogic.copyItems(chosen);
  if (!items.length) return showMessage('Nothing to copy: SysEx and notes with no end cannot be pasted', false);
  clipboard = items;
  showMessage(`Copied ${items.length} row${items.length === 1 ? '' : 's'}${skipped ? ` (${skipped} SysEx or open notes left out)` : ''}`, false);
}

/** Cmd+V: the copied rows at the playhead, keeping their spacing. */
function pasteAtPlayhead() {
  if (!clipboard?.length) return showMessage('Nothing copied yet: select rows and press Cmd+C', false);
  const tick = session?.transport.location.value?.tick;
  if (typeof tick !== 'number') return showMessage('No playhead position yet');
  addAndSelect(clipboard, tick);
}

/** Cmd+D: a copy of the selected rows right after them. */
function duplicateSelected() {
  const chosen = selectedRows();
  if (!chosen.length) return;
  const { items, skipped } = AddOnLogic.copyItems(chosen);
  if (!items.length) return showMessage('Nothing to duplicate: SysEx and notes with no end cannot be copied', false);
  if (skipped) showMessage(`${skipped} SysEx or open note${skipped === 1 ? '' : 's'} left out`, false);
  const first = Math.min(...chosen.map((r) => r.tick));
  const step = AddOnLogic.timeStep(session, chosen[0], 'small', division, true);
  addAndSelect(items, first + AddOnLogic.duplicateOffset(items, step));
}

function wireAdd() {
  const btn = $('add');
  const menu = $('addMenu');
  const ccMenu = document.createElement('div');
  ccMenu.id = 'ccMenu';
  ccMenu.setAttribute('role', 'menu');
  ccMenu.hidden = true;
  const closeAll = () => {
    menu.hidden = true;
    ccMenu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    menu.querySelector('[data-type="control"]')?.setAttribute('aria-expanded', 'false');
  };
  const create = (type, cc) => {
    closeAll();
    createAtPlayhead(type, cc);
  };
  const menuItem = (parent, label, onClick, data = {}) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    for (const [k, v] of Object.entries(data)) item.dataset[k] = String(v);
    item.textContent = label;
    item.addEventListener('click', onClick);
    parent.appendChild(item);
    return item;
  };
  const openCc = (open) => {
    if (open) fillCcMenu();
    ccMenu.hidden = !open;
    menu.querySelector('[data-type="control"]').setAttribute('aria-expanded', String(open));
  };

  /** The CC list, rebuilt each time it opens: the region's own CCs first. */
  function fillCcMenu() {
    ccMenu.replaceChildren();
    const { present, common, others } = AddOnLogic.ccMenu(allRows);
    const group = (title, list) => {
      if (!list.length) return;
      const h = document.createElement('div');
      h.className = 'group';
      h.textContent = title;
      ccMenu.appendChild(h);
      for (const { cc, label } of list) {
        const item = menuItem(ccMenu, label, () => create('control', cc), { cc });
        item.title = `CC ${cc}, value ${AddOnLogic.ccDefault(cc)}`;
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = String(cc);
        item.appendChild(n);
      }
    };
    group('In this region', present);
    group('Common', common);
    group('Other named CCs', others);
    const other = document.createElement('div');
    other.className = 'group';
    ccMenu.appendChild(other);
    const form = document.createElement('div');
    form.className = 'othercc';
    form.hidden = true;
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'otherCc';
    input.placeholder = '0-127';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'CC number');
    const add = document.createElement('button');
    add.type = 'button';
    add.id = 'otherCcAdd';
    add.textContent = 'Add';
    form.append(input, add);
    const submit = () => {
      try {
        create('control', AddOnLogic.parseCcNumber(input.value));
      } catch (e) {
        input.classList.add('invalid');
        input.title = e.message;
        input.focus();
      }
    };
    add.addEventListener('click', submit);
    input.addEventListener('input', () => input.classList.remove('invalid'));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing, not LUNA's shortcuts
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        closeAll();
        btn.focus();
      }
    });
    menuItem(ccMenu, 'Other CC…', () => {
      form.hidden = false;
      input.focus();
    }, { cc: 'other' });
    ccMenu.appendChild(form);
  }

  for (const { type, label } of AddOnLogic.NEW_TYPES) {
    if (type !== 'control') {
      const item = menuItem(menu, label, () => create(type), { type });
      item.addEventListener('mouseenter', () => openCc(false));
      continue;
    }
    const wrap = document.createElement('div');
    wrap.className = 'sub';
    const item = menuItem(wrap, label, () => openCc(ccMenu.hidden), { type });
    item.setAttribute('aria-haspopup', 'menu');
    item.setAttribute('aria-expanded', 'false');
    item.addEventListener('mouseenter', () => ccMenu.hidden && openCc(true));
    wrap.appendChild(ccMenu);
    menu.appendChild(wrap);
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    closeAll();
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('mousedown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) closeAll();
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAll();
      btn.focus();
    }
  });
}

// ---- More filters ----------------------------------------------------------------------------

function advancedChanged() {
  compiled = AddOnLogic.compileAdvanced(advanced);
  save('advanced', advanced);
  paintAdvanced();
  // A row the filters now hide is not selected: it would be edited without being seen.
  render();
  const ids = new Set(rows.map((r) => r.rowid));
  for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
  selectionChanged();
}

function paintAdvanced() {
  ccMulti?.paint(advanced.cc);
  chMulti?.paint(advanced.channel);
  for (const k of ['noteFrom', 'noteTo', 'valFrom', 'valTo']) {
    const input = $(k);
    if (document.activeElement !== input) input.value = advanced[k];
    input.classList.toggle('invalid', !!compiled.errors[k]);
    input.title = compiled.errors[k] ?? '';
  }
  $('locFilter').checked = advanced.locators;
  $('moreCount').textContent = compiled.count ? ` (${compiled.count})` : '';
  $('more').classList.toggle('active', compiled.count > 0);
  paintCcShortcuts();
}

/**
 * The one way the CC filter changes, from the shortcut buttons and from the list alike. `reveal`:
 * the user asked to see Controls, so the Ctrl button comes back on if it was off.
 */
function setCcFilter(cc, reveal) {
  if (reveal && hidden.delete('control')) save('hidden', [...hidden]);
  advanced = { ...advanced, cc };
  advancedChanged();
}

// ---- CC shortcuts ----------------------------------------------------------------------------

/** Light the buttons from the CC filter and the Ctrl button; they keep no state of their own. */
function paintCcShortcuts() {
  const row = $('ccShortcuts');
  const { cc } = advanced;
  const off = hidden.has('control');
  const offText = off ? ' Control is hidden: a click shows it again.' : '';
  const inRegion = new Set(allRows.filter((r) => r.type === 'control').map((r) => r.data1));
  const all = $('ccAll');
  if (!all) return;
  all.setAttribute('aria-pressed', String(cc === null));
  all.classList.toggle('present', !off);
  all.title = `Every Control number${cc === null ? ' is shown' : ': click to show them all'}.${offText}`;
  row.querySelectorAll('button[data-index]').forEach((btn, i) => {
    const n = ccShortcuts[i];
    const on = cc !== null && cc.includes(n);
    btn.dataset.cc = String(n);
    btn.textContent = AddOnLogic.ccShortName(n);
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('present', !off);
    const name = AddOnLogic.ccName(n);
    const full = name === `CC ${n}` ? name : `CC ${n} ${name}`;
    btn.setAttribute('aria-label', full);
    btn.title = `${full}: ${inRegion.has(n) ? 'in this region' : 'none in this region'}. Click to ${on ? 'take it out of' : 'add it to'} the Controls shown.${offText} Right-click to put another CC here.`;
  });
  // What the buttons cannot tell: None, the numbers without a button that are shown (a few
  // chosen) or hidden (most shown, "all but 64").
  const chip = $('ccExtra');
  const { sign, numbers } = AddOnLogic.ccExtra(cc, ccShortcuts);
  chip.hidden = !(numbers.length || cc?.length === 0);
  chip.textContent = numbers.length ? `${sign}${numbers.length}` : 'None';
  chip.title = !numbers.length
    ? 'No Control is shown (None, in More filters). Click to open More filters.'
    : `${sign === '+' ? 'Also shown' : 'Hidden'}: CC ${numbers.join(', ')}. Click to open More filters.`;
}

function wireCcShortcuts() {
  const row = $('ccShortcuts');
  const button = (props) => row.appendChild(Object.assign(document.createElement('button'), { type: 'button', ...props }));
  row.appendChild(Object.assign(document.createElement('span'), { className: 'lab', textContent: 'CC' }));
  button({ id: 'ccAll', textContent: 'All' }).addEventListener('click', () => setCcFilter(null, true));
  ccShortcuts.forEach((_, i) => {
    const btn = button({});
    btn.dataset.index = String(i);
    btn.addEventListener('click', () => {
      const n = ccShortcuts[i];
      const on = advanced.cc?.includes(n) ?? false;
      // Lit while Control is hidden: the click brings Control back, it does not drop the number.
      setCcFilter(on && hidden.has('control') ? advanced.cc : AddOnLogic.toggleCc(advanced.cc, n), !on || hidden.has('control'));
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openShortcutMenu(i, btn);
    });
  });
  button({ id: 'ccExtra', hidden: true }).addEventListener('click', () => ($('more').open = true));

  const menu = $('shortcutMenu');
  document.addEventListener('mousedown', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true;
  });
  window.addEventListener('resize', () => (menu.hidden = true));
  menu.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the menu's own keys: not the table's, not LUNA's shortcuts
    if (e.key !== 'Escape') return;
    const index = menu.dataset.index;
    menu.hidden = true;
    row.querySelector(`button[data-index="${index}"]`)?.focus();
  });
}

/** The menu that puts another CC on button `index`. The filter itself does not change. */
function openShortcutMenu(index, btn) {
  const menu = $('shortcutMenu');
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const setShortcuts = (list) => {
    ccShortcuts = list;
    save('ccShortcuts', ccShortcuts);
    menu.hidden = true;
    paintCcShortcuts();
    btn.focus();
  };
  const choose = (cc) => setShortcuts(AddOnLogic.replaceCcShortcut(ccShortcuts, index, cc));
  const current = ccShortcuts[index];

  const form = el('form', {});
  const input = el('input', { type: 'text', placeholder: '0-127', spellcheck: false });
  input.setAttribute('aria-label', 'CC number');
  form.append(input, el('button', { type: 'submit', textContent: 'Set' }));
  input.addEventListener('input', () => input.classList.remove('invalid'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      choose(AddOnLogic.parseCcNumber(input.value));
    } catch (err) {
      input.classList.add('invalid');
      input.title = err.message;
      input.focus();
    }
  });

  const list = el('div', { className: 'list' });
  const { present, common, others } = AddOnLogic.ccMenu(allRows);
  for (const [title, items] of [['In this region', present], ['Common', common], ['Other named CCs', others]]) {
    const usable = items.filter(({ cc }) => cc !== current);
    if (!usable.length) continue;
    list.appendChild(el('div', { className: 'group', textContent: title }));
    for (const { cc, label } of usable) {
      const item = el('button', { type: 'button', textContent: label });
      item.dataset.cc = String(cc);
      item.appendChild(el('span', { className: 'n', textContent: String(cc) }));
      item.addEventListener('click', () => choose(cc));
      list.appendChild(item);
    }
  }
  const reset = el('button', { type: 'button', id: 'shortcutReset', textContent: 'Restore default shortcuts' });
  reset.addEventListener('click', () => setShortcuts([...AddOnLogic.DEFAULT_CC_SHORTCUTS]));
  menu.replaceChildren(el('div', { className: 'title', textContent: `Replace "${AddOnLogic.ccShortName(current)}" (CC ${current}) with` }), form, list, reset);
  menu.dataset.index = String(index);
  menu.hidden = false;
  // Under the button, kept inside the panel.
  const at = btn.getBoundingClientRect();
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(at.left, window.innerWidth - box.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(at.bottom + 3, window.innerHeight - box.height - 4))}px`;
  input.focus();
}

/**
 * A menu of checkboxes for a multiple choice (the CC and channel filters): the closed menu reads
 * "CC (2)"; open, All and None (lit while they hold), then one checkbox per value, ticked when the
 * value is shown: All ticks every box, None none. `onChange(list, ticked)` gets `null` for All (no
 * filter), `[]` for None, or the values shown; `ticked` is true when the user asked to see more.
 */
function multiChoice(root, { name, options, onChange }) {
  const values = options.map((o) => o.value);
  root.classList.add('multi');
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'multi-btn' });
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  const pop = Object.assign(document.createElement('div'), { className: 'multi-pop', hidden: true });
  const actions = Object.assign(document.createElement('div'), { className: 'multi-actions' });
  const all = Object.assign(document.createElement('button'), { type: 'button', textContent: 'All' });
  const none = Object.assign(document.createElement('button'), { type: 'button', textContent: 'None' });
  actions.append(all, none);
  const list = Object.assign(document.createElement('div'), { className: 'multi-list' });
  const boxes = new Map();
  for (const o of options) {
    const label = document.createElement('label');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: String(o.value) });
    boxes.set(o.value, box);
    label.append(box, ` ${o.label}`);
    list.appendChild(label);
  }
  pop.append(actions, list);
  root.replaceChildren(button, pop);

  let current = null;
  const paint = (chosen) => {
    current = chosen;
    button.textContent = AddOnLogic.choiceLabel(name, chosen);
    root.classList.toggle('active', chosen !== null);
    for (const [v, box] of boxes) box.checked = chosen === null || chosen.includes(v);
    all.setAttribute('aria-pressed', String(chosen === null));
    none.setAttribute('aria-pressed', String(chosen?.length === 0));
  };
  const close = () => {
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', () => {
    pop.hidden = !pop.hidden;
    button.setAttribute('aria-expanded', String(!pop.hidden));
  });
  all.addEventListener('click', () => onChange(null, true));
  none.addEventListener('click', () => onChange([]));
  list.addEventListener('change', (e) => {
    const v = Number(e.target.value);
    const chosen = new Set(current === null ? values : current);
    if (e.target.checked) chosen.add(v);
    else chosen.delete(v);
    onChange(chosen.size === values.length ? null : values.filter((x) => chosen.has(x)), e.target.checked);
  });
  document.addEventListener('mousedown', (e) => {
    if (!pop.hidden && !root.contains(e.target)) close();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      button.focus();
    }
    e.stopPropagation(); // the menu's own keys: not the table's, not LUNA's shortcuts
  });
  return { paint, close };
}

let ccMulti = null;
let chMulti = null;

function wireAdvanced() {
  ccMulti = multiChoice($('ccFilter'), {
    name: 'CC',
    options: AddOnLogic.ccOptions(),
    onChange: (cc, reveal = false) => setCcFilter(cc, reveal),
  });
  chMulti = multiChoice($('chFilter'), {
    name: 'Channel',
    options: Array.from({ length: 16 }, (_, i) => ({ value: i, label: String(i + 1) })),
    onChange: (channel) => {
      advanced = { ...advanced, channel };
      advancedChanged();
    },
  });
  for (const k of ['noteFrom', 'noteTo', 'valFrom', 'valTo']) {
    const input = $(k);
    input.addEventListener('input', () => {
      advanced = { ...advanced, [k]: input.value };
      advancedChanged();
    });
    input.addEventListener('keydown', (e) => e.stopPropagation()); // typing, not LUNA's shortcuts
  }
  $('locFilter').addEventListener('change', () => {
    advanced = { ...advanced, locators: $('locFilter').checked };
    advancedChanged();
  });
  $('selectFiltered').addEventListener('click', () => {
    selectAll();
    $('table').focus({ preventScroll: true });
  });
  $('resetFilters').addEventListener('click', () => {
    advanced = { ...AddOnLogic.DEFAULT_ADVANCED };
    advancedChanged();
  });
  const more = $('more');
  more.open = load('moreOpen', false, (v) => typeof v === 'boolean');
  more.addEventListener('toggle', () => save('moreOpen', more.open));
  paintAdvanced();
}

// ---- Drag --------------------------------------------------------------------------------------

function startDrag() {
  const { rowid, column, y } = pending;
  pending = null;
  if (busy || editor || !region) return;
  const targets = targetsFor(rowid);
  const mode = AddOnLogic.dragMode(targets, column);
  if (!mode) {
    const row = rowById(rowid);
    if (row) showMessage(AddOnLogic.readOnlyReason(row, column), false);
    return;
  }
  pauseCatch();
  beginGesture(mode, column, { source: 'mouse', lastY: y, travel: 0 });
  document.body.classList.add('dragging');
}

/** Start a drag-like gesture (the mouse, or an encoder turn): one undo entry when it ends. */
function beginGesture(mode, column, extra) {
  drag = {
    column,
    takers: mode.takers,
    skipped: mode.skipped,
    amount: 0,
    ...extra,
    live: mode.live ? AddOnLogic.liveDrag(session, region, mode.takers, column, mode.live) : null,
  };
  setBusy(true);
  for (const r of drag.takers) cellFor(r.rowid, column)?.classList.add('dragged');
}

/** Move the gesture to `amount` (clamped for the group): the cells preview it, LUNA follows. */
function setGestureAmount(amount) {
  const d = drag;
  const next = AddOnLogic.clampDrag(region, d.takers, d.column, amount);
  if (next === d.amount) return;
  d.amount = next;
  paintDrag();
  d.live?.set(next);
  auditionDragMoved(d);
}

function moveDrag(e) {
  const d = drag;
  d.travel += d.lastY - e.clientY; // up is positive
  d.lastY = e.clientY;
  const steps = Math.trunc(d.travel / AddOnLogic.DRAG_PIXELS);
  if (!steps) return;
  d.travel -= steps * AddOnLogic.DRAG_PIXELS;
  const size = e.altKey ? 'fine' : e.shiftKey ? 'large' : 'small';
  const unit = AddOnLogic.dragUnit(session, d.takers[0], d.column, size, division, snapOn);
  setGestureAmount(d.amount + steps * unit);
}

/** Show the dragged values in their cells; the table is rebuilt only when the drag ends. */
function paintDrag() {
  const { takers, column, amount } = drag;
  const changes = new Map(AddOnLogic.dragChanges(takers, column, amount).map((c) => [c.row.rowid, c.change]));
  for (const r of takers) {
    const td = cellFor(r.rowid, column);
    if (!td) continue;
    const change = changes.get(r.rowid);
    td.textContent = change ? AddOnLogic.previewText(session, r, column, change, display, lengthMode) : r[column];
    if (column === 'val' && r.kind === 'note') setVelocityBar(td, change?.velocity ?? r.velocity);
  }
}

async function endDrag(cancel) {
  const d = drag;
  if (!d || d.ending) return;
  d.ending = true;
  clearTimeout(encoderTimer);
  encoderTimer = null;
  clearTimeout(d.auditionTimer);
  // Released: the final velocity is heard, unless it has only just been (a double hit).
  const justHeard = d.heardAmount === d.amount && performance.now() - d.heardAt < AddOnLogic.AUDITION_EVERY_MS;
  if (!cancel && d.column === 'val' && d.heardAt !== undefined && !justHeard) auditionDrag(d);
  if (cancel) {
    d.amount = 0;
    paintDrag();
    d.live?.set(0);
  }
  try {
    let ids = null;
    if (d.live) ids = await d.live.end();
    else if (d.amount) ids = await AddOnLogic.applyEdits(session, region, AddOnLogic.dragChanges(d.takers, d.column, d.amount));
    if (ids) {
      const remap = (id) => ids.get(id) ?? id;
      selected = new Set([...selected].map(remap));
      if (picked) picked = { ...picked, rowid: remap(picked.rowid) };
      if (anchor !== null) anchor = remap(anchor);
    }
    if (d.skipped && d.amount) showMessage(skippedText({ skipped: d.skipped }, d.column), false);
  } catch (e) {
    showMessage(e instanceof AddOnLogic.EditError ? e.message : `LUNA refused the edit: ${e.message}`);
  } finally {
    drag = null;
    document.body.classList.remove('dragging');
    setBusy(false);
    render();
    paintSelection();
    await syncToLuna({ force: true });
    followSelection();
  }
}

// ---- MIDI In ------------------------------------------------------------------------------------

/** Listen when MIDI In is on, a region is shown, the page is awake and LUNA is not recording. */
function updateMidiIn() {
  const paused = midiOn ? AddOnLogic.midiInPaused({ recording }) : null;
  const wanted = midiOn && !paused && !!luna && !!session && !!region && !suspended && !!midiInput;
  if (!wanted || midiListening !== midiChoice) stopListening();
  if (wanted && midiListening === null) startListening();
  if (paused && drag?.source === 'encoder') endDrag(false);
  paintMidiIn(paused);
}

function startListening() {
  const devices = luna.midiDevices.items;
  const targets = AddOnLogic.midiInputTargets(devices, midiChoice);
  midiListening = midiChoice;
  midiMissing = targets.length === 0;
  for (const device of targets) {
    try {
      midiStops.push(midiInput.listen(device, onMidiMessage));
    } catch (e) {
      console.warn('MIDI List Editor: cannot listen to', device.name.value, e);
    }
  }
}

function stopListening() {
  for (const stop of midiStops.splice(0)) {
    try {
      stop();
    } catch {}
  }
  midiListening = null;
  midiMissing = false;
  chordBuffer = [];
  clearTimeout(chordTimer);
  chordTimer = null;
  pendingNotes = [];
}

function paintMidiIn(paused = midiOn ? AddOnLogic.midiInPaused({ recording }) : null) {
  const btn = $('midiIn');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(midiOn));
  btn.classList.toggle('paused', !!paused || (midiOn && midiMissing));
  // An icon: the state is in its label (read aloud, and the tooltip) and its colour.
  const state = !midiOn ? 'MIDI In: off' : paused === 'recording' ? 'MIDI In (paused: recording)' : midiMissing ? 'MIDI In (no keyboard)' : 'MIDI In: on';
  btn.setAttribute('aria-label', state);
  btn.dataset.state = !midiOn ? 'off' : paused ? 'paused' : midiMissing ? 'missing' : 'on';
  btn.title = `${state}. Play a note to change the note under the cursor; the learned encoder edits the value under the cursor. LUNA plays the notes on the selected instrument track.`;
  $('midiBadge').hidden = !(collapsed && midiOn);
  const learn = $('midiLearn');
  learn.textContent = learning ? 'Turn an encoder…' : learnedCc === null ? 'Learn CC' : `CC ${learnedCc}`;
  learn.classList.toggle('learning', learning);
  learn.title = learnedCc === null
    ? 'Click, then turn the encoder that should edit the value under the cursor'
    : `The encoder on CC ${learnedCc} edits the value under the cursor. Click to learn another.`;
}

function onMidiMessage(m) {
  if (!midiOn || suspended) return;
  if (m.type === 'noteOn' && m.data2 > 0) onPlayedNote(m);
  else if (m.type === 'controlChange') onEncoder(m);
}

/** Note-ons played together make one chord: wait CHORD_MS, then keep its lowest note. */
function onPlayedNote(m) {
  chordBuffer.push({ note: m.data1, velocity: m.data2, time: m.time });
  if (chordTimer) return;
  chordTimer = setTimeout(() => {
    chordTimer = null;
    const n = AddOnLogic.chordNote(chordBuffer);
    chordBuffer = [];
    if (!n) return;
    // Played during an edit: with Step each note is for the next row, so all wait their turn;
    // without it they are all for the same row, and only the last one counts.
    if (!stepOn) pendingNotes = [];
    pendingNotes.push(n);
    applyPlayedNotes();
  }, AddOnLogic.CHORD_MS + 10);
}

/** Apply the waiting notes one after the other, each once the page and LUNA are done with the last. */
async function applyPlayedNotes() {
  if (applyingNotes) return;
  applyingNotes = true;
  try {
    while (pendingNotes.length) {
      // `syncing` too: an edit borrows LUNA's selection, so it must not start while ours is written.
      if (busy || syncing || drag || editor) await new Promise((r) => setTimeout(r, 20));
      else await applyPlayedNote(pendingNotes.shift());
    }
  } finally {
    applyingNotes = false;
  }
}

async function applyPlayedNote({ note, velocity }) {
  if (!picked || !region) return showMessage('MIDI In: click a note first', false);
  const cursorRow = rowById(picked.rowid);
  const targets = targetsFor(picked.rowid);
  let plan;
  try {
    plan = AddOnLogic.noteInEdits(cursorRow, targets, note, velocity);
  } catch (e) {
    showMessage(e.message, false);
    return;
  }
  const column = picked.column;
  // Step goes to the note that follows NOW, before the edit: the edited note may sort
  // elsewhere once its pitch changes (same position, other pitch), and must not be skipped to.
  const next = stepOn ? nextNoteAfter(cursorRow, targets) : null;
  const ok = await runEdits(plan, 'num', stepOn ? () => stepTo(next, column) : undefined);
  // Refused by LUNA: the cursor stays, and the notes played after it were not meant for this row.
  if (!ok) pendingNotes = [];
}

/** The first note after `row` in the list that is not one of the notes being edited. */
function nextNoteAfter(row, targets) {
  const edited = new Set(targets.map((r) => r.rowid));
  const i = rows.findIndex((r) => r.rowid === row.rowid);
  return rows.slice(i + 1).find((r) => r.kind === 'note' && !edited.has(r.rowid)) ?? null;
}

/** Step: put the cursor on the note chosen before the edit (it was not edited: same id). */
function stepTo(next, column) {
  const row = next && rowById(next.rowid);
  if (!row) return showMessage('MIDI In: that was the last note', false);
  selected = new Set([row.rowid]);
  anchor = row.rowid;
  picked = { rowid: row.rowid, column };
  paintSelection({ scroll: true }); // runEdits writes it to LUNA
}

/** The learned encoder edits the value under the cursor; a pause ends the turn (one undo entry). */
function onEncoder(m) {
  if (learning) {
    learning = false;
    learnedCc = m.data1;
    save('midiInCc', learnedCc);
    paintMidiIn();
    showMessage(`MIDI In: the encoder on CC ${learnedCc} now edits the value under the cursor`, false);
    return;
  }
  if (learnedCc === null || m.data1 !== learnedCc) return; // the mod wheel, sustain, other knobs
  if (!picked || !region || editor || drag?.source === 'mouse') return;
  if (!drag) {
    if (busy) return;
    const targets = targetsFor(picked.rowid);
    const mode = AddOnLogic.dragMode(targets, picked.column);
    if (!mode) {
      const row = rowById(picked.rowid);
      if (row) showMessage(AddOnLogic.readOnlyReason(row, picked.column), false);
      return;
    }
    pauseCatch();
    const cursorRow = mode.takers.find((r) => r.rowid === picked.rowid) ?? mode.takers[0];
    beginGesture(mode, picked.column, { source: 'encoder', cursorRow, previous: null });
  }
  const d = drag;
  const unit = AddOnLogic.dragUnit(session, d.cursorRow, d.column, 'small', division, snapOn);
  const amount = AddOnLogic.encoderAmount(d.cursorRow, d.column, m.data2, { previous: d.previous, amount: d.amount, unit });
  d.previous = m.data2;
  setGestureAmount(amount);
  clearTimeout(encoderTimer);
  encoderTimer = setTimeout(() => {
    encoderTimer = null;
    if (drag === d) endDrag(false);
  }, AddOnLogic.ENCODER_IDLE_MS);
}

/** The input menu, from the devices LUNA sees now; the saved choice stays even if unplugged. */
function fillMidiInputs() {
  const select = $('midiInput');
  const choices = luna ? AddOnLogic.midiInputChoices(luna.midiDevices.items) : [{ value: AddOnLogic.ALL_KEYBOARDS, label: 'All keyboards' }];
  if (!choices.some((c) => c.value === midiChoice)) choices.push({ value: midiChoice, label: `${midiChoice} (not connected)` });
  select.replaceChildren(...choices.map((c) => Object.assign(document.createElement('option'), { value: c.value, textContent: c.label })));
  select.value = midiChoice;
}

async function refreshMidiDevices() {
  if (!luna) return;
  try {
    await luna.midiDevices.reload();
  } catch {}
  fillMidiInputs();
  if (midiListening !== null) stopListening(); // the devices may have changed: listen again
  updateMidiIn();
}

function wireMidiIn() {
  $('midiIn').addEventListener('click', () => {
    midiOn = !midiOn;
    if (!midiOn) {
      learning = false;
      if (drag?.source === 'encoder') endDrag(false);
    }
    if (midiOn && learnedCc === null) showMessage('MIDI In: play a note to change the note under the cursor; Learn CC to use an encoder', false);
    updateMidiIn();
  });
  const select = $('midiInput');
  select.addEventListener('focus', refreshMidiDevices);
  select.addEventListener('change', () => {
    midiChoice = select.value;
    save('midiInput', midiChoice);
    updateMidiIn();
  });
  $('midiLearn').addEventListener('click', () => {
    learning = !learning;
    if (learning && !midiOn) {
      midiOn = true; // learning needs the keyboard heard
      updateMidiIn();
    }
    paintMidiIn();
  });
  const stepBox = $('midiStep');
  stepBox.checked = stepOn;
  stepBox.addEventListener('change', () => {
    stepOn = stepBox.checked;
    save('midiAdvance', stepOn);
  });
  fillMidiInputs();
  paintMidiIn();
}

// ---- Input ------------------------------------------------------------------------------------

function cellFromEvent(e) {
  const td = e.target.closest('td');
  const tr = td?.closest('tr');
  if (!td || !tr) return null;
  return { rowid: Number(tr.dataset.rowid), column: td.dataset.column, td };
}

const isMenuKey = (e) => e.metaKey || e.ctrlKey; // Cmd on macOS, Ctrl on Windows

function wireTable() {
  const table = $('table');
  table.tabIndex = 0;
  table.addEventListener('mousedown', (e) => {
    const hit = cellFromEvent(e);
    if (!hit || hit.td.classList.contains('editing') || e.button > 0) return;
    if (drag?.source === 'encoder') endDrag(false); // a click ends an encoder turn first
    if (drag) return;
    if (hit.column === 'mute') {
      e.preventDefault();
      toggleMute(hit.rowid);
      return;
    }
    if (e.detail <= 1) beforeClick = { selected: new Set(selected), anchor };
    pending = null;
    if (e.shiftKey) selectRange(hit.rowid, hit.column);
    else if (isMenuKey(e)) toggleRow(hit.rowid, hit.column);
    else {
      // A press on a row of a multi-selection may start a drag of them all: collapse to this
      // row only if the mouse comes up without moving.
      const keep = selected.has(hit.rowid) && selected.size > 1;
      if (keep) {
        picked = { rowid: hit.rowid, column: hit.column };
        anchor = hit.rowid;
        paintSelection();
      } else {
        selectOnly(hit.rowid, hit.column);
      }
      if (AddOnLogic.EDITABLE.includes(hit.column)) pending = { y: e.clientY, rowid: hit.rowid, column: hit.column, collapse: keep };
      else if (keep) selectOnly(hit.rowid, hit.column);
    }
    // Once per click (not again on a double-click), and not for a row Cmd+click takes out.
    // On the Val of several selected notes, a drag must play their first note only: wait for the
    // mouse to come up without moving (mouseup below) to hear the clicked one.
    const mayDragVal = pending?.collapse && hit.column === 'val';
    if (e.detail <= 1 && selected.has(hit.rowid) && !mayDragVal) auditionPicked();
    e.preventDefault(); // no text selection on Shift+click or while dragging
    table.focus({ preventScroll: true });
  });
  document.addEventListener('mousemove', (e) => {
    // The button came up outside the window (no mouseup reached the page): the drag is over.
    if (e.isTrusted && e.buttons === 0 && (drag || pending)) {
      if (drag?.source === 'mouse') endDrag(false);
      pending = null;
      return;
    }
    if (drag) {
      if (drag.source === 'mouse') moveDrag(e);
      return;
    }
    if (pending && Math.abs(e.clientY - pending.y) >= AddOnLogic.DRAG_PIXELS) {
      startDrag();
      if (drag) moveDrag(e);
    }
  });
  document.addEventListener('mouseup', () => {
    if (drag?.source === 'mouse') endDrag(false);
    else if (pending?.collapse) {
      selectOnly(pending.rowid, pending.column);
      if (pending.column === 'val') auditionPicked();
    }
    else ensureSorted();
    pending = null;
  });
  // Switching to LUNA mid-drag: finish the drag where it is, so the list sorts again.
  window.addEventListener('blur', () => {
    if (drag) endDrag(false);
    pending = null;
  });
  table.addEventListener('dblclick', (e) => {
    const hit = cellFromEvent(e);
    if (!hit || e.shiftKey || isMenuKey(e)) return;
    // The first click collapsed a multi-selection; a double-click on one of its rows edits them all.
    if (beforeClick && beforeClick.selected.size > 1 && beforeClick.selected.has(hit.rowid)) {
      selected = beforeClick.selected;
      anchor = beforeClick.anchor;
      selectionChanged();
    }
    openEditor(hit.rowid, hit.column);
  });
  table.addEventListener('keydown', (e) => {
    if (drag) {
      if (e.key === 'Escape') endDrag(true); // put everything back
      e.preventDefault();
      return;
    }
    if (editor) return;
    if (!isMenuKey(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'q' && quantize !== 'off') {
      e.preventDefault(); // the list's Quantize, not LUNA's shortcut
      quantizeSelected();
      return;
    }
    if (isMenuKey(e) && e.key.toLowerCase() === 'a') {
      e.preventDefault(); // the list's Select All, not LUNA's
      selectAll();
      return;
    }
    if (isMenuKey(e) && !e.altKey && ['c', 'v', 'd'].includes(e.key.toLowerCase())) {
      e.preventDefault(); // the list's rows, not LUNA's clipboard
      e.stopPropagation();
      const k = e.key.toLowerCase();
      if (k === 'c') copySelected();
      else if (k === 'v') pasteAtPlayhead();
      else duplicateSelected();
      return;
    }
    if (!picked || isMenuKey(e)) return;
    const size = e.altKey ? 'fine' : e.shiftKey ? 'large' : 'small';
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const targets = targetsFor(picked.rowid);
      if (targets.some((r) => r.editable.includes(picked.column))) step(e.key === 'ArrowUp' ? 1 : -1, size);
      else if (targets.length) showMessage(AddOnLogic.readOnlyReason(targets[0], picked.column), false);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const c = COLUMNS.indexOf(picked.column) + (e.key === 'ArrowRight' ? 1 : -1);
      if (c >= 0 && c < COLUMNS.length) {
        picked = { ...picked, column: COLUMNS[c] };
        paintSelection();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openEditor(picked.rowid, picked.column);
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      // Up/down adjust values, so rows are Page Up/Down (Shift extends), or a click.
      e.preventDefault();
      const i = rows.findIndex((r) => r.rowid === picked.rowid);
      const next = rows[i + (e.key === 'PageDown' ? 1 : -1)];
      if (!next) return;
      if (e.shiftKey) {
        selectRange(next.rowid, picked.column);
      } else {
        selectOnly(next.rowid, picked.column);
      }
      auditionPicked();
      paintSelection({ scroll: true });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      clearSelection();
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault(); // the list's rows, not LUNA's own selection
      deleteSelected();
    }
  });

  const select = $('division');
  const option = (parent, value, text) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    parent.appendChild(o);
  };
  option(select, 'follow', 'Follow LUNA');
  const grids = document.createElement('optgroup');
  grids.label = 'Grid';
  for (const g of AddOnLogic.GRIDS) option(grids, g.value, g.label);
  select.appendChild(grids);
  select.addEventListener('change', () => {
    followLuna = select.value === 'follow';
    if (!followLuna) gridSetting = { ...gridSetting, value: select.value };
    save('followLuna', followLuna);
    save('grid', gridSetting);
    applyGrid();
  });
  const displaySelect = $('display');
  for (const d of AddOnLogic.DISPLAYS) option(displaySelect, d.value, d.label);
  displaySelect.value = display;
  displaySelect.addEventListener('change', () => {
    display = displaySelect.value;
    save('display', display);
    render();
    paintSelection();
  });
  const lengthSelect = $('lengthMode');
  for (const m of AddOnLogic.LENGTH_MODES) option(lengthSelect, m.value, m.label);
  lengthSelect.value = lengthMode;
  paintLengthHeader();
  lengthSelect.addEventListener('change', () => {
    lengthMode = lengthSelect.value;
    save('lengthMode', lengthMode);
    paintLengthHeader();
    render();
    paintSelection();
  });
  const modifier = $('modifier');
  for (const m of AddOnLogic.MODIFIERS) option(modifier, m.value, m.label);
  modifier.addEventListener('change', () => {
    gridSetting = { ...gridSetting, modifier: modifier.value };
    save('grid', gridSetting);
    applyGrid();
  });

  const filters = $('filters');
  for (const { type, label, short } of AddOnLogic.FILTERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.type = type;
    btn.textContent = short;
    btn.setAttribute('aria-label', label);
    btn.title = `Show or hide ${label}`;
    btn.dataset.label = label;
    btn.addEventListener('click', () => {
      if (hidden.has(type)) hidden.delete(type);
      else hidden.add(type);
      save('hidden', [...hidden]);
      // A hidden row is not selected: it would be edited without being seen.
      for (const r of allRows) if (r.type === type && hidden.has(type)) selected.delete(r.rowid);
      render();
      selectionChanged();
    });
    filters.appendChild(btn);
  }
  wireCcShortcuts();
  renderFilters();

  $('snap').addEventListener('click', () => {
    if (followLuna) return; // LUNA's SNAP decides
    snapSetting = !snapSetting;
    save('snap', snapSetting);
    applyGrid();
  });
  applyGrid();

  wireColumns();
  wireCatch();
  wireAdd();
  wireAdvanced();

  const sync = $('sync');
  sync.checked = syncOn;
  sync.addEventListener('change', () => {
    syncOn = sync.checked;
    save('sync', syncOn);
    lastSynced = null;
    if (syncOn) syncToLuna({ force: true });
  });
}

function paintLengthHeader() {
  const th = $('table').querySelector('thead th.length');
  th.firstChild.textContent = lengthMode === 'end' ? 'End/Info' : 'Length/Info';
  th.title = (lengthMode === 'end' ? "A note's end position (Display format)" : "A note's length") + "; a Control's name";
}

// ---- Playhead and Catch ----------------------------------------------------------------------

const scroller = () => document.querySelector('main');
let ownScroll = null; // the scrollTop this page set last; any other scroll is the user's
let lastPlayheadTick = null;

function noteOwnScroll() {
  ownScroll = scroller().scrollTop;
}

function scrollListTo(top) {
  const main = scroller();
  main.scrollTop = Math.max(0, Math.round(top));
  noteOwnScroll();
}

/** The visible band of the list, below the sticky header, in content coordinates. */
function visibleBand() {
  const main = scroller();
  const header = $('table').tHead?.offsetHeight ?? 0;
  return { top: main.scrollTop + header, bottom: main.scrollTop + main.clientHeight, header, height: main.clientHeight - header };
}

/** Scroll just enough to show content y..y+h, putting it a third of the way down if it was out. */
function reveal(y, h = 0) {
  const band = visibleBand();
  if (y >= band.top && y + h <= band.bottom) return;
  scrollListTo(y - band.header - band.height / 3);
}

function rowTop(tr) {
  return $('table').offsetTop + tr.offsetTop;
}

/** Show the row (a note picked in LUNA's piano roll, or by keyboard) if it is out of view. */
function revealRow(rowid) {
  const tr = $('rows').querySelector(`tr[data-rowid="${rowid}"]`);
  if (tr) reveal(rowTop(tr), tr.offsetHeight);
}

const catchActive = () => catchOn && !catchPaused;

function paintCatch() {
  const btn = $('catch');
  btn.setAttribute('aria-pressed', String(catchActive()));
  btn.classList.toggle('paused', catchOn && catchPaused);
  btn.textContent = catchOn && catchPaused ? 'Catch ❚❚' : 'Catch';
  btn.title = !catchOn
    ? 'Catch is off: the list does not scroll with the playhead. Click to turn it on.'
    : catchPaused
      ? 'Catch is paused (you scrolled or edited). Click to follow the playhead again.'
      : 'Catch: the list scrolls to keep the playhead in view. Click to turn it off.';
}

function pauseCatch() {
  if (!catchOn || catchPaused) return;
  catchPaused = true;
  paintCatch();
}

/**
 * Put the playhead line between the rows, after every row at or before the playhead. It shows
 * whenever a list is shown: playing, paused or stopped. With Catch on, a move of the playhead
 * (or `force`) scrolls the list to keep the line in view.
 */
function placePlayhead({ force = false } = {}) {
  const line = $('playhead');
  const tick = session?.transport.location.value?.tick;
  const table = $('table');
  const trs = $('rows').children;
  if (typeof tick !== 'number' || table.hidden || !trs.length || drag) {
    if (!drag) line.hidden = true;
    return;
  }
  const index = AddOnLogic.playheadIndex(rows, tick);
  const y = index === 0 ? rowTop(trs[0]) : rowTop(trs[index - 1]) + trs[index - 1].offsetHeight;
  line.hidden = false;
  line.dataset.index = String(index);
  line.style.width = table.style.width;
  // One physical pixel, on the device pixel grid so it is never smeared over two.
  const dpr = window.devicePixelRatio || 1;
  line.style.setProperty('--hair', `${1 / dpr}px`);
  line.dataset.y = String(y);
  line.style.transform = `translateY(${Math.round(y * dpr) / dpr}px)`;
  const moved = tick !== lastPlayheadTick;
  lastPlayheadTick = tick;
  if (catchActive() && (moved || force)) reveal(y - 8, 16);
}

function wireCatch() {
  $('catch').addEventListener('click', () => {
    if (!catchOn) catchOn = true;
    else if (catchPaused) catchPaused = false;
    else catchOn = false;
    catchPaused = false;
    save('catch', catchOn);
    paintCatch();
    if (catchActive()) placePlayhead({ force: true });
  });
  const main = scroller();
  // A wheel or trackpad scroll is the user's; so is any scroll this page did not make (the
  // scroll bar, keys).
  main.addEventListener('wheel', pauseCatch, { passive: true });
  main.addEventListener('scroll', () => {
    if (ownScroll !== null && Math.abs(main.scrollTop - ownScroll) < 2) return;
    pauseCatch();
  });
  paintCatch();
}

// ---- Grid and Snap ---------------------------------------------------------------------------

/** Read LUNA's GRID and SNAP from its main context (`grid_adaptive` is untyped). */
function readLunaGrid() {
  const ctx = session?.context;
  if (!ctx) return null;
  return AddOnLogic.lunaGrid({
    grid: ctx.grid.value,
    modifier: ctx.gridModifier.value,
    adaptive: ctx.property('grid_adaptive').value,
    enable: ctx.gridEnable.value,
  });
}

/** Put the grid and snap in effect (the user's, or LUNA's), paint the toolbar, re-render. */
function applyGrid() {
  const follow = followLuna && lunaGrid;
  const nextDivision = follow ? lunaGrid.grid : gridSetting;
  const nextSnap = follow ? lunaGrid.snap : snapSetting;
  const changed = JSON.stringify(nextDivision) !== JSON.stringify(division);
  division = nextDivision;
  snapOn = nextSnap;

  $('division').value = followLuna ? 'follow' : gridSetting.value;
  const modifier = $('modifier');
  modifier.value = division.modifier;
  modifier.disabled = followLuna;
  const snap = $('snap');
  snap.setAttribute('aria-pressed', String(snapOn));
  snap.textContent = snapOn ? 'Snap' : 'Snap off';
  snap.disabled = followLuna;
  const shown = $('lunaGrid');
  shown.hidden = !followLuna;
  shown.textContent = !followLuna ? '' : !lunaGrid ? '(no session)' : lunaGrid.adaptive ? '(Adaptive: 1/64)' : `(${AddOnLogic.gridLabel(lunaGrid.grid)})`;

  if (changed && !drag) {
    render();
    paintSelection();
  }
}

function lunaGridChanged() {
  lunaGrid = readLunaGrid();
  applyGrid();
}

// ---- Column widths ---------------------------------------------------------------------------

/**
 * Default widths in pixels: Ch narrow, Val wide enough for a Pitch Bend ("-8192"), Status for
 * "Pitch Bend" and "Aftertouch", Num for "Modulation".
 */
// Num shows a note name or a CC number now (the CC's name moved to Length/Info), so it is narrow.
const DEFAULT_WIDTHS = { mute: 22, position: 104, status: 92, ch: 38, num: 52, val: 58, length: 104 };
const MIN_WIDTH = 28;
// Only the columns the user resized are remembered, so a new default reaches the others.
// Version 0.10 saved every column: a saved width equal to its old default was never chosen
// (Val's was 44 until Pitch Bend showed one 14-bit value).
const OLD_DEFAULTS = { position: 104, status: 84, ch: 36, num: 112, val: 44, length: 92 };
// 1.0.1's defaults: a width equal to one of these was not chosen either.
const OLD_DEFAULTS_101 = { position: 104, status: 100, ch: 36, num: 112, val: 62, length: 92 };
let customWidths = Object.fromEntries(
  Object.entries(load('widths', {}, (v) => v && typeof v === 'object' && !Array.isArray(v)))
    .filter(([c, w]) => c in DEFAULT_WIDTHS && Number.isFinite(w) && w !== OLD_DEFAULTS[c] && w !== OLD_DEFAULTS_101[c]),
);
let widths = { ...DEFAULT_WIDTHS, ...customWidths };

const minWidth = (column) => (column === 'mute' ? 18 : MIN_WIDTH);

/**
 * Size the columns: the widths chosen (or the defaults), shrunk all in proportion when the
 * panel is narrower than their sum, so that every column stays in view (none cut at the right).
 */
function applyWidths() {
  const cols = [...$('table').querySelectorAll('col')];
  const wanted = cols.map((col) => {
    const c = col.dataset.column;
    return Math.max(minWidth(c), Math.round(Number(widths[c]) || DEFAULT_WIDTHS[c]));
  });
  const mins = cols.map((col) => minWidth(col.dataset.column));
  const sum = wanted.reduce((a, b) => a + b, 0);
  const room = scroller()?.clientWidth || 0;
  let sized = wanted;
  if (room > 0 && sum > room) {
    // Shrink in proportion; a column that reaches its minimum stays there and the others share
    // the rest of the shortfall.
    const atMin = new Set();
    for (let pass = 0; pass < cols.length; pass++) {
      const fixed = [...atMin].reduce((a, i) => a + mins[i], 0);
      const free = wanted.reduce((a, w, i) => (atMin.has(i) ? a : a + w), 0);
      const scale = free > 0 ? Math.max(0, room - fixed) / free : 0;
      sized = wanted.map((w, i) => (atMin.has(i) ? mins[i] : Math.floor(w * scale)));
      const newlyMin = sized.map((w, i) => (!atMin.has(i) && w < mins[i] ? i : -1)).filter((i) => i >= 0);
      if (!newlyMin.length) break;
      for (const i of newlyMin) atMin.add(i);
    }
    sized = sized.map((w, i) => Math.max(mins[i], w));
  }
  let total = 0;
  cols.forEach((col, i) => {
    col.style.width = `${sized[i]}px`;
    total += sized[i];
  });
  // A fixed layout as wide as its columns: no column takes up the slack.
  $('table').style.width = `${total}px`;
}

/** The width that shows every value of `column` (and its header) in full. */
function fitWidth(column) {
  const th = $('table').querySelector(`th.${column}`);
  const cells = [th, ...$('rows').querySelectorAll(`td[data-column="${column}"]`)];
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px;top:0';
  document.body.appendChild(probe);
  let widest = 0;
  for (const el of cells) {
    const style = getComputedStyle(el);
    probe.style.font = style.font;
    probe.style.fontFamily = style.fontFamily;
    probe.style.fontSize = style.fontSize;
    probe.style.fontWeight = style.fontWeight;
    probe.textContent = el.textContent;
    widest = Math.max(widest, probe.getBoundingClientRect().width);
  }
  probe.remove();
  return Math.ceil(widest) + 16 + 6; // cell padding, and room for the resize handle
}

function setWidth(column, w, persist = true) {
  const width = Math.max(MIN_WIDTH, Math.round(w));
  widths = { ...widths, [column]: width };
  customWidths = { ...customWidths, [column]: width };
  applyWidths();
  if (persist) save('widths', customWidths);
}

function wireColumns() {
  for (const th of $('table').querySelectorAll('thead th')) {
    const column = th.className.split(' ')[0];
    const grip = document.createElement('span');
    grip.className = 'grip';
    grip.title = 'Drag to resize; double-click to fit';
    th.appendChild(grip);
    grip.addEventListener('mousedown', (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX;
      const w0 = widths[column];
      document.body.classList.add('resizing');
      const move = (ev) => {
        if (ev.isTrusted && ev.buttons === 0) return up(); // released outside the window
        setWidth(column, w0 + ev.clientX - x0, false);
      };
      const up = () => {
        document.removeEventListener('mousemove', move, true);
        document.removeEventListener('mouseup', up, true);
        document.body.classList.remove('resizing');
        save('widths', customWidths);
      };
      document.addEventListener('mousemove', move, true);
      document.addEventListener('mouseup', up, true);
    });
    grip.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setWidth(column, fitWidth(column));
    });
  }
  applyWidths();
  // A narrower or wider panel (or window): fit the columns again.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => applyWidths()).observe(scroller());
  window.addEventListener('resize', applyWidths);
}

// ---- Following LUNA -------------------------------------------------------------------------

// LUNA writes a selection property by property (start, then stop, then the playlists), so a
// lookup run on the first push sees a half-moved selection. Wait for the burst to finish.
let followTimer = null;
function scheduleFollow() {
  clearTimeout(followTimer);
  followTimer = setTimeout(() => {
    followTimer = null;
    followSelection();
  }, 30);
}

/** Find the selected MIDI region again and follow it. */
async function followSelection() {
  if (suspended || !session) return;
  // Our own selection writes: runEdits and syncToLuna look again once they are done.
  if (busy || syncing) {
    followPending = true;
    return;
  }
  followPending = false;
  const mine = ++lookup;
  let found = null;
  try {
    found = await AddOnLogic.selectedMidiRegion(session);
  } catch (e) {
    console.warn('MIDI List Editor: selection lookup failed', e);
  }
  if (mine !== lookup) return;
  if (busy || syncing) {
    followPending = true;
    return;
  }

  // Same piece of the same clip: keep the listeners and the selection; LUNA's note selection
  // may have changed (the piano roll), so take it in.
  if (found && region && found.clip === region.clip && found.segment === region.segment) {
    render();
    adoptFromLuna();
    return;
  }
  // The selection names no MIDI region, but it has not moved to a real range elsewhere: keep the
  // region shown and keep following it. That is notes selected in it (LUNA's note selection
  // narrows the range), a point (LUNA collapses the selection to the clicked or edited spot of a
  // CC, Pitch Bend or Aftertouch lane in its MIDI editor, even outside the region), an inverted
  // or empty range (a selection caught half-written), or no playlist named. Only a range that
  // lies elsewhere clears the list.
  if (!found && region && !AddOnLogic.selectionMovedAway(session, region)) {
    render();
    return;
  }

  // The same clip, recompiled (LUNA rebuilds its pieces while a lane is edited): follow the new
  // piece but keep the user's rows selected.
  const sameClip = !!found && !!region && found.clip === region.clip;
  editor = null; // the region changed under any open field: drop it
  releaseAll(regionReleases);
  region = found;
  if (!sameClip) {
    selected = new Set();
    picked = null;
    anchor = null;
    lastSynced = null;
  }
  // Back from a pause on the same region: the user's rows are selected again where they were.
  const back = stash && region && stash.clipId === region.clip.id ? stash : null;
  stash = null;
  if (back) {
    selected = back.selected;
    picked = back.picked;
    anchor = back.anchor;
  }
  if (region) {
    const { clip, segment, playlist } = region;
    await clip.midi.ready();
    if (mine !== lookup) return;
    const keep = (u) => regionReleases.push(u);
    keep(clip.midi.notes.onChange(render));
    keep(clip.midi.events.onChange(render)); // Control, Pitch Bend, ... rows
    keep(clip.start.onChange(render));
    keep(clip.name.onChange(render));
    keep(segment.start.onChange(render));
    keep(segment.stop.onChange(render));
    // A clip deleted or covered, or pieces recompiled: look the selection up again.
    keep(playlist.clips.onChange(scheduleFollow));
    keep(playlist.compiledClips.onChange(scheduleFollow));
    if (region.track) keep(region.track.name.onChange(render));
  }
  render();
  paintSelection();
  if (back) {
    scrollListTo(back.scrollTop);
    lastSynced = noteKey([...selected].filter((id) => rowById(id)?.kind === 'note'));
  }
  adoptFromLuna();
  updateMidiIn();
}

async function bindSession() {
  if (suspended || !luna) return;
  const gen = generation;
  const stale = () => gen !== generation;
  stopAudition();
  releaseAll(sessionReleases);
  releaseAll(regionReleases);
  region = null;
  editor = null;
  if (!stash) {
    selected = new Set();
    picked = null;
  }
  lookup++;
  session = luna.sessions.current();
  lunaGridChanged(); // none until the session is bound below
  if (!session) {
    setStatus('no session open');
    updateMidiIn();
    return showEmpty('Open a session in LUNA.');
  }
  await session.ready();
  await Promise.all([session.playlists.load(), session.musical.ready()]);
  if (stale()) return;
  setStatus(session.name.value ?? session.uid);

  const ctx = session.context;
  const keep = (u) => sessionReleases.push(u);
  for (const prop of [ctx.selectionStart, ctx.selectionStop, ctx.selectionPlaylists, ctx.selectionTracks, ctx.selectionNotes]) {
    keep(prop.onChange(scheduleFollow));
  }
  keep(session.playlists.onChange(scheduleFollow));
  // Bar/beat positions and lengths follow tempo and time signature edits.
  keep(session.musical.timeline.onChange(render));
  // The playhead line, playing or not (a move while stopped moves it too).
  keep(session.transport.location.onChange(() => placePlayhead()));
  // Locators only: LUNA's locators moved.
  for (const prop of [session.transport.loopStart, session.transport.loopStop]) {
    keep(prop.onChange(() => {
      if (compiled.locators && !drag) {
        render();
        paintSelection();
      }
    }));
  }
  lastPlayheadTick = null;
  // LUNA's GRID and SNAP, for Follow LUNA.
  for (const prop of [ctx.grid, ctx.gridEnable, ctx.gridModifier, ctx.property('grid_adaptive')]) {
    keep(prop.onChange(lunaGridChanged));
  }
  lunaGridChanged();
  keep(session.name.onChange(() => setStatus(session.name.value ?? session.uid)));
  // MIDI In pauses while LUNA records.
  const hush = () => transportRuns() && stopAudition();
  keep(session.transport.playing.onChange(hush));
  const recordingChanged = () => {
    hush();
    recording = session.transport.recordEnabled.value === true;
    updateMidiIn();
  };
  keep(session.transport.recordEnabled.onChange(recordingChanged));
  recordingChanged();
  await followSelection();
}

/** Connect to LUNA and follow its focused session. Run at load, and again on resume(). */
async function start() {
  const gen = generation;
  const stale = () => gen !== generation || suspended;
  setStatus('connecting...');
  let client;
  for (;;) {
    if (stale()) return;
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on localhost.
      client = await Luna.connect();
      break;
    } catch (e) {
      setStatus(e instanceof Luna.NotRunning ? 'waiting for LUNA...' : e.message);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (stale()) {
    client.close().catch(() => {});
    return;
  }
  luna = client;
  syncSettings(client).catch(() => {});
  midiInput = new Luna.MidiInput(luna);
  luna.midiDevices.load().then(() => {
    if (luna === client) {
      fillMidiInputs();
      updateMidiIn();
    }
  }).catch(() => {});
  // LUNA's standard undo, redo, play and record keys, for any key this page does not handle:
  // Cmd+Z here undoes the last edit in LUNA, as it does in LUNA itself.
  keys = Luna.bindShortcuts(luna);
  await luna.sessions.ready();
  if (stale()) return;
  const bind = () => bindSession().catch((e) => {
    if (!suspended) console.warn('MIDI List Editor: could not follow the session', e);
  });
  lunaReleases.push(luna.sessions.focused.onChange(bind));
  lunaReleases.push(luna.sessions.items.onChange(bind));
  lunaReleases.push(luna.status.onChange(() => {
    if (luna?.status.value === 'disconnected') setStatus('reconnecting...');
  }));
  await bind();
}

// ---- Hidden: let go of LUNA ------------------------------------------------------------------
//
// LUNA keeps a closed Add On's page loaded and running, hidden (docs/MANIFEST.md,
// `unload_on_close`). The manifest sets `unload_on_close`, so closing the panel or the window
// unloads the page outright. For every other way the page is hidden (another browser panel in
// front of a still-loaded page, LUNA's window minimised or covered), it stops all its work:
// no subscriptions, no connection (so no playhead pushes reach it), no rows held. It comes
// back, reconnected, with the same rows selected, when it is shown again.

const idle = () => !busy && !editor && !drag && !pending && !syncing;

function requestSuspend() {
  suspendWanted = true;
  trySuspend();
}

function trySuspend() {
  if (!suspendWanted || suspended) return;
  // Never drop an edit half-way: a drag, a typed value or a write to LUNA finishes first.
  if (!idle()) {
    setTimeout(trySuspend, 200);
    return;
  }
  suspend();
}

async function suspend() {
  suspended = true;
  suspendWanted = false;
  generation++;
  lookup++;
  if (region) stash = { clipId: region.clip.id, selected, picked, anchor, scrollTop: scroller().scrollTop };
  const released = stopAudition(); // no note left sounding once disconnected
  stopListening();
  midiInput = null;
  learning = false;
  clearTimeout(encoderTimer);
  encoderTimer = null;
  clearTimeout(followTimer);
  followTimer = null;
  clearTimeout(messageTimer);
  releaseAll(regionReleases);
  releaseAll(sessionReleases);
  releaseAll(lunaReleases);
  keys?.dispose();
  keys = null;
  const client = luna;
  luna = null;
  // A settings change still waiting for its timer goes to LUNA before the connection closes.
  const flush = pushTimer ? pushSettings(client) : null;
  session = null;
  region = null;
  allRows = [];
  rows = [];
  selected = new Set();
  picked = null;
  anchor = null;
  beforeClick = null;
  steps = [];
  lastSynced = null;
  lunaGrid = null;
  followPending = false;
  $('rows').replaceChildren();
  $('table').hidden = true;
  $('playhead').hidden = true;
  $('addMenu').hidden = true;
  $('empty').textContent = 'Paused while hidden.';
  $('empty').hidden = false;
  $('message').hidden = true;
  setStatus('paused (hidden)');
  try {
    await released;
    await flush;
    await client?.close();
  } catch {}
}

function resume() {
  suspendWanted = false;
  if (!suspended) return;
  suspended = false;
  start();
}

function wireVisibility() {
  document.addEventListener('visibilitychange', () => (document.hidden ? requestSuspend() : resume()));
  window.addEventListener('pagehide', requestSuspend);
  window.addEventListener('pageshow', () => {
    if (!document.hidden) resume();
  });
}

wireTable();
wireMidiIn();
wireQuantize();
wireCollapse();
wireHelp();
wireAudition();
wireVisibility();
start();
