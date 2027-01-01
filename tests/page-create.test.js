// @vitest-environment happy-dom
// The page's new rows (the "+" menu, Cmd+C / Cmd+V / Cmd+D), More filters, the velocity bar,
// the Length / End choice and Tab between values, against Luna.MockEngine.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installControllerCommand } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const SESSION = '/sessions/abc';
const CTX = `${SESSION}/contexts/main`;
const KEY = (k) => `com.denisb3142.midi-list-editor.${k}`;

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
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
await clip.addNotes([
  { pitch: 60, tick: 0, lengthTicks: B, velocity: 127 },
  { pitch: 64, tick: B, lengthTicks: B, velocity: 64 },
]);
await clip.addMidi([{ tick: B / 2, status: 0xb0, data1: 1, data2: 40 }]); // Modulation
await engine.settled();
installControllerCommand(engine, { sessionUid: 'abc', clipPath: clip.path, clipStart: BAR });

const html = readFileSync(new URL('../index.html', 'file://' + process.cwd() + '/tests/'), 'utf8');
document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
localStorage.clear();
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
const table = () => [...$('rows').querySelectorAll('tr')].map((tr) => [...tr.children].filter((td) => !td.classList.contains("mute")).map((td) => td.textContent));
const kinds = () => table().map((r) => `${r[0]} ${r[1]} ${r[3]}`);
const trs = () => [...$('rows').querySelectorAll('tr')];
const cell = (row, column) => trs()[row]?.querySelector(`td.${column}`);
const mouse = (el, type, opts = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, ...opts }));
const key = (el, k, opts = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', opts);
  mouse(document, 'mouseup');
};
const selectedIdx = () => trs().map((tr, i) => (tr.classList.contains('selected') ? i : -1)).filter((i) => i >= 0);
const pickedAt = () => {
  const td = $('rows').querySelector('td.picked');
  return td ? [trs().indexOf(td.parentElement), td.dataset.column] : null;
};
const seek = (t) => engine.setValue(SESSION, 'location', engine.locationAt(SESSION, t));
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());
const setInput = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
/** A multiple-choice menu (More filters): open it, press All / None, tick values, read its label. */
const multi = (id) => {
  const root = $(id);
  const open = () => {
    if (root.querySelector('.multi-pop').hidden) root.querySelector('.multi-btn').click();
  };
  return {
    label: () => root.querySelector('.multi-btn').textContent,
    isOpen: () => !root.querySelector('.multi-pop').hidden,
    open,
    all: () => (open(), [...root.querySelectorAll('.multi-actions button')].find((b) => b.textContent === 'All').click()),
    none: () => (open(), [...root.querySelectorAll('.multi-actions button')].find((b) => b.textContent === 'None').click()),
    box: (value) => root.querySelector(`.multi-list input[value="${value}"]`),
    tick: (value, on = true) => {
      open();
      const box = root.querySelector(`.multi-list input[value="${value}"]`);
      box.checked = on;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    },
  };
};
const choose = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

async function showRegion(rows = 3) {
  engine.setValue(CTX, 'selection_start', BAR);
  engine.setValue(CTX, 'selection_stop', 3 * BAR);
  engine.setValue(CTX, 'selection_playlists', [lane.id]);
  engine.setValue(CTX, 'selection_tracks', ['Keys']);
  await until(() => table().length === rows, `${rows} rows`);
}

describe('velocity bar and Length / End', () => {
  it('draws a bar behind each note velocity, as long as the velocity', async () => {
    await showRegion();
    expect(kinds()).toEqual(['2 1 1 0 Note C4', '2 1 3 0 Control 1', '2 2 1 0 Note E4']);
    expect(cell(0, 'val').classList.contains('velocity')).toBe(true);
    expect(cell(0, 'val').style.getPropertyValue('--vel')).toBe('100%');
    expect(cell(2, 'val').style.getPropertyValue('--vel')).toBe('50.4%');
    // Coloured by value: blue, green, yellow, orange, red.
    expect(cell(0, 'val').style.getPropertyValue('--vel-hue')).toBe('0');
    const hues = Array.from({ length: 128 }, (_, v) => AddOnLogic.velocityHue(v));
    expect([hues[0], hues[25], hues[50], hues[72], hues[100], hues[127]]).toEqual([220, 205, 130, 52, 28, 0]);
    expect(hues.every((h, v) => v === 0 || h <= hues[v - 1])).toBe(true);
    expect(cell(1, 'val').classList.contains('velocity')).toBe(false); // not on events
  });

  it('shows the note end instead of its length on demand, and remembers it', async () => {
    const th = () => document.querySelector('thead th.length').firstChild.textContent;
    expect(th()).toBe('Length/Info');
    expect(cell(0, 'length').textContent).toBe('0 1 0 0');
    choose($('lengthMode'), 'end');
    expect(th()).toBe('End/Info');
    expect(cell(0, 'length').textContent).toBe('2 2 1 0');
    expect(JSON.parse(localStorage.getItem(KEY('lengthMode')))).toBe('end');
    // Typed in End mode: an end position.
    click(0, 'length');
    mouse(cell(0, 'length'), 'dblclick');
    const input = cell(0, 'length').querySelector('input');
    input.value = '2 3 1 0';
    key(input, 'Enter');
    await until(() => table().find((r) => r[3] === 'C4')?.[5] === '2 3 1 0', 'the new end');
    choose($('lengthMode'), 'length');
    expect(table().find((r) => r[3] === 'C4')[5]).toBe('0 2 0 0');
  });
});

