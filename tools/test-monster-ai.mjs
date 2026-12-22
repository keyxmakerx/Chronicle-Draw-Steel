#!/usr/bin/env node
/**
 * The creature editor's Build with an AI.
 *
 * The AI supplies words and picks; the published formulas set every number.
 * These tests pin both: the guide offers exactly the package's own options,
 * and reading an answer keeps the AI's words, drops its numbers and rule
 * breaks with a note, and never saves the "From the AI" marks.
 *
 * Run: `node --test tools/test-monster-ai.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const data = (f) => JSON.parse(readFileSync(join(HERE, '..', 'data', f), 'utf8'));
const require = createRequire(import.meta.url);
const Engine = require('../widgets/monster-engine.js');
globalThis.DrawSteelFormulas = Engine.Formulas;
globalThis.MonsterEngine = Engine;
globalThis.DrawSteelStatblock = require('../widgets/statblock-renderer.js');
const Ed = require('../widgets/monster-builder.js');

const REFS = { orgs: data('organization-templates.json'), roles: data('role-templates.json') };
const FILES = { creatureKeywords: data('creature-keywords.json'), abilityKeywords: data('ability-keywords.json'), glossary: data('rules-glossary.json') };
const V = Ed.vocabulary(REFS, FILES);

function read(answer) {
  const st = Ed.newState('', null, REFS);
  const notes = Ed.fromAI(st, answer, V);
  return { st, notes };
}

test('the guide offers every option from the package’s own files', () => {
  const g = Ed.guideFor('A goblin spider rider', '4 heroes, average level 3', V);
  for (const o of REFS.orgs) if (o.slug !== 'swarm') assert.ok(g.includes(`"${o.slug}"`), `organization ${o.slug}`);
  assert.ok(!g.includes('"swarm"'), 'swarm is a keyword, not an organization to pick');
  for (const r of REFS.roles) assert.ok(g.includes(`"${r.slug}"`), `role ${r.slug}`);
  for (const k of FILES.creatureKeywords) assert.ok(g.includes(k.name), `creature keyword ${k.name}`);
  for (const k of FILES.abilityKeywords) {
    if ((k.properties || {}).group === 'Helper') continue;
    assert.ok(g.includes(k.name), `ability keyword ${k.name}`);
  }
  for (const t of FILES.glossary) {
    const cat = (t.properties || {}).category;
    if (['condition', 'duration'].includes(cat)) assert.ok(g.includes(t.slug), `term ${t.slug}`);
    if (cat === 'movement' && ['push', 'pull', 'slide', 'shift', 'teleport'].includes(t.slug)) assert.ok(g.includes(t.slug), `term ${t.slug}`);
  }
  for (const d of Ed.DTYPES) assert.ok(g.includes(d), `damage type ${d}`);
  for (const [z] of Ed.SIZES) assert.ok(g.includes(`"${z}"`), `size ${z}`);
  assert.match(g, /A goblin spider rider/);
  assert.match(g, /4 heroes, average level 3/);
  assert.match(g, /Do not give encounter value, Stamina, free strike, characteristics or damage numbers/);
});

test('helper tags are not offered as ability keywords', () => {
  const helpers = FILES.abilityKeywords.filter((k) => (k.properties || {}).group === 'Helper').map((k) => k.name);
  for (const h of helpers) assert.ok(!V.abilityKeywords.includes(h), h);
});

test('an answer still being pasted is read up to its last complete value', () => {
  const full = Ed.AI_EXAMPLE;
  const done = Ed.readAnswer('Here you go:\n```json\n' + full + '\n```');
  assert.equal(done.done, true);
  assert.equal(done.obj.name, 'Skrix the Webmother');
  const half = Ed.readAnswer(full.slice(0, Math.floor(full.length / 2)));
  assert.equal(half.done, false);
  assert.equal(half.obj.name, 'Skrix the Webmother');
  assert.ok(Ed.readAnswer('{ "na').wait);
  assert.ok(Ed.readAnswer('no json at all').err);
  assert.ok(!Ed.readAnswer('no json at all').wait);
  // Every prefix reads without throwing.
  for (let i = 0; i <= full.length; i += 7) assert.doesNotThrow(() => Ed.readAnswer(full.slice(0, i)));
});

test('the example answer is read with its numbers and rule breaks dropped', () => {
  const { st, notes } = read(JSON.parse(Ed.AI_EXAMPLE));
  const all = notes.join('\n');
  assert.equal(st.name, 'Skrix the Webmother');
  assert.equal(st.aiName, true);
  assert.equal(st.c.organization, 'leader');
  assert.equal(st.c.role, '', 'a leader takes no role');
  assert.match(all, /Leaders have no role/);
  assert.match(all, /Stamina: the AI said 999/);
  assert.match(all, /Encounter value: the AI said 50/);
  assert.match(all, /damage numbers/);
  assert.notEqual(st.c.stamina, 999);
  assert.notEqual(st.c.ev, 50);
  assert.equal(st.c.ev, st.pr.ev.value, 'EV is the formula’s');
  assert.equal(st.c.stamina, st.pr.stamina.value, 'Stamina is the formula’s');
  assert.equal(st.c.villain_actions.length, 3);
  assert.deepEqual(st.c.villain_actions.map((v) => v.order), ['opener', 'crowd-control', 'ultimate']);
});

test('signature damage is the formula’s, in the AI’s damage type, with its extra text kept', () => {
  const { st } = read({ name: 'Ash Hound', level: 3, organization: 'platoon', role: 'brute',
    signature: { name: 'Burning Bite', distance: 'Melee 1', target: 'One creature', damage_type: 'fire', tier_effects: ['12 damage', '', '{@condition weakened} ({@duration eot})'] } });
  const sig = st.c.abilities[0];
  const d = st.pr.damage.value, hc = st.pr.hc.value;
  assert.ok(d && hc !== null, 'the formulas cover a level 3 platoon brute');
  assert.equal(sig.tier1, (d.tier1 + hc) + ' fire damage');
  assert.equal(sig.tier3, (d.tier3 + hc) + ' fire damage; {@condition weakened} ({@duration eot})');
  assert.equal(sig.power_roll, '2d10 + ' + hc);
  assert.equal(sig.from_ai, true);
});

test('unknown picks fall back with a note', () => {
  const { st, notes } = read({ name: 'X', level: 40, organization: 'warlord', role: 'tank', size: '9Q',
    signature: { name: 'Zap', damage_type: 'laser', tier_effects: ['', '', ''] } });
  const all = notes.join('\n');
  assert.equal(st.c.level, 1);
  assert.equal(st.c.organization, 'platoon');
  assert.equal(st.c.role, '');
  assert.match(all, /outside 1 to 10/);
  assert.match(all, /not a Draw Steel organization/);
  assert.match(all, /not a Draw Steel role/);
  assert.match(all, /not one Draw Steel uses/);
  assert.match(all, /not a Draw Steel damage type/);
  assert.ok(!/laser/.test(st.c.abilities[0].tier1));
});

test('villain actions on a creature that takes none are dropped', () => {
  const { st, notes } = read({ name: 'Grunt', level: 2, organization: 'platoon', role: 'brute', villain_actions: [{ name: 'Rally', effect: 'x' }] });
  assert.equal(st.c.villain_actions.length, 0);
  assert.match(notes.join('\n'), /Only leaders and solos take villain actions/);
});

test('characteristics the AI gives are dropped for the role’s spread', () => {
  const { st, notes } = read({ name: 'Y', level: 5, organization: 'elite', role: 'defender', characteristics: { might: 9 } });
  const top = Math.max(...['might', 'agility', 'reason', 'intuition', 'presence'].map((k) => st.c[k]));
  assert.equal(top, st.pr.hc.value);
  assert.match(notes.join('\n'), /characteristics were dropped; the highest comes from the published formula and the rest are this package’s suggestions/);
});

test('made-up reference markup becomes plain words', () => {
  assert.equal(Ed.keepKnownRefs('{@condition slowed} and {@condition befuddled}', V), '{@condition slowed} and befuddled');
  assert.equal(Ed.keepKnownRefs('{@condition Grabbed|grabs}', V), '{@condition grabbed|grabs}');
  assert.equal(Ed.keepKnownRefs('{@condition nope|is nope}', V), 'is nope');
});

test('the “From the AI” marks are never saved, and saving clears them', () => {
  const { st } = read(JSON.parse(Ed.AI_EXAMPLE));
  const out = Ed.toSave(st);
  for (const k of ['traits', 'abilities_json', 'villain_actions_json']) assert.ok(!out.fields[k].includes('from_ai'), k);
  assert.ok(st.c.abilities.some((a) => a.from_ai), 'the editor still shows the marks until the save lands');
  assert.equal(Ed.clearAIMarks(st), true);
  assert.equal(st.aiName, false);
  assert.ok(!st.c.abilities.concat(st.c.traits, st.c.villain_actions).some((a) => a.from_ai));
  assert.equal(st.origin, null);
});

test('an answer that is not an object leaves the editor alone', () => {
  const st = Ed.newState('Keep me', null, REFS);
  assert.deepEqual(Ed.fromAI(st, [1, 2], V), ['That answer holds no creature.']);
  assert.equal(st.name, 'Keep me');
});

test('the editor keeps fields it does not own when the AI fills it', () => {
  const st = Ed.newState('Old', { level: 2, conditions: 'dazed' }, REFS);
  Ed.fromAI(st, { name: 'New', level: 3 }, V);
  assert.equal(Ed.toSave(st).fields.conditions, 'dazed');
});

// ── The book shortlist ──

const LIB = data('creature-abilities.json');
const F = (o) => Object.assign(Ed.newBookFilter(), o);
function creature(org, role) {
  const st = Ed.newState('', null, REFS);
  st.c.organization = org; st.c.role = role || '';
  Ed.derive(st);
  return st;
}

test('the shortlist offers only book abilities this creature can take, best matches first', () => {
  const st = creature('leader');
  const rows = Ed.shortlist(st, LIB, F(), 'A goblin spider rider who webs heroes');
  assert.ok(rows.length > 50);
  for (const r of rows) {
    assert.ok(Ed.bookGroup(r.t), `${r.t.slug} is the package's own, not the book's`);
    assert.ok(Ed.usable(r.t, st.c), `${r.t.slug} is not for a leader`);
  }
  assert.ok(rows[0].hits.length > 0, 'the description’s words rank first');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].score >= rows[i].score);
  const platoon = Ed.shortlist(creature('platoon', 'defender'), LIB, F(), '');
  assert.ok(!platoon.some((r) => r.t.properties.type === 'villain-action'), 'only leaders and solos are offered villain actions');
});

test('each filter narrows the shortlist to what it names', () => {
  const st = creature('leader');
  const only = (f, ok) => { const rows = Ed.shortlist(st, LIB, F(f), ''); assert.ok(rows.length > 0, JSON.stringify(f)); rows.forEach((r) => assert.ok(ok(r.t), r.t.slug)); };
  only({ kind: 'villain-action' }, (t) => t.properties.type === 'villain-action');
  only({ group: 'Goblins' }, (t) => Ed.bookGroup(t) === 'Goblins');
  only({ kw: 'Magic' }, (t) => t.properties.keywords.includes('Magic'));
  only({ cond: 'restrained' }, (t) => Ed.inflicts(t).includes('restrained'));
  only({ fit: 'minion' }, (t) => t.properties.organizations.includes('minion'));
  only({ fit: 'any', q: 'web' }, (t) => JSON.stringify(t).toLowerCase().includes('web'));
  const counts = Ed.shortCounts(st, LIB, F(), 'kind', (t) => [t.properties.type]);
  assert.equal(counts['villain-action'], Ed.shortlist(st, LIB, F({ kind: 'villain-action' }), '').length, 'a chip’s count is what picking it leaves');
});

test('the guide lists the shortlist by id and asks for picks by id', () => {
  const st = creature('leader');
  const book = Ed.shortlist(st, LIB, F({ group: 'Goblins' }), '').map((r) => r.t);
  const g = Ed.guideFor('A goblin boss', '', V, book);
  assert.match(g, /"book_abilities": \["id", …\]/);
  for (const t of book) assert.ok(g.includes(`- ${t.slug} | ${t.name} |`), t.slug);
  assert.ok(!/\{@/.test(g.split('Book abilities you may use')[1]), 'the list shows plain words, not markup');
  assert.ok(!Ed.guideFor('A goblin boss', '', V, []).includes('book_abilities'), 'no shortlist, no key');
});

test('book abilities the AI picks are added with formula damage and marked, and the marks are never saved', () => {
  const sig = LIB.find((t) => Ed.bookGroup(t) && t.properties.type === 'signature' && t.properties.organizations.includes('leader') && /^\d+ damage/.test(t.properties.tier1 || ''));
  const va = LIB.find((t) => Ed.bookGroup(t) && t.properties.type === 'villain-action' && t.properties.organizations.includes('leader'));
  const minionOnly = LIB.find((t) => Ed.bookGroup(t) && t.properties.organizations.length === 1 && t.properties.organizations[0] === 'minion');
  const st = Ed.newState('', null, REFS);
  const notes = Ed.fromAI(st, { name: 'Boss', level: 3, organization: 'leader', book_abilities: [sig.slug, va.slug, minionOnly.slug, 'not-a-real-id', sig.slug] }, V, LIB);
  const a = st.c.abilities.find((x) => x.name === sig.name);
  assert.ok(a, 'the signature was added');
  assert.equal(a.from_book, Ed.bookGroup(sig));
  assert.ok(a.auto_damage && a.tier1.startsWith(String(st.pr.damage.value.tier1 + st.pr.hc.value)), 'damage is the formula’s: ' + a.tier1);
  assert.equal(st.c.villain_actions[0].name, va.name);
  assert.ok(!st.c.abilities.concat(st.c.traits).some((x) => x.name === minionOnly.name), 'an ability for another organization is left off');
  assert.ok(notes.some((n) => n.includes(minionOnly.name) && /left off/.test(n)));
  assert.ok(notes.some((n) => n.includes('not-a-real-id')));
  assert.equal(st.c.abilities.filter((x) => x.name === sig.name).length, 1, 'nothing is added twice');
  const saved = JSON.stringify(Ed.toSave(st));
  assert.ok(!saved.includes('from_book'), 'the mark is never saved');
  assert.ok(Ed.clearAIMarks(st));
  assert.ok(!st.c.abilities.some((x) => x.from_book));
  const none = Ed.newState('', null, REFS);
  assert.ok(Ed.fromAI(none, { name: 'B', organization: 'leader', book_abilities: [sig.slug] }, V, []).some((n) => /could not be read/.test(n)), 'an unread library says so');
});

test('the shortlist’s list and filters escape the library’s text', () => {
  const st = creature('leader');
  const evil = { slug: 'x"><img src=x onerror=alert(1)>', name: '<b>x</b>', source: 'Draw Steel Monsters Book, ch. 2 (Monsters — <i>G</i>) (x)', properties: { type: 'action', organizations: ['leader'], roles: [], keywords: ['<k>'], effect: '<script>' } };
  const html = Ed.bookListHtml([{ t: evil, hits: ['<h>'] }], F()) + Ed.bookFiltersHtml(st, [evil], F());
  assert.ok(!/<img|<script|<b>x|<i>G|<k>|<h>/.test(html), html);
});

test('common chat-reply slips read in, or end in a plain error, never waiting forever', () => {
  const ok = (t, name = 'X') => { const r = Ed.readAnswer(t); assert.equal(r.done, true, t); assert.equal(r.obj.name, name); };
  ok('{"name":"X",}');
  ok('{"name":"X", // the name\n "level": 2}');
  ok('{"name":"X" /* c */, "level": 2}');
  ok('{“name”: “X”}');
  ok('{"name":"X","list":[1,2,],}');
  ok('Here is {your} creature: {"name":"X"}');
  ok('{"name":"X"} and then {"name":"Y"}');
  ok('{"name":"X"} a stray } in later text');
  // A fence inside a string value stays; a quote of the other kind inside a curly string stays.
  ok('{"name":"a ``` b"}', 'a ``` b');
  ok('{“name”: “The ”First””}'.replace('”First”', 'First'), 'The First');
  // A complete block that cannot be mended is an error with a hint, not "wait".
  const bad = Ed.readAnswer('{"name": X}');
  assert.ok(bad.err && !bad.wait, 'unmendable is an error');
  assert.match(bad.err, /mistake/);
  // Cut off with no comma yet: the editor keeps waiting, and its settle timer then says so (CUT_OFF).
  assert.equal(Ed.readAnswer('{"name":"X"').wait, true);
  assert.equal(Ed.readAnswer('{"name":"X","level":').done, false);
});

