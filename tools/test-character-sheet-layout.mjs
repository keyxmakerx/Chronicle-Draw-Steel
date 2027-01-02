#!/usr/bin/env node
/**
 * Layout contract for widgets/character-sheet.js: the identity band, the
 * schema order (which is also the phone order), the removed stub buttons and
 * the ability tabs.
 *
 * Run: `node --test tools/test-character-sheet-layout.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');

const ids = (schema) => schema.rows.map((r) => r.columns.map((c) => c.boxes.map((b) => b.id)));

test('rIdentity: origin values are buttons only when the host allows editing', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const data = { name: 'Bren', foundryLinked: true, fields: { ancestry: 'Human', class: 'Fury', level: 3 } };
  const ro = cs.rIdentity({}, Object.assign({}, data, { canEditIdentity: false }));
  assert.ok(!/data-cs-pick=/.test(ro) && !/data-cs-change-image/.test(ro), 'read-only: no pickers, no Change chip');
  assert.ok(/set in Foundry/.test(ro) && /Fury/.test(ro), 'class shown read-only with the hint');
  const rw = cs.rIdentity({}, Object.assign({}, data, { canEditIdentity: true }));
  for (const k of ['ancestry', 'culture', 'career', 'kit']) assert.ok(rw.includes('data-cs-pick="' + k + '"'), k);
  assert.ok(!/data-cs-change-image/.test(rw), 'identity editing alone gives no Change chip');
  const gm = cs.rIdentity({}, Object.assign({}, data, { canEditIdentity: true, canChangeImage: true }));
  assert.ok(/data-cs-change-image/.test(gm), 'Change chip when the picture may be replaced');
  assert.ok(!/>Bren</.test(rw), "the name is Chronicle's header job");
});

test('rIdentity: without Chronicle.pickChoice the values stay plain text', () => {
  const saved = globalThis.window.Chronicle.pickChoice;
  delete globalThis.window.Chronicle.pickChoice;
  const html = cs.rIdentity({}, { name: 'Bren', canEditIdentity: true, fields: { ancestry: 'Human' } });
  assert.ok(!/data-cs-pick=/.test(html) && /Human/.test(html));
  globalThis.window.Chronicle.pickChoice = saved;
});

test('no stub buttons (Roll, Level Up, Share, Roll Might) remain', () => {
  const data = { name: 'Bren', fields: { stamina_max: 30, stamina_current: 30 } };
  const html = cs.rIdentity({}, data) + cs.rVitals({}, data);
  assert.ok(!/data-cs-act|Roll Might|Level Up|Share|coming later/i.test(html));
});

test('buildSchema: identity, vitals, characteristics, then main | side columns', () => {
  const rows = ids(cs.buildSchema({ isGm: false, isOwner: false, armoryItems: false }));
  assert.deepEqual(rows[0], [['ds-identity']]);
  assert.deepEqual(rows[1], [['ds-vitals']]);
  assert.deepEqual(rows[2], [['ds-characteristics']]);
  assert.deepEqual(rows[3][0], ['ds-abilities', 'ds-features', 'ds-skills']);
  assert.deepEqual(rows[3][1], ['ds-combat', 'ds-kit', 'ds-damage', 'ds-inventory', 'ds-progression']);
  assert.equal(rows.length, 4, 'no Background or GM lore for a plain viewer');
});

test('buildSchema: armory-items drops the in-sheet Inventory; Background and GM lore are gated', () => {
  const flat = (d) => ids(cs.buildSchema(d)).flat(2);
  assert.ok(!flat({ armoryItems: true }).includes('ds-inventory'));
  assert.ok(flat({ isOwner: true }).includes('ds-notes') && !flat({ isOwner: true }).includes('ds-gmlore'));
  assert.ok(flat({ isGm: true }).includes('ds-notes') && flat({ isGm: true }).includes('ds-gmlore'));
});

test('rAbilities: a tablist with counts, signature open first', () => {
  const abilities = [
    { name: 'Hit', category: 'signature' }, { name: 'Smash', category: 'heroic', cost: 3 },
    { name: 'Aid' }, { name: 'Run' }
  ];
  const html = cs.rAbilities({}, { fields: { abilities_json: JSON.stringify(abilities) } });
  assert.ok(/role="tablist"/.test(html));
  assert.equal((html.match(/role="tab"/g) || []).length, 3);
  assert.ok(/data-ds-tab="maneuver"[^>]*>Other <em>2<\/em>/.test(html), 'not signature or heroic: named Other, not Maneuver');
  assert.ok(/id="ds-tab-signature"[^>]*aria-selected="true"/.test(html));
});

// ── Paper layout (Chronicle.sheetMotion present) ──────────────────────────
const PAPER = {
  name: 'Bren', isGm: true, isOwner: true, canEditIdentity: true, canChangeImage: true,
  fields: {
    ancestry: 'Human', class: 'Tactician', level: 2, stamina_current: 19, stamina_max: 42, winded: 21,
    recoveries: 7, recoveries_max: 10, heroic_resource_current: 2, surges: 1, might: 2, presence: -1,
    victories: 3, xp: 9, backstory: 'A veteran.', gm_notes: 'secret',
    skills_json: JSON.stringify(['endurance']),
    features_json: JSON.stringify([{ name: 'Mark', level: 1, description: 'Mark a foe' }]),
    treasures_json: JSON.stringify([{ name: 'Torch', quantity: 3 }]),
    kit_details_json: JSON.stringify([{ name: 'Armor', meleeDamageT1: 2, stamina: 12 }]),
    abilities_json: JSON.stringify([{ name: 'Hit', category: 'signature' }, { name: 'Aid' }])
  }
};
const panelIds = (html) => [...html.matchAll(/<template data-sheet-panel="([^"]*)"/g)].map((m) => m[1]);
const sectionIds = (html) => [...html.matchAll(/data-sheet-section="([^"]*)"/g)].map((m) => m[1]);

test('paperAvailable follows Chronicle.sheetMotion.mount', () => {
  const C = globalThis.window.Chronicle;
  assert.equal(cs.paperAvailable(), false, 'older Chronicle: box render');
  C.sheetMotion = { mount() {}, land() {} };
  assert.equal(cs.paperAvailable(), true);
  delete C.sheetMotion;
  assert.equal(cs.paperAvailable(), false);
});

test('paperSheetHtml: contract root, folio, paper stack, changing numbers', () => {
  const html = cs.paperSheetHtml(PAPER);
  assert.ok(/^<div class="sh-root" data-sheet>/.test(html), 'data-sheet root');
  assert.ok(/data-sheet-folio/.test(html));
  assert.ok(/<div class="paper-stack[^"]*"><article class="paper[ "]/.test(html), '.paper-stack > .paper');
  for (const v of ['stamina', 'hr', 'surges', 'rec']) assert.ok(html.includes('data-v="' + v + '"'), 'data-v ' + v);
  for (const v of ['victories', 'xp']) assert.ok(html.includes('data-pv="' + v + '"'), 'data-pv ' + v);
});

test('paperSheetHtml: every section has an open button and a matching template panel', () => {
  const html = cs.paperSheetHtml(PAPER);
  const secs = sectionIds(html);
  const panels = panelIds(html);
  for (const id of secs) assert.ok(panels.includes(id), 'panel ' + id);
  for (const id of panels) assert.ok(html.includes('data-sheet-open="' + id + '"'), 'open button ' + id);
  for (const id of secs) assert.ok(html.includes('data-sheet-open="' + id + '"'), 'open button ' + id);
  assert.ok(secs.includes('kit') && !/data-sheet-section="abilities"/.test(html), 'kit is a ledger line; abilities open from their own link');
  assert.ok(/<template data-sheet-panel="abilities" data-title="[^"]+" data-kind="[^"]+">/.test(html));
  assert.ok(!/<template[^>]*>\s*<template/.test(html));
});

test('paperPanels: items, notes and GM lore follow the same gates as the box schema', () => {
  const ids2 = (d) => cs.paperPanels(d).map((p) => p.id);
  assert.ok(ids2({ fields: {} }).includes('items'));
  assert.ok(!ids2({ armoryItems: true, fields: {} }).includes('items'));
  assert.ok(!ids2({ fields: {} }).includes('notes'), 'plain viewer: no notes');
  assert.ok(ids2({ isOwner: true, fields: {} }).includes('notes'));
  const lore = (d) => cs.paperPanels(d).find((p) => p.id === 'notes').html.includes('secret');
  assert.equal(lore({ isOwner: true, fields: { gm_notes: 'secret' } }), false, 'owner never sees GM lore');
  assert.equal(lore({ isGm: true, fields: { gm_notes: 'secret' } }), true);
  const html = cs.paperSheetHtml({ fields: {} });
  assert.ok(!/data-sheet-section="notes"/.test(html) && !/data-sheet-section="items"[^]*armory/.test(html));
});

test('GM lore written as HTML reads as text, with its paragraphs kept', () => {
  const gm = '<p>Moved from the backstory &amp; hidden.</p><p>Ended up thrown out.</p>';
  const html = cs.paperPanels({ isGm: true, fields: { gm_notes: gm } }).find((p) => p.id === 'notes').html;
  assert.ok(!/&lt;p&gt;|&lt;\/p&gt;/.test(html), 'no tag text shown');
  assert.ok(/Moved from the backstory &amp; hidden\.\n\nEnded up thrown out\./.test(html), 'paragraphs survive as line breaks');
});

test('paper folds use the contract: details > .fold-body > .fold-in[data-move=fold]', () => {
  const html = cs.paperPanels(PAPER).map((p) => p.html).join('');
  assert.ok(/<details[^>]*data-sheet-fold/.test(html), 'a fold is present');
  assert.ok(/<div class="fold-body"><div class="fold-in" data-move="fold">/.test(html));
});

test('paper identity: the line holds what is chosen, and every origin keeps a picker hook', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const rw = cs.pIdentity(PAPER);
  for (const k of ['ancestry', 'culture', 'career', 'kit']) assert.ok(rw.includes('data-cs-pick="' + k + '"'), k);
  assert.ok(/data-cs-pick-fold/.test(rw) && /data-cs-change-image/.test(rw));
  const line = rw.match(/<p class="sh-idline[^"]*">([^]*?)<\/p>/)[1];
  assert.ok(/Human/.test(line) && /Tactician 2/.test(line), 'ancestry, class and level on the line');
  assert.ok(!/data-cs-pick="(culture|career|kit)"/.test(line) && !/Not set/.test(rw), 'a choice not made is not on the line');
  assert.ok(!/class="sh-dot"/.test(line), "Chronicle's share page owns .sh-dot and draws a disc on it");
  const ro = cs.pIdentity(Object.assign({}, PAPER, { canEditIdentity: false, canChangeImage: false }));
  assert.ok(!/data-cs-pick=/.test(ro) && !/data-cs-change-image/.test(ro));
  assert.ok(/data-v="origin-ancestry"/.test(ro), 'value is still a changing number');
  assert.ok(!/<img/.test(rw), 'the page header owns the picture');
});

test('paper identity: the name opens its entry, and Change beside it is the picker', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const hero = Object.assign({}, PAPER, { campaignId: 'c-1', entityId: 'h-9',
    fields: Object.assign({}, PAPER.fields, { ancestry: "Hakaan's Kin", kit: 'High Elf' }) });
  const rw = cs.pIdentity(hero);
  const href = '/campaigns/c-1/systems/drawsteel/named/ancestry?name=Hakaan%27s%20Kin&amp;hero=h-9';
  const link = rw.match(/<a class="sh-idpick sh-idname" href="([^"]+)" data-entry-peek="([^"]+)"[^>]*>([^<]*)<\/a>/);
  assert.ok(link, 'the name is a link');
  assert.equal(link[1], href, 'a real address, by kind and name, for this hero');
  assert.equal(link[2], href, 'the same address opens the peek');
  assert.ok(/^Hakaan(&#39;|')s Kin$/.test(link[3]), 'the name is the link text');
  for (const b of rw.matchAll(/<button[^>]*>([^]*?)<\/button>/g)) assert.ok(!/sh-idname/.test(b[1]), 'the link is never inside a button');
  const change = rw.match(/<button type="button" class="sh-idpick sh-idchange" data-cs-pick="ancestry"[^>]*>([^<]*)<\/button>/);
  assert.ok(change && change[1] === 'Change', 'Change is its own quiet word');
  assert.ok(/aria-label="Change ancestry"/.test(rw));
  assert.ok(/named\/kit\?name=High%20Elf&amp;hero=h-9/.test(rw), 'every origin links the same way');
  const ro = cs.pIdentity(Object.assign({}, hero, { canEditIdentity: false }));
  assert.ok(/sh-idname/.test(ro) && !/sh-idchange/.test(ro) && !/data-cs-pick=/.test(ro), 'a reader who may not edit gets the link and no Change');
  const nowhere = cs.pIdentity(Object.assign({}, hero, { campaignId: '' }));
  assert.ok(!/sh-idname/.test(nowhere) && /data-v="origin-ancestry"/.test(nowhere), 'no campaign, no address: the name stays text');
});

test('paper identity: choices not made are named on one "Still to choose" line', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const todo = (html) => (html.match(/<p class="sh-idtodo[^"]*">([^]*?)<\/p>/) || [])[1];
  const some = todo(cs.pIdentity(PAPER));
  assert.ok(/Still to choose/.test(some));
  assert.deepEqual([...some.matchAll(/data-cs-pick="([a-z]+)"/g)].map((m) => m[1]), ['culture', 'career', 'kit'], 'in the order the book makes them');
  assert.ok(/aria-label="Choose culture"/.test(some));
  const ro = todo(cs.pIdentity(Object.assign({}, PAPER, { canEditIdentity: false })));
  assert.ok(/Culture/.test(ro) && !/<button/.test(ro), 'a reader who may not edit sees the words, not buttons');
  const full = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { culture: 'Nomadic', career: 'Disciple', kit: 'Mountain' }) });
  assert.equal(todo(cs.pIdentity(full)), undefined, 'the line goes when nothing is left');
});

test('paper identity: the paper styles keep culture and career one fold away; the quiet look labels every choice', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const one = cs.pIdentity(Object.assign({}, PAPER, { foundryLinked: true, fields: Object.assign({}, PAPER.fields, { career: 'Disciple' }) }));
  const fold = one.match(/<details class="ft sh-origins sh-id-l[^>]*>([^]*?)<\/details>/)[1];
  assert.ok(/<summary>Career and complication<\/summary>/.test(fold) && /Disciple/.test(fold) && /set in Foundry/.test(fold));
  const none = cs.pIdentity(Object.assign({}, PAPER, { canEditIdentity: false, fields: { class: 'Fury', level: 1 } }));
  assert.ok(!/sh-origins/.test(none) && /set in Foundry/.test(none), 'no empty fold; the Foundry hint is still said');
  const set = one.match(/<dl class="sh-idset sh-id-q">([^]*?)<\/dl>/)[1];
  assert.deepEqual([...set.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]), ['Ancestry', 'Career', 'Complication']);
  assert.ok(/<p class="sh-idwho sh-id-q">[^]*Tactician[^]*level 2/.test(one), 'the class is the heading');
});

test('paper sheet: the name is printed once, as the computer dashboard\'s heading; the face leaves it to the page header', () => {
  const full = cs.paperSheetHtml(Object.assign({}, PAPER, { name: 'Zorblax' }));
  // The pinned strip repeats the name for sighted readers once the header
  // scrolls away; only the name is hidden from screen readers, since the
  // strip's numbers can be pressed.
  const pin = full.match(/<div class="sh-dpin sh-dq" role="group"[^]*?<\/div><\/div>/);
  assert.ok(pin && /<span class="sh-dpin-who" aria-hidden="true">Zorblax</.test(pin[0]), 'the pinned strip carries the name, hidden from screen readers');
  const html = full.replace(pin[0], '');
  assert.deepEqual(html.match(/>Zorblax</g), ['>Zorblax<']);
  assert.ok(/<h2 class="sh-dname sh-dq">Zorblax<\/h2>/.test(html), 'only the dashboard, which no phone or paper style shows, prints it');
  assert.ok(/Hero · Draw Steel/.test(html));
});

test('one word per look on the parts: no Rules, Details or Sources labels', () => {
  const html = cs.paperSheetHtml(PAPER);
  assert.ok(!/class="sh-pull">(Rules|Details|Sources)</.test(html));
  assert.equal((html.match(/class="sh-pull"><span class="only-paper">Pull out<\/span><span class="only-modern">Open<\/span>/g) || []).length, (html.match(/class="sh-pull"/g) || []).length);
});

test('phone: the sheet parts fill the column and the recoveries dots wrap', () => {
  const src = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
  assert.ok(/\.sh-body \{ display:flex;flex-direction:column;align-items:stretch;/.test(src), 'a part is as wide as the sheet');
  assert.ok(/\.sh-pips \{ display:block;max-width:100%;[^']*word-break:break-all/.test(src), 'twelve dots wrap inside their column');
});

test('mountSheet: without sheetMotion the box render runs (no paper markup)', () => {
  const el = { innerHTML: '', querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  assert.equal(cs.paperAvailable(), false);
  const html = cs.buildSchema({}) && cs.rIdentity({}, PAPER);
  assert.ok(!/data-sheet/.test(html), 'box identity carries no paper contract');
  assert.equal(el.innerHTML, '');
});

test('paper abilities panel lists every ability of a group as its own fold', () => {
  const abilities = [
    { name: 'Blessed Light', category: 'signature' }, { name: 'Drain', category: 'signature' },
    { name: 'Judgment', category: 'heroic', cost: 7 }, { name: 'Command', category: 'heroic', cost: 3 },
    { name: 'Shove', type: 'maneuver' }
  ];
  const data = { name: 'Tyne', fields: { abilities_json: JSON.stringify(abilities) } };
  const html = cs.paperPanels(data).find((p) => p.id === 'abilities').html;
  for (const a of abilities) assert.ok(html.includes('data-ds-name="' + a.name + '"'), a.name);
  assert.equal((html.match(/<details class="ft ab-fold/g) || []).length, abilities.length, 'one fold each');
  assert.equal((html.match(/ab-fold is-in/g) || []).length, 1, 'only the first of the open group starts open');
  assert.ok(html.indexOf('Command') < html.indexOf('Judgment'), 'cheapest first within a group');
  assert.ok(!/data-ds-pane/.test(html), 'no single-ability detail pane on paper');
})

test('paper abilities panel escapes ability names', () => {
  const data = { name: 'X', fields: { abilities_json: JSON.stringify([{ name: '<img src=x onerror=1>"', category: 'signature' }]) } };
  const html = cs.paperPanels(data).find((p) => p.id === 'abilities').html;
  assert.ok(!/<img src=x/.test(html) && !/data-ds-name="<img/.test(html));
});

// ── Abilities on the face ─────────────────────────────────────────────────
const dmg = (a, b, c, types) => [{ damage: { tier1: { value: a, types: types || [] }, tier2: { value: b, types: types || [] }, tier3: { value: c, types: types || [] } } }];
const FACE = [
  { name: 'Halt', category: 'signature', type: 'action', distanceType: 'melee', distance: 1, powerRollChars: ['might'], tiers: dmg('2 + @chr', '5 + @chr', '7 + @chr', ['holy']), effectAfter: 'The target is slowed. Save ends.' },
  { name: 'Arrest', category: 'heroic', type: 'action', cost: 5, powerRollChars: ['might'], tiers: dmg('6 + @chr', '9 + @chr', '13 + @chr') },
  { name: 'Driving', category: 'heroic', type: 'action', cost: 3, powerRollChars: ['might'], tiers: dmg('3 + @chr', '6 + @chr', '9 + @chr') },
  { name: 'Judgment', type: 'maneuver', distanceType: 'ranged', distance: 10, effectAfter: 'Judge one creature.' },
  { name: 'Wrath', type: 'triggered', trigger: 'A judged creature hurts an ally' },
  { name: 'Strike', category: 'freeStrike', type: 'none', powerRollChars: ['might'], tiers: dmg('2 + @chr', '2 + @chr', '2 + @chr') }
];
const faceData = (abs, extra) => ({ name: 'Tyne', fields: Object.assign({ might: 2, heroic_resource_name: 'Wrath', heroic_resource_current: 4, abilities_json: JSON.stringify(abs) }, extra || {}) });

test('actionKind groups by when an ability is used, from the type Foundry sends', () => {
  const k = (a) => cs.actionKind(a);
  for (const t of ['main', 'action']) assert.equal(k({ type: t }), 'main', t);
  assert.equal(k({ type: 'main', name: 'Charge' }), 'main', 'a plain main action with no roll is still a main action');
  for (const t of ['maneuver', 'freeManeuver', 'move', 'free']) assert.equal(k({ type: t }), 'maneuver', t);
  for (const t of ['triggered', 'freeTriggered']) assert.equal(k({ type: t }), 'triggered', t);
  assert.equal(k({ type: 'none', category: 'freeStrike' }), 'free');
  assert.equal(k({ category: 'signature' }), 'main', 'unknown type: signature is a main action');
  assert.equal(k({ cost: 3 }), 'main');
  assert.equal(k({ name: 'Plain' }), 'maneuver');
});

test('common abilities are the pack\'s own list, and a hero\'s abilities come before them', () => {
  const pack = JSON.parse(readFileSync(new URL('../data/abilities.json', import.meta.url), 'utf8'))
    .filter((a) => a.properties && a.properties.category === 'common' && a.name !== 'Free Strike')
    .map((a) => a.name.toLowerCase()).sort();
  assert.deepEqual([...cs.COMMON_ABILITIES].sort(), pack, 'free strikes have their own heading');
  assert.ok(cs.isCommonAbility({ name: 'Charge', type: 'main' }));
  assert.ok(!cs.isCommonAbility({ name: 'Charge', category: 'signature' }) && !cs.isCommonAbility({ name: 'Heal', cost: 3 }), "a class ability that shares a name is the hero's own");
  const html = cs.pAbilities(faceData([
    { name: 'Defend', type: 'main' }, { name: 'Smite', type: 'main', category: 'signature' },
    { name: 'Grab', type: 'maneuver' }, { name: 'Advance', type: 'move' }, { name: 'Bless', type: 'maneuver' }
  ]));
  assert.ok(html.indexOf('Smite') < html.indexOf('data-cs-common="main"'), 'own main action first');
  assert.ok(html.indexOf('Bless') < html.indexOf('data-cs-common="maneuver"'), 'own maneuver first');
  assert.ok(/<details data-cs-common="main" class="ft sx-std is-in" data-sheet-fold open>/.test(html), 'open as rendered: a paper style has no heading to open it with');
  const man = html.slice(html.indexOf('data-cs-common="maneuver"'));
  assert.ok(/Every hero’s maneuvers and moves<\/span><span class="sx-std-c num">2</.test(man) && /Grab/.test(man) && /Advance/.test(man));
});

test('the common fold starts shut only in the quiet look, and keeps what the reader chose', () => {
  const fold = (kind) => {
    const d = { open: true, cls: new Set(['is-in']), getAttribute: () => kind, removeAttribute: () => { d.open = false; } };
    d.classList = { remove: (c) => d.cls.delete(c) };
    return d;
  };
  const root = (style, folds) => ({ getAttribute: () => style, querySelectorAll: () => folds });
  const run = (style, kept) => { const f = [fold('main'), fold('maneuver')]; cs.shutCommonFolds(root(style, f), kept); return f.map((d) => d.open && d.cls.has('is-in')); };
  assert.deepEqual(run('modern', null), [false, false]);
  assert.deepEqual(run(null, null), [false, false], 'no style named is the default look');
  assert.deepEqual(run('ledger', null), [true, true], 'a paper style lists them');
  assert.deepEqual(run('modern', { maneuver: true }), [false, true], 'a redraw keeps an opened fold open');
  assert.deepEqual(run('ledger', { main: false }), [false, true]);
});

test('face: four headings in order, each ability once, empty headings left out', () => {
  const html = cs.pAbilities(faceData(FACE));
  const heads = [...html.matchAll(/<span class="paper-kind">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ['Main action', 'Maneuver', 'Triggered', 'Free strike']);
  assert.equal((html.match(/<details class="ft sx-line/g) || []).length, FACE.length);
  const only = cs.pAbilities(faceData([FACE[0]]));
  const h2 = [...only.matchAll(/<span class="paper-kind">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(h2, ['Main action', 'Free strike'], 'no Maneuver or Triggered heading with nothing under it');
});

test('face: the hero\'s own tier results, the star, the cost tag and the unaffordable reason', () => {
  const html = cs.pAbilities(faceData(FACE));
  assert.ok(html.includes('4 · 7 · 9 holy'), 'Might 2 worked into the three tiers');
  assert.ok(/role="img" aria-label="Signature">★/.test(html), 'signature star has a spoken label');
  assert.ok(html.includes('3 Wrath</span>') && !html.includes('3 Wrath, you have'), 'affordable: plain cost tag');
  assert.ok(html.includes('5 Wrath, you have 4'), 'unaffordable: the tag gives the reason');
  assert.equal((html.match(/sx-line sx-no/g) || []).length, 1, 'only Arrest is greyed');
  assert.ok(html.indexOf('Driving') < html.indexOf('Arrest'), 'cheaper first');
  assert.ok(html.indexOf('Halt') < html.indexOf('Driving'), 'signature first');
  assert.ok(html.includes('Ranged 10'), 'no power roll: the distance stands in');
  assert.ok(/data-sheet-fold/.test(html) && /data-move="fold"/.test(html), 'unfolds with the Fold move');
  assert.ok(!/data-sheet-open="abilities"[^>]*>Full card/.test(html), 'Full card no longer pulls the side panel');
  assert.equal((html.match(/data-cs-fullcard="\d+" aria-expanded="false">Full card</g) || []).length, FACE.length, 'every line has its own full card');
  assert.equal((html.match(/data-sheet-open="abilities"/g) || []).length, 1, 'the filterable list keeps one way in');
});

test('face: a line\'s Full card points at that ability in the synced list', () => {
  const html = cs.pAbilities(faceData(FACE));
  FACE.forEach((a, i) => {
    const at = html.indexOf('data-cs-fullcard="' + i + '"');
    assert.ok(at > 0, a.name);
    const head = html.slice(html.lastIndexOf('<summary>', at), at);
    assert.ok(head.includes(a.name), a.name + ' owns index ' + i);
  });
  assert.ok(/data-cs-short>/.test(html) && /data-cs-full hidden>/.test(html), 'short card shown, full card empty until asked for');
});

test('face: a free strike is always listed, worked out from the kit when none is synced', () => {
  const kit = JSON.stringify([{ name: 'Armor', meleeDamageT1: 2, meleeDamageT2: 2, meleeDamageT3: 2 }]);
  const html = cs.pAbilities(faceData([], { kit_details_json: kit }));
  assert.ok(/Free strike/.test(html) && /kit \+2 · \+2 · \+2/.test(html));
  assert.ok(/No abilities yet/.test(html));
  assert.ok(/Free strike/.test(cs.pAbilities(faceData([]))), 'listed even with no kit');
});

test('face: ability text is escaped', () => {
  const html = cs.pAbilities(faceData([{ name: '<img src=x onerror=1>', type: 'action', cost: 1, effectAfter: '<b>x</b>', trigger: '<i>t</i>' }]));
  assert.ok(!/<img src=x|<b>x|<i>t/.test(html));
});

test('kit is a quiet ledger line, not a part', () => {
  const html = cs.paperSheetHtml(PAPER);
  assert.ok(/data-sheet-section="kit"/.test(html) && /<span class="sh-nm">Kit<\/span>/.test(html));
  assert.ok(!/aria-label="Kit"/.test(html), 'no Kit part in the side column');
});

test('complication: shown with the origins, pickable, and an empty one reads as optional', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const empty = cs.pIdentity(PAPER);
  assert.ok(empty.includes('data-cs-pick="complication"') && /No complication \u2014 optional/.test(empty));
  const todo = (empty.match(/<p class="sh-idtodo[^"]*">([^]*?)<\/p>/) || [])[1];
  assert.ok(!/complication/i.test(todo), 'optional, so never "still to choose"');
  const set = cs.pIdentity(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { complication: 'Lucky' }) }));
  assert.ok(/data-v="origin-complication">Lucky</.test(set));
  const ro = cs.pIdentity(Object.assign({}, PAPER, { canEditIdentity: false }));
  assert.ok(!/complication/i.test(ro), 'a reader sees no row for a complication nobody chose');
  const old = cs.rIdentity({}, { name: 'Bren', canEditIdentity: true, fields: {} });
  assert.ok(old.includes('data-cs-pick="complication"') && /No complication/.test(old));
});

test('a Foundry placeholder name is no choice: unset, no entry link, the picker opens empty', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  for (const placeholder of ['Complication', 'New Complication', ' complication ']) {
    const d = Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { complication: placeholder }) });
    const html = cs.pIdentity(d);
    assert.ok(/No complication \u2014 optional/.test(html), placeholder + ' reads as unset');
    assert.ok(!/named\/complication/.test(html), placeholder + ' names no entry');
    const old = cs.rIdentity({}, Object.assign({ name: 'Bren', canEditIdentity: true }, { fields: { complication: placeholder } }));
    assert.ok(/No complication/.test(old), placeholder + ' reads as unset in the classic band');
  }
  const real = cs.pIdentity(Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { complication: 'Complicated Past' }) }));
  assert.ok(/data-v="origin-complication">Complicated Past</.test(real), 'a real name that only starts with the word stays');
});

test('class and the Foundry line follow whether a Foundry world is linked', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const linked = cs.pIdentity(Object.assign({}, PAPER, { foundryLinked: true }));
  assert.ok(/set in Foundry/.test(linked) && !/data-cs-pick="class"/.test(linked));
  const free = cs.pIdentity(Object.assign({}, PAPER, { foundryLinked: false }));
  assert.ok(!/set in Foundry/.test(free) && free.includes('data-cs-pick="class"'));
  const ro = cs.pIdentity(Object.assign({}, PAPER, { foundryLinked: false, canEditIdentity: false }));
  assert.ok(!/set in Foundry/.test(ro) && !/data-cs-pick=/.test(ro), 'a reader may not pick the class');
  const noClass = cs.pIdentity(Object.assign({}, PAPER, { foundryLinked: false, fields: {} }));
  assert.ok(/aria-label="Choose class"/.test(noClass));
  const old = cs.rIdentity({}, { name: 'Bren', canEditIdentity: true, foundryLinked: false, fields: { class: 'Fury' } });
  assert.ok(old.includes('data-cs-pick="class"') && !/set in Foundry/.test(old));
});

const LONG = 'First paragraph of the tale, told plainly for the table to read.\n\n' +
  'Second paragraph that goes on for a good while so the lead is long enough to stop here and no further than this. ' + 'More words to pad it past the lead length. '.repeat(5) + '\n\n' +
  'Third paragraph the reader only sees after asking to keep reading.';

test('the Notes row and panel are called Story, ids unchanged, and the panel is tall', () => {
  const html = cs.paperSheetHtml(PAPER);
  assert.ok(/data-sheet-section="notes"/.test(html) && />Story</.test(html), 'ledger row labelled Story');
  assert.ok(!/<span class="sh-nm">Notes</.test(html), 'no Notes label left');
  const tpl = html.match(/<template data-sheet-panel="notes"[^>]*>/)[0];
  assert.ok(/data-title="Story"/.test(tpl) && /data-size="tall"/.test(tpl), tpl);
  assert.ok(!/data-size=/.test(html.match(/<template data-sheet-panel="kit"[^>]*>/)[0]), 'other panels keep their size');
});

test('the Story panel reads in place: Keep reading is a quiet fold, no pin, jump words for the GM', () => {
  const html = cs.pNotesPanel(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { backstory: LONG }) }));
  assert.ok(/data-sheet-fold/.test(html) && />Keep reading</.test(html) && />Show less</.test(html));
  assert.ok(!/data-cs-read-story|Read full story|paper-pin|data-unpin/.test(html), 'the pin is gone');
  assert.ok(/data-cs-jump="story-bg"/.test(html) && /data-cs-jump="story-gm"/.test(html));
  assert.ok(html.indexOf('First paragraph') < html.indexOf('Keep reading') && html.indexOf('Keep reading') < html.indexOf('Third paragraph'));
  const player = cs.pNotesPanel({ isOwner: true, fields: { backstory: LONG } });
  assert.ok(!/data-cs-jump|GM lore/.test(player), 'no GM jump for a player');
  const short = cs.pNotesPanel({ isOwner: true, fields: { backstory: 'A veteran.' } });
  assert.ok(!/Keep reading/.test(short), 'a short story has nothing to unfold');
});

test('the Items row shows only when the items live in the Armory', () => {
  const on = cs.paperSheetHtml(Object.assign({}, PAPER, { armoryItems: true }));
  assert.ok(/data-cs-go-items/.test(on) && /Go to items/.test(on));
  assert.ok(/data-cs-items-row hidden/.test(on), 'hidden until the page has the tab');
  assert.ok(!/data-sheet-open="items"/.test(on), 'no in-sheet Items panel');
  const off = cs.paperSheetHtml(Object.assign({}, PAPER, { armoryItems: false }));
  assert.ok(!/data-cs-go-items/.test(off) && /data-sheet-open="items"/.test(off), 'the sheet keeps its own Items panel');
});

test('a Story jump word scrolls only the panel body, and not when it has nothing to scroll', () => {
  assert.equal(cs.jumpTop(120, 520, 0, 2000, 700), 400, 'anchor brought to the top of the body');
  assert.equal(cs.jumpTop(120, 300, 400, 2000, 700), 580, 'measured from where the body already is');
  assert.equal(cs.jumpTop(120, 5000, 0, 2000, 700), 1300, 'never past the end');
  assert.equal(cs.jumpTop(120, 520, 0, 700, 700), null, 'a body that fits does not move');
  const src = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
  const branch = src.slice(src.indexOf("closest('[data-cs-jump]')"), src.indexOf("closest('[data-cs-go-items]')"));
  assert.ok(!/scrollIntoView/.test(branch), 'scrollIntoView scrolls the page as well as the panel');
});

test('a synced ability with no effect text takes it from the package, and Foundry text still wins', async () => {
  const pack = JSON.parse(readFileSync(new URL('../data/abilities.json', import.meta.url), 'utf8'));
  globalThis.window.Chronicle.apiFetch = async () => ({ ok: true, json: async () => pack });
  await cs.loadAbilityDefs('c1');
  assert.equal(cs.abilityKey('Hesitation is Weakness'), cs.abilityKey('Hesitation Is Weakness (1 Insight)'));
  const bare = cs.fillFromPackage({ name: 'Hesitation is Weakness', type: 'freeTriggered', trigger: '' });
  assert.match(bare.effectAfter, /You take your turn after the triggering hero/);
  assert.match(bare.trigger, /Another hero ends their turn/);
  const defend = cs.fillFromPackage({ name: 'Defend', type: 'main' });
  assert.match(defend.effectAfter, /double/, 'a common action gets its rules text');
  const own = cs.fillFromPackage({ name: 'Coat the Blade', effectAfter: '<p>Mine.</p>', trigger: 'Mine too' });
  assert.equal(own.effectAfter, '<p>Mine.</p>');
  assert.equal(own.trigger, 'Mine too');
  assert.equal(cs.fillFromPackage({ name: 'Ability', type: 'triggered' }).effectAfter, undefined, 'no match, nothing invented');
});

test('the full card and the glossary pass leave no markup in the visible text for package text', async () => {
  const RefRenderer = require('../widgets/reference-renderer.js');
  const read = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
  const pack = read('abilities.json');
  const r = new RefRenderer('', '');
  r._glossary = Object.fromEntries(read('rules-glossary.json').map((e) => [e.slug, e]));
  r._loaded = true;
  cs.setRefRenderer(r);
  globalThis.window.Chronicle.apiFetch = async () => ({ ok: true, json: async () => pack });
  await cs.loadAbilityDefs('c2');
  // Text between tags, reading quoted attribute values as part of their tag.
  const visible = (html) => html.replace(/<[^>"]*(?:"[^"]*"[^>"]*)*>/g, '');
  const spans = (html) => (html.match(/<span class="ds-ref (?:ds-ref--unknown|[^"]*"[^>]*data-ref-id=)/g) || []).length;
  const check = (html, source, label) => {
    assert.ok(!/data-ref-id="(?![\w-]+")/.test(html), label + ': a ref id attribute holds markup');
    assert.equal((html.match(/<span\b/g) || []).length, (html.match(/<\/span>/g) || []).length, label + ': spans balance');
    const v = visible(html);
    assert.ok(!/data-ref|&gt;|&quot;/.test(v), label + ': markup leaked into the text: ' + v.slice(0, 160));
    assert.equal(spans(html), (source.match(/\{@/g) || []).length, label + ': one span per marker');
  };
  for (const name of ['Stand Up', 'Black Ash Teleport', 'Coat the Blade']) {
    const a = cs.fillFromPackage({ name, type: 'maneuver' });
    const src = (a.effectAfter || '') + ' ' + (a.trigger || '');
    assert.ok(/\{@/.test(src), name + ' carries a marker');
    check(cs.abilityRulesHtml(a), src, name);
  }
  // The feature and perk paths read package text through the same two calls.
  for (const f of ['perks.json', 'abilities.json', 'kits.json', 'rules-glossary.json']) {
    for (const e of read(f)) {
      const src = String(e.description || '').replace(/\s+/g, ' ');
      if (!/\{@/.test(src)) continue;
      const html = r.scanText(r.renderText(src.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')));
      check(html, src, f + ' ' + e.slug);
    }
  }
});

test('Draw Steel 1.1+ effect lists reach the sheet, and an ability with nothing synced says so', async () => {
  const pack = JSON.parse(readFileSync(new URL('../data/abilities.json', import.meta.url), 'utf8'));
  globalThis.window.Chronicle.apiFetch = async () => ({ ok: true, json: async () => pack });
  await cs.loadAbilityDefs('c3');
  cs.setRefRenderer(null);
  const charge = '<p>They move up to their speed, then make a @UUID[Compendium.draw-steel.abilities.Item.wU69Y06G9lYFrvp6]{melee free strike}.</p>';
  const abilities = [
    { name: 'Charge', type: 'main', tiers: [], effectBefore: null, effectAfter: null, story: '',
      effects: [{ _id: 'before0000000000', type: 'base', description: charge, before: true, name: '', img: null, sort: 0 }] },
    { name: 'Shadowstrike', type: 'main', cost: 5, tiers: [], effectBefore: null, effectAfter: null,
      story: 'They have no idea what the college taught you.',
      effects: [{ _id: 'before0000000000', type: 'base', description: '<p>You strike twice, as Foundry words it.</p>', before: true, sort: 0 }] },
    { name: 'Coat the Blade', type: 'maneuver', tiers: [], effectBefore: null, effectAfter: null, effects: [
      { type: 'spend', description: '<p>The poison lasts longer.</p>', before: false, sort: 200, resource: { value: 1, multiple: true } },
      { type: 'base', description: '<p>Your weapon drips with poison.</p>', before: false, sort: 100 },
    ] },
    { name: 'Ability', type: 'triggered', tiers: [], effectBefore: null, effectAfter: null, trigger: '', effects: [] },
    { name: 'Old Style', type: 'main', effectBefore: '<p>Kept.</p>', effects: [{ type: 'base', description: '<p>Not used.</p>', before: true }] },
  ];
  const got = cs.parseAbilities({ fields: { abilities_json: JSON.stringify(abilities), heroic_resource_name: 'Insight' } });
  assert.equal(cs.cleanFoundryText(got[0].effectBefore), 'They move up to their speed, then make a melee free strike.');
  assert.equal(cs.cleanFoundryText(got[1].effectBefore), 'You strike twice, as Foundry words it.', "Foundry's text beats the package's");
  assert.equal(got[1].effectAfter, null, 'and the package adds nothing beside it');
  assert.equal(cs.cleanFoundryText(got[2].effectAfter), 'Your weapon drips with poison. Spend 1+ Insight: The poison lasts longer.', 'sorted, spend heading as Foundry shows it');
  assert.equal(got[3].effectBefore, null);
  assert.equal(got[4].effectBefore, '<p>Kept.</p>', 'text in the older fields stays');

  const charged = cs.abilityRulesHtml(got[0]);
  assert.match(charged, /ds-big__block-k">Effect<\/span><span>They move up to their speed/, 'rules text before the roll reads as an Effect, not flavour');
  assert.ok(!/No effect text synced/.test(charged));
  assert.match(cs.abilityRulesHtml(got[3]), /No effect text synced yet\./, 'an empty ability is not a bare name');
  const sheet = cs.pAbilities({ fields: { abilities_json: JSON.stringify(abilities), heroic_resource_name: 'Insight', heroic_resource_current: 0 } });
  assert.match(sheet, /You strike twice, as Foundry words it\./, 'the rules, not the flavour line, on the short line');
  const storyOnly = cs.abilityRulesHtml({ name: 'Quiet', story: 'A hush falls.' });
  assert.match(storyOnly, /ds-big__flavor">A hush falls\.<\/div><div class="ds-big__block ds-muted">No effect text synced yet\./, 'flavour, then the note');
  assert.ok(!/ds-big__flavor/.test(charged), 'flavour stays out when there are rules');
  assert.equal((sheet.match(/No effect text synced yet\./g) || []).length, 1, 'only the empty ability carries the note');
});

// ── The computer dashboard ─────────────────────────────────────────────────

test('dashboard: its pieces are dashboard-only, and the face parts it replaces are face-only', () => {
  const html = cs.paperSheetHtml(PAPER);
  for (const cls of ['sh-dport', 'sh-dprog', 'sh-dboxes', 'sh-drail', 'sh-dunder', 'sh-dtabs', 'sh-dpin']) {
    assert.ok(new RegExp('class="[^"]*\\b' + cls + '\\b[^"]*\\bsh-dq\\b').test(html), cls + ' is marked sh-dq');
  }
  assert.ok(/class="sh-turn paper-pull sh-fq"/.test(html) && /class="sh-ledger sh-o3 sh-fq"/.test(html), 'This turn and the ledger give way');
  assert.ok(/class="sh-o1 sh-fq"/.test(html) && /sh-o4 sh-fq/.test(html) && /sh-o5 sh-fq/.test(html), 'characteristics, damage and progression give way');
  assert.ok(/<div class="sh-body" id="cs-dp-\d+-abilities">[^]*class="sh-band sh-abs/.test(html), 'the ability list is the Abilities pane, so phones keep it where it was');
  const css = cs.dashCss().join('\n');
  assert.ok(/\[data-sheet\] \.sh-dq \{ display:none; \}/.test(css), 'hidden unless the quiet look is wide');
  assert.ok(/@container shdash \(min-width:820px\)/.test(css) && !/\[data-sheet-style="(ledger|night|brass)"\]/.test(css), 'only the quiet look, only a wide sheet');
});

test('dashboard: potency is the synced value, else the glossary rule from the highest characteristic', () => {
  assert.deepEqual(cs.potencyOf({ fields: { might: 2, agility: 5, reason: 0 } }), [3, 4, 5]);
  assert.deepEqual(cs.potencyOf({ fields: { might: 2, potency_weak: 1, potency_average: 2, potency_strong: 4 } }), [1, 2, 4]);
  assert.equal(cs.potencyOf({ fields: {} }), null, 'nothing synced: no box rather than a guess');
  assert.equal(cs.topChar({ fields: { might: -1, presence: -2 } }), -1);
  const under = cs.dashUnder({ name: 'B', fields: { agility: 5, surges: 2, heroic_resource_name: 'Insight', heroic_resource_current: 3 } });
  assert.ok(/\+5 damage each/.test(under) && />Insight</.test(under) && /<b>3<\/b><b>4<\/b><b>5<\/b>/.test(under));
  assert.ok(!/sh-dpot/.test(cs.dashUnder({ name: 'B', fields: {} })), 'no potency box without a characteristic');
});

test('dashboard: Story is for every reader, its backstory and lore only for the Director and the player; Skills only while narrow', () => {
  const tabs = (d) => cs.dashTabList(Object.assign({}, PAPER, d)).map((t) => t.id + (t.narrow ? '*' : ''));
  assert.deepEqual(tabs({}), ['abilities', 'skills*', 'features', 'equipment', 'story']);
  assert.deepEqual(tabs({ isGm: false, isOwner: false }), ['abilities', 'skills*', 'features', 'equipment', 'story']);
  const counts = cs.dashTabList(PAPER).reduce((m, t) => (m[t.id] = t.n, m), {});
  assert.equal(counts.abilities, 2);
  assert.equal(counts.features, 1);
  const html = cs.paperSheetHtml(Object.assign({}, PAPER, { isGm: false, isOwner: false }));
  const story = cs.dashPaneHtml('story', Object.assign({}, PAPER, { isGm: false, isOwner: false }));
  assert.ok(/Where they come from/.test(story), 'where the hero comes from is for everyone');
  assert.ok(!/A veteran\./.test(html) && !/secret/.test(html) && !/data-cs-anchor="story-bg"/.test(html), 'the backstory and the GM lore are nowhere');
});

test('dashboard: a choice not made is a dashed tag that opens the same picker', () => {
  globalThis.window.Chronicle.pickChoice = () => Promise.resolve(null);
  const tags = cs.dashTodoTags(PAPER, true);
  assert.deepEqual([...tags.matchAll(/data-cs-pick="([a-z]+)"/g)].map((m) => m[1]), ['culture', 'career', 'kit']);
  assert.ok(/class="sh-idset-todo sh-dq"/.test(tags) && /Still to choose/.test(tags));
  const ro = cs.dashTodoTags(PAPER, false);
  assert.ok(!/<button/.test(ro) && /Culture/.test(ro), 'a reader sees the words, not buttons');
  const full = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { culture: 'Nomadic', career: 'Disciple', kit: 'Mountain', abilities_json: '' }) });
  assert.equal(cs.dashTodoTags(full, true), '');
});

test('dashboard: the left column and panes escape what the hero carries', () => {
  const bad = '<img src=x onerror=1>';
  const d = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, {
    skills_json: JSON.stringify([bad]), languages_json: JSON.stringify([bad]), kit: bad,
    kit_details_json: JSON.stringify([{ name: bad, speed: bad, meleeDamageT1: bad }]),
    conditions_json: JSON.stringify([bad]), immunities: JSON.stringify([{ type: bad, value: 1 }]), heroic_resource_name: bad
  }) });
  const html = cs.dashRailInner(d) + cs.dashUnder(d) + cs.dashBoxes(d) + cs.dashPaneHtml('equipment', d) + cs.dashPaneHtml('skills', d) + cs.paperSheetHtml(d);
  assert.ok(!/<img src=x/.test(html));
});

test('dashboard: the Skills tab keeps the way into the Skills panel, as the left column does', () => {
  // Between 820 and 1100 wide the tab replaces both the ledger row and the
  // left column, so without this word an owner could not choose skills.
  assert.ok(/data-sheet-open="skills"/.test(cs.dashPaneHtml('skills', PAPER)));
  assert.ok(/data-sheet-open="skills"/.test(cs.dashRailInner(PAPER)));
});

test('dashboard: setDashTab opens a tab the sheet has and ignores one it does not', () => {
  const tabs = ['abilities', 'features', 'story'].map((id) => ({ id, attrs: {}, getAttribute(k) { return k === 'data-cs-dtab' ? id : null; }, setAttribute(k, v) { this.attrs[k] = v; } }));
  const main = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
    querySelector(sel) { const m = sel.match(/data-cs-dtab="([a-z]+)"/); return tabs.find((t) => t.id === m[1]) || null; },
    querySelectorAll() { return tabs; } };
  const el = { querySelector: () => main };
  assert.equal(cs.setDashTab(el, 'features'), main);
  assert.equal(main.attrs['data-dtab'], 'features');
  assert.deepEqual(tabs.map((t) => t.attrs['aria-selected']), ['false', 'true', 'false']);
  assert.deepEqual(tabs.map((t) => t.attrs.tabindex), ['-1', '0', '-1']);
  assert.equal(cs.setDashTab(el, 'equipment'), null);
  assert.equal(main.attrs['data-dtab'], 'features', 'a missing tab leaves the open one open');
});

test('dashboard: the open tab survives the page refreshing itself after a save', () => {
  // Chronicle reloads the page's markup after a save, which destroys this
  // sheet and mounts a new one on a fresh, empty element.
  const main = { getAttribute: (k) => (k === 'data-dtab' ? 'story' : null) };
  const old = { _csKey: 'c1/e1', innerHTML: '<div>sheet</div>', classList: { remove() {} }, removeEventListener() {},
    querySelector: (sel) => (sel === '[data-cs-dmain]' ? main : null) };
  globalThis.window.Chronicle.registry['character-sheet'].destroy(old);
  assert.equal(old.innerHTML, '', 'destroy still empties the element');
  const fresh = { _csKey: 'c1/e1', querySelector: () => null };
  assert.equal(cs.dashViewToKeep(fresh).tab, 'story', 'the new sheet opens on the tab the reader had');
  assert.equal(cs.dashViewToKeep(fresh), null, 'kept once: a later visit starts on Abilities');
  const other = { _csKey: 'c1/e2', querySelector: () => null };
  cs.keepDashView(old);
  assert.equal(cs.dashViewToKeep(other), null, 'another hero\'s page does not take it');
  const inPlace = { _csKey: 'c1/e1', querySelector: (sel) => (sel === '[data-cs-dmain]' ? { getAttribute: () => 'features' } : null) };
  assert.equal(cs.dashViewToKeep(inPlace).tab, 'features', 'a redraw in place keeps what is on screen');
});

test('dashboard: a sheet swapped out before it drew passes the kept view on and never draws', async () => {
  const main = { getAttribute: (k) => (k === 'data-dtab' ? 'story' : null) };
  const drawn = { _csKey: 'c3/e3', innerHTML: 'x', classList: { remove() {} }, removeEventListener() {},
    querySelector: (sel) => (sel === '[data-cs-dmain]' ? main : null) };
  const reg = globalThis.window.Chronicle.registry['character-sheet'];
  reg.destroy(drawn);
  // The next sheet mounts and is swapped out again while its data loads.
  const seed = JSON.stringify({ name: 'Bren', fields_data: { might: 2 } });
  const loading = { dataset: { fieldsData: seed, campaignId: 'c3', entityId: 'e3' }, style: {}, innerHTML: '',
    classList: { add() {}, remove() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const hadDoc = 'document' in globalThis;
  if (!hadDoc) globalThis.document = { getElementById: () => ({}) };
  try {
    reg.init.call({}, loading, {});
    reg.destroy(loading);
    await new Promise((ok) => setTimeout(ok, 50));
  } finally { if (!hadDoc) delete globalThis.document; }
  assert.equal(loading.innerHTML, '', 'the swapped-out sheet stays empty');
  assert.equal(cs.dashViewToKeep({ _csKey: 'c3/e3', querySelector: () => null }).tab, 'story', 'the sheet after it still opens on Story');
});

test('dashboard: the fresh element holds the old sheet\'s height until it is drawn', () => {
  const main = { getAttribute: (k) => (k === 'data-dtab' ? 'abilities' : null) };
  const old = { _csKey: 'c7/e7', offsetHeight: 1800, innerHTML: 'x', classList: { remove() {} }, removeEventListener() {},
    querySelector: (sel) => (sel === '[data-cs-dmain]' ? main : null) };
  globalThis.window.Chronicle.registry['character-sheet'].destroy(old);
  const fresh = { _csKey: 'c7/e7', style: {}, querySelector: () => null };
  cs.holdKeptHeight(fresh);
  assert.equal(fresh.style.minHeight, '1800px');
  const stranger = { _csKey: 'c7/e8', style: {} };
  cs.holdKeptHeight(stranger);
  assert.ok(!stranger.style.minHeight, 'another page holds nothing');
  cs.dashViewToKeep(fresh);
});

test('dashboard: the ability filter, the switch and the open rows survive the page refreshing itself', () => {
  const mk = (attrs, extra) => Object.assign({ attrs: Object.assign({}, attrs), hidden: false,
    getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; } }, extra);
  // The old sheet: Maneuver filter, switch off, "Hit" unfolded.
  const name = (t) => ({ textContent: t });
  const oldAbs = mk({ 'data-dfilter': 'maneuver' }, { querySelectorAll: (sel) => (/aria-expanded="true"/.test(sel) ? [name('Hit')] : []) });
  const oldMain = mk({ 'data-dtab': 'abilities' });
  const old = { _csKey: 'c9/e9', innerHTML: 'x', classList: { remove() {} }, removeEventListener() {},
    querySelector: (sel) => (sel === '[data-cs-dmain]' ? oldMain : sel === '[data-cs-dabs]' ? oldAbs : null) };
  globalThis.window.Chronicle.registry['character-sheet'].destroy(old);
  const v = cs.dashViewToKeep({ _csKey: 'c9/e9', querySelector: () => null });
  assert.deepEqual({ tab: v.tab, filter: v.filter, afford: v.afford, open: v.open }, { tab: 'abilities', filter: 'maneuver', afford: false, open: ['Hit'] });
  // The new sheet, drawn fresh: the same view goes back on it.
  const data = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { abilities_json: JSON.stringify([{ name: 'Hit', type: 'main' }, { name: 'Dash', type: 'maneuver' }]) }) });
  const row = (n, i) => {
    const card = mk({}, { hidden: true, firstChild: null, innerHTML: '' });
    const item = mk({}, { classList: { on: false, toggle(c, on) { this.on = on; } }, querySelector: () => card });
    const btn = mk({ 'data-cs-dar': String(i), 'aria-expanded': 'false' }, { parentNode: item, querySelector: () => name(n) });
    return { btn, card, item };
  };
  const rows = [row('Hit', 0), row('Dash', 1)];
  const btns = ['all', 'main', 'maneuver'].map((id) => mk({ 'data-cs-dfilt': id }));
  const groups = ['main', 'maneuver'].map((id) => mk({ 'data-dgroup': id }));
  const sw = mk({ 'aria-checked': 'true' });
  const abs = mk({ 'data-dfilter': 'all', 'data-dafford': '' }, {
    querySelector: (sel) => { const m = sel.match(/data-cs-dfilt="([a-z]+)"/); return m ? (btns.find((b) => b.attrs['data-cs-dfilt'] === m[1]) || null) : sw; },
    querySelectorAll: (sel) => (sel === '.sh-dar' ? rows.map((r) => r.btn) : /dfilt/.test(sel) ? btns : groups) });
  const el = { querySelector: (sel) => (sel === '[data-cs-dabs]' ? abs : null) };
  cs.applyDashView(el, v, data);
  assert.equal(abs.attrs['data-dfilter'], 'maneuver');
  assert.deepEqual(groups.map((g) => g.hidden), [true, false]);
  assert.ok(!('data-dafford' in abs.attrs) && sw.attrs['aria-checked'] === 'false', 'the switch stays off');
  assert.equal(rows[0].btn.attrs['aria-expanded'], 'true');
  assert.ok(!rows[0].card.hidden && /sh-dar|Hit|For Bren/.test(rows[0].card.innerHTML), 'Hit unfolds to its full card');
  assert.equal(rows[1].btn.attrs['aria-expanded'], 'false', 'Dash stays folded');
});

// ── The dashboard's ability lists ─────────────────────────────────────────

test('dashboard abilities: one group per action, own columns, the face list kept for phones', () => {
  const data = faceData(FACE.concat([{ name: 'Charge', type: 'main' }, { name: 'Free Strike', type: 'main' }]));
  const html = cs.paperSheetHtml(data);
  assert.ok(/<section class="sh-band sh-abs sh-o2 sh-fq"/.test(html), 'the face list is hidden only on the dashboard');
  assert.ok(/<section class="sh-dabs sh-dq" data-cs-dabs/.test(html), 'the dashboard list shows only on the dashboard');
  const d = cs.dashAbilities(data, 1);
  const groups = [...d.matchAll(/data-dgroup="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(groups, ['main', 'maneuver', 'triggered', 'free', 'every']);
  assert.ok(/<span>Cost<\/span><span>Distance<\/span><span>Target<\/span>/.test(d));
  assert.ok(/Damage at/.test(d.split('data-dgroup="maneuver"')[0]), 'main actions carry the damage heading');
  assert.ok(/<span class="sh-danote">Judge one creature\.<\/span>/.test(d), 'a maneuver says what it does under its name');
  assert.ok(/<span class="sh-danote"><b>Trigger<\/b> A judged creature hurts an ally<\/span>/.test(d), 'a triggered action names its trigger');
  assert.ok(/<span class="sh-dadm-n">4<i aria-hidden="true">·<\/i>7<i aria-hidden="true">·<\/i>9<\/span> <small>holy<\/small>/.test(d),
    'Halt: the hero\'s own tier results, the damage type under them so a long one cannot run into Target');
  // The Free Strike main action joins the moves every hero has, here only.
  const every = d.split('data-dgroup="every"')[1];
  assert.ok(/>Charge</.test(every) && />Free Strike</.test(every));
  assert.ok(/>Free Strike</.test(cs.pAbilities(data).split('sx-std')[0]), 'the face keeps Free Strike where it was');
});

test('dashboard abilities: what the resource cannot pay for folds into one line naming each', () => {
  const d = cs.dashAbilities(faceData(FACE), 1);
  assert.ok(/<div class="sh-dai is-short">.*?Arrest/.test(d), 'Arrest (5) costs more than 4 Wrath');
  assert.ok(!/<div class="sh-dai is-short">[^]*?Driving/.test(d.split('Arrest')[0]), 'Driving (3) is paid for');
  assert.ok(/1 more cost over 4 Wrath<\/span>.*Arrest <b class="num">5<\/b>/.test(d));
  assert.ok(/role="switch" aria-checked="true" data-cs-dafford>.*Only what 4 Wrath pays for<small class="num">5 of 6<\/small>/.test(d));
  const none = cs.dashAbilities(faceData(FACE, { heroic_resource_current: 0 }), 1);
  assert.ok(/aria-checked="false" data-cs-dafford>/.test(none) && !/data-dafford/.test(none), 'with nothing to spend yet, every ability is listed');
  assert.ok(/<span class="sh-sr">, you have 4<\/span>/.test(d), 'a screen reader hears why a row is grey');
  const rich = cs.dashAbilities(faceData(FACE, { heroic_resource_current: 9 }), 1);
  assert.ok(/data-cs-dafford hidden>/.test(rich) && !/sh-dcut/.test(rich), 'no switch when everything is paid for');
});

test('dashboard abilities: a resource below zero still lists everything that costs nothing', () => {
  const d = cs.dashAbilities(faceData([
    { name: 'Spike', category: 'signature', type: 'action' }, { name: 'Grip', category: 'heroic', type: 'action', cost: 5 },
    { name: 'Step', type: 'maneuver' }
  ], { heroic_resource_name: 'Clarity', heroic_resource_current: -2 }), 1);
  assert.equal((d.match(/sh-dai is-short/g) || []).length, 1, 'only Grip, which has a cost, is out of reach');
  assert.ok(/1 more cost over −2 Clarity, even down to −\d+<\/span>.*Grip <b class="num">5<\/b>/.test(d));
  assert.ok(/Only what −2 Clarity pays for, down to −1<small class="num">2 of 3<\/small>/.test(d));
});

// A Talent can spend clarity they don't have, down to minus (1 + Reason),
// so an ability costing up to clarity + 1 + Reason is still in reach.
test('a Talent\'s clarity reaches below zero: down to minus (1 + Reason)', () => {
  const abs = [
    { name: 'Spike', category: 'signature', type: 'action' },
    { name: 'Grip', category: 'heroic', type: 'action', cost: 5 },
    { name: 'Crush', category: 'heroic', type: 'action', cost: 6 },
    { name: 'Calm', category: 'heroic', type: 'action', cost: 3, effects: [{ type: 'strained', description: 'You can\'t use this ability if doing so would cause you to have negative clarity.' }] }
  ];
  const talent = faceData(abs, { heroic_resource_name: 'Clarity', heroic_resource_current: 2, reason: 2 });
  const grip = abs[1], crush = abs[2], calm = abs[3];
  assert.equal(cs.cantPay(grip, talent), false, '5 is within 2 + 1 + 2');
  assert.equal(cs.cantPay(crush, talent), true, '6 is past the floor of -3');
  assert.equal(cs.cantPay(calm, talent), true, 'an ability that forbids negative clarity keeps the plain limit');
  const d = cs.dashAbilities(talent, 1);
  assert.ok(/Only what 2 Clarity pays for, down to −3<small class="num">2 of 4<\/small>/.test(d), 'the switch says how far below zero');
  assert.ok(/2 more cost over 2 Clarity, even down to −3<\/span>/.test(d));
  // A Reason that leaves no room below zero says nothing about it.
  assert.ok(/Only what 2 Clarity pays for</.test(cs.dashAbilities(faceData(abs, { heroic_resource_name: 'Clarity', heroic_resource_current: 2, reason: -1 }), 1)));
  // Foundry's text is HTML: line breaks, entities and tags inside the sentence still forbid it.
  for (const text of ['<p>You can&#39;t use this ability if doing so\nwould cause you to have negative clarity.</p>',
    'You can&rsquo;t use this ability if <em>doing so</em> would  cause you to have negative clarity.',
    'You cannot use this ability if doing so would have negative clarity.']) {
    assert.equal(cs.cantPay({ name: 'X', cost: 3, effects: [{ type: 'strained', description: text }] }, talent), true, text);
  }
  // The class names a Talent even when the resource name is missing.
  assert.equal(cs.cantPay(grip, faceData(abs, { class: 'Talent', heroic_resource_name: '', heroic_resource_current: 2, reason: 2 })), false);
  // Any other class pays only with what it has.
  assert.equal(cs.cantPay(grip, faceData(abs, { heroic_resource_current: 2, reason: 2 })), true);
  // An opened card counts by the same reach as the list.
  const card = (a, over) => cs.dashAbCard(a, faceData(abs, Object.assign({ heroic_resource_name: 'Clarity', heroic_resource_current: 2, reason: 2 }, over)));
  assert.match(card(grip), /<p class="sh-dpay">Costs 5 Clarity\. You have 2, so you’d go to −3\.<\/p>/);
  assert.match(card(crush), /<p class="sh-dpay is-short">Costs 6 Clarity\. You have 2 and can go down to −3, so 1 short\.<\/p>/);
  assert.match(card(calm), /<p class="sh-dpay is-short">Costs 3 Clarity\. You have 2, so 1 short\.<\/p>/, 'no negative clarity: the plain limit');
  assert.match(card(abs[3], { heroic_resource_current: 3 }), /<p class="sh-dpay">Costs 3 Clarity\. You have 3\.<\/p>/);
  // Below zero the count prints a true minus wherever it shows.
  const low = faceData(abs, { heroic_resource_name: 'Clarity', heroic_resource_current: -2, reason: 2 });
  assert.match(cs.dashAbilities(low, 1), /<span class="sh-sr">, you have −2<\/span>/);
  assert.ok(!/you have -2/.test(cs.dashAbilities(low, 1)));
  const awe = { name: 'Awe', category: 'heroic', type: 'action', cost: 3 };
  assert.match(card(awe, { heroic_resource_current: 0 }), /<p class="sh-dpay">Costs 3 Clarity\. You have 0, so you’d go to −3\.<\/p>/);
  assert.match(card(awe, { heroic_resource_current: -2 }),
    /<p class="sh-dpay is-short">Costs 3 Clarity\. You have −2 and can go down to −3, so 2 short\.<\/p>/);
});

test('dashboard abilities: a hero with no free strike synced gets the kit\'s line', () => {
  const d = cs.dashAbilities(faceData(FACE.filter((a) => a.category !== 'freeStrike'), {
    kit_details_json: JSON.stringify([{ meleeDamageT1: 1, meleeDamageT2: 2, meleeDamageT3: 3 }])
  }), 1);
  assert.ok(/data-cs-dar="-1"/.test(d) && /Melee free strike/.test(d) && /kit \+1 · \+2 · \+3/.test(d));
  assert.ok(/<h3>Free strike<\/h3>/.test(d) && /data-cs-dfilt="free" aria-pressed="false">Free strike<\/button>/.test(d),
    'the kit\'s line is not counted, so the groups add up to All');
});

test('dashboard full card: the rules, then the roll worked out for this hero and what it costs', () => {
  const data = faceData(FACE, { might: 2 });
  const arrest = cs.dashAbCard(FACE[1], data);
  assert.ok(/<h4>For Tyne<\/h4>/.test(arrest));
  assert.ok(/2d10 \+ 2<span>most often 12 to 16<\/span>/.test(arrest));
  assert.ok(/<dd>8 damage<\/dd>/.test(arrest) && /36 in 100/.test(arrest));
  assert.ok(/Costs 5 Wrath\. You have 4, so 1 short\./.test(arrest));
  const halt = cs.dashAbCard(FACE[0], data);
  assert.ok(/A signature ability\. It costs nothing\./.test(halt));
  const pushed = { name: 'Shove', type: 'action', powerRollChars: ['might'],
    tiers: [{ type: 'applied', applied: { tier1: { display: '{{potency}} slowed', potency: { characteristic: 'might', value: '@potency.weak' } } } }] };
  assert.ok(/<dd>M &lt; 0 /.test(cs.dashAbCard(pushed, data)), 'potency is filled in from the hero\'s numbers');
  assert.ok(!/For Tyne/.test(cs.dashAbCard({ name: 'Look', type: 'maneuver' }, data)), 'nothing to work out, no hero column');
});

test('dashboard abilities escape what the hero carries', () => {
  const bad = '<img src=x onerror=1>';
  const data = faceData([{ name: bad, type: 'maneuver', effectAfter: bad, trigger: bad, targetCustom: bad },
    { name: bad, type: 'triggered', trigger: bad, cost: 9 }, { name: 'Charge', type: 'main' }], { heroic_resource_name: bad });
  const html = cs.dashAbilities(data, 1) + cs.dashAbCard(JSON.parse(data.fields.abilities_json)[0], Object.assign({}, data, { name: bad }));
  assert.ok(!/<img src=x/.test(html));
});

test('dashboard abilities: the filter shows one group, the switch brings back what cannot be paid for', () => {
  const mk = (attrs) => ({ attrs: Object.assign({}, attrs), hidden: false,
    getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; } });
  const btns = ['all', 'main', 'every'].map((id) => mk({ 'data-cs-dfilt': id }));
  const groups = ['main', 'maneuver', 'every'].map((id) => mk({ 'data-dgroup': id }));
  const sw = mk({ 'aria-checked': 'true' });
  const box = mk({ 'data-dfilter': 'all', 'data-dafford': '' });
  box.querySelector = (sel) => { const m = sel.match(/data-cs-dfilt="([a-z]+)"/); return m ? (btns.find((b) => b.attrs['data-cs-dfilt'] === m[1]) || null) : sw; };
  box.querySelectorAll = (sel) => (/dfilt/.test(sel) ? btns : groups);
  const el = { querySelector: () => box };
  cs.setDashFilter(el, 'main');
  assert.deepEqual(groups.map((g) => g.hidden), [false, true, true]);
  assert.deepEqual(btns.map((b) => b.attrs['aria-pressed']), ['false', 'true', 'false']);
  assert.equal(cs.setDashFilter(el, 'maneuver'), null, 'a filter the list does not have changes nothing');
  assert.equal(box.attrs['data-dfilter'], 'main');
  cs.setDashAfford(el, false);
  assert.ok(!('data-dafford' in box.attrs) && sw.attrs['aria-checked'] === 'false');
});

const ORIGIN_REFS = {
  'ancestries.json': [{ slug: 'human', name: 'Human', description: 'People of every <land>.',
    properties: { size: '1M', speed: 5, signature_traits: [{ name: 'Determination', description: 'Keep going.' }], purchased_traits: [{ name: 'Staying Power', cost: 2, description: 'More recoveries.' }] } }],
  'careers.json': [{ slug: 'soldier', name: 'Soldier', description: 'You fought.', properties: { skills: 'Two martial skills', project_points: 120, questions: ['Who did you serve?'] } }],
  'classes.json': [{ slug: 'tactician', name: 'Tactician', description: 'You lead.\nSecond paragraph.', properties: { heroic_resource: 'Focus', subclass_type: 'tactical doctrine' } }],
  'cultures.json': [{ slug: 'typical-human', name: 'Human (typical ancestry culture)', description: 'Raised among humans.',
    properties: { language: 'Vaslorian', environment: 'Urban', organization: 'Communal', upbringing: 'Labor', skill_options: 'One skill from each aspect.', skill_options_quick_build: 'Nature, Jump, Lift' } }],
  'kits.json': [{ slug: 'armor', name: 'Armor', description: 'Heavy plates.', properties: { equipment: 'You wear heavy armor.', armor: 'Heavy', weapon: 'Medium', signature_ability: { name: 'Brace' } } }],
  'complications.json': [
    { slug: 'amnesia', name: 'Amnesia', description: 'You remember nothing.', properties: { benefit: 'You gain an <edge>.', drawback: 'Your past hunts you.' } },
    { slug: 'advanced-studies', name: 'Advanced Studies', description: 'A strange notebook.', properties: { benefit_and_drawback: 'Study it as a respite activity.' } },
    { slug: 'cursed-ring', name: 'Cursed Ring', description: 'A ring that will not come off.', properties: {}, origin: 'own' }
  ]
};
const withRefs = (fn) => { cs.setEditRefs(ORIGIN_REFS); try { return fn(); } finally { cs.setEditRefs({}); } };

test('origins: each row has the pack\'s words, a word that opens the long entry, and says what is not chosen', () => withRefs(() => {
  const html = cs.originRows(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { career: 'Soldier', subclass: 'Vanguard' }) }));
  assert.ok(/People of every &lt;land&gt;\./.test(html), 'description from the pack, escaped');
  assert.ok(/data-sheet-open="origin-ancestry"[^>]*>Its traits/.test(html) && /data-sheet-open="origin-career"[^>]*>What it gave/.test(html));
  assert.ok(/You lead\./.test(html) && !/Second paragraph/.test(html), 'the class row keeps its first paragraph');
  assert.ok(/<b class="sh-orig-none">Still to choose<\/b><p class="sh-sub sh-empty">Not chosen yet\./.test(html), 'culture not chosen');
  assert.ok(!/origin-culture/.test(html), 'nothing to open for a choice not made');
  assert.ok(!/data-sheet-open/.test(cs.originRows(PAPER, true)), 'inside a panel the rows open nothing');
  assert.ok(/Where they come from[^]*People of every/.test(cs.pNotesPanel(PAPER)) && !/data-sheet-open="origin-/.test(cs.pNotesPanel(PAPER)), 'the Story panel');
  assert.ok(/>Tactical doctrine<\/span>[^]*?<b>Vanguard<\/b>[^]*?No description yet\./.test(html), 'the subclass row, named by the class');
}));

test('origins: another player reads each origin by name only; the hero\'s player, a Scribe and the Director get the words', () => withRefs(() => {
  const fields = Object.assign({}, PAPER.fields, { career: 'Soldier', subclass: 'Vanguard', complication: 'Amnesia' });
  const other = Object.assign({}, PAPER, { fields, isGm: false, isOwner: false, canEditIdentity: false });
  const html = cs.originRows(other);
  assert.ok(/<b>Human<\/b>/.test(html) && /<b>Soldier<\/b>/.test(html) && /<b>Vanguard<\/b>/.test(html) && /<b>Amnesia<\/b>/.test(html), 'the names stay');
  assert.ok(!/People of every/.test(html) && !/You lead\./.test(html) && !/Benefit/.test(html) && !/No description yet/.test(html), 'no words');
  assert.ok(!/data-sheet-open/.test(html), 'nothing opens the long entry');
  assert.ok(/<b class="sh-orig-none">Still to choose<\/b><p class="sh-sub sh-empty">Not chosen yet\./.test(html), 'an open choice still says so');
  assert.ok(!/People of every/.test(cs.dashPaneHtml('story', other)), 'the Story tab too');
  for (const who of [{ isOwner: true }, { canEditIdentity: true }, { isGm: true }]) {
    const seen = cs.originRows(Object.assign({}, other, who));
    assert.ok(/People of every/.test(seen) && /data-sheet-open="origin-ancestry"/.test(seen), JSON.stringify(who));
  }
}));

test('origins: a name the pack does not have reads "No description yet." and opens nothing', () => withRefs(() => {
  const html = cs.originRows(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { ancestry: 'Homebrew Elf' }) }));
  assert.ok(/<b>Homebrew Elf<\/b><p class="sh-sub sh-empty">No description yet\./.test(html));
  assert.ok(!/origin-ancestry/.test(html));
  assert.ok(!panelIds(cs.paperPanels(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { ancestry: 'Homebrew Elf' }) })).map((p) => '<template data-sheet-panel="' + p.id + '"').join('')).includes('origin-ancestry'));
}));

test('origins: a complication has a row with its benefit and drawback only once there is one', () => withRefs(() => {
  const withComp = (name) => Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { complication: name }) });
  assert.ok(!/Complication/.test(cs.originRows(PAPER)), 'optional: no row without one');
  assert.ok(!/Complication/.test(cs.originRows(withComp('New Complication'))), 'the empty Foundry item is no choice');
  const html = cs.originRows(withComp('Amnesia'));
  assert.ok(/<b>Amnesia<\/b><p class="sh-orig-p"><b>Benefit\.<\/b> You gain an &lt;edge&gt;\.<\/p><p class="sh-orig-p"><b>Drawback\.<\/b> Your past hunts you\./.test(html), html);
  assert.ok(/data-sheet-open="origin-complication"[^>]*>Its story/.test(html));
  assert.ok(/<b>Benefit and drawback\.<\/b> Study it/.test(cs.originRows(withComp('Advanced Studies'))), 'one passage when the pack has one');
  assert.ok(/<b>Cursed Ring<\/b><p class="sh-orig-p">A ring that will not come off\./.test(cs.originRows(withComp('Cursed Ring'))), 'a campaign\'s own reads its description');
  assert.ok(/<b>Lost Twin<\/b><p class="sh-sub sh-empty">No description yet\./.test(cs.originRows(withComp('Lost Twin'))));
  const data = withComp('Amnesia');
  assert.ok(cs.paperPanels(data).map((p) => p.id).includes('origin-complication'));
  const panel = cs.originPanelHtml(data, 'complication');
  assert.ok(/You remember nothing\./.test(panel) && /<dt>Benefit<\/dt><dd>You gain/.test(panel) && /<dt>Drawback<\/dt><dd>Your past/.test(panel), panel);
}));

test('origins: the long entries are panels, with what each origin gives', () => withRefs(() => {
  const data = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { career: 'Soldier' }) });
  const ids = cs.paperPanels(data).map((p) => p.id);
  assert.ok(ids.includes('origin-ancestry') && ids.includes('origin-career') && ids.includes('origin-class') && !ids.includes('origin-culture'), ids.join());
  const anc = cs.originPanelHtml(data, 'ancestry');
  assert.ok(/<dt>Size<\/dt><dd>1M/.test(anc) && /Determination/.test(anc) && /Staying Power <small>2 points<\/small>/.test(anc));
  const car = cs.originPanelHtml(data, 'career');
  assert.ok(/<dt>Project points<\/dt><dd>120/.test(car) && /Who did you serve\?/.test(car));
  const cul = cs.originPanelHtml(Object.assign({}, data, { fields: Object.assign({}, data.fields, { culture: 'Human (typical ancestry culture)' }) }), 'culture');
  assert.ok(/<dt>Language<\/dt><dd>Vaslorian/.test(cul) && /<dt>Upbringing<\/dt><dd>Labor/.test(cul) && /<dt>Skills<\/dt><dd>One skill from each aspect\./.test(cul), cul);
  const cls = cs.originPanelHtml(data, 'class');
  assert.ok(/Second paragraph/.test(cls) && /Focus/.test(cls), 'the class panel has all of it');
}));

test('subclass: each pick shows the pack\'s words, opens its rules, and a two-domain conduit lists both', () => {
  cs.setEditRefs(Object.assign({}, ORIGIN_REFS, { 'classes.json': [{ slug: 'conduit', name: 'Conduit', description: 'Divine.', properties: {
    subclass_type: 'Domains (pick two)', subclasses: [
      { name: 'Life', summary: 'Healing & recovery.', description: 'Revitalizing Ritual: a bonus to recovery value.' },
      { name: 'War', summary: 'Battle.', description: 'Sanctified Weapon.' }] } }] }));
  try {
    const data = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { class: 'Conduit', subclass: 'Life, War' }) });
    const rows = cs.originRows(data);
    assert.ok(/>Domains<\/span>/.test(rows) && !/pick two/.test(rows), 'the label drops the bracket');
    assert.ok(/<b>Life:<\/b> Healing &amp; recovery\./.test(rows) && /<b>War:<\/b> Battle\./.test(rows), 'both picks, escaped');
    assert.ok(/data-sheet-open="origin-subclass"[^>]*>Its rules/.test(rows));
    const panel = cs.paperPanels(data).filter((p) => p.id === 'origin-subclass')[0];
    assert.ok(panel && panel.kind === 'Domains' && /Revitalizing Ritual/.test(panel.html) && /Sanctified Weapon/.test(panel.html), 'the rules panel');
    assert.ok(/Revitalizing Ritual/.test(cs.originPanelHtml(data, 'class')) && !/No description yet/.test(cs.originPanelHtml(data, 'class')), 'the class panel too');
    const odd = Object.assign({}, data, { fields: Object.assign({}, data.fields, { subclass: 'Homebrew' }) });
    assert.ok(!cs.paperPanels(odd).some((p) => p.id === 'origin-subclass') && /No description yet/.test(cs.originRows(odd)), 'an unknown name opens nothing');
  } finally { cs.setEditRefs({}); }
});

test('kit: a tactician\'s second kit shows, from the joined field or from the kit details Foundry synced', () => {
  cs.setEditRefs(Object.assign({}, ORIGIN_REFS, { 'kits.json': ORIGIN_REFS['kits.json'].concat([{ slug: 'spellsword', name: 'Spellsword', description: 'Blade & spell.', properties: { signature_ability: { name: 'Leaping Lightning' } } }]) }));
  try {
    const synced = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { kit: 'Armor', kit_details_json: JSON.stringify([{ name: 'Armor', stamina: 12 }, { name: 'Spellsword', stamina: 6 }]) }) });
    assert.deepEqual(cs.kitNames(synced), ['Armor', 'Spellsword']);
    const words = cs.kitWords(synced, 'x');
    assert.ok(/<b>Armor<\/b>[^]*Heavy plates\.[^]*<b>Spellsword<\/b>[^]*Blade &amp; spell\.[^]*Signature ability: <b>Leaping Lightning<\/b>/.test(words), words);
    const joined = Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { kit: 'Armor, Spellsword', kit_details_json: '' }) });
    assert.deepEqual(cs.kitNames(joined), ['Armor', 'Spellsword']);
    assert.deepEqual(cs.kitNames(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { kit: 'Armor' }) })), ['Armor'], 'one kit stays one');
  } finally { cs.setEditRefs({}); }
});

test('kit: a tactician\'s two kits give the higher of each kind of bonus, and the sheet says the other may be taken', () => {
  const two = [
    { name: 'Shining Armor', stamina: 12, speed: 0, stability: 1, meleeDamageT1: 1, meleeDamageT2: 1, meleeDamageT3: 1 },
    { name: 'Spellsword', stamina: 6, speed: 1, meleeDamageT1: 0, meleeDamageT2: 2, meleeDamageT3: 2, rangedDamageT1: 2, rangedDamageT2: 2, rangedDamageT3: 2, rangedDistance: 10 },
  ];
  const fields = (extra) => Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { kit: 'Shining Armor, Spellsword', kit_details_json: JSON.stringify(two) }, extra) });
  const k = cs.kitObject(fields({}));
  assert.equal(k.name, 'Shining Armor, Spellsword');
  assert.deepEqual([k.stamina, k.speed, k.stability, k.rangedDistance], [12, 1, 1, 10], 'each kind is the higher');
  assert.deepEqual([k.meleeDamageT1, k.meleeDamageT2, k.meleeDamageT3], [0, 2, 2], 'a damage row comes whole from one kit, never mixed by tier');
  assert.deepEqual(k.from, { stamina: 'Shining Armor', speed: 'Spellsword', stability: 'Shining Armor', rangedDistance: 'Spellsword', meleeDamage: 'Spellsword', rangedDamage: 'Spellsword' });
  const panel = cs.pKitPanel(fields({}));
  assert.ok(/Stamina \+12/.test(panel) && /Speed \+1/.test(panel), panel);
  assert.ok(/the higher one is shown\. You may take the other kit.s bonus instead until your next respite\./.test(panel), 'the choice the rules leave is said');
  cs.setEditRefs(Object.assign({}, ORIGIN_REFS));
  try {
    const st = cs.statSources(fields({ speed: 6 }), 'speed');
    assert.deepEqual(st.rows, [['Ancestry', 'Human 5'], ['Kit', 'Spellsword +1']], 'the kit behind the bonus is named');
    assert.ok(/You may take the other kit/.test(st.note));
  } finally { cs.setEditRefs({}); }
  // Typed or imported details may carry numbers as text.
  const typed = cs.kitObject(fields({ kit: 'A, B', kit_details_json: JSON.stringify([{ name: 'A', speed: '1', stamina: '3' }, { name: 'B', speed: '2', stamina: 'lots' }]) }));
  assert.deepEqual([typed.speed, typed.stamina, typed.from.speed, typed.from.stamina], [2, 3, 'B', 'A']);
  // One kit is unchanged: its own values and no note.
  const one = cs.kitObject(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { kit_details_json: JSON.stringify([two[1]]) }) }));
  assert.equal(one.stamina, 6);
  assert.ok(!one.two && !one.from);
});

test('still to choose: a conduit\'s second domain and a tactician\'s second kit', () => {
  cs.setEditRefs(Object.assign({}, ORIGIN_REFS, { 'classes.json': [
    { slug: 'conduit', name: 'Conduit', properties: { subclass_type: 'Domains (pick two)', subclass_count: 2, kits: 0, subclasses: [{ name: 'Life' }, { name: 'War' }] } },
    { slug: 'tactician', name: 'Tactician', properties: { subclass_type: 'tactical doctrine', kits: 2, subclasses: [{ name: 'Vanguard' }] } }] }));
  try {
    const hero = (fields) => Object.assign({}, PAPER, { foundryLinked: false, fields: Object.assign({}, PAPER.fields, { kit_details_json: '' }, fields) });
    assert.deepEqual(cs.morePicks(hero({ class: 'Conduit', subclass: 'Life', kit: '' })), ['One more domain']);
    assert.deepEqual(cs.morePicks(hero({ class: 'Conduit', subclass: 'Life, War', kit: '' })), []);
    assert.deepEqual(cs.morePicks(hero({ class: 'Conduit', subclass: '', kit: '' })), ['Domains']);
    assert.deepEqual(cs.morePicks(Object.assign(hero({ class: 'Conduit', subclass: 'Life', kit: '' }), { foundryLinked: true })), ['One more domain'], 'a short subclass is named on a Foundry hero too');
    assert.deepEqual(cs.morePicks(hero({ class: 'Tactician', subclass: 'Vanguard', kit: 'Armor' })), ['One more kit']);
    assert.deepEqual(cs.morePicks(hero({ class: 'Tactician', subclass: 'Vanguard', kit: 'Armor, Spellsword' })), []);
    const linked = Object.assign(hero({ class: 'Conduit', subclass: 'Life', kit: '' }), { foundryLinked: true, campaignId: 'c1', canEditIdentity: true });
    assert.ok(!/One more domain/.test(cs.dashTodoTags(linked, true)) && !/One more domain/.test(cs.pIdentityTodo(linked, true)), 'the red mark beside the domain is the one place it is named');
    const reading = Object.assign({}, linked, { canEditIdentity: false });
    assert.ok(/One more domain/.test(cs.dashTodoTags(reading, false)), 'a reader without the mark still sees it listed');
    assert.equal(cs.shortOf(linked, 'subclass'), '1 of 2 domains');
    assert.equal(cs.shortOf(hero({ class: 'Conduit', subclass: 'Life, War', kit: '' }), 'subclass'), '');
    assert.equal(cs.shortOf(hero({ class: 'Tactician', subclass: 'Vanguard', kit: 'Armor' }), 'kit'), '1 of 2 kits');
    const own = cs.pIdentity(linked);
    assert.ok(/data-cs-unfin/.test(own) && /is-unfin/.test(own), 'the Unfinished tape for the player and Directors');
    assert.ok(/class="sh-miss"[^>]*>1 of 2 domains</.test(own), 'the red mark beside the domain');
    assert.ok(/<a class="sh-miss" href="\/campaigns\/c1\/characters" title="Pick it in the hero builder; Foundry then offers/.test(own), 'a Foundry hero\'s mark opens the builder and says Foundry will offer it');
    const local = cs.pIdentity(Object.assign({}, linked, { foundryLinked: false }));
    assert.ok(/<a class="sh-miss" href="\/campaigns\/c1\/characters"[^>]*>1 of 2 domains</.test(local), 'a Chronicle hero\'s mark opens the hero builder');
    const reader = cs.pIdentity(Object.assign({}, linked, { canEditIdentity: false }));
    assert.ok(!/data-cs-unfin/.test(reader) && !/sh-miss/.test(reader), 'other readers see neither');
    const done = cs.pIdentity(Object.assign(hero({ class: 'Conduit', subclass: 'Life, War', kit: '', ancestry: 'Human', culture: 'Urban', career: 'Sage', skills_json: '["a","b","c"]', abilities_json: '' }), { canEditIdentity: true }));
    assert.ok(!/data-cs-unfin/.test(done), 'a finished hero has no tape');
  } finally { cs.setEditRefs({}); }
});

test('kit: its words, gear and signature ability reach the phone\'s Kit panel and the dashboard', () => withRefs(() => {
  const words = cs.kitWords(PAPER, 'x');
  assert.ok(/Heavy plates\./.test(words) && /You wear heavy armor\./.test(words) && !/Heavy armor/.test(words) && /Signature ability: <b>Brace<\/b>/.test(words));
  assert.ok(/Heavy plates\./.test(cs.pKitPanel(PAPER)), 'the phone panel');
  assert.ok(/sh-dkitw[^]*Heavy plates\./.test(cs.dashPaneHtml('equipment', PAPER)), 'the Equipment tab');
  cs.setEditRefs({});
  assert.ok(/No description yet\./.test(cs.pKitPanel(PAPER)), 'no pack entry, said plainly');
}));

test('story for another player: where the hero comes from, and no backstory or GM lore', () => withRefs(() => {
  const data = Object.assign({}, PAPER, { isGm: false, isOwner: false });
  const story = cs.dashPaneHtml('story', data);
  assert.ok(/People of every/.test(story));
  assert.ok(!/A veteran\./.test(story) && !/secret/.test(story) && !/GM lore/.test(story));
}));

test('page hooks: the quiet look asks for the wide column; the name hook follows the dashboard', () => {
  const root = { attrs: {}, getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; } };
  cs.syncPageHooks(root, true);
  assert.ok('data-sheet-wide' in root.attrs && 'data-sheet-names-page' in root.attrs);
  cs.syncPageHooks(root, false);
  assert.ok('data-sheet-wide' in root.attrs && !('data-sheet-names-page' in root.attrs), 'narrow: the header names the page again');
  root.attrs['data-sheet-style'] = 'ledger';
  cs.syncPageHooks(root, false);
  assert.ok(!('data-sheet-wide' in root.attrs), 'a paper style keeps its 920px page');
  assert.ok(/\.sh-folio \{[^}]*width:var\(--sheet-width, 920px\)/.test(readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8')), 'the folio follows Chronicle\'s width');
});

test('a class that uses no kit: no "still to choose", the kit reads "Not used" with the pack\'s note', () => {
  const classes = [
    { slug: 'conduit', name: 'Conduit', properties: { kits: 0, kit_note: 'Conduits don\'t use a kit.' } },
    { slug: 'fury', name: 'Fury', properties: { kits: 1, kit_note: 'Stormwights use their own.', subclasses: [{ name: 'Berserker' }, { name: 'Stormwight', kits: 0, kit_note: 'Stormwight kits instead.' }] } }
  ];
  cs.setEditRefs({ 'classes.json': classes });
  try {
    const hero = (fields) => ({ name: 'Ash', isOwner: true, canEditIdentity: true, fields: Object.assign({ ancestry: 'Human', culture: 'X', career: 'Y', level: 1, skills_json: '["a","b","c"]' }, fields) });
    const conduit = hero({ class: 'Conduit' });
    assert.equal(cs.noKitNote(conduit), 'Conduits don\'t use a kit.');
    const id = cs.pIdentityInner(conduit);
    assert.ok(!/data-cs-pick="kit"/.test(id) && !/Still to choose/.test(id), 'the kit is not asked for');
    assert.ok(/<small>Not used<\/small>[^]*Conduits don(?:'|&#39;)t use a kit\./.test(cs.dashRailInner(conduit)), 'the Kit card');
    assert.ok(/Kit: not used/.test(cs.dashPaneHtml('equipment', conduit)), 'the Equipment tab');
    assert.ok(/Not used[^]*Conduits don(?:'|&#39;)t use a kit\./.test(cs.pKitPanel(conduit)), 'the phone Kit panel');
    assert.ok(/data-sheet-section="kit"[^]*?Not used/.test(cs.paperSheetHtml(conduit)), 'the phone ledger line');
    assert.equal(cs.noKitNote(hero({ class: 'Fury', subclass: 'Stormwight' })), 'Stormwight kits instead.', 'the subclass\'s own count wins');
    assert.equal(cs.noKitNote(hero({ class: 'Fury', subclass: 'Berserker' })), '', 'a berserker still chooses a kit');
    assert.ok(/data-cs-pick="kit"/.test(cs.pIdentityInner(hero({ class: 'Fury' }))));
    assert.equal(cs.noKitNote(hero({ class: 'Homebrew' })), '', 'an unknown class says nothing');
    assert.equal(cs.noKitNote(hero({ class: 'Conduit', kit: 'Shining Armor' })), '', 'a kit the hero has anyway still shows');
  } finally { cs.setEditRefs({}); }
});

test('dashboard header: Change picture sits under the portrait, the progression floats inside the identity', () => {
  const html = cs.paperSheetHtml(PAPER);
  const top = html.match(/<header class="sh-top[^"]*">([^]*?)<\/header>/)[1];
  assert.ok(/class="sh-port sh-dport sh-dq">[^]*?<\/div><button type="button" class="sh-dpicchg sh-dq" data-cs-change-image>Change picture<\/button>/.test(top), 'the dashboard\'s Change picture follows the portrait');
  assert.ok(/class="sh-idpick sh-fq" data-cs-change-image>Change picture/.test(top), 'the face keeps its own, hidden on the dashboard');
  assert.ok(/<h2 class="sh-dname sh-dq">Bren<\/h2><div class="sh-dprog sh-dq">/.test(top), 'the progression comes right after the name, inside the identity');
  assert.ok(!/data-cs-change-image/.test(cs.paperSheetHtml(Object.assign({}, PAPER, { canChangeImage: false })).match(/<header class="sh-top[^"]*">([^]*?)<\/header>/)[1]), 'no Change picture without the right');
  const css = cs.dashCss().join('\n');
  assert.ok(css.includes('.sh-dprog { float:right;'), 'the progression floats, so the tags run on under it');
});

test('Changes tab: a word on a hairline, no icon or box', () => {
  const tf = { canEdit: true, layers: [], presets: [], ancestries: [] };
  const html = cs.pChanges(Object.assign({}, PAPER, { tf }));
  assert.ok(/<button type="button" class="sh-tf-tab" data-tf="tab" aria-expanded="false" aria-controls="[^"]+">Changes<\/button>/.test(html), 'just the word, no icon');
});

test('stat boxes: every number opens its card; only the hero\'s player and the Director see the dice', () => {
  const d = Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { speed: 6, stability: 1, size: '1M', save_threshold: 6, movement_types: 'Fly' }) });
  const html = cs.dashBoxes(d);
  for (const k of ['might', 'agility', 'reason', 'intuition', 'presence', 'speed', 'stability', 'size', 'save', 'moves']) {
    assert.ok(new RegExp('<button type="button" class="sh-dbox sh-dstat[^"]*" data-cs-stat="' + k + '" aria-haspopup="dialog" aria-expanded="false">').test(html), k + ' is a button');
  }
  assert.equal((html.match(/class="sh-ddie"/g) || []).length, 5, 'the five characteristics carry the die');
  const viewer = cs.dashBoxes(Object.assign({}, d, { isGm: false, isOwner: false }));
  assert.ok(!/sh-ddie/.test(viewer) && /data-cs-stat="agility"/.test(viewer), 'another viewer can still read them');
  assert.ok(!cs.canRollStats(Object.assign({}, d, { campaignId: '' })), 'no campaign, no roll');
});

test('stat cards: a characteristic rolls a test with edge or bane; anyone else reads it', () => {
  const C = globalThis.window.Chronicle;
  C.powerRoll = { plan: (rules, name, v, n) => ({ formula: rules.dice + '+' + (v + (n === 1 ? rules.edge : 0)), label: name }) };
  try {
    const d = Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { agility: 2,
      abilities_json: JSON.stringify([{ name: 'Fade', powerRollChars: ['agility'] }, { name: 'Shove (1 Focus)', powerRollChars: ['Agility', 'might'] }, { name: 'Think', powerRollChars: ['reason'] }]) }) });
    const rules = { dice: '2d10', edge: 2, bane: -2, tiers: [11, 16] };
    const st = (o) => Object.assign({ step: 0, rules, rulesTried: true, busy: false, result: '', error: '' }, o);
    const card = cs.statCardHtml(d, 'agility', st());
    assert.ok(/<b>Agility test<\/b> <span class="sh-sc-f num">2d10 \+ 2<\/span>/.test(card), 'the test and its formula');
    assert.equal((card.match(/data-cs-sc-step="/g) || []).length, 5, '2× bane, bane, plain, edge, 2× edge');
    assert.ok(/data-cs-sc-step="0" aria-pressed="true"/.test(card), 'plain to start');
    assert.ok(/data-cs-sc-roll>Roll<\/button>/.test(card) && /Goes to the Table\. Everyone sees it\./.test(card));
    assert.ok(/Fade and Shove roll it\./.test(card), 'the abilities that roll it, without their cost');
    assert.ok(/2d10 \+ 4/.test(cs.statCardHtml(d, 'agility', st({ step: 1 }))), 'an edge is in the formula');
    assert.ok(/a tier higher/.test(cs.statCardHtml(d, 'agility', st({ step: 2 }))), 'a double edge moves the tier');
    assert.ok(/Tier 2 · 14\. In the Table’s log\./.test(cs.statCardHtml(d, 'agility', st({ result: 'Tier 2 · 14' }))), 'the result');
    const other = cs.statCardHtml(Object.assign({}, d, { isGm: false, isOwner: false }), 'agility', st());
    assert.ok(/<b>Agility \+2<\/b>/.test(other) && !/data-cs-sc-roll|sh-sc-seg|Everyone sees it/.test(other), 'another viewer gets the explanation only');
    const failed = cs.statCardHtml(d, 'agility', st({ rules: null }));
    assert.ok(!/data-cs-sc-roll/.test(failed) && /Roll it from the Table/.test(failed), 'unreadable rules say where to roll');
    delete C.powerRoll;
    assert.ok(!/data-cs-sc-roll/.test(cs.statCardHtml(d, 'agility', st())), 'without Chronicle\'s power roll there is nothing to press');
  } finally { delete C.powerRoll; }
});

test('stat cards: the roll names this hero, so Foundry posts it as the hero\'s actor', () => {
  const src = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
  const roll = src.slice(src.indexOf('function roll()'), src.indexOf('inst._onStatClick'));
  assert.ok(/body\.characterId = String\(data\.entityId\)/.test(roll), 'the hero\'s page id goes with the roll');
  assert.ok(/'\/rolls', \{ method: 'POST', body: body \}/.test(roll), 'and that body is what is posted');
});

test('stat cards: Speed says where it comes from, and what the sheet can\'t name', () => {
  const refs = Object.assign({}, ORIGIN_REFS, { 'kits.json': [{ slug: 'armor', name: 'Armor', properties: { speed_bonus: 0, stability_bonus: 2, disengage_bonus: 1 } }] });
  cs.setEditRefs(refs);
  try {
    const d = (f) => Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { kit: 'Armor', kit_details_json: '' }, f) });
    assert.deepEqual(cs.statSources(d({ speed: 5 }), 'speed'), { rows: [['Ancestry', 'Human 5']], note: '' }, 'a kit adding nothing is left out');
    const st = cs.statSources(d({ stability: 2 }), 'stability');
    assert.deepEqual(st.rows, [['Kit', 'Armor +2']]);
    const off = cs.statSources(d({ speed: 7 }), 'speed');
    assert.ok(/That makes 5\. The other \+2 comes from something the sheet can’t name/.test(off.note));
    assert.deepEqual(cs.statSources(d({ disengage: 2 }), 'disengage').rows, [['Base', '1'], ['Kit', 'Armor +1']]);
    assert.deepEqual(cs.statSources(d({ ancestry: 'Homebrew Folk', speed: 7, kit_details_json: JSON.stringify([{ name: 'Armor', speed: 2 }]) }), 'speed'),
      { rows: [['Kit', 'Armor +2']], note: '' }, 'an ancestry the pack doesn\'t know is not blamed on a treasure');
    assert.deepEqual(cs.statSources(d({ size: '1M' }), 'size').rows, [['Ancestry', 'Human 1M']]);
    const synced = cs.statSources(d({ speed: 7, kit_details_json: JSON.stringify([{ name: 'Armor', speed: 2 }]) }), 'speed');
    assert.deepEqual(synced, { rows: [['Ancestry', 'Human 5'], ['Kit', 'Armor +2']], note: '' }, 'Foundry\'s kit numbers win');
    const card = cs.statCardHtml(d({ speed: 5 }), 'speed', {});
    assert.ok(/<b>Speed 5<\/b>/.test(card) && /<dt>Ancestry<\/dt><dd class="num">Human 5<\/dd>/.test(card));
    assert.ok(/Nothing to roll here\. The five characteristics above roll\./.test(card), 'a roller is told which numbers roll');
    assert.ok(!/Nothing to roll/.test(cs.statCardHtml(Object.assign(d({ speed: 5 }), { isGm: false, isOwner: false }), 'speed', {})));
  } finally { cs.setEditRefs({}); }
});

test('save: the threshold stands alone and the bonus is said as part of the roll', () => {
  const BASTION = { name: 'Bastion Ward', description: '<p>Your god grants you a holy countenance that protects you at all times. You gain a +1 bonus to saving throws.</p>' };
  const d = (f) => Object.assign({}, PAPER, { campaignId: 'c1', fields: Object.assign({}, PAPER.fields, { save_threshold: 6, features_json: JSON.stringify([BASTION]) }, f) });
  const box = cs.dashBoxes(d({ save_bonus: '1' }));
  assert.ok(/data-cs-stat="save"[^>]*><span class="sh-dk">Save<\/span><span class="sh-dbig num">6\+<\/span><span class="sh-dsub num">\+1 to roll<\/span>/.test(box), 'the box reads 6+ over "+1 to roll"');
  assert.ok(!/6\+ \+1/.test(box), 'never "6+ +1"');
  for (const none of ['', '0', null, '+0']) {
    assert.ok(!/to roll/.test(cs.dashBoxes(d({ save_bonus: none }))), JSON.stringify(none) + ' is no bonus');
  }
  assert.ok(/−1 to roll/.test(cs.dashBoxes(d({ save_bonus: '-1', features_json: '' }))), 'a penalty keeps its sign');
  assert.equal(cs.saveRollText(d({ save_bonus: '1' })), 'd10 + 1');
  assert.equal(cs.saveRollText(d({ save_bonus: '+1d4' })), 'd10 + 1d4', 'a formula bonus is shown as written');
  assert.equal(cs.saveRollText(d({ save_bonus: '1 + 1' })), 'd10 + 2', 'Foundry\'s stacked bonuses are added up');
  assert.equal(cs.saveRollText(d({ save_bonus: '1 - 1' })), 'd10', 'and can cancel out');

  const card = cs.statCardHtml(d({ save_bonus: '1' }), 'save', {});
  assert.ok(/<b>Save 6\+<\/b> <span class="sh-sc-f num">d10 \+ 1<\/span>/.test(card), 'the card names the roll');
  assert.ok(/<dt>Bastion Ward<\/dt><dd class="num">\+1<\/dd>/.test(card), 'and the feature the +1 comes from');
  assert.ok(/the effect ends on a 5 or higher on the die/.test(card), 'and what that means at the table');
  assert.ok(/This sheet doesn’t roll saves\. Roll d10 \+ 1 when an effect ends with a save\./.test(card), 'a save is a roll, not "nothing to roll"');
  assert.ok(!/Nothing to roll/.test(card));
  assert.ok(!/doesn’t roll saves/.test(cs.statCardHtml(Object.assign(d({ save_bonus: '1' }), { isGm: false, isOwner: false }), 'save', {})), 'only someone who can roll is told where');

  assert.ok(/can’t name where it comes from/.test(cs.saveSources(d({ save_bonus: '1', features_json: '' })).note), 'an unnamed bonus says so');
  assert.ok(/The other \+1 comes from/.test(cs.saveSources(d({ save_bonus: '2' })).note), 'a partly named bonus says what is left');
  assert.deepEqual(cs.saveSources(d({ save_bonus: '' })), { rows: [], note: '' }, 'no bonus, no sources');
  const plain = cs.statCardHtml(d({ save_bonus: '' }), 'save', {});
  assert.ok(/<b>Save 6\+<\/b> <span class="sh-sc-f num">d10<\/span>/.test(plain) && !/on the die/.test(plain));
});

test('stat cards: the glossary explains every number the cards read', () => {
  const g = new Set(JSON.parse(readFileSync(new URL('../data/rules-glossary.json', import.meta.url), 'utf8')).map((e) => e.slug));
  for (const s of ['might', 'agility', 'reason', 'intuition', 'presence', 'speed', 'stability', 'disengage', 'size', 'saving-throw', 'fly', 'hover', 'climb-or-swim', 'burrow', 'teleport']) {
    assert.ok(g.has(s), s + ' has a glossary entry');
  }
});

test('origins: a campaign\'s own complication reads as benefit and drawback, and says which part players do not see', async () => {
  const prev = globalThis.window.Chronicle.apiFetch;
  let asked = '';
  globalThis.window.Chronicle.apiFetch = (url) => { asked = url; return Promise.resolve({ ok: true, json: () => Promise.resolve({ entries: [
    { slug: 'red-tide', name: 'The Red Tide', description: '<p>A sea-curse.</p>', status: 'accepted',
      properties: { benefit: 'You breathe water.', drawback: 'The tide calls you home.', director_only: ['drawback'] } },
    { slug: 'pending-one', name: 'Pending One', status: 'pending', properties: {} }
  ] }) }); };
  try {
    const own = await cs.loadOwnEntries('camp-1', 'complication');
    assert.equal(asked, '/campaigns/camp-1/system-entries?fieldKey=complication');
    assert.deepEqual(own.map((e) => e.name), ['The Red Tide'], 'only accepted entries');
    assert.equal(own[0].description, 'A sea-curse.', 'the HTML is read as text');
    cs.setEditRefs(Object.assign({}, ORIGIN_REFS, { 'complications.json': own.concat(ORIGIN_REFS['complications.json']) }));
    const html = cs.originRows(Object.assign({}, PAPER, { fields: Object.assign({}, PAPER.fields, { complication: 'The Red Tide' }) }));
    assert.ok(/<b>Benefit\.<\/b> You breathe water\./.test(html), html);
    assert.ok(/<b>Drawback \(hidden from players\)\.<\/b> The tide calls you home\./.test(html), 'the Director is told which part is hidden');
  } finally { globalThis.window.Chronicle.apiFetch = prev; cs.setEditRefs({}); }
});

// The quiet look's headings are parted from their rows by size and weight,
// not colour alone: a group heading at 20, a box heading at 18, and the
// ability names under them at reading weight.
test('quiet look heading ladder: headings a step up, rows a step down', () => {
  const css = cs.headingCss().join('\n');
  const Q = '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style]))';
  assert.ok(cs.headingCss().every((r) => r.startsWith(Q)), 'every rule is scoped to the quiet look');
  assert.match(css, /:is\(\.sh-dagh,\.sh-devery\) h3 \{ font-size:calc\(20px \* var\(--ts\)\)/);
  assert.match(css, /\.sh-dh \{[^}]*font-size:calc\(18px \* var\(--ts\)\)/);
  assert.match(css, /\.sh-dan \{ font-size:calc\(14px \* var\(--ts\)\);font-weight:500; \}/);
  assert.match(css, /\.sh-fq \.sx-h \.paper-kind \{ font:600 calc\(18px \* var\(--ts\)\)\/1\.2 var\(--font-heading/);
});

// The Kit panel's damage grid is four cells a row; each row's label, Ranged
// as well as Melee, is left in the label column.
test('kit damage grid: every row label sits in the label column', () => {
  const src = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
  assert.match(src, /\[data-sheet\] \.sh-kit span:nth-child\(4n\+1\) \{ text-align:left; \}/);
  assert.ok(!/\.sh-kit span:nth-child\(5\)/.test(src), 'no rule targets only the first row');
});

// ── Progression: the game's moments ──────────────────────────────────────
const PROG = { name: 'Tyne', campaignId: 'camp-1', entityId: 'hero-1', foundryLinked: true, fields: { level: 1, victories: 2, xp: 4, renown: 0, wealth: 1 } };
const prog = (over) => Object.assign({}, PROG, over, { fields: Object.assign({}, PROG.fields, (over || {}).fields) });
const CONTROLS = /data-cs-pg-(add|bank|edit)/;

test('progression: the hero\'s player and the Director get the controls; another player sees the numbers only', () => {
  const owner = cs.pProgPanel(prog({ isOwner: true }));
  const director = cs.pProgPanel(prog({ isGm: true }));
  const other = cs.pProgPanel(prog({}));
  for (const [who, html] of [['owner', owner], ['director', director]]) {
    assert.ok(/data-cs-pg-add[^>]*>Add a victory</.test(html), who + ': Add a victory');
    assert.ok(/data-cs-pg-bank[^>]*>Bank 2 victories into XP</.test(html), who + ': the bank button');
    for (const k of ['victories', 'xp', 'renown', 'wealth']) assert.ok(html.includes('data-cs-pg-edit="' + k + '"'), who + ': ' + k + ' can be corrected');
    assert.ok(/Press any number to correct it\./.test(html), who);
  }
  assert.ok(!CONTROLS.test(other) && !/<button|<input/.test(other), 'another player: no controls at all');
  assert.ok(!/Finished a respite\?/.test(other) && !/Press any number/.test(other));
  for (const n of ['2', '4', '0', '1']) assert.ok(other.includes('<b class="sh-pg-ro num">' + n + '</b>'), 'the number ' + n + ' is shown');
  assert.ok(/Tyne’s player and the Director change these\./.test(other), 'says who changes them');
  assert.ok(!CONTROLS.test(cs.pProgPanel(prog({ isOwner: true, campaignId: '' }))), 'no campaign to save to: no controls');
  assert.equal(cs.progCanEdit(prog({ isOwner: true })), true);
  assert.equal(cs.progCanEdit(prog({ isGm: true })), true);
  assert.equal(cs.progCanEdit(prog({ canEditIdentity: true })), false, 'only the hero\'s owner and the Director');
});

test('progression: Level stays read-only with its line; the Foundry and bell lines follow who is looking', () => {
  const owner = cs.pProgPanel(prog({ isOwner: true, fields: { level: 3 } }));
  assert.ok(/<b>Level<\/b><\/span><b class="sh-pg-ro num">3<\/b>/.test(owner), 'Level is a plain number');
  assert.ok(!/data-cs-pg-edit="level"/.test(owner) && !/data-cs-pg-in="level"/.test(owner), 'Level is never editable');
  assert.ok(/A level-up starts in Foundry, where it walks you through the new choices\./.test(owner));
  assert.ok(/Changes reach Foundry on the next sync\./.test(owner), 'linked: the sync line');
  assert.ok(/Your Director is told when you change these\./.test(owner), 'the player is told the Director hears of it');
  const gm = cs.pProgPanel(prog({ isGm: true }));
  assert.ok(/Changes reach Foundry on the next sync\./.test(gm) && !/Your Director is told/.test(gm), 'the Director is not told about themself');
  const unlinked = cs.pProgPanel(prog({ isOwner: true, foundryLinked: false }));
  assert.ok(!/next sync/.test(unlinked), 'no Foundry world: no sync line');
  assert.ok(!/Read only\. Set in Foundry\./.test(owner), 'the old read-only line is gone');
});

test('progression: the respite preview, the bank patch and Add a victory are whole numbers', () => {
  const d = prog({ isOwner: true });
  assert.deepEqual(cs.progRespite(d), { victories: 2, xp: 4, xpAfter: 6 });
  const html = cs.pProgPanel(d);
  assert.ok(/<i>Victories<\/i>2<em>→<\/em>0<\/span><span aria-hidden="true"><i>XP<\/i>4<em>→<\/em>6</.test(html), 'Victories 2 → 0, XP 4 → 6 before the press');
  assert.ok(/Victories 2 becomes 0, and XP 4 becomes 6\./.test(html), 'and read out for a screen reader');
  assert.deepEqual(cs.progBankPatch(d), { victories: 0, xp: 6 }, 'the new totals, never "add 2"');
  assert.deepEqual(cs.progBankPatch(prog({ fields: { victories: '3', xp: '' } })), { victories: 0, xp: 3 }, 'stored text and an unset XP still give numbers');
  assert.equal(cs.progBankPatch(prog({ fields: { victories: 0 } })), null, 'nothing to bank');
  assert.ok(/No victories to bank yet\./.test(cs.pProgPanel(prog({ isOwner: true, fields: { victories: 0 } }))));
  assert.deepEqual(cs.progAddPatch(d), { victories: 3 });
  assert.deepEqual(cs.progAddPatch(prog({ fields: { victories: null } })), { victories: 1 }, 'from unset');
  const st = cs.progState();
  st.pend.victories = 5;
  assert.deepEqual(cs.progAddPatch(d, st), { victories: 6 }, 'builds on a value still on its way');
  assert.deepEqual(cs.progUndoPatch({ victories: 2, xp: 4 }), { victories: 2, xp: 4 }, 'Undo puts both back in one patch');
});

test('progression: a typed value must be a whole number from 0', () => {
  for (const ok of [['0', 0], ['7', 7], [' 12 ', 12]]) assert.equal(cs.progTyped(ok[0]), ok[1], ok[0]);
  for (const bad of ['-1', '2.5', '1e3', 'abc', '3 4', '+2', '', '0x10', '99999999999']) assert.equal(cs.progTyped(bad), null, JSON.stringify(bad));
  assert.equal(cs.progFailKind(new Error('save 400')), 'refused');
  assert.equal(cs.progFailKind(new TypeError('Failed to fetch')), 'lost');
  assert.equal(cs.progFailKind(new Error('save 502')), 'lost', 'a server error is retried like a lost answer');
});

// The panel's wiring with the page faked: presses go through the real
// handlers, and every save is caught at Chronicle.apiFetch.
function progRig(over) {
  const C = globalThis.window.Chronicle;
  const saved = { apiFetch: C.apiFetch, notify: C.notify, doc: globalThis.document };
  const rig = { sent: [], urls: [], toasts: [], fail: false };
  C.apiFetch = (url, opts) => {
    rig.urls.push(url);
    rig.sent.push(opts.body.fields_patch);
    return rig.fail ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ ok: true });
  };
  C.notify = (msg, type, opts) => rig.toasts.push({ msg, type, undo: opts && opts.undo });
  globalThis.document = {
    addEventListener() {}, removeEventListener() {}, activeElement: null,
    documentElement: { getAttribute: (n) => (n === 'data-motion' ? 'off' : null), hasAttribute: () => false }
  };
  const el = { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], querySelector: () => null };
  rig.inst = {};
  rig.data = prog(Object.assign({ isOwner: true }, over));
  rig.st = cs.progState();
  const ui = { mark() {}, flush() {}, focusF() {}, say(t) { rig.said = t; }, body: () => ({ contains: () => true, querySelector: () => rig.box || null }) };
  cs.progActions(rig.inst, el, rig.data, rig.st, ui);
  const btn = (attr, val) => ({ disabled: false, closest() { return this; },
    hasAttribute: (a) => a === attr, getAttribute: (a) => (a === attr ? (val || '') : null) });
  rig.press = (attr, val) => rig.inst._onPgClick({ target: btn(attr, val) });
  rig.type = (key, text) => {
    const box = { value: text, getAttribute: (a) => (a === 'data-cs-pg-in' ? key : null) };
    rig.inst._onPgInput({ target: box });
    rig.inst._onPgKey({ target: box, key: 'Enter', preventDefault() {}, stopPropagation() {} });
  };
  rig.done = () => { Object.assign(C, { apiFetch: saved.apiFetch, notify: saved.notify }); globalThis.document = saved.doc; };
  return rig;
}
const settle = () => new Promise((r) => setTimeout(r, 10));

test('progression wiring: one press banks as one save of the new totals, and Undo puts them back as one save', async () => {
  const rig = progRig();
  try {
    rig.press('data-cs-pg-bank');
    await settle();
    assert.deepEqual(rig.sent, [{ victories: 0, xp: 6 }], 'one save of the new totals');
    assert.equal(typeof rig.sent[0].xp, 'number');
    assert.equal(rig.urls[0], '/campaigns/camp-1/entities/hero-1/fields');
    assert.deepEqual([rig.data.fields.victories, rig.data.fields.xp], [0, 6]);
    assert.equal(rig.toasts[0].msg, 'Banked 2 victories. XP is 6.');
    assert.ok(/Banked 2 victories\. XP is 6\./.test(cs.pProgPanel(rig.data, rig.st)), 'the box says what was banked');
    rig.toasts[0].undo();
    await settle();
    assert.deepEqual(rig.sent[1], { victories: 2, xp: 4 }, 'Undo is one save of the old totals');
    assert.deepEqual([rig.data.fields.victories, rig.data.fields.xp], [2, 4]);
  } finally { rig.done(); }
});

test('progression wiring: Add a victory sends victories + 1; a typed value that is not a whole number from 0 is never sent', async () => {
  const rig = progRig();
  try {
    rig.press('data-cs-pg-add');
    await settle();
    assert.deepEqual(rig.sent, [{ victories: 3 }]);
    for (const bad of ['-1', '2.5', 'ten']) {
      rig.press('data-cs-pg-edit', 'renown');
      rig.type('renown', bad);
      await settle();
      assert.equal(rig.st.bad, 'renown', bad + ' is refused');
      assert.ok(/Type a whole number, 0 or more\./.test(cs.pProgPanel(rig.data, rig.st)), 'and the row says how to fix it');
    }
    assert.equal(rig.sent.length, 1, 'nothing more was sent');
    rig.type('renown', '4');
    await settle();
    assert.deepEqual(rig.sent[1], { renown: 4 }, 'a whole number is sent as a number');
  } finally { rig.done(); }
});

test('progression: minus and plus step the open box by one, never below 0, and save only on Enter or leaving', async () => {
  const rig = progRig();
  try {
    rig.press('data-cs-pg-edit', 'renown');
    const html = cs.pProgPanel(rig.data, rig.st);
    assert.ok(/data-cs-pg-step="-1" data-k="renown"/.test(html) && /data-cs-pg-step="1" data-k="renown"/.test(html), 'the open box has minus and plus');
    assert.ok(!/data-cs-pg-step="1" data-k="wealth"/.test(html), 'a closed number has none');
    assert.ok(/tabindex="-1" data-cs-pg-step/.test(html), 'they stay out of the tab order');
    assert.ok(/class="sh-pg-ctl sh-pg-room is-open"><span class="sh-pg-cell">[^]*data-k="renown"/.test(html), 'a row with nothing beside its number keeps room for the plus');
    rig.press('data-cs-pg-edit', 'victories');
    assert.ok(/class="sh-pg-ctl is-open">[^]*data-cs-pg-add/.test(cs.pProgPanel(rig.data, rig.st)), 'Add a victory keeps its place while Victories is open, so the row never moves');
    rig.press('data-cs-pg-edit', 'renown');
    rig.box = { value: '1', focus() {} };
    const step = (by) => rig.inst._onPgClick({ target: { disabled: false, closest() { return this; },
      hasAttribute: (a) => a === 'data-cs-pg-step', getAttribute: (a) => ({ 'data-cs-pg-step': String(by), 'data-k': 'renown' })[a] ?? null } });
    step(1); step(1);
    assert.equal(rig.box.value, '3');
    step(-1); step(-1); step(-1); step(-1);
    assert.equal(rig.box.value, '0', 'never below 0');
    rig.inst._onPgKey({ target: { getAttribute: (a) => (a === 'data-cs-pg-in' ? 'renown' : null) }, key: 'ArrowUp', preventDefault() {} });
    assert.equal(rig.box.value, '1', 'ArrowUp steps too');
    await settle();
    assert.equal(rig.sent.length, 0, 'a step alone saves nothing');
    rig.type('renown', rig.box.value);
    await settle();
    assert.deepEqual(rig.sent, [{ renown: 1 }]);
  } finally { rig.done(); }
});

test('progression wiring: a failed save keeps the saved number and offers Try again and Put back', async () => {
  const rig = progRig();
  try {
    rig.fail = true;
    rig.press('data-cs-pg-edit', 'wealth');
    rig.type('wealth', '5');
    await settle();
    assert.equal(rig.data.fields.wealth, 1, 'the saved number is unchanged');
    const html = cs.pProgPanel(rig.data, rig.st);
    assert.ok(/<b>Not saved\.<\/b> Chronicle didn’t answer, so Wealth is still 1 there\. Check your connection, then try again\./.test(html));
    assert.ok(/data-cs-pg-retry="wealth"[^>]*>Try again</.test(html) && /data-cs-pg-revert="wealth"[^>]*>Put back 1</.test(html));
    rig.fail = false;
    rig.press('data-cs-pg-retry', 'wealth');
    await settle();
    assert.deepEqual(rig.sent[1], { wealth: 5 });
    assert.equal(rig.data.fields.wealth, 5);
    rig.fail = true;
    rig.press('data-cs-pg-bank');
    await settle();
    assert.ok(/<b>Not banked\.<\/b> Chronicle didn’t answer, so Victories is still 2 and XP still 4\./.test(cs.pProgPanel(rig.data, rig.st)));
  } finally { rig.done(); }
});

test('progression wiring: another player\'s view wires nothing', () => {
  const rig = progRig({ isOwner: false });
  try { assert.equal(rig.inst._onPgClick, undefined); } finally { rig.done(); }
});
