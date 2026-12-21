// @vitest-environment happy-dom
// The CC shortcut buttons (1.0.4): the same filter as the CC list of More filters, lit from it;
// right-click puts another CC on a button, remembered in luna.storage.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';
import { installControllerCommand } from './mock-note-commands.js';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const CTX = '/sessions/abc/contexts/main';

const engine = new Luna.MockEngine();
engine.addSession('abc', { name: 'Demo', tracks: ['Keys'] });
const clipUid = engine.addMidiClip('abc', 'Keys', { startTick: BAR, stopTick: 3 * BAR, name: 'Keys 1' });
await engine.settled();

const connect = Luna.connect.bind(Luna);
const luna = await connect({ port_: engine.port() });
globalThis.Luna = new Proxy(Luna, { get: (t, k) => (k === 'connect' ? async () => luna : t[k]) });

// The MIDI goes in through a second client, as if played in LUNA.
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
  { tick: 0, status: 0xb0, data1: 64, data2: 127 },
  { tick: B / 4, status: 0xb0, data1: 1, data2: 40 },
  { tick: B / 2, status: 0xb0, data1: 11, data2: 90 },
  { tick: B, status: 0xb0, data1: 74, data2: 20 },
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
const filter = (type) => $('filters').querySelector(`button[data-type="${type}"]`);
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post').map((r) => r.path.split('/').pop());
const lunaNotes = () => (engine.value(CTX, 'selection_notes') ?? []).flatMap((p) => p.notes.map((n) => n[0]));


const KEY = (name) => `com.denisb3142.midi-list-editor.${name}`;
const stored = (name) => JSON.parse(localStorage.getItem(KEY(name)));
const buttons = () => [...$('ccShortcuts').querySelectorAll('button[data-index]')];
const names = () => buttons().map((b) => b.textContent);
const short = (name) => buttons().find((b) => b.textContent === name);
const lit = () => [...$('ccShortcuts').querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent);
const box = (n) => $('ccFilter').querySelector(`.multi-list input[value="${n}"]`);
const ticked = () => [...$('ccFilter').querySelectorAll('.multi-list input')].filter((b) => b.checked).map((b) => Number(b.value));
const listButton = (text) => [...$('ccFilter').querySelectorAll('.multi-actions button')].find((b) => b.textContent === text);
const tickBox = (n, on) => {
  box(n).checked = on;
  box(n).dispatchEvent(new Event('change', { bubbles: true }));
};
const listLabel = () => $('ccFilter').querySelector('.multi-btn').textContent;
const ccRows = () => table().filter((r) => r[1] === 'Control').map((r) => Number(r[3]));
const notes = () => table().filter((r) => r[1] === 'Note').length;
const menu = () => $('shortcutMenu');
const rightClick = (name) => {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  short(name).dispatchEvent(e);
  return e;
};