describe('Tab between values', () => {
  it('commits and opens the next value; Shift+Tab the previous one; on to the next row at the end', async () => {
    const c4 = trs().findIndex((tr) => tr.children[4].textContent === 'C4');
    expect(c4).toBe(0);
    click(c4, 'num');
    mouse(cell(c4, 'num'), 'dblclick');
    let input = cell(c4, 'num').querySelector('input');
    input.value = 'D4';
    key(input, 'Tab');
    await until(() => !!cell(0, 'val')?.querySelector('input'), 'the Val field open');
    expect(table()[0][3]).toBe('D4');
    input = cell(0, 'val').querySelector('input');
    expect(input.value).toBe('127');
    key(input, 'Tab', { shiftKey: true }); // unchanged: just back to Num
    await until(() => !!cell(0, 'num')?.querySelector('input'), 'the Num field open');
    input = cell(0, 'num').querySelector('input');
    key(input, 'Tab');
    await until(() => !!cell(0, 'val')?.querySelector('input'), 'Val again');
    key(cell(0, 'val').querySelector('input'), 'Tab');
    await until(() => !!cell(0, 'length')?.querySelector('input'), 'Length');
    key(cell(0, 'length').querySelector('input'), 'Tab'); // past the last value: the next row
    await until(() => !!cell(1, 'position')?.querySelector('input'), 'the next row');
    expect(selectedIdx()).toEqual([1]);
    key(cell(1, 'position').querySelector('input'), 'Escape');
    await until(() => !$('rows').querySelector('input'), 'closed');
  });
});

