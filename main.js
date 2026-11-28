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
let syncing = false; // writing our selection to LUNA
// Hidden (panel or window closed, page in the background): the page lets go of LUNA, see suspend().
let suspended = false;
let suspendWanted = false; // hidden while an edit was running: suspend once it is done
let generation = 0; // bumps on each suspend, so work started before it stops there
let keys = null; // LUNA's shortcuts, bound to the connection
let lunaReleases = []; // the connection's own subscriptions
let stash = null; // the selection and scroll kept over a pause, to put back on resume
let followPending = false; // LUNA's selection moved while we were writing ours: look again after
let lastSynced = null; // the note selection (sorted row ids) LUNA and the list last agreed on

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
  } catch {}
}

function setStatus(text) {
  $('status').textContent = text;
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
  }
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

/** The faint bar behind a note's velocity, as long as the velocity is high (127 = full cell). */
function setVelocityBar(td, velocity) {
  td.classList.add('velocity');
  td.style.setProperty('--vel', `${Math.round((velocity / 127) * 1000) / 10}%`);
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

/** Mirror the selected notes to LUNA's note selection (its piano roll). */
async function syncToLuna({ force = false } = {}) {
  if (!syncOn || busy || !region) return;
  const notes = [...selected].filter((id) => rowById(id)?.kind === 'note');
  const key = noteKey(notes);
  if (!force && key === lastSynced) return;
  lastSynced = key;
  syncing = true;
  try {
    await AddOnLogic.selectInLuna(session, region, notes);
  } catch (e) {
    console.warn('MIDI List Editor: could not select in LUNA', e);
  } finally {
    syncing = false;
  }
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

// ---- Editing ----------------------------------------------------------------------------------

/** Run a planned edit, follow the edited rows to their new ids, and report what was skipped. */
async function runEdits(plan, column) {
  pauseCatch();
  if (!plan.edits.length) {
    if (plan.skipped) showMessage(skippedText(plan, column), false);
    return;
  }
  setBusy(true);
  try {
    const ids = await AddOnLogic.applyEdits(session, region, plan.edits);
    const remap = (id) => ids.get(id) ?? id;
    selected = new Set([...selected].map(remap));
    if (picked) picked = { ...picked, rowid: remap(picked.rowid) };
    if (anchor !== null) anchor = remap(anchor);
    if (plan.skipped) showMessage(skippedText(plan, column), false);
  } catch (e) {
    showMessage(e instanceof AddOnLogic.EditError ? e.message : `LUNA refused the edit: ${e.message}`);
    steps = [];
  } finally {
    setBusy(false);
    render();
    paintSelection();
    // The SDK borrowed LUNA's selection for the edit and put the old one back, with the old row
    // ids: show ours again, then look the region up once (changes during the edit were ours).
    await syncToLuna({ force: true });
    followSelection();
  }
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

/** Arrow up/down: every target row moves by the same step. Presses made mid-edit add up. */
async function step(dir, size) {
  if (!picked || !region) return;
  const last = steps.at(-1);
  if (last && last.size === size) last.dir += dir;
  else steps.push({ dir, size });
  if (busy) return;
  while (steps.length && picked) {
    const { dir: n, size: s } = steps.shift();
    const plan = AddOnLogic.planStep(session, targetsFor(picked.rowid), picked.column, n, s, division, snapOn);
    await runEdits(plan, picked.column);
  }
  steps = [];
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
  $('ccFilter').value = advanced.cc === null ? '' : String(advanced.cc);
  $('chFilter').value = advanced.channel === null ? '' : String(advanced.channel);
  for (const k of ['noteFrom', 'noteTo', 'valFrom', 'valTo']) {
    const input = $(k);
    if (document.activeElement !== input) input.value = advanced[k];
    input.classList.toggle('invalid', !!compiled.errors[k]);
    input.title = compiled.errors[k] ?? '';
  }
  $('locFilter').checked = advanced.locators;
  $('moreCount').textContent = compiled.count ? ` (${compiled.count})` : '';
  $('more').classList.toggle('active', compiled.count > 0);
}

function wireAdvanced() {
  const option = (parent, value, text) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    parent.appendChild(o);
  };
  const cc = $('ccFilter');
  option(cc, '', 'All');
  for (const o of AddOnLogic.ccOptions()) option(cc, String(o.value), o.label);
  cc.addEventListener('change', () => {
    advanced = { ...advanced, cc: cc.value === '' ? null : Number(cc.value) };
    advancedChanged();
  });
  const ch = $('chFilter');
  option(ch, '', 'All');
  for (let i = 0; i < 16; i++) option(ch, String(i), String(i + 1));
  ch.addEventListener('change', () => {
    advanced = { ...advanced, channel: ch.value === '' ? null : Number(ch.value) };
    advancedChanged();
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
  drag = {
    column,
    takers: mode.takers,
    skipped: mode.skipped,
    amount: 0,
    lastY: y,
    travel: 0,
    live: mode.live ? AddOnLogic.liveDrag(session, region, mode.takers, column, mode.live) : null,
  };
  setBusy(true);
  document.body.classList.add('dragging');
  for (const r of drag.takers) cellFor(r.rowid, column)?.classList.add('dragged');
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
  const amount = AddOnLogic.clampDrag(region, d.takers, d.column, d.amount + steps * unit);
  if (amount === d.amount) return;
  d.amount = amount;
  paintDrag();
  d.live?.set(amount);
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
    if (!hit || hit.td.classList.contains('editing') || drag || e.button > 0) return;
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
    e.preventDefault(); // no text selection on Shift+click or while dragging
    table.focus({ preventScroll: true });
  });
  document.addEventListener('mousemove', (e) => {
    // The button came up outside the window (no mouseup reached the page): the drag is over.
    if (e.isTrusted && e.buttons === 0 && (drag || pending)) {
      if (drag) endDrag(false);
      pending = null;
      return;
    }
    if (drag) return moveDrag(e);
    if (pending && Math.abs(e.clientY - pending.y) >= AddOnLogic.DRAG_PIXELS) {
      startDrag();
      if (drag) moveDrag(e);
    }
  });
  document.addEventListener('mouseup', () => {
    if (drag) endDrag(false);
    else if (pending?.collapse) selectOnly(pending.rowid, pending.column);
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
  for (const { type, label } of AddOnLogic.FILTERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.type = type;
    btn.textContent = label;
    btn.title = `Show or hide ${label}`;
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
  th.firstChild.textContent = lengthMode === 'end' ? 'End' : 'Length';
  th.title = lengthMode === 'end' ? "The note's end position (Display format)" : "The note's length";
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

/** Read LUNA's GRID and SNAP from its main context (`grid_modifier`, `grid_adaptive` are untyped). */
function readLunaGrid() {
  const ctx = session?.context;
  if (!ctx) return null;
  return AddOnLogic.lunaGrid({
    grid: ctx.grid.value,
    modifier: ctx.property('grid_modifier').value,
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
const DEFAULT_WIDTHS = { position: 104, status: 100, ch: 36, num: 112, val: 62, length: 92 };
const MIN_WIDTH = 28;
// Only the columns the user resized are remembered, so a new default reaches the others.
// Version 0.10 saved every column: a saved width equal to its old default was never chosen
// (Val's was 44 until Pitch Bend showed one 14-bit value).
const OLD_DEFAULTS = { position: 104, status: 84, ch: 36, num: 112, val: 44, length: 92 };
let customWidths = Object.fromEntries(
  Object.entries(load('widths', {}, (v) => v && typeof v === 'object' && !Array.isArray(v)))
    .filter(([c, w]) => c in DEFAULT_WIDTHS && Number.isFinite(w) && w !== OLD_DEFAULTS[c]),
);
let widths = { ...DEFAULT_WIDTHS, ...customWidths };

function applyWidths() {
  let total = 0;
  for (const col of $('table').querySelectorAll('col')) {
    const w = Math.max(MIN_WIDTH, Math.round(Number(widths[col.dataset.column]) || DEFAULT_WIDTHS[col.dataset.column]));
    col.style.width = `${w}px`;
    total += w;
  }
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
}

async function bindSession() {
  if (suspended || !luna) return;
  const gen = generation;
  const stale = () => gen !== generation;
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
  for (const prop of [ctx.grid, ctx.gridEnable, ctx.property('grid_modifier'), ctx.property('grid_adaptive')]) {
    keep(prop.onChange(lunaGridChanged));
  }
  lunaGridChanged();
  keep(session.name.onChange(() => setStatus(session.name.value ?? session.uid)));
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
wireVisibility();
start();