test('any damage number the AI writes in a tier is dropped, and the note names the tiers', () => {
  const cases = [
    ['6 damage, {@movement pull} 1', '{@movement pull} 1'],
    ['Deals 9 damage and the target is {@condition grabbed}', 'the target is {@condition grabbed}'],
    ['5 + 2 fire damage; push 2', 'push 2'],
    ['2d10 damage', ''],
    ['push 2 and takes 3 damage', 'push 2'],
    ['M<2 {@condition weakened} ({@duration save-ends})', 'M<2 {@condition weakened} ({@duration save-ends})'],
    ['', ''],
    ['3 damage; the target takes 2 damage at the start of each of its turns (save ends)', 'the target takes 2 damage at the start of each of its turns (save ends)'],
    ['bleeding; 1 damage whenever it moves', 'bleeding; 1 damage whenever it moves']
  ];
  for (const [inp, out] of cases) assert.equal(Ed.withoutDamage(inp), out, inp);
  const { st, notes } = read({ name: 'Harrier', level: 3, organization: 'elite', role: 'harrier', signature: { name: 'Bite', damage_type: 'corruption', tier_effects: ['6 damage, {@movement pull} 1', 'Deals 9 damage and the target is {@condition grabbed}', ''] } });
  const sig = st.c.abilities[0];
  for (const k of ['tier1', 'tier2', 'tier3']) assert.equal((sig[k].match(/damage/g) || []).length, 1, sig[k]);
  assert.ok(!/;\s*,/.test(sig.tier1) && !/\b9\b/.test(sig.tier2), sig.tier1 + ' | ' + sig.tier2);
  assert.match(notes.join('\n'), /dropped from Bite tier 1, Bite tier 2;/);
});

