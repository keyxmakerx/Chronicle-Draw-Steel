// test-foundry-hero-lists.mjs — pins how the hero's skills, languages, perks, features
// and bought ancestry traits map to Foundry, so Chronicle Sync writes them to
// the hero as well as reading them. The shapes are the ones the module reads
// (its `_set-fields.mjs` and `_list-items.mjs`) and Draw Steel 1.1 stores:
// skills and languages as sets of keys of `CONFIG.DRAW_STEEL.skills.list` and
// `CONFIG.DRAW_STEEL.languages`; perks and traits as embedded items, a bought
// trait being an `ancestryTrait` with `system.points` (a signature trait has
// none). `ancestry_choices_json` is the field Chronicle's sheet and hero
// creator save bought traits in, a JSON list of names.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const hero = manifest.entity_presets.find((p) => p.slug === 'drawsteel-character');
const field = (key) => hero.fields.find((f) => f.key === key);

test('skills and languages are written to Foundry as sets of the system\'s keys', () => {
  for (const [key, path, choices] of [
    ['skills_json', 'system.skills.value', 'DRAW_STEEL.skills.list'],
    ['languages_json', 'system.biography.languages', 'DRAW_STEEL.languages'],
  ]) {
    const f = field(key);
    assert.equal(f.foundry_path, path, key);
    assert.equal(f.foundry_format, 'set', `${key} converts as a set`);
    assert.equal(f.foundry_choices, choices, `${key} names become these keys`);
    assert.notEqual(f.foundry_writable, false, `${key} is written to Foundry`);
  }
});

test('perks are written to Foundry as perk items', () => {
  const f = field('perks_json');
  assert.equal(f.foundry_collection, 'items');
  assert.deepEqual(f.foundry_item_type, ['perk']);
  assert.equal(f.foundry_writable, true);
  assert.equal(f.foundry_item_fields.name, 'name');
});

test('bought ancestry traits map both ways as the list of names Chronicle keeps', () => {
  const f = field('ancestry_choices_json');
  assert.ok(f, 'the field is declared');
  assert.equal(f.type, 'string');
  assert.equal(f.json_list, true);
  assert.equal(f.foundry_collection, 'items');
  assert.deepEqual(f.foundry_item_type, ['ancestryTrait']);
  assert.equal(f.foundry_format, 'names', 'sent as names, not objects');
  assert.deepEqual(f.foundry_item_fields, { name: 'name', points: 'system.points' }, 'only traits with points were bought');
  assert.equal(f.foundry_writable, true);
  assert.ok(!f.play && !f.creator, 'not a hero builder step of its own');
});

test('features are written to Foundry as feature items, so one gained at level-up reaches the hero', () => {
  const f = field('features_json');
  assert.equal(f.foundry_collection, 'items');
  assert.deepEqual(f.foundry_item_type, ['feature']);
  // Without this the module only reads the list, and its next push sends
  // Foundry's copy over the feature Chronicle added.
  assert.equal(f.foundry_writable, true);
  assert.notEqual(f.foundry_item_single, true);
  assert.notEqual(f.foundry_format, 'names', 'pushed as full objects, as before');
  assert.equal(f.foundry_item_fields.name, 'name');
  assert.equal(f.foundry_item_fields.description, 'system.description.value');
  assert.match(f.format, /added to the hero/);
});

test('the class step says its entries may carry a level table, up to level 10, raising only the sheet\'s own numbers', () => {
  const levels = field('class').creator.levels;
  assert.equal(levels.max, 10);
  assert.ok(levels.stats.includes('stamina_max'), 'Stamina is raised by its sheet key');
  // Chronicle drops a name that is not a number field, and skips an increase
  // of a stat the sheet lacks, so every name here must be a real number.
  for (const key of levels.stats) assert.equal(field(key)?.type, 'number', key);
  assert.ok(!levels.stats.includes('level'));
  // The words a level asks for are checked against the package's own files.
  assert.deepEqual(levels.lists, { skill: 'skills', perk: 'perks', ability: 'abilities' });
  for (const base of Object.values(levels.lists)) assert.ok(existsSync(new URL(`../data/${base}.json`, import.meta.url)), base);
});

test('titles are written to Foundry as title items', () => {
  const f = field('titles_json');
  assert.equal(f.foundry_collection, 'items');
  assert.deepEqual(f.foundry_item_type, ['title']);
  assert.equal(f.foundry_writable, true);
  assert.equal(f.foundry_item_fields.echelon, 'system.echelon');
  assert.equal(f.foundry_item_fields.story, 'system.story');
});

test('abilities are written to Foundry as ability items, and the creature preset\'s abilities are not', () => {
  const f = field('abilities_json');
  assert.equal(f.foundry_collection, 'items');
  assert.deepEqual(f.foundry_item_type, ['ability']);
  assert.equal(f.foundry_writable, true);
  assert.notEqual(f.foundry_format, 'names', 'pushed as full objects, as before');
  assert.notEqual(f.foundry_item_single, true);
  assert.equal(f.foundry_item_fields.name, 'name');
  // What the module reads when it makes an ability.
  for (const key of ['type', 'category', 'cost', 'keywords', 'powerRollChars', 'trigger', 'effects', 'story', 'damageDisplay']) {
    assert.ok(f.foundry_item_fields[key], `${key} is projected`);
  }
  assert.match(f.format, /added to the hero/);
  const creature = manifest.entity_presets.find((p) => p.slug === 'drawsteel-creature').fields.find((x) => x.key === 'abilities_json');
  assert.equal(creature.foundry_collection, undefined, 'a creature\'s abilities keep their own text format');
  assert.equal(creature.foundry_writable, undefined);
});

test('a campaign\'s own class is written onto a Foundry class item: its Stamina, Recoveries and resource', () => {
  // The paths are Draw Steel 1.3's class model: `stamina.starting`,
  // `stamina.level`, `recoveries` and `primary`. Mapping the entry at all is
  // what tells Chronicle Sync to make the class, with its level table as the
  // class's level-up steps.
  assert.deepEqual(field('class').foundry_entry_fields, {
    starting_stamina: { path: 'system.stamina.starting', format: 'number' },
    stamina_per_level: { path: 'system.stamina.level', format: 'number' },
    recoveries: { path: 'system.recoveries', format: 'number' },
    heroic_resource: { path: 'system.primary', format: 'text' },
  });
  const classes = JSON.parse(readFileSync(join(root, 'data', 'classes.json'), 'utf8'));
  for (const key of Object.keys(field('class').foundry_entry_fields)) {
    assert.ok(classes.every((c) => c.properties[key] != null), `every printed class has ${key}, so a homemade one is asked for it`);
  }
});
