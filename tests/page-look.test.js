// @vitest-environment happy-dom
// The Logic-inspired look (1.0.2): the M column, Quantize and the Q button, dots in positions,
// Length/Info, the type buttons as a grid with SysEx, the MIDI In icon, columns that fit.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

const B = Luna.TICKS_PER_BEAT;
const BAR = Luna.WHOLE_NOTE;
const DT = Luna.TICKS_PER_DISPLAY_TICK;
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
  { pitch: 60, tick: 21 * DT, lengthTicks: B, velocity: 100 }, // just after the downbeat
  { pitch: 64, tick: B - 50 * DT, lengthTicks: B, velocity: 80 }, // just before beat 2
  { pitch: 67, tick: 2 * B, lengthTicks: B, velocity: 70 },
]);
await clip.addMidi([
  { tick: B / 2, status: 0xb0, data1: 64, data2: 127 }, // Sustain
  { tick: 3 * B, status: 0xf0, sysex: [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7] },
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
const click = (row, column = 'position', opts = {}) => {
  mouse(cell(row, column), 'mousedown', opts);
  mouse(document, 'mouseup', opts);
};
const key = (el, k, opts = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
const transactions = (from) => engine.requests.slice(from).filter((r) => /_transaction$/.test(r.path)).map((r) => r.path.split('/').pop());
const posts = (from) => engine.requests.slice(from).filter((r) => r.verb === 'post' && !/_transaction$/.test(r.path)).map((r) => r.path.split('/').pop());
const row = (name) => table().findIndex((r) => r[3] === name && r[1] === 'Note');
const choose = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('the Logic-inspired look', () => {
  it('shows M, Length/Info, and a Control as number + name', async () => {
    engine.setValue(CTX, 'selection_start', BAR);
    engine.setValue(CTX, 'selection_stop', 3 * BAR);
    engine.setValue(CTX, 'selection_playlists', [lane.id]);
    engine.setValue(CTX, 'selection_tracks', ['Keys']);
    await until(() => table().length === 5, 'five rows');
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['M', 'Position', 'Status', 'Ch', 'Num', 'Val', 'Length/Info']);
    const sustain = table().find((r) => r[1] === 'Control');
    expect([sustain[3], sustain[5]]).toEqual(['64', 'Sustain']);
    expect(table().find((r) => r[1] === 'SysEx')).toBeTruthy();
  });

  it('lays the type buttons out on one compact line with short names, SysEx included and lit', () => {
    const buttons = [...$('filters').querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Notes', 'Ctrl', 'AT', 'Poly', 'Bend', 'Prog', 'SysEx']);
    expect(buttons.find((b) => b.textContent === 'SysEx').classList.contains('present')).toBe(true);
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    expect(css).toMatch(/#filters, #ccShortcuts \{ display: flex; flex-wrap: wrap;/);
  });

  it('says each filter button\'s state in its tooltip', async () => {
    const btn = (label) => [...$('filters').querySelectorAll('button')].find((b) => b.dataset.label === label);
    expect(btn('Control').title).toBe('Control: shown (yellow), in this region. Click to hide.');
    expect(btn('Pitch Bend').title).toBe('Pitch Bend: shown (yellow outline), not in this region. Click to hide.');
    btn('Pitch Bend').click();
    await until(() => btn('Pitch Bend').getAttribute('aria-pressed') === 'false', 'hidden');
    expect(btn('Pitch Bend').title).toBe('Pitch Bend: hidden (grey), not in this region. Click to show.');
    btn('Pitch Bend').click();
    await until(() => btn('Pitch Bend').getAttribute('aria-pressed') === 'true', 'shown');
  });

  it('hides SysEx with its button', async () => {
    const sysex = [...$('filters').querySelectorAll('button')].find((b) => b.textContent === 'SysEx');
    sysex.click();
    await until(() => !table().some((r) => r[1] === 'SysEx'), 'SysEx hidden');
    sysex.click();
    await until(() => table().some((r) => r[1] === 'SysEx'), 'SysEx back');
  });

  it('mutes and unmutes a note from M, one undo entry each; an event says it cannot', async () => {
    const m = () => cell(row('E4'), 'mute');
    expect(m().classList.contains('on')).toBe(false);
    let req = engine.requests.length;
    mouse(m(), 'mousedown');
    await until(() => m()?.classList.contains('on'), 'E4 muted');
    expect(m().textContent).toBe('M');
    expect(trs()[row('E4')].classList.contains('muted')).toBe(true);
    expect(posts(req).filter((p) => p !== 'set')).toEqual(['mute_notes']);
    req = engine.requests.length;
    mouse(m(), 'mousedown');
    await until(() => !m()?.classList.contains('on'), 'E4 unmuted');
    expect(posts(req).filter((p) => p !== 'set')).toEqual(['mute_notes']);
    // An event: no post, a message.
    req = engine.requests.length;
    mouse(cell(table().findIndex((r) => r[1] === 'Control'), 'mute'), 'mousedown');
    await pause(20);
    expect($('message').textContent).toMatch(/Only notes can be muted/);
    expect(posts(req).filter((p) => p !== 'set')).toEqual([]);
  });

  it('mutes every selected note when its M is clicked', async () => {
    click(row('C4'));
    click(row('G4'), 'position', { metaKey: true });
    const req = engine.requests.length;
    mouse(cell(row('G4'), 'mute'), 'mousedown');
    await until(() => cell(row('C4'), 'mute').classList.contains('on') && cell(row('G4'), 'mute').classList.contains('on'), 'both muted');
    expect(posts(req).filter((p) => p !== 'set')).toEqual(['mute_notes']);
    mouse(cell(row('G4'), 'mute'), 'mousedown');
    await until(() => !cell(row('C4'), 'mute').classList.contains('on'), 'both unmuted');
  });

  it('quantizes the selected notes with Q, one undo step; Off disables it', async () => {
    expect([...$('quantize').options].map((o) => o.textContent)).toEqual(['Off', '1/4', '1/8', '1/16', '1/32', '1/64', '1/4 triplet', '1/8 triplet', '1/16 triplet', '1/32 triplet']);
    expect($('quantize').value).toBe('16');
    expect(table()[row('C4')][0]).toBe('2 1 1 21');
    click(row('C4'));
    click(row('E4'), 'position', { metaKey: true });
    const req = engine.requests.length;
    $('quantizeBtn').click();
    await until(() => table()[row('C4')][0] === '2 1 1 0' && table()[row('E4')][0] === '2 2 1 0', 'on the grid');
    expect(transactions(req)).toEqual(['begin_transaction', 'commit_transaction']);
    expect(table()[row('E4')][5]).toBe('0 1 0 0'); // lengths kept
    // Again: already on the grid.
    $('quantizeBtn').click();
    await until(() => /already on the grid/.test($('message').textContent), 'nothing to do');
    choose($('quantize'), 'off');
    expect($('quantizeBtn').disabled).toBe(true);
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.quantize'))).toBe('off');
    choose($('quantize'), '4');
  });

  it('quantizes with the Q key too', async () => {
    await clip.addNotes([{ pitch: 72, tick: 2 * B + 30 * DT, lengthTicks: B / 2, velocity: 90 }]);
    await until(() => row('C5') >= 0, 'C5');
    click(row('C5'));
    key($('table'), 'q');
    await until(() => table()[row('C5')][0] === '2 3 1 0', 'C5 on the quarter');
  });

  it('shows positions with dots on demand', async () => {
    choose($('display'), 'sixteenthsDots');
    await until(() => table()[row('G4')][0] === '2. 3. 1. 0', 'dots');
    expect(table()[row('C5')][5]).toBe('0. 0. 2. 0');
    choose($('display'), 'sixteenths');
    await until(() => table()[row('G4')][0] === '2 3 1 0', 'no dots');
  });

  it('shows MIDI In as an icon, lit when on', () => {
    const btn = $('midiIn');
    expect(btn.querySelector('svg')).toBeTruthy();
    expect(btn.textContent.trim()).toBe('');
    expect([btn.dataset.state, btn.getAttribute('aria-label')]).toEqual(['off', 'MIDI In: off']);
    btn.click();
    expect([btn.dataset.state, btn.getAttribute('aria-pressed')]).toEqual(['on', 'true']);
    expect(btn.getAttribute('aria-label')).toBe('MIDI In: on');
    btn.click();
    expect(btn.dataset.state).toBe('off');
  });

  it('names the Show menu Length/Info and End/Info', () => {
    expect([...$('lengthMode').options].map((o) => o.textContent)).toEqual(['Length/Info', 'End/Info']);
  });

  it('folds the settings and filters away, keeping the title and the column headers; remembered', () => {
    const btn = $('collapse');
    const shown = (el) => !document.body.classList.contains('collapsed') || !['settings', 'filters', 'more'].includes(el.id);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    btn.click();
    expect(document.body.classList.contains('collapsed')).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.collapsed'))).toBe(true);
    for (const id of ['settings', 'filters', 'more']) expect(shown($(id))).toBe(false);
    // The CSS folds them; the title and the column headers stay.
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    expect(css).toMatch(/body\.collapsed #settings, body\.collapsed #filterBar, body\.collapsed #more \{ display: none; \}/);
    expect($('settings').contains($('display'))).toBe(true);
    expect($('settings').contains($('midiIn'))).toBe(true);
    expect($('settings').contains($('quantize'))).toBe(true);
    expect($('settings').contains($('region'))).toBe(false);
    expect(document.querySelector('thead th.position')).toBeTruthy();
    // MIDI In on while folded: a badge says so.
    expect($('midiBadge').hidden).toBe(true);
    $('midiIn').click();
    expect($('midiBadge').hidden).toBe(false);
    $('midiIn').click();
    expect($('midiBadge').hidden).toBe(true);
    btn.click();
    expect(document.body.classList.contains('collapsed')).toBe(false);
    expect(JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.collapsed'))).toBe(false);
  });

  it('hides the help below the list until "?" is clicked; remembered; the version always shows', () => {
    const btn = $('help');
    const saved = () => JSON.parse(localStorage.getItem('com.denisb3142.midi-list-editor.helpOpen'));
    expect($('helpText').hidden).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect($('helpText').contains($('version'))).toBe(false);
    expect($('version').textContent).toBe(`v${JSON.parse(readFileSync('manifest.json', 'utf8')).version}`);
    btn.click();
    expect($('helpText').hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(saved()).toBe(true);
    btn.click();
    expect($('helpText').hidden).toBe(true);
    expect(saved()).toBe(false);
    expect(AddOnLogic.SETTINGS).toContain('helpOpen'); // kept across updates too
  });

  it('shrinks the columns to fit a narrow panel, and gives them their width back', () => {
    const main = document.querySelector('main');
    const sum = () => [...$('table').querySelectorAll('col')].reduce((a, c) => a + parseInt(c.style.width, 10), 0);
    Object.defineProperty(main, 'clientWidth', { configurable: true, get: () => 300 });
    window.dispatchEvent(new Event('resize'));
    expect(sum()).toBeLessThanOrEqual(300);
    expect($('table').style.width).toBe(`${sum()}px`);
    Object.defineProperty(main, 'clientWidth', { configurable: true, get: () => 1200 });
    window.dispatchEvent(new Event('resize'));
    expect(sum()).toBe(22 + 104 + 92 + 38 + 52 + 58 + 104); // the defaults, not stretched
  });
});