test('deals_damage written as the text "true" still counts', () => {
  const { st } = read({ name: 'H', level: 3, organization: 'elite', role: 'harrier', abilities: [{ name: 'Slash', type: 'action', deals_damage: 'true', tier_effects: ['', '', ''] }] });
  assert.match(st.c.abilities[0].tier1, /damage/);
});

const ref = (slug) => ({ slug, name: slug, properties: {} });
const book = (slug, name, extra) => ({ slug, name, properties: Object.assign({ type: 'action', organizations: ['horde', 'minion', 'platoon', 'elite', 'leader', 'solo'], roles: [], effect: '' }, extra) , source: 'Draw Steel (Monsters — Animals)' });

test('the book shortlist matches whole words, not word fragments', () => {
  const lib = [
    book('dragon-claws', 'Crescent Claws', { effect: 'The dragon rakes a dragonsealed target.' }),
    book('drag-down', 'Drag Under', { effect: 'The target is dragged beneath the surface.' }),
    book('hound-cannon', 'Houndcannon', { effect: 'Fires a houndcannon.' }),
    book('scent-hunt', 'Scent Hunt', { effect: 'The hound hunts by scent.' })
  ];
  const st = Ed.newState('', null, REFS);
  const hits = (desc) => Ed.shortlist(st, lib, { fit: 'any', lim: 50, off: {} }, desc).filter((r) => r.hits.length).map((r) => r.t.slug);
  assert.deepEqual(hits('an undead mastiff that drags them down'), ['drag-down']);
  assert.deepEqual(hits('a grave hound that hunts by scent').sort(), ['scent-hunt']);
  // Typed search still finds by the start of a word.
  const q = Ed.shortlist(st, lib, { fit: 'any', q: 'drag', lim: 50, off: {} }, '').map((r) => r.t.slug).sort();
  assert.deepEqual(q, ['drag-down', 'dragon-claws']);
});

