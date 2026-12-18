#!/usr/bin/env node
/**
 * The Director's Malice features on a creature page
 * (widgets/statblock-renderer.js): the group comes from the book entry the page
 * was copied from, else from a keyword; a player's panel never reads the
 * features file; a failed read leaves the stat block alone.
 *
 * Run: `node --test tools/test-statblock-malice.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { installDom, makeChronicle, makeEl, assertNoInjection } from './_xss-harness.mjs';

installDom();
globalThis.Chronicle = makeChronicle();
const require = createRequire(import.meta.url);
const S = require('../widgets/statblock-renderer.js');

const load = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const BOOK = load('data/monsters.json');
const MAL = load('data/malice-features.json');
const XSS = '<img src=x onerror=alert(1)>';
const tick = () => new Promise((r) => setTimeout(r, 0));

const goblin = BOOK.find((m) => m.properties.group === 'Goblins');

test('the group comes from the book entry when the page has book_source', () => {
  assert.equal(S.maliceGroup({ book_source: goblin.slug, keywords: 'Undead' }, BOOK, MAL), 'Goblins');
});

test('without book_source a keyword names the group, singular or plural, any case', () => {
  assert.equal(S.maliceGroup({ keywords: 'Humanoid, goblin' }, null, MAL), 'Goblins');
  assert.equal(S.maliceGroup({ keywords: 'GOBLINS' }, null, MAL), 'Goblins');
  assert.equal(S.maliceGroup({ keywords: 'Dwarf' }, null, MAL), 'Dwarves');
  assert.equal(S.maliceGroup({ keywords: ['Devil'] }, null, MAL), 'Devils');
});

test('a book_source the book lacks falls back to the keywords', () => {
  assert.equal(S.maliceGroup({ book_source: 'nope', keywords: 'Goblin' }, BOOK, MAL), 'Goblins');
});

test('no book entry and no matching keyword gives no group', () => {
  assert.equal(S.maliceGroup({ keywords: 'Humanoid, Zzyzx' }, null, MAL), '');
  assert.equal(S.maliceGroup({}, BOOK, MAL), '');
  assert.equal(S.maliceGroup({ keywords: '' }, BOOK, []), '');
});

test('the group’s features come with the two basic ones, under their own heading', () => {
  const set = S.maliceFeatures(MAL, 'Goblins');
  assert.ok(set.own.length > 0);
  assert.equal(set.basic.length, 2);
  assert.ok(set.own.every((x) => x.properties.group === 'Goblins'));
  const html = S.maliceBodyHtml(set, 'Goblins', null);
  assert.match(html, /Basic Malice features/);
  assert.match(html, /3 Malice|Malice/);
  assert.equal(S.maliceBodyHtml(S.maliceFeatures(MAL, ''), '', null), '');
});

test('a feature shows its cost text, action type and tiers, escaped', () => {
  const feats = [{ name: XSS, description: XSS, properties: { group: 'G', cost: 5, cost_text: '5+ Malice', action_type: 'Main action', power_roll: '2d10 + 2', tier1: XSS, tier2: 'b', tier3: 'c' } }];
  const html = S.maliceBodyHtml(S.maliceFeatures(feats, 'G'), 'G', null);
  assertNoInjection(assert, html, 'malice');
  assert.match(html, /5\+ Malice · Main action/);
  assert.match(html, /sbx-tiers/);
});

function panel(fields, o) {
  const o2 = o || {};
  const urls = [];
  globalThis.Chronicle.apiFetch = (url) => {
    urls.push(url);
    if (/malice-features\.json$/.test(url)) return o2.fail ? Promise.reject(new Error('x')) : Promise.resolve({ ok: true, json: () => Promise.resolve(MAL) });
    if (/monsters\.json$/.test(url)) return Promise.resolve({ ok: true, json: () => Promise.resolve(BOOK) });
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  };
  const el = makeEl();
  const p = new S.Panel(el, { campaignId: 'c1', entityId: '5', isGm: !o2.player });
  p.entity = { id: 5, name: 'Spy', fields_data: Object.assign({ name: 'Spy', level: 1, organization: 'horde', role: 'ambusher', stamina: 10, abilities_json: '[]' }, fields) };
  return { p, el, urls };
}

test('the Director gets a folded section that opens in place', async () => {
  const t = panel({ keywords: 'Goblin' });
  t.p.render(); await tick(); await tick(); await tick();
  assert.ok(t.urls.some((u) => /malice-features\.json$/.test(u)));
  assert.match(t.el.innerHTML, /data-sbx-act="malice" aria-expanded="false"/);
  assert.ok(!/is-open/.test(t.el.innerHTML.match(/sbx-mal-body[^"]*/)[0]));
  t.p.mal.open = false;
  t.p.render();
  assert.match(t.el.innerHTML, /Basic Malice features/);
});

test('a player’s panel never fetches the features', async () => {
  const t = panel({ keywords: 'Goblin' }, { player: true });
  t.p.render(); await tick(); await tick(); await tick();
  assert.ok(!t.urls.some((u) => /malice-features/.test(u)), t.urls.join());
  assert.match(t.el.innerHTML, /sbx-wrap/);
  assert.ok(!/sbx-mal|Malice features/.test(t.el.innerHTML));
});

test('a failed read leaves the stat block and no section', async () => {
  const t = panel({ keywords: 'Goblin' }, { fail: true });
  t.p.render(); await tick(); await tick(); await tick();
  assert.ok(!/sbx-mal/.test(t.el.innerHTML));
  assert.match(t.el.innerHTML, /sbx/);
});

test('a creature with no matching group shows nothing', async () => {
  const t = panel({ keywords: 'Zzyzx' });
  t.p.render(); await tick(); await tick(); await tick();
  assert.ok(!/sbx-mal/.test(t.el.innerHTML));
});

test('the section’s animation respects reduced motion', () => {
  const src = readFileSync(new URL('../widgets/statblock-renderer.js', import.meta.url), 'utf8');
  assert.match(src, /prefers-reduced-motion:reduce\)\{\.sbx-mal-body,\.sbx-mal-in\{transition:none\}/);
});
