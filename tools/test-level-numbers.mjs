// test-level-numbers.mjs — what a level adds to a hero's numbers: the
// manifest's declaration reads properties the data has, every class raises its
// characteristics at 4th, 7th and 10th level, and each increase says what the
// text beside it says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const manifest = load('manifest.json');
const preset = manifest.entity_presets.find((p) => p.creator_numbers);
const levels = preset.creator_numbers.levels;
const numeric = new Set(preset.fields.filter((f) => f.type === 'number').map((f) => f.key));
const features = load('data/class-features.json');
const classes = load('data/classes.json');
const ancestries = load('data/ancestries.json');

test('the declaration names number fields and properties the data has', () => {
  const files = { class: classes, kit: load('data/kits.json') };
  for (const p of levels.parts) {
    assert.ok(numeric.has(p.field), p.field);
    for (const e of files[p.step]) assert.equal(typeof e.properties[p.property], 'number', e.slug + ' ' + p.property);
  }
  for (const f of levels.follow) assert.ok(numeric.has(f.field) && numeric.has(f.of), f.field);
});

// Without a level on its sheet, a hero offered level 3 would gain that level's
// Stamina and none of level 2's.
test('a new hero starts with level 1 on the sheet', () => {
  const sum = preset.creator_numbers.sums.find((s) => s.fields.includes('level'));
  assert.deepEqual(sum, { fields: ['level'], parts: [{ value: 1 }] });
  assert.ok(numeric.has('level'));
});

test('every class raises its characteristics at 4th, 7th and 10th level', () => {
  const kind = 'characteristic increase';
  assert.ok(levels.feature_kinds.includes(kind));
  for (const c of classes) {
    const own = features.filter((f) => f.properties.class === c.slug && f.properties.kind === kind);
    assert.deepEqual(own.map((f) => f.properties.level).sort((a, b) => a - b), [4, 7, 10], c.slug);
    for (const f of own) {
      const [first, pick] = f.properties.increases;
      if (f.properties.level === 7) { assert.deepEqual([first.by, first.max, first.fields.length], [1, 4, 5]); continue; }
      const top = f.properties.level === 4 ? 3 : 5;
      assert.equal(first.to, top);
      assert.deepEqual(first.fields, c.properties.primary_characteristics.map((n) => n.toLowerCase()), f.slug);
      assert.equal(!!pick, /one of your characteristic scores/.test(f.description), f.slug);
      if (pick) assert.deepEqual([pick.choose, pick.by, pick.max], [1, 1, top]);
    }
  }
});

test('an increase of Stamina matches its text, and no such text goes without one', () => {
  const traits = ancestries.flatMap((a) => a.properties.purchased_traits || []).map((t) => ({ name: t.name, description: t.description, increases: t.increases }));
  const items = features.map((f) => ({ name: f.name, description: f.description || '', increases: f.properties.increases })).concat(traits);
  let seen = 0;
  for (const it of items) {
    const says = /\+(\d+) bonus to Stamina|Your Stamina increases by (\d+)/.exec(it.description);
    const has = (it.increases || []).filter((r) => r.fields.includes('stamina_max'));
    assert.equal(has.length > 0, !!says, it.name);
    if (!says) continue;
    seen++;
    assert.equal(has[0].by, Number(says[1] || says[2]), it.name);
    if (/4th, 7th, and 10th/.test(it.description)) assert.deepEqual(has[0].at.slice(1), [4, 7, 10], it.name);
  }
  assert.ok(seen >= 10, String(seen));
});

test('a solo takes two turns a round', () => {
  assert.deepEqual(manifest.dm_screen.fight.two_turns, ['solo']);
});