test('the guide lists who each book ability is made for, and asks the AI to choose the organization first', () => {
  const g = Ed.guideFor('x', '', V, [book('a', 'Horde Bite', { organizations: ['horde'] }), book('b', 'Any Bite', {})]);
  assert.match(g, /a \| Horde Bite \| action \| only for horde/);
  assert.doesNotMatch(g, /b \| Any Bite \| action \| only for/);
  assert.match(g, /Choose the organization first/);
});

test('the guide offers only words that name a movement', () => {
  for (const bad of ['big-versus-little', 'death-effects-and-forced-movement', 'falling-onto-another-creature', 'when-a-creature-moves']) assert.ok(!V.movement.includes(bad), bad);
  for (const good of ['push', 'pull', 'slide', 'shift']) assert.ok(V.movement.includes(good), good);
});

test('keywords and reference markers off the guide’s lists are dropped and named', () => {
  const { st, notes } = read({ name: 'H', level: 3, organization: 'elite', role: 'harrier', keywords: ['Undead', 'Spaceship'],
    signature: { name: 'Bite', keywords: ['Melee', 'Strike', 'Zap'], effect: 'The target is {@action charge} and {@foo bar|baz} {@condition grabbed}.', tier_effects: ['', '', ''] } });
  assert.deepEqual(st.c.keywords, ['Undead']);
  assert.deepEqual(st.c.abilities[0].keywords, ['Melee', 'Strike']);
  assert.equal(st.c.abilities[0].effect, 'The target is charge and baz {@condition grabbed}.');
  assert.match(notes.join('\n'), /Spaceship/);
  assert.match(notes.join('\n'), /Zap/);
});
