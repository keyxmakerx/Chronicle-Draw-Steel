// test-rules-block.mjs - pins the manifest's `rules` block, the single home of
// the core roll numbers, against the crafting block Chronicle versions older
// than the rules block still read, against the crits block, and against what
// the book and the rules glossary say. A drift in any of them fails here
// instead of showing up as two different answers at the table.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const glossary = JSON.parse(read('data/rules-glossary.json'));
const basics = read('book/chapters/basics.yaml');
const rules = manifest.rules;

test('the rules block is the power roll, in the shape Chronicle validates', () => {
  assert.ok(rules && rules.roll, 'manifest has no rules.roll');
  const r = rules.roll;
  assert.equal(r.dice, '2d10');
  assert.equal(r.edge, 2);
  assert.equal(r.bane, -2);
  assert.equal(r.double_shifts_tier, true);
  // Chronicle: tiers 2 to 6, numbered from 1, no min on the lowest, no max on
  // the highest, each min one past the max below.
  assert.deepEqual(r.tiers, [
    { tier: 1, max: 11 },
    { tier: 2, min: 12, max: 16 },
    { tier: 3, min: 17 },
  ]);
  r.tiers.forEach((t, i) => {
    assert.equal(t.tier, i + 1);
    if (i === 0) assert.ok(!('min' in t));
    else assert.equal(t.min, r.tiers[i - 1].max + 1);
    if (i === r.tiers.length - 1) assert.ok(!('max' in t));
  });
  // A natural total is the dice alone: 2d10 runs 2 to 20.
  assert.ok(r.crit.natural_min >= 2 && r.crit.natural_min <= 20);
  assert.ok(r.crit.tier >= 1 && r.crit.tier <= r.tiers.length);
  assert.deepEqual(Object.keys(rules).sort(), ['characteristics', 'roll']);
});

test('the crafting block repeats the rules block exactly, so an older Chronicle rolls the same', () => {
  const c = manifest.crafting;
  const r = rules.roll;
  assert.equal(c.dice, r.dice);
  assert.equal(c.edge, r.edge);
  assert.equal(c.bane, r.bane);
  assert.deepEqual(c.tiers, [r.tiers[0].max, r.tiers[1].max]);
  assert.deepEqual(c.characteristics, rules.characteristics);
});

test('the crit agrees with the crits block and the tests table', () => {
  const r = rules.roll;
  const crit = manifest.crits.find((x) => x.dice === r.dice && x.judge === 'total');
  assert.ok(crit, 'no total-judged crit on the rules dice');
  const top = 20; // 2d10 runs 2 to 20
  assert.deepEqual(crit.succ, [...Array(top - r.crit.natural_min + 1)].map((_, i) => r.crit.natural_min + i));
  assert.deepEqual(manifest.crafting.tests.critical, crit.succ);
  assert.equal(manifest.crafting.tests.skill, r.edge, 'a skill adds what an edge does');
});

test('the characteristics are the five of the book, in order, and number fields of the sheet', () => {
  const keys = rules.characteristics.map((s) => s.key);
  assert.deepEqual(keys, ['might', 'agility', 'reason', 'intuition', 'presence']);
  assert.match(read('book/chapters/making-a-hero.yaml').replace(/\s+/g, ' '), /\(Might, Agility, Reason, Intuition, Presence\)/);
  const sheet = manifest.entity_presets.find((p) => p.slug === 'drawsteel-character');
  const numbers = new Set(sheet.fields.filter((f) => f.type === 'number').map((f) => f.key));
  for (const s of rules.characteristics) {
    assert.ok(numbers.has(s.key), `${s.key} is not a number field on the character sheet`);
    assert.match(s.label, /^\p{L}[\p{L}\p{N} '’.-]*$/u);
    assert.ok([...s.label].length <= 40);
  }
});

test('the book and the glossary say the same numbers', () => {
  const r = rules.roll;
  const [t1, t2, t3] = r.tiers;
  // The Basics chapter's roll block: the bands the reader tries.
  assert.match(basics, new RegExp(`bands:\\s*\\n\\s*- max: ${t1.max}\\n(?:.*\\n){2}\\s*- max: ${t2.max}\\n`));
  assert.match(basics, new RegExp(`${t1.max} or lower`));
  assert.match(basics, new RegExp(`${t2.min} to ${t2.max}`));
  assert.match(basics, new RegExp(`${t3.min} or higher`));
  assert.match(basics, new RegExp(`natural ${r.crit.natural_min} or 20 is always a tier ${r.crit.tier}`));
  assert.match(basics, new RegExp(`adds ${r.edge} to the roll`));
  assert.match(basics, new RegExp(`takes ${-r.bane} away`));
  assert.match(basics.replace(/\s+/g, ' '), /Two or more edges make a \*\*double edge\*\*: you add nothing, but the outcome rises one tier/);
  const text = (slug) => glossary.find((e) => e.slug === slug).description;
  assert.match(text('power-roll'), new RegExp(`${t1.max} or lower \\(Tier 1\\), ${t2.min}-${t2.max} \\(Tier 2\\), ${t3.min}\\+ \\(Tier 3\\)`));
  assert.match(text('power-roll'), new RegExp(`natural ${r.crit.natural_min} or 20 is always a Tier ${r.crit.tier}`));
  assert.match(text('edge'), new RegExp(`\\+${r.edge}`));
  assert.match(text('bane'), new RegExp(`[−-]${-r.bane}`));
});
