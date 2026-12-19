// test-companion-follows-hero.mjs — pins the manifest's `companion_follows_hero`
// block, which tells Chronicle that a tied Beastheart companion is served its
// hero's Stamina (the companion's stat block says "= yours"). Chronicle ignores
// a malformed block rather than rejecting the package, so a typo here would
// silently leave companions on stale numbers; the block must name keys the
// hero and creature presets really declare, with the right value shapes.
//
// Run: `node --test tools/test-companion-follows-hero.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const rules = manifest.companion_follows_hero;

const preset = (category) => (manifest.entity_presets || []).find((p) => p.category === category);
const fieldsOf = (category) => new Map((preset(category)?.fields || []).map((f) => [f.key, f]));
const heroFields = fieldsOf('character');
const creatureFields = fieldsOf('creature');
const classes = JSON.parse(readFileSync(join(root, 'data', 'classes.json'), 'utf8'));

// Mirrors Chronicle's bounds (internal/systems/manifest_companion_follow.go).
const MAX_RULES = 16;
const MAX_COPIES = 16;
const MAX_KEY = 64;

test('companion_follows_hero is a bounded list of rules', () => {
  assert.ok(Array.isArray(rules) && rules.length > 0, 'manifest.companion_follows_hero is missing');
  assert.ok(rules.length <= MAX_RULES);
  for (const r of rules) {
    assert.ok(Array.isArray(r.copies) && r.copies.length > 0 && r.copies.length <= MAX_COPIES);
  }
});

test('each rule names a real hero class field and a real class', () => {
  for (const r of rules) {
    assert.ok(heroFields.has(r.hero_class_field), `hero field "${r.hero_class_field}" is not on the character preset`);
    assert.ok(typeof r.hero_class_value === 'string' && r.hero_class_value.trim() !== '');
    assert.ok(
      classes.some((c) => c.name.toLowerCase() === r.hero_class_value.trim().toLowerCase()),
      `"${r.hero_class_value}" is not a class in data/classes.json`
    );
  }
});

test('each copy reads a numeric hero field and fills a numeric creature field', () => {
  for (const r of rules) {
    for (const c of r.copies) {
      for (const k of [c.hero_field, c.companion_field]) {
        assert.ok(typeof k === 'string' && k.length > 0 && k.length <= MAX_KEY, `bad key ${JSON.stringify(k)}`);
      }
      assert.equal(heroFields.get(c.hero_field)?.type, 'number', `hero field "${c.hero_field}" is not a number field`);
      assert.equal(creatureFields.get(c.companion_field)?.type, 'number', `creature field "${c.companion_field}" is not a number field`);
      assert.ok(c.half === undefined || typeof c.half === 'boolean');
    }
  }
});

test('Stamina follows whole and Winded follows as half, rounded down', () => {
  const copies = rules.flatMap((r) => r.copies);
  const stamina = copies.find((c) => c.companion_field === 'stamina');
  const winded = copies.find((c) => c.companion_field === 'winded');
  assert.equal(stamina?.hero_field, 'stamina_max');
  assert.ok(!stamina.half, 'Stamina is copied as it is');
  assert.equal(winded?.hero_field, 'stamina_max');
  assert.equal(winded.half, true, 'Winded is half the Stamina; the editor floors it too');
});

test('the creature page figures the rule overrides are the formula ones', () => {
  // Stamina and Winded are the two creature fields marked as formula figures:
  // the follow rule supplies them from the hero instead, so it must not touch
  // any field a director sets by hand (current Stamina, speed).
  const overridden = new Set(rules.flatMap((r) => r.copies.map((c) => c.companion_field)));
  for (const k of overridden) {
    assert.equal(creatureFields.get(k)?.formula, true, `"${k}" is not a formula figure`);
  }
  assert.ok(!overridden.has('stamina_current'), 'current Stamina is play state and must never follow');
});
