#!/usr/bin/env node
/**
 * The mark a hero's number wears after a Homebrew rule (a played card)
 * changed it: "+5 Second wind" beside Stamina, Recoveries, the heroic
 * resource, Surges and the conditions row, with the card, who and Undo behind
 * it. Asked for only on a page that edits these numbers (the Director, the
 * hero's owner); a route that fails is no mark and no error. The browser half
 * runs the real widget in Chromium when playwright-core and a Chromium are
 * found, and skips otherwise.
 *
 * Run: `node --test tools/test-character-sheet-marks.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');
const SRC = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');

const CHANGES = [
  { id: 'r2', source: 'card: Second wind', by: 'Tam', at: '2026-01-01T10:05:00Z', lines: ['Stamina 12 → 17'], canUndo: true,
    marks: [{ field: 'stamina_current', label: 'Stamina', by: 5 }] },
  { id: 'r1', source: 'card: Tonic', by: 'Tam', at: '2026-01-01T10:00:00Z', lines: ['Stamina 10 → 12', 'Slowed'], canUndo: false,
    marks: [{ field: 'stamina_current', label: 'Stamina', by: 2 }, { field: 'conditions_json', label: 'Conditions', condition: 'slowed' }] }
];

test('several changes on a field are one mark: the net and the newest card', () => {
  const g = cs.markGroup(CHANGES);
  assert.equal(g.stamina_current.items.length, 2);
  assert.equal(cs.markWords(g.stamina_current), '+7 Second wind');
  assert.equal(cs.markWords(g.conditions_json), 'Slowed Tonic');
  assert.equal(cs.markWords(cs.markGroup([{ id: 'x', source: 'card: Bane', marks: [{ field: 'surges', by: -1 }] }]).surges), '−1 Bane');
});

test('a malformed list gives no marks and no throw', () => {
  for (const bad of [null, undefined, {}, [null, {}, { id: 'a', marks: [null, {}] }]]) assert.deepEqual(cs.markGroup(bad), {});
  assert.equal(cs.markWords(undefined), '');
});

test('every field a mark can sit on has a number on the sheet to find it by', () => {
  for (const [field, at] of Object.entries(cs.MARK_AT)) {
    if (at.v) assert.ok(SRC.includes('data-v="' + at.v + '"'), field + ' has a data-v anchor');
    else assert.ok(SRC.includes(at.row.replace('.', '')), field + ' has a row');
  }
});

function findBrowser() {
  let pw = null;
  for (const base of ['/opt/node-tools/x.js', import.meta.url, process.env.NODE_PATH ? process.env.NODE_PATH + '/x.js' : null]) {
    if (!base) continue;
    try { pw = createRequire(base)('playwright-core'); break; } catch (e) { /* next */ }
  }
  let chrome = process.env.PW_CHROMIUM && existsSync(process.env.PW_CHROMIUM) ? process.env.PW_CHROMIUM : null;
  try {
    for (const d of readdirSync('/opt/pw-browsers')) {
      for (const sub of ['chrome-linux64', 'chrome-linux']) {
        const c = `/opt/pw-browsers/${d}/${sub}/chrome`;
        if (!chrome && d.startsWith('chromium-') && existsSync(c)) chrome = c;
      }
    }
  } catch (e) { /* none */ }
  return pw && chrome ? { pw, chrome } : null;
}
const B = findBrowser();
const skip = B ? false : 'playwright-core or Chromium not found';
const vis = (p, sel) => p.locator(sel).filter({ visible: true }).first();
const FIELDS = { class: 'Shadow', level: 1, stamina_max: 27, stamina_current: 19, winded: 13, recoveries: 6, recoveries_max: 8,
  heroic_resource_name: 'Insight', heroic_resource_current: 3, surges: 1, conditions_json: '[{"name":"slowed"}]' };