describe('the + menu', () => {
  it('lists the five types and adds one at the playhead, selected, as one add_midi post', async () => {
    const items = [...$('addMenu').querySelectorAll('button')].map((b) => b.textContent);
    expect(items).toEqual(['Note', 'Control', 'Pitch Bend', 'Aftertouch', 'Program']);
    expect($('addMenu').hidden).toBe(true);
    $('add').click();
    expect($('addMenu').hidden).toBe(false);
    seek(BAR + 3 * B); // bar 2 beat 4
    await until(() => true, 'the playhead');
    const req = engine.requests.length;
    const tx = engine.transactions.length;
    $('addMenu').querySelector('[data-type="note"]').click();
    expect($('addMenu').hidden).toBe(true);
    await until(() => table().length === 4, 'the new note');
    expect(table().at(-1)).toEqual(['2 4 1 0', 'Note', '1', 'C3', '100', '0 0 1 0']);
    expect(posts(req)).toContain('add_midi');
    expect(posts(req).filter((p) => p === 'add_midi')).toHaveLength(1);
    expect(engine.transactions.slice(tx)).toEqual([]);
    expect($('message').hidden ? '' : $('message').textContent).toBe('');
    expect(selectedIdx()).toEqual([3]);
    expect(pickedAt()).toEqual([3, 'num']);
  });

  it('lists the CCs by name in a Control submenu, those of the region first', async () => {
    $('add').click();
    const control = $('addMenu').querySelector('[data-type="control"]');
    expect($('ccMenu').hidden).toBe(true);
    control.click(); // opens the submenu, creates nothing
    expect($('ccMenu').hidden).toBe(false);
    expect(control.getAttribute('aria-expanded')).toBe('true');
    const groups = [...$('ccMenu').querySelectorAll('.group')].map((g) => g.textContent);
    expect(groups).toEqual(['In this region', 'Common', 'Other named CCs', '']);
    const items = [...$('ccMenu').querySelectorAll('button[data-cc]')].map((b) => b.dataset.cc);
    expect(items.slice(0, 8)).toEqual(['1', '2', '7', '10', '11', '64', '66', '67']); // Modulation is in the region
    expect(items.indexOf('2')).toBe(1);
    expect(items.filter((c) => c === '1')).toHaveLength(1); // not listed twice
    expect(items.at(-1)).toBe('other');
    expect($('ccMenu').querySelector('[data-cc="67"]').firstChild.textContent).toBe('Soft Pedal');
    expect(table()).toHaveLength(4);
    // Volume: 100 by default.
    const req = engine.requests.length;
    $('ccMenu').querySelector('[data-cc="7"]').click();
    expect($('addMenu').hidden).toBe(true);
    await until(() => table().length === 5, 'the Volume');
    expect(posts(req).filter((p) => p === 'add_midi')).toHaveLength(1);
    const vol = table().find((r) => r[5] === 'Volume');
    expect([vol[0], vol[4]]).toEqual(['2 4 1 0', '100']);
  });

  it('adds any CC by number with Other CC..., refusing a bad number', async () => {
    $('add').click();
    $('addMenu').querySelector('[data-type="control"]').click();
    // Volume, now in the region, comes first.
    expect([...$('ccMenu').querySelectorAll('button[data-cc]')].slice(0, 2).map((b) => b.dataset.cc)).toEqual(['1', '7']);
    $('ccMenu').querySelector('[data-cc="other"]').click();
    const input = $('otherCc');
    expect(input.closest('.othercc').hidden).toBe(false);
    input.value = '128';
    key(input, 'Enter');
    expect(input.classList.contains('invalid')).toBe(true);
    expect($('addMenu').hidden).toBe(false);
    input.value = '20';
    key(input, 'Enter');
    await until(() => table().length === 6, 'CC 20');
    const cc20 = table().find((r) => r[5] === 'CC 20');
    expect(cc20[4]).toBe('0');
    // Clean up for the next tests: delete it and the Volume (two rows at 2 4 1 0, selected one by one).
    for (const name of ['CC 20', 'Volume']) {
      click(trs().findIndex((tr) => tr.querySelector('td.length').textContent === name));
      key($('table'), 'Delete');
      await until(() => !table().some((r) => r[5] === name), `${name} gone`);
    }
  });

  it('adds a Control (Sustain 127) and a Pitch Bend (0) with their defaults', async () => {
    $('add').click();
    $('addMenu').querySelector('[data-type="control"]').click();
    $('ccMenu').querySelector('[data-cc="64"]').click();
    await until(() => table().length === 5, 'the Control');
    $('add').click();
    $('addMenu').querySelector('[data-type="pitchbend"]').click();
    await until(() => table().length === 6, 'the Pitch Bend');
    expect(table().filter((r) => r[0] === '2 4 1 0').map((r) => [r[1], r[3], r[4]])).toEqual([
      ['Control', '64', '127'],
      ['Pitch Bend', '', '0'],
      ['Note', 'C3', '100'],
    ]);
    expect(pickedAt()).toEqual([trs().findIndex((tr) => tr.children[2].textContent === 'Pitch Bend'), 'val']);
  });

  it('says so when the playhead is outside the region', async () => {
    seek(0);
    await until(() => true, 'the playhead');
    $('add').click();
    $('addMenu').querySelector('[data-type="program"]').click();
    await until(() => !$('message').hidden, 'a message');
    expect($('message').textContent).toMatch(/playhead inside the region/);
    expect(table()).toHaveLength(6);
  });
});

describe('copy, paste, duplicate', () => {
  it('Cmd+C then Cmd+V pastes at the playhead, keeping the spacing, as one post', async () => {
    const c4 = trs().findIndex((tr) => tr.children[4].textContent === 'D4'); // renamed by the Tab test
    click(c4);
    click(trs().findIndex((tr) => tr.querySelector('td.length').textContent === 'Modulation'), 'position', { metaKey: true });
    key($('table'), 'c', { metaKey: true });
    expect($('message').textContent).toMatch(/Copied 2 rows/);
    seek(2 * BAR); // bar 3
    await until(() => true, 'the playhead');
    const req = engine.requests.length;
    const ev = key($('table'), 'v', { metaKey: true });
    expect(ev).toBe(false); // the list's paste, not LUNA's
    await until(() => table().length === 8, 'two pasted rows');
    expect(posts(req).filter((p) => p === 'add_midi')).toHaveLength(1);
    const pasted = table().filter((r) => r[0].startsWith('3 1'));
    expect(pasted.map((r) => [r[0], r[1], r[3], r[4]])).toEqual([['3 1 1 0', 'Note', 'D4', '127'], ['3 1 3 0', 'Control', '1', '40']]);
    expect(selectedIdx().map((i) => table()[i][0])).toEqual(['3 1 1 0', '3 1 3 0']);
  });

  it('Cmd+D duplicates the selection right after it', async () => {
    // The two pasted rows are selected: the note (2 beats long, edited above) and the CC.
    const req = engine.requests.length;
    key($('table'), 'd', { metaKey: true });
    await until(() => table().length === 10, 'two duplicated rows');
    expect(posts(req).filter((p) => p === 'add_midi')).toHaveLength(1);
    const dup = selectedIdx().map((i) => [table()[i][0], table()[i][1]]);
    expect(dup).toEqual([['3 3 1 0', 'Note'], ['3 3 3 0', 'Control']]); // after the note's end
  });
});

