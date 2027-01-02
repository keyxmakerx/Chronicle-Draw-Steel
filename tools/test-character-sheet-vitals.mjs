#!/usr/bin/env node
/**
 * The hero sheet's vitals controls. For the hero's owner or the Director,
 * Stamina, the heroic resource, Surges and Recoveries are numbers to press:
 * minus and plus either side of a box to type in, Damage and Heal under
 * Stamina, and Spend a Recovery under Recoveries. Everyone else sees plain
 * numbers. Each change saves at once; minus and plus wait for a short pause
 * so a run of presses is one save.
 *
 * The browser half runs the real widget in Chromium when playwright-core and
 * a Chromium are found, and skips otherwise.
 *
 * Run: `node --test tools/test-character-sheet-vitals.mjs`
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

const FIELDS = { class: 'Shadow', level: 1, stamina_max: 27, stamina_current: 19, winded: 13, recoveries: 6, recoveries_max: 8,
  heroic_resource_name: 'Insight', heroic_resource_current: 3, surges: 1 };
const owner = { name: 'Brannoc', fields: FIELDS, isOwner: true, campaignId: 'c1', entityId: 'h1' };
const reader = { name: 'Brannoc', fields: FIELDS, campaignId: 'c1', entityId: 'h1' };

test('the owner gets a button on each number; a reader gets plain numbers', () => {
  const mine = cs.pTurn(owner), theirs = cs.pTurn(reader);
  for (const k of ['stamina', 'hr', 'surges', 'rec']) {
    assert.ok(mine.includes('data-cs-vt="' + k + '"'), k + ' is a button for the owner');
    assert.ok(mine.includes('data-v="' + k + '"'), k + ' keeps its number span');
    assert.ok(theirs.includes('data-v="' + k + '"'), k + ' is shown to a reader');
  }
  assert.ok(!/data-cs-vt/.test(theirs), 'a reader gets no controls');
  assert.ok(cs.pTurn({ name: 'B', fields: FIELDS, isGm: true, campaignId: 'c1', entityId: 'h1' }).includes('data-cs-vt="stamina"'), 'the Director edits too');
});

test('the limits follow the rules: Stamina from minus Winded to its maximum, Recoveries from 0 to theirs', () => {
  assert.deepEqual(cs.vtLimits(owner, 'stamina'), { min: -13, max: 27 });
  assert.deepEqual(cs.vtLimits(owner, 'rec'), { min: 0, max: 8 });
  assert.deepEqual(cs.vtLimits(owner, 'surges'), { min: 0, max: null });
  assert.deepEqual(cs.vtLimits(owner, 'hr'), { min: null, max: null }, 'some classes go below 0');
  assert.equal(cs.vtClamp(40, cs.vtLimits(owner, 'stamina')), 27);
  assert.equal(cs.vtClamp(-20, cs.vtLimits(owner, 'stamina')), -13);
});

test('Winded follows the Stamina maximum, not a stored value a level-up left behind', () => {
  const levelled = { ...owner, fields: { ...FIELDS, stamina_max: 36, winded: 13 } };
  assert.deepEqual(cs.vtLimits(levelled, 'stamina'), { min: -18, max: 36 }, 'dead at minus half the new maximum');
  assert.match(cs.pTurn(levelled), /Winded 18 · Dying at 0 · Dead at −18/);
  assert.deepEqual(cs.vtLimits({ ...owner, fields: { winded: 7 } }, 'stamina'), { min: -7, max: null }, 'no maximum: the stored value stands');
});

test('a typed number reads minus signs and dashes, and nothing else', () => {
  assert.equal(cs.vtParse('12'), 12);
  assert.equal(cs.vtParse(' −4 '), -4);
  assert.equal(cs.vtParse('–3'), -3);
  assert.equal(cs.vtParse('+2'), 2);
  assert.equal(cs.vtParse('2.5'), null);
  assert.equal(cs.vtParse('ten'), null);
  assert.equal(cs.vtParse(''), null);
});

test('Stamina offers Damage and Heal; Recoveries offers a spend that heals a third of Stamina', () => {
  const st = cs.vtPopHtml(owner, 'stamina');
  assert.match(st, /data-cs-vt-step="-1"[^]*data-cs-vt-in[^]*data-cs-vt-step="1"/, 'minus, the box, plus');
  assert.match(st, /data-cs-vt-hit="-1">Damage<[^]*data-cs-vt-hit="1">Heal</);
  assert.match(cs.vtPopHtml(owner, 'rec'), /data-cs-vt-spend>Spend one, heal 9</);
  assert.ok(!/data-cs-vt-spend/.test(cs.vtPopHtml({ fields: { recoveries: 2 } }, 'rec')), 'no spend without a Stamina maximum');
  assert.ok(!/data-cs-vt-hit/.test(cs.vtPopHtml(owner, 'surges')));
});

test('temporary Stamina is a second colour on the bar with its number under it, and nothing at all when there is none', () => {
  const at = (extra) => ({ ...owner, fields: { ...FIELDS, stamina_max: 80, stamina_current: 40, ...extra } });
  const some = cs.pTurn(at({ stamina_temporary: 10 }));
  assert.match(some, /<b class="t" style="left:50%;width:12\.5%"><\/b>/, 'it starts where the hero\u2019s own Stamina ends');
  assert.match(some, /data-vt-tmp>10 temporary</);
  for (const none of [{}, { stamina_temporary: 0 }]) {
    const h = cs.pTurn(at(none));
    assert.match(h, /<b class="t"[^>]* hidden>/);
    assert.match(h, /data-vt-tmp hidden>/);
    assert.match(h, /class="sh-bar"[^>]*><span style="width:50%">/, 'the bar is as before');
  }
  const full = cs.pTurn(at({ stamina_current: 80, stamina_temporary: 20 }));
  assert.match(full, /<span style="width:80%"><\/span><b class="t" style="left:80%;width:20%"><\/b><i class="w" style="left:40%">/, 'at full Stamina the whole bar makes room');
  const theirs = cs.pTurn({ ...at({ stamina_temporary: 10 }), isOwner: false });
  assert.match(theirs, /data-vt-tmp>10 temporary</, 'everyone who sees the bar sees it');
});

// ---- In a browser ----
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

// window.SERVER is the hero as Chronicle has it, which a test may change as
// the Director or Foundry would. Saves are recorded on window.PUTS; FAIL
// refuses them (with STATUS), FAILREAD refuses a read, LOSE takes a save but
// loses the answer, and DELAY holds each answer back that many milliseconds.
async function mountAt(browser, width, isOwner, fields = FIELDS) {
  const p = await browser.newPage({ viewport: { width: width + 20, height: 900 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.setContent('<!doctype html><html><head><style>[data-sheet]{container:sheet / inline-size}</style></head><body style="margin:0"><div id="mount" style="width:' + width + 'px"></div><button id="away">away</button></body></html>');
  await p.addScriptTag({ content: `window.PUTS = []; window.READS = 0; window.SERVER = ${JSON.stringify(fields)}; window.Chronicle = { register: function (n, w) { window.W = w; }, escapeHtml: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); },
    sheetMotion: { mount: function () {}, rescan: function () {}, land: function () {} },
    apiFetch: function (u, o) {
      if (!/\\/entities\\/h1\\/fields$/.test(u)) return Promise.reject(new Error('offline'));
      var put = o && o.method === 'PUT', bad = put ? window.FAIL : window.FAILREAD, lost = put && window.LOSE;
      if (put) window.PUTS.push(o.body.fields_patch); else window.READS++;
      if (put && !bad) Object.assign(window.SERVER, o.body.fields_patch);
      var body = { fields_data: JSON.parse(JSON.stringify(window.SERVER)) };
      var res = { ok: !bad, status: bad ? (window.STATUS || 500) : 200, json: function () { return Promise.resolve(body); } };
      if (lost) return Promise.reject(new Error('network'));
      return put && window.DELAY ? new Promise(function (r) { setTimeout(function () { r(res); }, window.DELAY); }) : Promise.resolve(res);
    } };
    Chronicle.escapeAttr = Chronicle.escapeHtml;` });
  await p.addScriptTag({ content: SRC });
  await p.evaluate(([fields, own]) => {
    const el = document.getElementById('mount');
    el.dataset.fieldsData = JSON.stringify({ name: 'Brannoc', fields_data: fields });
    if (own) { el.dataset.isOwner = 'true'; el.dataset.sheetHistory = 'true'; }
    el.dataset.campaignId = 'c1'; el.dataset.entityId = 'h1';
    window.W.init.call(window.W, el, {});
  }, [fields, isOwner]);
  await p.waitForSelector('[data-sheet]', { state: 'attached' });
  return { p, errors };
}
const vis = (p, sel) => p.locator(sel).filter({ visible: true }).first();
const puts = (p) => p.evaluate(() => window.PUTS.slice());
const shownText = (p, k) => p.evaluate((kk) => [].map.call(document.querySelectorAll('[data-v="' + kk + '"]'), (n) => n.textContent), k);

test('in a browser: damage, heal, spend and the stepper save and repaint every copy', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    assert.equal(await p.locator('[data-cs-vt-pop]').count(), 0, 'closed until a number is pressed');
    await vis(p, '[data-cs-vt="stamina"]').click();
    assert.equal(await vis(p, '[data-cs-vt="stamina"]').getAttribute('aria-expanded'), 'true');
    await p.fill('[data-cs-vt-amt]', '40');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 1);
    assert.deepEqual((await puts(p))[0], { stamina_current: -13 }, 'damage stops at dead');
    assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['\u221213'], 'every Stamina copy repaints, with a true minus');
    await p.fill('[data-cs-vt-amt]', '4');
    await p.click('[data-cs-vt-hit="1"]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    assert.deepEqual((await puts(p))[1], { stamina_current: -9 });

    await vis(p, '[data-cs-vt="rec"]').click();
    assert.equal(await p.locator('[data-cs-vt-pop]').count(), 1, 'one set of controls at a time');
    await p.click('[data-cs-vt-spend]');
    await p.waitForFunction(() => window.PUTS.length === 3);
    assert.deepEqual((await puts(p))[2], { recoveries: 5, stamina_current: 0 }, 'a Recovery heals 9 and is spent');
    assert.match(await p.textContent('.sh-vt-msg'), /Spent a Recovery/);

    await vis(p, '[data-cs-vt="hr"]').click();
    for (let i = 0; i < 3; i++) await p.click('[data-cs-vt-step="1"]');
    await p.waitForFunction(() => window.PUTS.length >= 4);
    await p.waitForTimeout(600);
    const all = await puts(p);
    assert.equal(all.length, 4, 'three presses, one save');
    assert.deepEqual(all[3], { heroic_resource_current: 6 });
    assert.deepEqual([...new Set(await shownText(p, 'hr'))], ['6']);

    await p.keyboard.press('Escape');
    assert.equal(await p.locator('[data-cs-vt-pop]').count(), 0, 'Escape puts the controls away');
    assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-cs-vt')), 'hr', 'focus goes back to the number');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: a typed number saves on Enter, a press outside closes, a failure offers Try again', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await vis(p, '[data-cs-vt="surges"]').click();
    await p.fill('[data-cs-vt-in]', '-2');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.PUTS.length === 1);
    assert.deepEqual((await puts(p))[0], { surges: 0 }, 'Surges stop at 0');
    assert.equal(await p.locator('[data-cs-vt-step="-1"]').isDisabled(), true, 'minus greys out at the floor');

    await p.click('#away');
    assert.equal(await p.locator('[data-cs-vt-pop]').count(), 0, 'a press outside closes');

    await p.evaluate(() => { window.FAIL = true; });
    await vis(p, '[data-cs-vt="surges"]').click();
    await p.click('[data-cs-vt-step="1"]');
    await p.waitForSelector('.sh-vt-msg.is-err');
    assert.match(await p.textContent('.sh-vt-msg'), /Not saved\.[^]*still 0/, 'the old number stands');
    assert.ok((await shownText(p, 'surges')).every((t) => t === '0'));
    await p.evaluate(() => { window.FAIL = false; });
    await p.click('[data-cs-vt-retry]');
    await p.waitForFunction(() => window.PUTS.length === 3);
    assert.ok((await shownText(p, 'surges')).every((t) => t === '1'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: Damage or a Spend pressed while plus waits builds on it, in one save', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.click('[data-cs-vt-step="1"]');
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForTimeout(700);
    assert.deepEqual(await puts(p), [{ stamina_current: 15 }], '19 + 1 - 5, and the plus is not saved over it');

    await vis(p, '[data-cs-vt="rec"]').click();
    await p.click('[data-cs-vt-step="-1"]');
    await p.click('[data-cs-vt-spend]');
    await p.waitForTimeout(700);
    assert.deepEqual((await puts(p)).slice(1), [{ recoveries: 4, stamina_current: 24 }], 'the minus and the spend both count');
    assert.ok((await shownText(p, 'rec')).every((t) => t === '4'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: a second quick Damage or Spend builds on the first while it is still saving', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.DELAY = 150; });
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    await p.waitForTimeout(400);
    assert.deepEqual(await puts(p), [{ stamina_current: 14 }, { stamina_current: 9 }]);
    assert.ok((await shownText(p, 'stamina')).every((t) => t === '9'));

    await vis(p, '[data-cs-vt="rec"]').click();
    await p.click('[data-cs-vt-spend]');
    await p.click('[data-cs-vt-spend]');
    await p.waitForFunction(() => window.PUTS.length === 4);
    await p.waitForTimeout(400);
    assert.deepEqual((await puts(p)).slice(2), [{ recoveries: 5, stamina_current: 18 }, { recoveries: 4, stamina_current: 27 }], 'two Recoveries spent');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: typing while plus waits saves the plus, replaces the box, and Damage uses the saved number', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.DELAY = 150; });
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.click('[data-cs-vt-step="1"]');
    await p.click('[data-cs-vt-in]');
    await p.keyboard.type('9');
    assert.equal(await p.inputValue('[data-cs-vt-in]'), '9', 'the typed digit replaces 20, never "209"');
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    await p.waitForTimeout(400);
    assert.deepEqual(await puts(p), [{ stamina_current: 20 }, { stamina_current: 15 }], 'the plus saved, then 20 - 5; the unsent 9 is not used');

    await p.evaluate(() => { window.DELAY = 0; });
    await p.fill('[data-cs-vt-in]', '-10');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.PUTS.length === 3);
    await p.click('#away');
    await vis(p, '[data-cs-vt="stamina"]').click();
    assert.equal(await p.inputValue('[data-cs-vt-in]'), '\u221210', 'the box shows a true minus too');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('each number the owner may change carries a minus and a plus while the Director allows sheet history; a reader gets none', () => {
  const mine = cs.pTurn(Object.assign({ sheetHistory: true }, owner)), theirs = cs.pTurn(Object.assign({ sheetHistory: true }, reader));
  for (const k of ['stamina', 'hr', 'surges', 'rec']) {
    assert.match(mine, new RegExp('data-cs-vt-nudge="-1" data-k="' + k + '"[^]*data-cs-vt="' + k + '"[^]*data-cs-vt-nudge="1" data-k="' + k + '"'), k + ': minus, the number, plus');
  }
  assert.ok(!/data-cs-vt-nudge/.test(theirs), 'a reader gets no minus or plus');
  assert.match(mine, /tabindex="-1" data-cs-vt-nudge/, 'kept out of the tab order: the keyboard uses the controls');
  const closed = cs.pTurn(owner);
  assert.ok(!/data-cs-vt-nudge/.test(closed), 'without sheet history access there is no minus or plus');
  assert.ok(closed.includes('data-cs-vt="rec"'), 'the number still opens its controls');
});

test('in a browser: minus and plus on the number show on hover, save a run as one change, and Undo puts it back', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.TOASTS = []; Chronicle.notify = function (m, t, o) { window.TOASTS.push({ m: m, t: t, undo: o && o.undo }); }; });
    const num = vis(p, '[data-cs-vt="rec"]');
    const minus = p.locator('[data-cs-vt-nudge="-1"][data-k="rec"]').filter({ visible: true }).first();
    assert.equal(await minus.evaluate((b) => getComputedStyle(b).opacity), '0', 'hidden until the pointer rests on the number');
    await num.hover();
    await p.waitForTimeout(200);
    assert.equal(await minus.evaluate((b) => getComputedStyle(b).opacity), '1', 'shown on hover');
    for (let i = 0; i < 3; i++) await minus.click();
    assert.ok((await shownText(p, 'rec')).every((t) => t === '3'), 'the number changes at once');
    assert.equal(await p.locator('[data-cs-vt-pop]').count(), 0, 'nothing opens');
    await p.waitForTimeout(700);
    assert.deepEqual(await puts(p), [{ recoveries: 3 }], 'three presses, one save');
    const toast = await p.evaluate(() => window.TOASTS.map((x) => x.m));
    assert.deepEqual(toast, ['Recoveries 6 \u2192 3']);
    await p.evaluate(() => window.TOASTS[0].undo());
    await p.waitForFunction(() => window.PUTS.length === 2);
    assert.deepEqual((await puts(p))[1], { recoveries: 6 }, 'Undo puts back the number from before the run');
    assert.ok((await shownText(p, 'rec')).every((t) => t === '6'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: a resource name holding HTML shows as text in the controls after a run of presses', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const name = '<img src=x onerror="window.PWNED=1">Insight';
    const { p, errors } = await mountAt(browser, 400, true, Object.assign({}, FIELDS, { heroic_resource_name: name }));
    await vis(p, '[data-cs-vt="hr"]').hover();
    await p.waitForTimeout(200);
    await p.locator('[data-cs-vt-nudge="1"][data-k="hr"]').filter({ visible: true }).first().click();
    // Opening a number within the pause saves the run while the controls are open.
    await vis(p, '[data-cs-vt="rec"]').click();
    await p.waitForFunction(() => window.PUTS.length === 1);
    await p.waitForSelector('[data-cs-vt-undo]');
    assert.equal(await p.locator('.sh-vt-msg img').count(), 0, 'no element made from the name');
    assert.ok((await p.textContent('.sh-vt-msg')).includes(name + ' 3 \u2192 4'), 'the name reads as typed');
    await p.waitForTimeout(100);
    assert.equal(await p.evaluate(() => window.PWNED), undefined);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: an accidental Spend can be undone from the controls, both numbers at once', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await vis(p, '[data-cs-vt="rec"]').click();
    await p.click('[data-cs-vt-spend]');
    await p.waitForFunction(() => window.PUTS.length === 1);
    await p.waitForSelector('[data-cs-vt-undo]');
    await p.click('[data-cs-vt-undo]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    assert.deepEqual(await puts(p), [{ recoveries: 5, stamina_current: 27 }, { recoveries: 6, stamina_current: 19 }]);
    assert.match(await p.textContent('.sh-vt-msg'), /Put back\./);
    assert.ok((await shownText(p, 'rec')).every((t) => t === '6'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: a reader sees no controls', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, false);
    assert.equal(await p.locator('[data-cs-vt]').count(), 0);
    assert.equal(await p.locator('.sh-dk-open').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: Undo after two quick Damage presses puts back only the second', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.DELAY = 300; });
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.fill('[data-cs-vt-amt]', '3');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    await p.waitForSelector('[data-cs-vt-undo]');
    await p.waitForFunction(() => /Took 3 damage/.test(document.querySelector('.sh-vt-msg').textContent));
    await p.click('[data-cs-vt-undo]');
    await p.waitForFunction(() => window.PUTS.length === 3);
    assert.deepEqual(await puts(p), [{ stamina_current: 14 }, { stamina_current: 11 }, { stamina_current: 14 }],
      'Undo returns to 14, where the second hit started, not 19');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: plus pressed while a slow Damage save is on its way steps from the damaged number', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.DELAY = 1200; });
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.click('[data-cs-vt-step="1"]');
    await p.waitForFunction(() => window.PUTS.length === 2, null, { timeout: 5000 });
    await p.waitForTimeout(1500);
    assert.deepEqual(await puts(p), [{ stamina_current: 14 }, { stamina_current: 15 }], '19 - 5 + 1: the damage is kept');
    assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['15']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: when the first of two quick hits fails, Undo of the second goes back to the saved number', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true);
    await p.evaluate(() => { window.DELAY = 300; window.FAIL = true; });
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.fill('[data-cs-vt-amt]', '5');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 1);
    await p.evaluate(() => { window.FAIL = false; });
    await p.fill('[data-cs-vt-amt]', '3');
    await p.click('[data-cs-vt-hit="-1"]');
    await p.waitForFunction(() => window.PUTS.length === 2);
    await p.waitForSelector('[data-cs-vt-undo]');
    await p.click('[data-cs-vt-undo]');
    await p.waitForFunction(() => window.PUTS.length === 3);
    assert.deepEqual((await puts(p))[2], { stamina_current: 19 }, 'the failed 5 damage is not put back as if it had been saved');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('in a browser: temporary Stamina is set in its box, Damage uses it up first, and Undo puts both back', { skip }, async () => {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 1000, true);
    const line = () => vis(p, '[data-vt-tmp]').textContent();
    assert.equal(await p.locator('[data-vt-tmp]').filter({ visible: true }).count(), 0, 'nothing shows until there is some');
    await vis(p, '[data-cs-vt="stamina"]').click();
    await p.fill('[data-cs-vt-tmp]', '10');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.PUTS.length === 1);
    assert.deepEqual((await puts(p))[0], { stamina_temporary: 10 });
    assert.equal(await line(), '10 temporary');

    const hit = async (n, saves) => { await p.fill('[data-cs-vt-amt]', String(n)); await p.click('[data-cs-vt-hit="-1"]'); await p.waitForFunction((c) => window.PUTS.length === c, saves); return (await puts(p))[saves - 1]; };
    assert.deepEqual(await hit(6, 2), { stamina_temporary: 4 }, 'the hero\u2019s own Stamina is untouched');
    assert.equal(await line(), '4 temporary');
    assert.deepEqual(await hit(7, 3), { stamina_temporary: 0, stamina_current: 16 }, 'what is left over comes off the hero');
    assert.equal(await p.locator('[data-vt-tmp]').filter({ visible: true }).count(), 0);
    assert.match(await p.textContent('.sh-vt-msg'), /Took 7 damage, 4 of it temporary\. Stamina is 16\./);
    await p.click('[data-cs-vt-undo]');
    await p.waitForFunction(() => window.PUTS.length === 4);
    assert.deepEqual((await puts(p))[3], { stamina_temporary: 4, stamina_current: 19 });

    await p.fill('[data-cs-vt-amt]', '3');
    await p.click('[data-cs-vt-hit="1"]');
    await p.waitForFunction(() => window.PUTS.length === 5);
    assert.deepEqual((await puts(p))[4], { stamina_current: 22 }, 'healing leaves temporary Stamina alone');

    await p.fill('[data-cs-vt-tmp]', '9');
    assert.deepEqual(await hit(2, 6), { stamina_temporary: 7 }, 'an amount typed but not saved yet counts');
    await p.fill('[data-cs-vt-tmp]', '-3');
    await p.locator('[data-cs-vt-tmp]').press('Enter');
    assert.match(await p.textContent('.sh-vt-msg'), /0 or more/);
    await p.fill('[data-cs-vt-tmp]', '3');
    await p.click('#away');
    await p.waitForFunction(() => window.PUTS.length === 7);
    assert.deepEqual((await puts(p))[6], { stamina_temporary: 3 }, 'a press outside saves what was typed');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

// Somebody else's change, made where the open sheet hasn't heard of it.
const other = (p, patch) => p.evaluate((x) => { Object.assign(window.SERVER, x); }, patch);
const server = (p, ...keys) => p.evaluate((ks) => ks.map((k) => window.SERVER[k]), keys);
const msg = (p, re) => p.waitForFunction((src) => { const m = document.querySelector('.sh-vt-msg'); return m && new RegExp(src).test(m.textContent); }, re.source);
const press = async (p, sign, n) => { await p.fill('[data-cs-vt-amt]', String(n)); await p.click('[data-cs-vt-hit="' + sign + '"]'); };
const nudge = (p, k, by) => p.evaluate(([kk, b]) => { [].find.call(document.querySelectorAll('[data-cs-vt-nudge="' + b + '"][data-k="' + kk + '"]'), (x) => x.offsetParent).click(); }, [k, by]);
const toasts = (p) => p.evaluate(() => { window.TOASTS = []; window.Chronicle.notify = function (m, t, o) { window.TOASTS.push({ m: m, t: t, undo: o && o.undo }); }; });
async function sheet(fields, run) {
  const browser = await B.pw.chromium.launch({ executablePath: B.chrome, args: ['--no-sandbox'] });
  try {
    const { p, errors } = await mountAt(browser, 400, true, Object.assign({}, FIELDS, fields));
    await run(p);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
const S = { stamina_max: 60, stamina_current: 25, winded: 30 };

test('in a browser: 25, the Director sets 10, take 3, gives 7, and Undo gives back 3, not 25', { skip }, () => sheet(S, async (p) => {
  await vis(p, '[data-cs-vt="stamina"]').click();
  await other(p, { stamina_current: 10 });
  await press(p, -1, 3);
  await msg(p, /Took 3 damage\. Stamina is 7\./);
  assert.deepEqual(await puts(p), [{ stamina_current: 7 }]);
  assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['7']);
  assert.equal(await p.inputValue('[data-cs-vt-in]'), '7');
  await other(p, { stamina_current: 20 });
  await p.click('[data-cs-vt-undo]');
  await msg(p, /Put back\. Stamina 23\./);
  assert.deepEqual(await server(p, 'stamina_current'), [23], 'the Director\u2019s 20 stays, and the 3 comes back');
}));

test('in a browser: Damage takes temporary Stamina the Director gave meanwhile first, and healing stops at the maximum as it is now', { skip }, () => sheet(S, async (p) => {
  await vis(p, '[data-cs-vt="stamina"]').click();
  await other(p, { stamina_temporary: 5, stamina_current: 12 });
  await press(p, -1, 8);
  await msg(p, /Took 8 damage, 5 of it temporary\. Stamina is 9\./);
  assert.deepEqual(await puts(p), [{ stamina_temporary: 0, stamina_current: 9 }]);
  await p.click('[data-cs-vt-undo]');
  await msg(p, /Put back/);
  assert.deepEqual(await server(p, 'stamina_temporary', 'stamina_current'), [5, 12]);
  await other(p, { stamina_current: 58 });
  await press(p, 1, 10);
  await msg(p, /Stamina is 60/);
  await other(p, { stamina_current: 40 });
  await p.click('[data-cs-vt-undo]');
  await msg(p, /Put back/);
  assert.deepEqual(await server(p, 'stamina_current'), [38], 'only the 2 that were healed come off');
}));

test('in a browser: a Spend works from the newest Recoveries and Stamina, and spends none when there are none left', { skip }, () => sheet(S, async (p) => {
  await vis(p, '[data-cs-vt="rec"]').click();
  await other(p, { recoveries: 2, stamina_current: 10 });
  await p.click('[data-cs-vt-spend]');
  await msg(p, /Stamina is 30, 1 Recoveries left/);
  assert.deepEqual(await puts(p), [{ recoveries: 1, stamina_current: 30 }]);
  await other(p, { recoveries: 0 });
  await p.click('[data-cs-vt-spend]');
  await msg(p, /No Recoveries left/);
  assert.equal((await puts(p)).length, 1, 'nothing is saved');
  assert.ok((await shownText(p, 'rec')).every((t) => t === '0'), 'the sheet shows the real number');
}));

test('in a browser: plus and minus, on the number and in the controls, change the newest number; a typed number is exact', { skip }, () => sheet(S, async (p) => {
  await toasts(p);
  await other(p, { surges: 6, heroic_resource_current: 8 });
  await nudge(p, 'surges', 1);
  await nudge(p, 'surges', 1);
  await p.waitForFunction(() => window.TOASTS.length === 1);
  assert.deepEqual(await puts(p), [{ surges: 8 }]);
  assert.equal(await p.evaluate(() => window.TOASTS[0].m), 'Surges 6 \u2192 8');
  await other(p, { surges: 3 });
  await p.evaluate(() => { window.TOASTS[0].undo(); window.TOASTS[0].undo(); });
  await p.waitForFunction(() => window.PUTS.length === 2);
  await p.waitForTimeout(100);
  assert.deepEqual((await puts(p)).slice(1), [{ surges: 1 }], 'taken back once, however often Undo is pressed');

  await other(p, { heroic_resource_current: 9 });
  await vis(p, '[data-cs-vt="hr"]').click();
  await p.click('[data-cs-vt-step="-1"]');
  await p.click('[data-cs-vt-step="-1"]');
  await msg(p, /is 7\./);
  assert.deepEqual((await puts(p))[2], { heroic_resource_current: 7 });
  assert.equal(await p.inputValue('[data-cs-vt-in]'), '7');
  const reads = await p.evaluate(() => window.READS);
  await other(p, { heroic_resource_current: 2 });
  await p.fill('[data-cs-vt-in]', '5');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => window.PUTS.length === 4);
  await p.fill('[data-cs-vt-in]', '11');
  await p.click('[data-cs-vt-step="1"]');
  await p.waitForFunction(() => window.PUTS.length === 5);
  assert.deepEqual((await puts(p)).slice(3), [{ heroic_resource_current: 5 }, { heroic_resource_current: 12 }], 'plus after typing adds to what was typed');
  assert.equal(await p.evaluate(() => window.READS), reads, 'a typed number needs no reading');
}));

test('in a browser: quick presses with someone else\u2019s change in between each count once, in order', { skip }, () => sheet(S, async (p) => {
  await p.evaluate(() => { window.DELAY = 250; });
  await vis(p, '[data-cs-vt="stamina"]').click();
  await press(p, -1, 3);
  await press(p, -1, 2);
  await p.waitForFunction(() => window.PUTS.length === 1);
  await other(p, { stamina_current: 50 });
  await press(p, 1, 4);
  await p.click('[data-cs-vt-step="1"]');
  await p.waitForFunction(() => window.PUTS.length === 4, null, { timeout: 5000 });
  await p.waitForTimeout(400);
  assert.deepEqual(await puts(p), [{ stamina_current: 22 }, { stamina_current: 48 }, { stamina_current: 52 }, { stamina_current: 53 }]);
  assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['53']);
}));

test('in a browser: a press refused in the middle of a queue leaves the others and someone else\u2019s change right', { skip }, () => sheet(S, async (p) => {
  await p.evaluate(() => { window.DELAY = 250; });
  await vis(p, '[data-cs-vt="stamina"]').click();
  await press(p, -1, 3);
  await press(p, -1, 5);
  await press(p, -1, 1);
  await p.waitForFunction(() => window.PUTS.length === 1);
  await p.evaluate(() => { window.FAIL = true; });
  await other(p, { stamina_current: 30 });
  await p.waitForFunction(() => window.PUTS.length === 2);
  await p.evaluate(() => { window.FAIL = false; });
  await p.waitForFunction(() => window.PUTS.length === 3);
  await msg(p, /Took 1 damage/);
  assert.deepEqual(await server(p, 'stamina_current'), [29], '30 - 1: the refused 5 isn\u2019t in it');
  assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['29']);
}));

test('in a browser: a refused quick plus or minus puts the real number back on the sheet', { skip }, () => sheet(S, async (p) => {
  await toasts(p);
  await p.evaluate(() => { window.FAIL = true; window.STATUS = 403; });
  await other(p, { recoveries: 4 });
  await nudge(p, 'rec', -1);
  assert.ok((await shownText(p, 'rec')).every((t) => t === '5'), 'shown at once');
  await p.waitForFunction(() => window.TOASTS.length === 1);
  assert.match(await p.evaluate(() => window.TOASTS[0].m), /Not saved\. .*Recoveries is still 4/);
  assert.ok((await shownText(p, 'rec')).every((t) => t === '4'), 'the number Chronicle has');
}));

test('in a browser: when the hero can\u2019t be read nothing is saved, and Try again works from the newest number', { skip }, () => sheet(S, async (p) => {
  await p.evaluate(() => { window.FAILREAD = true; });
  await vis(p, '[data-cs-vt="stamina"]').click();
  await press(p, -1, 3);
  await msg(p, /Not saved\..*still 25/);
  assert.deepEqual(await puts(p), []);
  await p.evaluate(() => { window.FAILREAD = false; });
  await other(p, { stamina_current: 10 });
  await p.click('[data-cs-vt-retry]');
  await msg(p, /Took 3 damage\. Stamina is 7\./);
  await p.click('[data-cs-vt-undo]');
  await msg(p, /Put back/);
  assert.deepEqual(await server(p, 'stamina_current'), [10]);
}));

test('in a browser: a save that landed but whose answer was lost isn\u2019t made twice by Try again', { skip }, () => sheet(S, async (p) => {
  await p.evaluate(() => { window.LOSE = true; });
  await vis(p, '[data-cs-vt="stamina"]').click();
  await press(p, -1, 3);
  await msg(p, /Not saved/);
  await p.evaluate(() => { window.LOSE = false; });
  await p.click('[data-cs-vt-retry]');
  await msg(p, /Took 3 damage\. Stamina is 22\./);
  assert.deepEqual(await server(p, 'stamina_current'), [22]);
  assert.equal((await puts(p)).length, 1);
  assert.ok((await shownText(p, 'stamina')).every((t) => t === '22'));
}));

test('in a browser: a change whose number Chronicle no longer sends isn\u2019t saved as if it were 0; the others still are', { skip }, () => sheet(S, async (p) => {
  await vis(p, '[data-cs-vt="stamina"]').click();
  await p.evaluate(() => { delete window.SERVER.stamina_current; });
  await press(p, -1, 3);
  await msg(p, /Not saved\..*still 25\. Reload the page/);
  assert.deepEqual(await puts(p), []);
  assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['25']);
  await p.keyboard.press('Escape');
  await vis(p, '[data-cs-vt="surges"]').click();
  await p.click('[data-cs-vt-step="1"]');
  await msg(p, /Saved/);
  assert.equal((await puts(p)).length, 1, 'Surges don\u2019t need Stamina');
  assert.deepEqual([...new Set(await shownText(p, 'stamina'))], ['25'], 'and the Stamina shown stays');
}));