// mode: 'ok' answers the list, 'fail' answers 500, 'hang' rejects. GETS counts list reads.
async function mount(browser, who, mode, extra) {
  const p = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.setContent('<!doctype html><html><head><style>[data-sheet]{container:sheet / inline-size}</style></head><body style="margin:0"><div id="mount" style="width:400px"></div></body></html>');
  await p.addScriptTag({ content: `window.GETS = 0; window.POSTS = []; window.CHANGES = ${JSON.stringify(CHANGES)};
    window.Chronicle = { register: function (n, w) { window.W = w; }, escapeHtml: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); },
    sheetMotion: { mount: function () {}, rescan: function () {}, land: function () {} },
    apiFetch: function (u, o) {
      if (o && o.method === 'POST') { window.POSTS.push(u); window.CHANGES = window.CHANGES.slice(1); return Promise.resolve({ ok: true }); }
      if (u.indexOf('/homebrew/sheet-changes?hero=h1') > -1) {
        window.GETS++;
        if (${JSON.stringify(mode)} === 'hang') return Promise.reject(new Error('offline'));
        if (${JSON.stringify(mode)} === 'fail') return Promise.resolve({ ok: false, status: 500 });
        return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ changes: window.CHANGES, truncated: false }); } });
      }
      return Promise.reject(new Error('offline')); } };
    Chronicle.escapeAttr = Chronicle.escapeHtml;` });
  if (extra) await p.addScriptTag({ content: extra });
  await p.addScriptTag({ content: SRC });
  await p.evaluate(([fields, flags]) => {
    const el = document.getElementById('mount');
    el.dataset.fieldsData = JSON.stringify({ name: 'Brannoc', fields_data: fields });
    if (flags.own) el.dataset.isOwner = 'true';
    if (flags.gm) el.dataset.isGm = 'true';
    el.dataset.campaignId = 'c1'; el.dataset.entityId = 'h1';
    window.W.init.call(window.W, el, {});
  }, [FIELDS, who]);
  await p.waitForSelector('[data-sheet]', { state: 'attached' });
  return { p, errors };
}

test('in a browser: the owner sees the marks, opens one, and Undo posts and redraws', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mount(browser, { own: true }, 'ok');
    await p.waitForSelector('[data-cs-mk="stamina_current"]', { state: 'attached' });
    const stam = vis(p, '[data-cs-mk="stamina_current"] .cs-mk-t');
    assert.equal(await stam.textContent(), '+7 Second wind');
    assert.equal(await vis(p, '[data-cs-mk="conditions_json"] .cs-mk-t').textContent(), 'Slowed Tonic');
    const before = await p.evaluate(() => { const n = [].filter.call(document.querySelectorAll('[data-v="stamina"]'), (x) => x.offsetWidth)[0].getBoundingClientRect(); return [n.x, n.y, n.width, n.height]; });
    await vis(p, '[data-cs-mk="stamina_current"] .cs-mk-b').focus();
    await p.keyboard.press('Enter');
    const d = p.locator('.cs-mk-d').filter({ visible: true }).first();
    assert.match(await d.textContent(), /Stamina 12 → 17[^]*Second wind · played by Tam/);
    assert.equal(await p.locator('.cs-mk-d .cs-mk-u').count(), 1, 'Undo only where the server says canUndo');
    const after = await p.evaluate(() => { const n = [].filter.call(document.querySelectorAll('[data-v="stamina"]'), (x) => x.offsetWidth)[0].getBoundingClientRect(); return [n.x, n.y, n.width, n.height]; });
    assert.deepEqual(after, before, 'the number does not move');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('.cs-mk-d').count(), 0);
    await vis(p, '[data-cs-mk="stamina_current"] .cs-mk-b').click();
    await p.locator('.cs-mk-u').filter({ visible: true }).click();
    await p.waitForFunction(() => window.POSTS.length === 1);
    assert.equal(await p.evaluate(() => window.POSTS[0]), '/campaigns/c1/homebrew/runs/r2/undo');
    await p.waitForFunction(() => document.querySelector('[data-cs-mk="stamina_current"] .cs-mk-t').textContent === '+2 Tonic');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: the Director is asked too; a reader and a failing route draw nothing and say nothing', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const gm = await mount(browser, { gm: true }, 'ok');
    await gm.p.waitForSelector('[data-cs-mk]', { state: 'attached' });
    const reader = await mount(browser, {}, 'ok');
    await reader.p.waitForTimeout(300);
    assert.equal(await reader.p.evaluate(() => window.GETS), 0, 'a reader is never asked');
    assert.equal(await reader.p.locator('[data-cs-mk]').count(), 0);
    for (const mode of ['fail', 'hang']) {
      const m = await mount(browser, { own: true }, mode);
      await m.p.waitForFunction(() => window.GETS >= 1);
      await m.p.waitForTimeout(200);
      assert.equal(await m.p.locator('[data-cs-mk]').count(), 0, mode + ': no mark');
      assert.equal(await m.p.locator('[data-sheet]').count(), 1, mode + ': the sheet stands');
      assert.deepEqual(m.errors, [], mode + ': no error');
    }
  } finally { await browser.close(); }
});

test('in a browser: a change heard on the page reads the list again', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p } = await mount(browser, { own: true }, 'ok');
    await p.waitForSelector('[data-cs-mk]', { state: 'attached' });
    await p.evaluate(() => { window.CHANGES = []; document.dispatchEvent(new CustomEvent('chronicle:deck-effects-changed', { detail: { heroId: 'h1' } })); });
    await p.waitForFunction(() => !document.querySelector('[data-cs-mk]'));
  } finally { await browser.close(); }
});
