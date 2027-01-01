#!/usr/bin/env node
/**
 * A practice fight keeps nothing and tells nobody: a stat block mounted with
 * data-practice rolls in the browser, sends no request that writes, and offers
 * no control that would. Every mount here goes through the registered widget,
 * as Chronicle's does.
 *
 * Run: `node --test tools/test-statblock-practice.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { installDom, makeChronicle, makeEl, assertNoInjection } from './_xss-harness.mjs';

installDom();
globalThis.window = { Chronicle: makeChronicle() };
globalThis.Chronicle = globalThis.window.Chronicle;
const require = createRequire(import.meta.url);
const Engine = require('../widgets/monster-engine.js');
globalThis.DrawSteelFormulas = Engine.Formulas;
globalThis.MonsterEngine = Engine;
globalThis.MonsterParty = Engine.Party;
const S = require('../widgets/statblock-renderer.js');
globalThis.DrawSteelStatblock = S;
const sheet = require('../widgets/character-sheet.js');

const load = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const manifest = load('manifest.json');
const REFS = {};
['abilities', 'perks', 'titles', 'treasures', 'complications', 'ancestries'].forEach((n) => { REFS[n] = load('data/' + n + '.json'); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

const TYPES = [
  { id: 1, slug: 'drawsteel-creature', preset_category: 'creature', fields: [] },
  { id: 2, slug: 'drawsteel-character', preset_category: 'character', fields: [] }
];
const CREATURE = { id: 'm1', name: 'Spitter', entity_type_id: 1, owner_user_id: 'u1', fields_data: {
  level: 1, organization: 'horde', role: 'artillery', stamina: 10, stamina_current: 10, keywords: 'Goblin',
  abilities_json: JSON.stringify([{ name: 'Spit', type: 'signature', power_roll: '2d10 + 2', tier1: '3 damage', tier2: '4 damage', tier3: '5 damage' }])
} };
const HERO = { id: 'h1', name: 'Bren', entity_type_id: 2, fields_data: {
  class: 'Censor', level: 2, might: { value: 2 }, presence: 1, recoveries: 9, recoveries_max: 12,
  heroic_resource_name: 'wrath', heroic_resource_current: 3, stamina_max: 30, stamina_current: 21,
  abilities_json: JSON.stringify([{ name: 'Arrest' }]), perks_json: '["Arcane Trick"]', titles_json: '["Knight"]'
} };

// What the stand-in server holds beyond the pages: a creature's forms, the
// hero's layers and the campaign's own entries. Each test sets what it needs.
const EXTRA = { forms: null, layers: null, own: {} };

// Records every request. With `strict`, one that writes or rolls fails.
function serve(strict) {
  const calls = [];
  page.length = 0;
  globalThis.Chronicle.apiFetch = (url, opts) => {
    const method = (opts && opts.method) || 'GET';
    calls.push({ url, method, body: opts && opts.body });
    if (strict) {
      assert.equal(method, 'GET', 'a practice sent ' + method + ' ' + url);
      assert.ok(!/\/rolls(\/|\?|$)/.test(url), 'a practice asked ' + url);
    }
    let body = {};
    const data = /\/systems\/drawsteel\/data\/(\w+)\.json$/.exec(url);
    if (/entities\/m1$/.test(url)) body = CREATURE;
    else if (/entities\/h1$/.test(url)) body = HERO;
    else if (/entity-types$/.test(url)) body = TYPES;
    else if (data) body = REFS[data[1]] || [];
    else if (/\/rolls$/.test(url)) body = { total: 14, dice: [{ value: 6 }, { value: 6 }] };
    else if (/system-state\/drawsteel\/forms$/.test(url) && EXTRA.forms) body = { gm: { order: Object.keys(EXTRA.forms) }, public: { shown: [] } };
    else if (/system-state\/drawsteel\/form-(\w+)$/.test(url) && EXTRA.forms) body = { gm: EXTRA.forms[/form-(\w+)$/.exec(url)[1]] };
    else if (/system-state/.test(url)) body = { gm: {}, public: {} };
    else if (/\/pages\/h1\/layers$/.test(url)) body = { layers: EXTRA.layers || [], canEdit: true };
    else if (/system-entries\?fieldKey=(\w+)/.test(url)) body = { entries: EXTRA.own[/fieldKey=(\w+)/.exec(url)[1]] || [] };
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
  };
  // Nothing may go around Chronicle.apiFetch either.
  globalThis.fetch = () => assert.fail('the widget called fetch itself');
  return calls;
}

// The mounts of one page, so the one-panel-per-page rule has something to find.
const page = [];
const doc = { head: makeEl(), querySelector: () => null, createElement: makeEl,
  querySelectorAll: (sel) => {
    const want = /^\[data-ds-statblock-entity="(.*)"\]$/.exec(sel);
    return want ? page.filter((a) => a['data-ds-statblock-entity'] === want[1]) : [];
  } };

// A mount as Chronicle's fold builds one: marked itself and inside a marked box.
async function mount(entityId, practice, isGm = true) {
  const el = makeEl();
  const attrs = {};
  page.push(attrs);
  const marked = { practice };
  const handlers = {};
  el.setAttribute = (k, v) => { attrs[k] = v; };
  el.getAttribute = (k) => (k === 'data-practice' ? (marked.practice ? '1' : null) : (k in attrs ? attrs[k] : null));
  el.closest = (sel) => (sel === '[data-practice]' && marked.practice ? el : null);
  el.addEventListener = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
  el.contains = () => true;
  el.ownerDocument = doc;
  el.querySelector = () => null;
  const widget = globalThis.Chronicle.registry['statblock-renderer'];
  widget.init(el, { campaignId: 'c1', entityId, isGm });
  await settle();
  const fire = async (type, attr, value) => {
    const target = { closest: (sel) => (sel === '[' + attr + ']' || sel.indexOf('[' + attr + ']') !== -1 ? target : null),
      getAttribute: (k) => (k === attr ? value : null), hasAttribute: (k) => k === attr, value, checked: true };
    (handlers[type] || []).forEach((fn) => fn({ target, key: 'Enter', preventDefault() {} }));
    await settle();
  };
  return { el, marked, panel: el._dsStatblock, press: (key) => fire('click', 'data-sbx-roll', key), fire };
}

const LINE = /^Practice roll, .+: Tier [123] · \d+\. Only you see it\./;
const CONTROLS = /data-sbx-(act="(edit|publish|compare|form-|fa-)|play|cond|fvtt|var|pub|match|cmp)|At the table|In Foundry|Publish|Edit stat block/;

test('the manifest offers the widget for practice and names real hero fields', () => {
  assert.deepEqual(manifest.fight_practice, {
    private_rolls: ['statblock-renderer'], hero_view: 'statblock-renderer',
    hero_stamina: 'stamina_max', hero_stamina_now: 'stamina_current'
  });
  const keys = manifest.entity_presets.find((p) => p.slug === 'drawsteel-character').fields.map((f) => f.key);
  assert.ok(keys.includes('stamina_max') && keys.includes('stamina_current'));
  assert.ok(manifest.widgets.some((w) => w.slug === 'statblock-renderer'));
  assert.ok(!manifest.entity_panels.some((p) => !['npc', 'creature'].includes(p.applies_to)));
});

test('a practice creature rolls in the browser and asks for nothing that writes', async () => {
  const calls = serve(true);
  const m = await mount('m1', true);
  assert.match(m.el.innerHTML, /data-sbx-roll="a0"/);
  assert.ok(!CONTROLS.test(m.el.innerHTML), m.el.innerHTML);
  await m.press('a0');
  assert.match(m.panel.practiceLine, LINE);
  assert.match(m.panel.practiceLine, /Spit/);
  m.panel.render();
  assert.match(m.el.innerHTML, /role="status"[^>]*>Practice roll, Spit: Tier/);
  // Its forms are read; the play state, Foundry's match and the Table are not.
  assert.ok(!calls.some((c) => /system-state\/drawsteel\/(?!forms$|form-)|foundry-match|\/rolls/.test(c.url)), calls.map((c) => c.url).join('\n'));
});

test('every Roll shows on a plain monster no player holds', async () => {
  serve(true);
  const held = CREATURE.owner_user_id;
  delete CREATURE.owner_user_id;
  const m = await mount('m1', true);
  CREATURE.owner_user_id = held;
  assert.match(m.el.innerHTML, /data-sbx-roll="a0"/);
});

test('a practice hero shows their numbers and rolls their abilities', async () => {
  serve(true);
  const m = await mount('h1', true);
  const html = m.el.innerHTML;
  for (const want of ['Censor · Level 2', '9 / 12', 'Wrath', 'Arrest', 'Knightly Challenge', 'Arcane Trick', 'From Knight', 'data-sbx-roll="h0"']) {
    assert.ok(html.includes(want), want + ' missing\n' + html);
  }
  assert.ok(!CONTROLS.test(html) && !/has no stat block|Build its/.test(html), html);
  await m.press('h0');
  assert.match(m.panel.practiceLine, /^Practice roll, Arrest: Tier [123] · \d+\. Only you see it\./);
});

test('the hero’s abilities and bonuses are the character sheet’s', () => {
  sheet.setEditRefs(Object.fromEntries(Object.entries(REFS).map(([k, v]) => [k + '.json', v])), null);
  sheet.setAbilityDefs(REFS.abilities);
  const fields = JSON.parse(JSON.stringify(HERO.fields_data));
  const theirs = sheet.parseAbilities({ fields: JSON.parse(JSON.stringify(fields)) });
  const ours = S.PracticeHero.read(fields, REFS).abilities;
  assert.deepEqual(ours.map((a) => a.name), theirs.map((a) => a.name));
  assert.deepEqual(ours.map((a) => a.bonus), theirs.map((a) => sheet.heroBest(a, { fields })));
});

test('synced tiers are worked out for the hero, and text is escaped', () => {
  const XSS = '<img src=x onerror=alert(1)>';
  const hero = S.PracticeHero.read({ class: XSS, might: 2, abilities_json: JSON.stringify([
    { name: XSS, type: 'main', powerRollChars: ['might'], effectAfter: '<p>Hit.</p>', tiers: [{ damage: {
      tier1: { value: '3 + @chr' }, tier2: { value: '5 + @chr' }, tier3: { value: '8 + @chr' } } }] }]) }, REFS);
  assert.deepEqual(hero.abilities[0].tiers, ['5 damage', '7 damage', '10 damage']);
  assert.equal(hero.abilities[0].effect, 'Hit.');
  assertNoInjection(assert, S.PracticeHero.html(hero, XSS, null), 'practice hero');
});

test('an ability saved the stat block way reads with its roll, tiers and action', () => {
  const XSS = '<img src=x onerror=alert(1)>';
  const hero = S.PracticeHero.read({ might: 2, agility: 1, abilities_json: JSON.stringify([
    { name: 'Brutal Slam', type: 'signature', power_roll: 'Might', action_type: 'Main action',
      tier1: '3 + M damage; {@movement push} 1', tier2: '6 + M damage; {@movement push|pushes} 2', tier3: XSS },
    { name: 'Back!', power_roll: 'Agility', action_type: 'Maneuver', cost_amount: 3, tier1: 'a', tier2: 'b', tier3: 'c' }]) }, REFS);
  const [slam, back] = hero.abilities;
  assert.equal(slam.kind, 'main');
  assert.equal(slam.signature, true);
  assert.equal(slam.bonus, 2);
  assert.deepEqual(slam.tiers.slice(0, 2), ['3 + M damage; push 1', '6 + M damage; pushes 2']);
  assert.equal(back.kind, 'maneuver');
  assert.equal(back.cost, 3);
  assert.equal(back.bonus, 1);
  assertNoInjection(assert, S.PracticeHero.html(hero, 'Tyne', null), 'flat practice hero');
});

test('a natural 19 on a main action is a critical hit, and only there', async () => {
  serve(true);
  const m = await mount('m1', true);
  const real = globalThis.crypto.getRandomValues;
  // 9 and 10 on the dice.
  let n = 0;
  globalThis.crypto.getRandomValues = (a) => { a[0] = n++ % 2 ? 9 : 8; return a; };
  try {
    await m.press('a0');
    assert.match(m.panel.practiceLine, /Tier 3 · 21\. .*Critical hit: Spit takes another main action now\./);
    m.panel.shownFields = { abilities_json: JSON.stringify([{ name: 'Step', type: 'maneuver', power_roll: '2d10 + 0' }]) };
    await m.press('a0');
    assert.ok(!/Critical/.test(m.panel.practiceLine), m.panel.practiceLine);
  } finally { globalThis.crypto.getRandomValues = real; }
});

test('without the mark the roll goes to the Table as before', async () => {
  const calls = serve(false);
  const m = await mount('m1', false);
  await m.press('a0');
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.match(posts[0].url, /\/campaigns\/c1\/rolls$/);
  assert.equal(posts[0].body.mode, 'public');
});

test('the mark is read at the moment of the roll', async () => {
  const calls = serve(false);
  const m = await mount('m1', false);
  m.marked.practice = true;
  await m.press('a0');
  assert.match(m.panel.practiceLine, LINE);
  assert.ok(!calls.some((c) => c.method !== 'GET' && /\/rolls/.test(c.url)));
});

test('side by side, only the real fight’s mount posts', async () => {
  const calls = serve(false);
  const real = await mount('m1', false);
  const practice = await mount('m1', true);
  assert.match(practice.el.innerHTML, /data-sbx-roll="a0"/);
  const before = calls.length;
  await practice.press('a0');
  assert.equal(calls.length, before);
  await real.press('a0');
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/rolls$/.test(c.url)).length, 1);
});

test('a practice mount neither claims the page nor is hidden by one that has', async () => {
  serve(false);
  const first = await mount('m1', true);
  const real = await mount('m1', false);
  const second = await mount('m1', true);
  for (const m of [first, real, second]) assert.match(m.el.innerHTML, /data-sbx-roll="a0"/);
});

test('in practice no control or method writes', async () => {
  const calls = serve(true);
  const m = await mount('m1', true);
  const p = m.panel;
  p.play.cur = 3; p.condOptions = ['slowed'];
  p.fvtt.match = { data: { state: 'suggested', monster: { name: 'X' } } };
  const tries = [() => p.savePlay(), () => p.nudge(-1), () => p.toggleCondition('slowed'), () => p.publish('published'),
    () => p.edit(), () => p.setSendBack(true), () => p.changeMatch({ action: 'confirm' }), () => p.saveFields({ level: 2 }),
    () => p.saveFightsAs({}), () => p.makeVariant(), () => p.authorRecipe(null), () => p.writeIndex((x) => x),
    () => p.writeVariant('m1', (x) => x), () => p.putFields('m1', CREATURE, {})];
  for (const t of tries) await t();
  for (const [attr, v] of [['data-sbx-act', 'publish'], ['data-sbx-play', '-1'], ['data-sbx-cond', 'slowed'], ['data-sbx-pub', 'draft']]) {
    await m.fire('click', attr, v);
  }
  await m.fire('change', 'data-sbx-match-use', 'page');
  await m.fire('change', 'data-sbx-fstam', 'x');
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(calls.every((c) => c.method === 'GET'));
  assert.equal(p.editor, null);
});

test('outside practice a hero page is as it was: a player sees nothing', async () => {
  serve(false);
  const m = await mount('h1', false, false);
  assert.equal(m.el.hidden, true);
  const gm = await mount('h1', false, true);
  assert.ok(!/sbx-practice|data-sbx-roll/.test(gm.el.innerHTML));
});

test('a creature’s other forms can be looked at and rolled, never changed', async () => {
  const calls = serve(true);
  EXTRA.forms = { f1: { id: 'f1', name: 'Enraged', changes: { speed: 8 }, lists: { abilities_json: { drop: ['Spit'], add: [{ name: 'Lunge', power_roll: '2d10 + 2', tier1: '2 damage', tier2: '3 damage', tier3: '4 damage' }] } } } };
  try {
    const m = await mount('m1', true);
    let html = m.el.innerHTML;
    assert.match(html, /data-sbx-form="f1"[^>]*>.*Enraged/);
    assert.ok(!/form-add|Add a form/.test(html), html);
    await m.fire('click', 'data-sbx-form', 'f1');
    html = m.el.innerHTML;
    assert.equal(m.panel.forms.tab, 'f1');
    assert.match(html, /<b>Enraged<\/b> changes/);
    assert.match(html, /Not in this form[\s\S]*Spit/, 'what the form leaves out is listed');
    assert.ok(!/data-sbx-fstam|form-show|form-remove|data-sbx-reset|data-sbx-putback|Put back|Edit form/.test(html), html);
    assert.ok(!CONTROLS.test(html), html);
    assert.match(html, /data-sbx-roll="a0"/);
    await m.press('a0');
    assert.match(m.panel.practiceLine, LINE);
    assert.ok(calls.every((c) => c.method === 'GET'));
  } finally { EXTRA.forms = null; }
});

test('a transformed hero practises as the sheet shows them', async () => {
  serve(true);
  EXTRA.layers = [{ name: 'Revenant', changes: [
    { field: 'recoveries_max', op: 'add', value: -2 },
    { field: 'abilities_json', op: 'append', value: { name: 'Back Blasphemer!' } }] }];
  try {
    const m = await mount('h1', true);
    const html = m.el.innerHTML;
    for (const want of ['Changed by Revenant', '9 / 10', 'Back Blasphemer!', 'Arrest']) assert.ok(html.includes(want), want + ' missing\n' + html);
    assert.equal(JSON.parse(HERO.fields_data.abilities_json).length, 1, 'the page itself is untouched');
  } finally { EXTRA.layers = null; }
});

test('a campaign’s own complication grants its abilities in practice', async () => {
  serve(true);
  const had = HERO.fields_data.complication;
  HERO.fields_data.complication = 'Borrowed Mentor';
  EXTRA.own.complication = [{ slug: 'own-mentor', name: 'Borrowed Mentor', status: 'accepted',
    properties: { grants_abilities: ['complication-corrupted-mentor-corrupt-spirit'] } },
  { slug: 'own-draft', name: 'Draft Idea', status: 'pending', properties: { grants_abilities: ['complication-lost-your-head-share-head'] } }];
  try {
    const m = await mount('h1', true);
    const html = m.el.innerHTML;
    assert.ok(html.includes('Corrupt Spirit') && html.includes('From Borrowed Mentor'), html);
    assert.ok(!html.includes('Share Head'), 'an entry not yet accepted grants nothing');
  } finally { HERO.fields_data.complication = had; EXTRA.own = {}; }
});

test('the practice reads layers the way the character sheet applies them', () => {
  const fields = { level: 4, recoveries_max: '12', might: { value: 2 }, ancestry: 'Human',
    features_json: '[{"name":"Tough"},{"name":"Old"}]', immunities: '{"fire":2}', notes: 'x' };
  const cases = [
    [{ name: 'A', changes: [{ field: 'recoveries_max', op: 'add', value: -2 }, { field: 'ancestry', op: 'set', value: 'Revenant' }] }],
    [{ name: 'B', changes: [{ field: 'features_json', op: 'append', value: { name: 'Withered' } }, { field: 'features_json', op: 'remove', value: 'old' }] }],
    [{ name: 'C', changes: [{ field: 'immunities', op: 'set', value: { cold: '@level', fire: 1 } }, { field: 'might', op: 'add', value: 1 }] }],
    [{ name: 'D', changes: [{ field: 'BAD KEY', op: 'set', value: 1 }, { field: 'notes', op: 'remove', value: 'x' }, { field: 'new_list', op: 'append', value: 'a' }] },
      { name: 'E', changes: [{ field: 'level', op: 'set', value: 7 }, { field: 'immunities', op: 'set', value: { holy: '@level' } }] }]
  ];
  for (const layers of cases) {
    const before = JSON.stringify(fields);
    assert.deepEqual(S.PracticeHero.layered(fields, layers), sheet.Layers.apply(fields, layers).fields, JSON.stringify(layers));
    assert.equal(JSON.stringify(fields), before, 'the fields are never changed');
  }
});
