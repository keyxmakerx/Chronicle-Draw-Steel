#!/usr/bin/env node
/**
 * Playing from the hero sheet: an ability is rolled and paid for from its own
 * card, conditions are tapped on and off, and a hero made only in Chronicle
 * shows the figures the package prints for its picks.
 *
 * The cost is taken only once the roll lands, once per roll, and Undo gives it
 * back. Book figures never show on a hero linked to Foundry, never replace a
 * number the hero holds and are never saved.
 *
 * Run: `node --test tools/test-character-sheet-play.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
globalThis.window.Chronicle.powerRoll = {};
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');
const SRC = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const REFS = {};
['abilities', 'ancestries', 'classes', 'kits'].forEach((n) => { REFS[n + '.json'] = load(n + '.json'); });
const FURY = { class: 'Fury', subclass: 'Berserker', level: 1, ancestry: 'Dwarf', kit: 'Panther', ancestry_choices_json: '["Grounded"]', might: 2 };
const hero = (fields, more) => Object.assign({ name: 'Brakka', campaignId: 'c1', entityId: 'e1', isOwner: true, foundryLinked: false, fields: Object.assign({}, FURY, fields) }, more);
const names = (d) => cs.parseAbilities(d).map((a) => a.name);

test.beforeEach(() => cs.setEditRefs(REFS, null));

// ── Book figures ───────────────────────────────────────────────────────────

test('a hero made only in Chronicle shows what the book gives its picks', () => {
  const d = cs.fillFromBook(hero());
  assert.equal(d.fields.speed, 6, 'Dwarf 5, Panther +1');
  assert.equal(d.fields.stability, 2, 'Grounded +1, Panther +1');
  assert.equal(d.fields.size, '1M');
  assert.equal(d.fields.heroic_resource_name, 'Ferocity');
  assert.equal(d.fields.save_threshold, 6);
  const html = cs.paperSheetHtml(d);
  assert.match(html, /Added up from the rulebook/, 'and says so beside the number');
  const src = cs.statSources(d, 'speed');
  assert.deepEqual(src.rows, [['Ancestry', 'Dwarf 5'], ['Kit', 'Panther +1']]);
  assert.match(src.note, /rulebook/);
});

test('a trait that sets the speed wins over the ancestry\'s base', () => {
  const d = cs.fillFromBook(hero({ ancestry: 'Wode Elf', ancestry_choices_json: '["Swift"]', kit: '' }));
  assert.equal(d.fields.speed, 6);
});

test('a number the hero holds always wins, and a linked hero is left to Foundry', () => {
  const held = cs.fillFromBook(hero({ speed: 9 }));
  assert.equal(held.fields.speed, 9);
  assert.ok(!held.fromBook.speed);
  const linked = cs.fillFromBook(hero({}, { foundryLinked: true }));
  assert.equal(linked.fields.speed, undefined);
  assert.deepEqual(names(linked), []);
});

test('the filled copy never touches the fields it was given', () => {
  const given = Object.assign({}, FURY);
  cs.fillFromBook({ foundryLinked: false, fields: given });
  assert.deepEqual(given, FURY);
});

test('the kit\'s signature ability and the class\'s own ones are listed', () => {
  const list = names(hero());
  assert.ok(list.includes('Devastating Rush') && list.includes('Lines of Force'));
  assert.ok(!list.includes('Unearthly Reflexes'), 'another subclass\'s is not');
});

test('where the class offers a choice, the sheet doesn\'t guess', () => {
  const conduit = names(hero({ class: 'Conduit', subclass: 'Life, Protection', kit: '' }));
  assert.ok(conduit.includes('Healing Grace'));
  assert.ok(!conduit.includes('Word of Guidance') && !conduit.includes('Word of Judgment'), 'a Conduit picks one of the two');
});

// ── The bar on an ability's card ───────────────────────────────────────────

const BACK = { name: 'Back!', category: 'heroic', type: 'main', cost: 3, powerRollChars: ['might'], tiers: [{ tier1: '5 damage', tier2: '8 damage', tier3: '11 damage' }] };
const withAb = (fields, more) => hero(Object.assign({ heroic_resource_name: 'Ferocity', abilities_json: JSON.stringify([BACK]) }, fields), more);

test('the button says what it rolls and what it costs', () => {
  assert.match(cs.useBarHtml(BACK, withAb({ heroic_resource_current: 3 }), 0), />Roll, pay 3 Ferocity</);
  assert.match(cs.useBarHtml(Object.assign({}, BACK, { name: 'Hit', cost: 0 }), withAb({}), 0), />Roll</);
  assert.match(cs.useBarHtml({ name: 'Shout', category: 'heroic', type: 'maneuver', cost: 3 }, withAb({ heroic_resource_current: 5 }), 0), />Use, pay 3 Ferocity</);
});

test('with too little to pay, it still rolls and says nothing is paid', () => {
  const html = cs.useBarHtml(BACK, withAb({ heroic_resource_current: 1 }), 0);
  assert.match(html, />Roll without paying</);
  assert.doesNotMatch(html, /pay 3/);
});

test('only the hero\'s player and the Director get it', () => {
  assert.equal(cs.useBarHtml(BACK, withAb({ heroic_resource_current: 9 }, { isOwner: false }), 0), '');
});

// ── Conditions ─────────────────────────────────────────────────────────────

test('the conditions offered are the ones the manifest\'s field takes', () => {
  const seen = [];
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.play && o.play.kind === 'conditions') seen.push(o.play.options);
    Object.values(o).forEach(walk);
  })(JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')));
  assert.ok(seen.length);
  seen.forEach((o) => assert.deepEqual([...o].sort(), [...cs.COND_OPTIONS].sort()));
});

test('the list reads ids and older {name} entries, and drops what Chronicle would refuse', () => {
  assert.deepEqual(cs.condIds({ conditions_json: '[{"name":"Slowed"},"prone","prone","mystery"]' }), ['slowed', 'prone']);
  const html = cs.condCardHtml({ fields: { conditions_json: '["slowed"]' } });
  assert.match(html, /data-cs-cond-set="slowed" aria-pressed="true"/);
  assert.match(html, /data-cs-cond-set="dazed" aria-pressed="false"/);
});

test('a condition the list doesn\'t offer is kept, and a player is told why they can\'t change it', () => {
  const stored = '["winded",{"name":"Bleeding","severity":2},"prone"]';
  assert.deepEqual(JSON.parse(cs.condPut(stored, 'dazed', true)), ['winded', { name: 'Bleeding', severity: 2 }, 'prone', 'dazed']);
  assert.deepEqual(JSON.parse(cs.condPut(stored, 'bleeding', false)), ['winded', 'prone']);
  assert.equal(cs.condStuck({ isGm: true }, stored), '');
  assert.match(cs.condStuck({ isOwner: true }, stored), /Winded, which only the Director/);
  assert.equal(cs.condStuck({ isOwner: true }, '["prone"]'), '');
});

// ── In a browser ───────────────────────────────────────────────────────────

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
const LIVE = { class: 'Fury', ancestry: 'Dwarf', career: 'Agent', level: 1, might: 2, stamina_max: 30, stamina_current: 30, winded: 15, recoveries: 8, recoveries_max: 8,
  heroic_resource_name: 'Ferocity', heroic_resource_current: 7, abilities_json: JSON.stringify([BACK]), conditions_json: '["prone"]' };

// SRV is the hero as Chronicle holds it; ROLL 'ok', 'fail' or 'slow' is what
// the roll route does, and SAVE false refuses a save.
async function mount(browser, width, fields, ds) {
  const live = Object.assign({}, LIVE, fields);
  const p = await browser.newPage({ viewport: { width: width + 20, height: 900 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.setContent('<!doctype html><html><head><style>[data-sheet]{container:sheet / inline-size}</style></head><body style="margin:0"><div id="mount" style="width:' + width + 'px"></div></body></html>');
  await p.addScriptTag({ content: `window.SRV = ${JSON.stringify(live)}; window.ROLL = 'ok'; window.SAVE = true; window.ROLLS = []; window.PUTS = [];
    window.Chronicle = { register: function (n, w) { window.W = w; }, escapeHtml: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); },
    sheetMotion: { mount: function () {}, rescan: function () {}, land: function () {} },
    powerRoll: { plan: function (r, n, v, net) { return { formula: '2d10+' + v, label: n + (net === 1 ? ', edge' : '') }; }, read: function (d) { return { tier: 2, total: d.total }; }, headline: function (r) { return 'Tier ' + r.tier + ' · ' + r.total; } },
    apiFetch: function (u, o) {
      var ok = function (j) { return Promise.resolve({ ok: true, json: function () { return Promise.resolve(j); } }); };
      if (/\\/rolls\\/power$/.test(u)) return ok({ declared: true, dice: '2d10', edge: 2, bane: -2, tiers: [11, 16] });
      if (/\\/rolls$/.test(u) && o) {
        window.ROLLS.push(o.body);
        if (window.ROLL === 'fail') return Promise.resolve({ ok: false, json: function () { return Promise.resolve({}); } });
        return new Promise(function (r) { setTimeout(r, 60); }).then(function () { return ok({ total: 14, dice: [] }); });
      }
      if (/\\/fields$/.test(u)) {
        if (!o) return ok({ fields_data: window.SRV });
        if (!window.SAVE) return Promise.resolve({ ok: false, status: 500 });
        if (window.SAVE === 'lost') { Object.assign(window.SRV, o.body.fields_patch); return Promise.reject(new Error('offline')); }
        window.PUTS.push(o.body.fields_patch); Object.assign(window.SRV, o.body.fields_patch); return ok({});
      }
      if (/classes\\.json$/.test(u)) return ok([{ slug: 'fury', name: 'Fury', properties: { heroic_resource: 'ferocity' } }]);
      return Promise.reject(new Error('offline')); } };
    Chronicle.escapeAttr = Chronicle.escapeHtml;` });
  await p.addScriptTag({ content: SRC });
  await p.evaluate(([fields, ds]) => {
    const el = document.getElementById('mount');
    el.dataset.fieldsData = JSON.stringify({ name: 'Brakka', fields_data: fields });
    el.dataset.isOwner = 'true'; el.dataset.campaignId = 'c1'; el.dataset.entityId = 'h1'; Object.assign(el.dataset, ds || {});
    window.W.init.call(window.W, el, {});
  }, [live, ds]);
  await p.waitForSelector('[data-sheet]', { state: 'attached' });
  return { p, errors, hr: () => vis(p, '[data-v="hr"]').textContent() };
}
async function inBrowser(width, run, fields, ds) {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try { const m = await mount(browser, width, fields, ds); await run(m); assert.deepEqual(m.errors, []); } finally { await browser.close(); }
}
const OPEN = { 1000: '.sh-dar[data-cs-dar="0"]', 380: 'details[data-cs-line] > summary' };

for (const width of [1000, 380]) {
  test('in a browser at ' + width + ': two presses roll once and pay once, and Undo gives it back on top of the present number', { skip }, () => inBrowser(width, async ({ p, hr }) => {
    await vis(p, OPEN[width]).click();
    await vis(p, '[data-cs-use-go]').evaluate((b) => { b.click(); document.querySelectorAll('[data-cs-use-go]').forEach((x) => { if (x.offsetWidth) x.click(); }); });
    await vis(p, '[data-cs-use-undo]').waitFor();
    assert.equal(await p.evaluate(() => window.ROLLS.length), 1);
    assert.deepEqual(await p.evaluate(() => window.PUTS), [{ heroic_resource_current: 4 }]);
    assert.equal(await hr(), '4');
    assert.equal(await p.locator('.is-hit').filter({ visible: true }).count(), 1, 'the tier it landed on is marked');
    // The Director gives one meanwhile.
    await p.evaluate(() => { window.SRV.heroic_resource_current = 5; });
    await vis(p, '[data-cs-use-undo]').click();
    await p.waitForFunction(() => window.PUTS.length === 2);
    assert.equal(await p.evaluate(() => window.SRV.heroic_resource_current), 8);
  }));
}

test('in a browser: a roll that fails costs nothing, and a cost that fails says so and keeps the roll', { skip }, () => inBrowser(1000, async ({ p, hr }) => {
  await vis(p, OPEN[1000]).click();
  await p.evaluate(() => { window.ROLL = 'fail'; });
  await vis(p, '[data-cs-use-go]').click();
  await vis(p, '.sh-use .is-err').waitFor();
  assert.equal(await p.evaluate(() => window.PUTS.length), 0);
  await p.evaluate(() => { window.ROLL = 'ok'; window.SAVE = false; });
  await vis(p, '[data-cs-use-go]').click();
  await p.waitForFunction(() => /Tier 2[^]*nothing was paid/.test(document.querySelector('.sh-use .is-err') ? document.querySelector('.sh-use .is-err').textContent : ''));
  assert.equal(await hr(), '7', 'the number goes back');
}));

test('in a browser: a tapped condition shows at once, and one put on elsewhere stays', { skip }, () => inBrowser(1000, async ({ p }) => {
  await vis(p, '[data-cs-cond]').click();
  await p.evaluate(() => { window.SRV.conditions_json = '["prone","dazed"]'; });
  await vis(p, '[data-cs-cond-set="slowed"]').click();
  assert.match(await vis(p, '[data-cs-cond-v]').textContent(), /Slowed/);
  await p.waitForFunction(() => window.PUTS.length === 1);
  assert.deepEqual(await p.evaluate(() => JSON.parse(window.SRV.conditions_json)), ['prone', 'dazed', 'slowed']);
  await p.waitForFunction(() => /Dazed/.test(document.querySelector('[data-cs-cond-v]').textContent));
  await p.evaluate(() => { window.SAVE = false; });
  await vis(p, '[data-cs-cond-set="prone"]').click();
  await vis(p, '.sh-cdc .is-err').waitFor();
  assert.match(await vis(p, '[data-cs-cond-v]').textContent(), /Prone/, 'a refused tap goes back');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.sh-cdc').count(), 0);
}));

test('in a browser: two refused taps both go back', { skip }, () => inBrowser(1000, async ({ p }) => {
  await p.evaluate(() => { window.SAVE = false; });
  await vis(p, '[data-cs-cond]').click();
  await p.evaluate(() => { ['bleeding', 'dazed'].forEach((c) => document.querySelector('[data-cs-cond-set="' + c + '"]').click()); });
  await p.waitForFunction(() => /Dazed wasn/.test((document.querySelector('.sh-cdc .is-err') || {}).textContent || ''));
  assert.equal(await vis(p, '[data-cs-cond-v]').textContent(), 'Prone');
}));

test('in a browser: a cost whose answer is lost is looked up, never said to be unpaid', { skip }, () => inBrowser(1000, async ({ p, hr }) => {
  await vis(p, OPEN[1000]).click();
  await p.evaluate(() => { window.SAVE = 'lost'; });
  await vis(p, '[data-cs-use-go]').click();
  await p.waitForFunction(() => /Paid 3 Ferocity, 4 left/.test(document.querySelector('.sh-use').textContent));
  assert.equal(await hr(), '4');
}));

test('in a browser: an Undo that fails says so and can be pressed again', { skip }, () => inBrowser(1000, async ({ p, hr }) => {
  await vis(p, OPEN[1000]).click();
  await vis(p, '[data-cs-use-go]').click();
  await vis(p, '[data-cs-use-undo]').waitFor();
  await p.evaluate(() => { window.SAVE = false; });
  await vis(p, '[data-cs-use-undo]').click();
  await p.waitForFunction(() => /wasn.t put back/.test(document.querySelector('.sh-use').textContent));
  assert.equal(await hr(), '4');
  await p.evaluate(() => { window.SAVE = true; });
  await vis(p, '[data-cs-use-undo]').click();
  await p.waitForFunction(() => window.SRV.heroic_resource_current === 7);
  assert.equal(await p.locator('[data-cs-use-undo]').count(), 0);
}));

test('in a browser: an Undo pressed after the sheet was drawn again goes through the new one', { skip }, () => inBrowser(1000, async ({ p, hr }) => {
  await vis(p, OPEN[1000]).click();
  await vis(p, '[data-cs-use-go]').click();
  await vis(p, '[data-cs-use-undo]').waitFor();
  await p.evaluate(() => { const el = document.getElementById('mount'); el._csStale = false; el.dataset.fieldsData = JSON.stringify({ name: 'Brakka', fields_data: window.SRV }); window.W.destroy(el); window.W.init.call(window.W, el, {}); });
  await p.waitForSelector('[data-sheet]', { state: 'attached' });
  if (!await p.locator('[data-cs-use-undo]').filter({ visible: true }).count()) await vis(p, OPEN[1000]).click();
  await vis(p, '[data-cs-use-undo]').click();
  await p.waitForFunction(() => window.SRV.heroic_resource_current === 7);
  assert.equal(await hr(), '7');
  await p.waitForFunction(() => /Roll, pay 3 Ferocity/.test(document.querySelector('.sh-use').textContent));
}));

test('in a browser: surges the book starts at 0 can be raised', { skip }, () => inBrowser(1000, async ({ p }) => {
  await vis(p, '.sh-dsurge [data-cs-vt="surges"]').click();
  await p.keyboard.type('2');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => window.SRV.surges === 2);
  assert.deepEqual(await p.evaluate(() => window.PUTS), [{ surges: 2 }]);
}, {}, { foundryLinked: 'false' }));

test('in a browser at phone width: the numbers a fight needs come before the picks', { skip }, () => inBrowser(380, async ({ p }) => {
  assert.equal(await p.locator('.sh-idrest').filter({ visible: true }).count(), 0, 'the picks are folded');
  const y = (s) => vis(p, s).evaluate((n) => n.getBoundingClientRect().top);
  assert.ok(await y('.sh-dstam') < await y('.sh-dchars'));
  await vis(p, '[data-cs-stat="might"]').click();
  await vis(p, '[data-cs-sc-roll]').waitFor();
}));
