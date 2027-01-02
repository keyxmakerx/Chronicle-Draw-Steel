// test-dm-screen-block.mjs — pins the manifest's `dm_screen` block, which
// tells Chronicle's DM Screen what to show for each hero and where the
// conditions live. Chronicle validates the block at load time
// (internal/systems/manifest_dm_screen.go) and a bad block fails the whole
// package, so the rules are mirrored here. The block must also point at
// fields the character preset really has and at a category the data really
// fills, or the screen silently shows nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const block = manifest.dm_screen;

// Mirrors Chronicle's validateDMScreen.
const MAX_METERS = 6;
const FIELD_KEY = /^[a-z0-9_]+$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const characterPreset = (manifest.entity_presets || []).find((p) => p.category === 'character');
const sheetFields = new Set((characterPreset?.fields || []).map((f) => f.key));

test('dm_screen block is present', () => {
  assert.ok(block && typeof block === 'object', 'manifest.dm_screen is missing');
});

test('party meters pass Chronicle validation and name real sheet fields', () => {
  assert.ok(Array.isArray(block.party) && block.party.length > 0, 'no party meters');
  assert.ok(block.party.length <= MAX_METERS, `more than ${MAX_METERS} meters`);
  for (const m of block.party) {
    assert.ok(m.label || m.label_field, `meter ${JSON.stringify(m)} has no label or label_field`);
    for (const key of ['current', 'max', 'label_field']) {
      if (m[key] === undefined) continue;
      assert.match(m[key], FIELD_KEY, `${key} "${m[key]}" is not a field key`);
      assert.ok(sheetFields.has(m[key]), `${key} "${m[key]}" is not a field of the character preset`);
    }
    assert.ok(m.current, `meter ${JSON.stringify(m)} has no current field`);
    if (m.warn_below !== undefined) {
      assert.ok(m.warn_below >= 0 && m.warn_below <= 1, `warn_below ${m.warn_below} is outside 0..1`);
    }
  }
});

test('hero subtitle and conditions name real sheet fields', () => {
  for (const key of ['hero_subtitle', 'hero_conditions']) {
    if (block[key] === undefined) continue;
    assert.match(block[key], FIELD_KEY, `${key} "${block[key]}" is not a field key`);
    assert.ok(sheetFields.has(block[key]), `${key} "${block[key]}" is not a field of the character preset`);
  }
});

test('conditions point at a declared category whose data has conditions', () => {
  const c = block.conditions;
  assert.match(c.category, SLUG);
  assert.equal(Boolean(c.property), Boolean(c.value), 'property and value must be set together');
  assert.ok(manifest.categories.some((cat) => cat.slug === c.category), `category "${c.category}" is not declared`);
  const items = JSON.parse(readFileSync(join(root, 'data', `${c.category}.json`), 'utf8'));
  const matches = items.filter((i) => !c.property || i.properties?.[c.property] === c.value);
  assert.ok(matches.length > 0, 'no data entry matches the conditions filter');
});

// Winded and Dying are filed as combat states, not conditions, yet a table
// looks them up as often; `also` lists them by slug, so each must exist.
test('conditions also names real entries, Winded and Dying among them', () => {
  const c = block.conditions;
  const items = JSON.parse(readFileSync(join(root, 'data', `${c.category}.json`), 'utf8'));
  const slugs = new Set(items.map((i) => i.slug));
  assert.ok(Array.isArray(c.also) && c.also.length <= 12, 'also must be a list of at most 12');
  for (const s of c.also) assert.ok(slugs.has(s), `also names "${s}", which is not in ${c.category}.json`);
  for (const s of ['winded', 'dying']) assert.ok(c.also.includes(s), `${s} is missing from the rules list`);
});

// Chronicle's "Waiting for you" says a page is unfinished while one of these is
// blank. Mirrors validateReady in Chronicle's manifest_ready.go.
test('what a hero and a creature need before play names real fields', () => {
  const creature = (manifest.entity_presets || []).find((p) => p.category === 'creature');
  const has = { hero: sheetFields, creature: new Set((creature?.fields || []).map((f) => f.key)) };
  assert.deepEqual(Object.keys(block.ready).sort(), ['creature', 'hero']);
  for (const [kind, needs] of Object.entries(block.ready)) {
    assert.ok(needs.length > 0, kind);
    for (const n of needs) {
      assert.ok(n.label, `${kind}: ${n.field} has no label`);
      assert.ok(has[kind].has(n.field), `${kind}: "${n.field}" is not a field of its preset`);
    }
  }
});