describe('CC shortcuts', () => {
  it('starts with All lit, the six shortcuts off and every box of the list ticked', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 7, 'seven rows');
    expect(names()).toEqual(['Mod', 'Breath', 'Vol', 'Pan', 'Expr', 'Sust']);
    expect(lit()).toEqual(['All']);
    expect(ticked()).toHaveLength(128);
    expect(listButton('All').getAttribute('aria-pressed')).toBe('true');
    expect(listLabel()).toBe('CC');
    expect(ccRows()).toEqual([64, 1, 11, 74]);
  });

  it('ticks the list, several at once, and the last one off is All again', () => {
    short('Mod').click();
    expect(lit()).toEqual(['Mod']);
    expect(ticked()).toEqual([1]);
    expect(ccRows()).toEqual([1]);
    expect(notes()).toBe(3); // the other types stay
    short('Expr').click();
    expect(lit()).toEqual(['Mod', 'Expr']);
    expect(ticked()).toEqual([1, 11]);
    expect(ccRows()).toEqual([1, 11]);
    expect(stored('advanced').cc).toEqual([1, 11]);
    short('Mod').click();
    short('Expr').click();
    expect(lit()).toEqual(['All']);
    expect(stored('advanced').cc).toBeNull();
    expect(ccRows()).toHaveLength(4);
  });

  it('follows the list: unticking a box hides that CC alone, None hides them all', () => {
    expect(ticked()).toHaveLength(128);
    tickBox(64, false); // all but Sustain
    expect(ccRows()).toEqual([1, 11, 74]);
    expect(lit()).toEqual(['Mod', 'Breath', 'Vol', 'Pan', 'Expr']);
    expect(listLabel()).toBe('CC (127)');
    expect(listButton('All').getAttribute('aria-pressed')).toBe('false');
    expect($('ccExtra').hidden).toBe(true); // Sust, unlit, says it
    expect(stored('advanced').cc).toHaveLength(127);
    expect(stored('advanced').cc).not.toContain(64);
    tickBox(74, false); // no button for 74: the chip counts it
    expect(ccRows()).toEqual([1, 11]);
    expect($('ccExtra').textContent).toBe('−1');
    expect($('ccExtra').title).toContain('Hidden: CC 74');
    tickBox(74, true);
    tickBox(64, true); // every box ticked again: All
    expect(lit()).toEqual(['All']);
    expect(stored('advanced').cc).toBeNull();
    expect(listLabel()).toBe('CC');
    expect(ccRows()).toEqual([64, 1, 11, 74]);

    listButton('None').click();
    expect(ccRows()).toEqual([]);
    expect(ticked()).toEqual([]);
    expect(lit()).toEqual([]);
    expect(listButton('None').getAttribute('aria-pressed')).toBe('true');
    expect(listLabel()).toBe('CC (0)');
    expect($('ccExtra').textContent).toBe('None');
    tickBox(74, true);
    expect(ccRows()).toEqual([74]);
    expect($('ccExtra').textContent).toBe('+1');
    tickBox(74, false); // the last one off: None, not All
    expect(ccRows()).toEqual([]);
    expect($('ccExtra').textContent).toBe('None');

    listButton('All').click();
    short('Mod').click(); // a shortcut isolates its CC, in the list too
    expect(ticked()).toEqual([1]);
    expect(listLabel()).toBe('CC (1)');
    tickBox(64, true);
    expect(lit()).toEqual(['Mod', 'Sust']);
    expect(ccRows()).toEqual([64, 1]);
    $('resetFilters').click();
    expect(lit()).toEqual(['All']);
    expect(ticked()).toHaveLength(128);
  });

  it('brings back All from "all but one" with that shortcut', () => {
    tickBox(64, false);
    short('Sust').click();
    expect(lit()).toEqual(['All']);
    expect(stored('advanced').cc).toBeNull();
    tickBox(64, false);
    short('Mod').click(); // lit: Mod is hidden too
    expect(ccRows()).toEqual([11, 74]);
    expect(listLabel()).toBe('CC (126)');
    $('ccAll').click();
  });

  it('brings Control back when a shortcut is clicked while it is hidden', () => {
    const ctrl = filter('control');
    ctrl.click();
    expect(ccRows()).toEqual([]);
    expect($('ccAll').classList.contains('present')).toBe(false); // outlined
    short('Mod').click();
    expect(ctrl.getAttribute('aria-pressed')).toBe('true');
    expect(ccRows()).toEqual([1]);
    ctrl.click();
    short('Mod').click(); // already lit: shown again, not dropped
    expect(ccRows()).toEqual([1]);
    ctrl.click();
    tickBox(11, true); // the list does the same
    expect(ccRows()).toEqual([1, 11]);
    ctrl.click();
    $('ccAll').click();
    expect(ccRows()).toHaveLength(4);
    expect(stored('hidden')).toEqual([]);
  });

  it('puts another CC on a button with a right-click, without touching the filter', async () => {
    short('Breath').click();
    expect(rightClick('Breath').defaultPrevented).toBe(true);
    expect(menu().hidden).toBe(false);
    menu().querySelector('.list button[data-cc="74"]').click();
    expect(menu().hidden).toBe(true);
    expect(names()).toEqual(['Mod', 'Cutoff', 'Vol', 'Pan', 'Expr', 'Sust']);
    expect(ticked()).toEqual([2]);
    expect($('ccExtra').textContent).toBe('+1'); // Breath, still chosen
    $('ccAll').click();

    rightClick('Cutoff');
    const form = menu().querySelector('form');
    const submit = (v) => {
      form.querySelector('input').value = v;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    submit('200');
    expect(menu().hidden).toBe(false);
    expect(form.querySelector('input').classList.contains('invalid')).toBe(true);
    submit('20');
    expect(names()[1]).toBe('CC 20');

    rightClick('CC 20'); // a number another button has: the two swap
    menu().querySelector('.list button[data-cc="64"]').click();
    expect(names()).toEqual(['Mod', 'Sust', 'Vol', 'Pan', 'Expr', 'CC 20']);
    expect(stored('ccShortcuts')).toEqual([1, 64, 7, 10, 11, 20]);
    const store = other.storage.context('com.denisb3142.midi-list-editor');
    let kept;
    for (let i = 0; i < 100 && !kept; i++) {
      await new Promise((r) => setTimeout(r, 20));
      kept = (await store.get('settings'))?.ccShortcuts;
    }
    expect(kept).toEqual([1, 64, 7, 10, 11, 20]);

    rightClick('Mod');
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu().hidden).toBe(true);
    rightClick('Mod');
    $('shortcutReset').click();
    expect(names()).toEqual(['Mod', 'Breath', 'Vol', 'Pan', 'Expr', 'Sust']);
  });

  it('refuses a damaged set of shortcuts', () => {
    const ok = globalThis.AddOnLogic.isCcShortcuts;
    expect(ok([1, 2, 7, 10, 11, 64])).toBe(true);
    for (const bad of [null, [], [1, 1, 7, 10, 11, 64], [1, 2, 7, 10, 11, 128], [1, 2, 7]]) expect(ok(bad)).toBe(false);
  });
});