describe('More filters', () => {
  it('filters by CC, channel, note range, Val range and locators; remembered; Reset clears', async () => {
    expect($('more').open).toBe(false);
    const cc = multi('ccFilter');
    expect(cc.label()).toBe('CC');
    expect(cc.box(64).parentElement.textContent.trim()).toBe('64 Sustain');
    cc.none();
    cc.tick(64);
    await until(() => !table().some((r) => r[5] === 'Modulation'), 'Modulation hidden');
    expect(cc.label()).toBe('CC (1)');
    expect(table().some((r) => r[5] === 'Sustain')).toBe(true);
    expect(table().some((r) => r[1] === 'Note')).toBe(true); // other types stay
    expect($('moreCount').textContent).toBe(' (1)');
    expect(JSON.parse(localStorage.getItem(KEY('advanced')))).toMatchObject({ cc: [64] });
    // Several at once: Modulation and Sustain.
    cc.tick(1);
    await until(() => table().some((r) => r[5] === 'Modulation') && table().some((r) => r[5] === 'Sustain'), 'both');
    expect(cc.label()).toBe('CC (2)');
    expect(JSON.parse(localStorage.getItem(KEY('advanced')))).toMatchObject({ cc: [1, 64] });
    // The menu closes on Escape and on a click elsewhere, and keeps the choice.
    cc.box(1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(cc.isOpen()).toBe(false);
    cc.open();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(cc.isOpen()).toBe(false);
    expect(cc.label()).toBe('CC (2)');
    cc.none(); // None: no Control row at all
    await until(() => !table().some((r) => r[1] === 'Control'), 'no Control');
    expect(cc.label()).toBe('CC (0)');
    cc.all();
    await until(() => table().some((r) => r[5] === 'Modulation'), 'All again');
    expect(cc.label()).toBe('CC');
    expect($('moreCount').textContent).toBe('');
    cc.none();
    cc.tick(64);

    setInput($('noteFrom'), 'C3');
    setInput($('noteTo'), 'C3');
    await until(() => table().filter((r) => r[1] === 'Note').every((r) => r[3] === 'C3'), 'only C3');
    setInput($('noteTo'), 'nope');
    expect($('noteTo').classList.contains('invalid')).toBe(true);
    setInput($('noteTo'), '');
    setInput($('noteFrom'), '');

    setInput($('valFrom'), '100');
    await until(() => table().every((r) => Number(r[4]) >= 100), 'Val at least 100');
    expect(table().some((r) => r[1] === 'Pitch Bend')).toBe(false); // 0 < 100
    setInput($('valFrom'), '');

    const ch = multi('chFilter');
    ch.none();
    ch.tick(1); // channel 2: none
    await until(() => table().length === 0 && !$('empty').hidden, 'nothing on channel 2');
    expect(ch.label()).toBe('Channel (1)');
    expect($('empty').textContent).toMatch(/No row matches the filters/);
    ch.tick(0); // channels 1 and 2
    await until(() => table().length > 0, 'channel 1 back');
    expect(ch.label()).toBe('Channel (2)');
    ch.all();
    expect(ch.label()).toBe('Channel');

    engine.setValue(SESSION, 'loop_start', 2 * BAR);
    engine.setValue(SESSION, 'loop_stop', 3 * BAR);
    $('locFilter').checked = true;
    $('locFilter').dispatchEvent(new Event('change'));
    await until(() => table().length > 0 && table().every((r) => r[0].startsWith('3 ')), 'bar 3 only');
    engine.setValue(SESSION, 'loop_start', BAR);
    engine.setValue(SESSION, 'loop_stop', BAR + B);
    await until(() => table().every((r) => r[0].startsWith('2 1')), 'the locators followed');

    $('selectFiltered').click();
    expect(selectedIdx()).toEqual(table().map((_, i) => i));

    $('resetFilters').click();
    await until(() => table().length === 10, 'every row back');
    expect($('moreCount').textContent).toBe('');
    expect(JSON.parse(localStorage.getItem(KEY('advanced')))).toEqual({ cc: null, channel: null, noteFrom: '', noteTo: '', valFrom: '', valTo: '', locators: false });
  });
});