// Mirrors Chronicle's validateFight: the Fight tab runs Draw Steel's round
// from this block, so it must name rules Chronicle knows and fields the hero
// and creature presets really have.
test('fight block passes Chronicle validation and names real fields', () => {
  const f = block.fight;
  assert.ok(f && typeof f === 'object', 'dm_screen.fight is missing');
  assert.equal(f.turns, 'sides');
  const creaturePreset = (manifest.entity_presets || []).find((p) => p.slug === 'drawsteel-creature');
  const creatureFields = new Set((creaturePreset?.fields || []).map((x) => x.key));
  for (const [name, p] of [['director_pool', f.director_pool], ['party_pool', f.party_pool]]) {
    assert.ok(p.label && p.label.length <= 40, `${name} needs a short label`);
    assert.ok(['heroes', 'average', undefined].includes(p.start), `${name} start "${p.start}" is not one Chronicle knows`);
    assert.equal(Boolean(p.start_field), p.start === 'average', `${name} start_field goes only with start "average"`);
    if (p.start_field) assert.ok(sheetFields.has(p.start_field), `${name} start_field "${p.start_field}" is not a hero field`);
    assert.ok([undefined, 'heroes_plus_round'].includes(p.grow), `${name} grow "${p.grow}" is not one Chronicle knows`);
  }
  for (const key of ['creature_stamina', 'organization']) {
    assert.match(f[key], FIELD_KEY);
    assert.ok(creatureFields.has(f[key]), `${key} "${f[key]}" is not a creature field`);
  }
  assert.ok(f.villain_actions >= 1 && f.villain_actions <= 9);
});

// The organizations it names must be ones the shipped creatures use, or a
// squad or a villain's actions would never show.
test('fight squads and villains are organizations the creatures use', () => {
  const f = block.fight;
  const orgs = new Set();
  for (const file of ['monsters.json', 'creatures.json']) {
    for (const e of JSON.parse(readFileSync(join(root, 'data', file), 'utf8'))) {
      const o = e.properties && e.properties.organization;
      if (typeof o === 'string') orgs.add(o.toLowerCase());
    }
  }
  for (const o of [...f.squads, ...f.villains]) {
    assert.equal(o, o.toLowerCase(), `"${o}" must be lower case; Chronicle compares in lower case`);
    assert.ok(orgs.has(o), `no creature has organization "${o}"`);
  }
});

// Mirrors Chronicle's validateRespite and validateAward: the DM Screen's
// "Take a respite" refills and banks these hero fields, and "Award a
// victory" adds to one, so each must be a field the hero sheet has.
test('respite and award pass Chronicle validation and name real hero fields', () => {
  const r = block.respite;
  assert.ok(r && typeof r === 'object', 'dm_screen.respite is missing');
  assert.ok(r.refill.length > 0 && r.refill.length <= 8);
  const written = new Set();
  const claim = (key) => {
    assert.match(key, FIELD_KEY);
    assert.ok(sheetFields.has(key), `"${key}" is not a hero field`);
    assert.ok(!written.has(key), `"${key}" is written twice`);
    written.add(key);
  };
  for (const f of r.refill) {
    assert.ok(f.label && f.label.length <= 40, 'each refill needs a short label');
    claim(f.current);
    assert.ok(sheetFields.has(f.max) && f.max !== f.current, `refill ${f.label} needs its own max field`);
  }
  assert.ok(r.bank.from_label && r.bank.into_label, 'the bank needs both labels');
  claim(r.bank.from);
  claim(r.bank.into);
  assert.ok(Number.isInteger(r.days) && r.days >= 0 && r.days <= 7);
  // A respite is 24 hours in Draw Steel: Stamina and Recoveries back to
  // full, and Victories become XP.
  assert.deepEqual(r.refill.map((f) => f.current), ['stamina_current', 'recoveries']);
  assert.deepEqual([r.bank.from, r.bank.into], ['victories', 'xp']);

  const a = block.award;
  assert.ok(a.label && a.label.length <= 40);
  assert.ok(sheetFields.has(a.field), `award field "${a.field}" is not a hero field`);
  assert.equal(a.field, r.bank.from, 'the award adds to the number the respite banks');
});
