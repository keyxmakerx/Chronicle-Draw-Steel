// test-malice-features.mjs — pins data/malice-features.json: every group
// matches a monsters.json group, costs are real numbers, and the file keeps
// the fields the reference browser and the Director's tools read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => JSON.parse(readFileSync(join(root, 'data', f), 'utf8'));
const features = load('malice-features.json');
const groups = new Set(load('monsters.json').map((m) => m.properties.group));

test('the file is a non-empty array of ReferenceItems', () => {
  assert.ok(Array.isArray(features) && features.length > 0);
  for (const f of features) {
    for (const k of ['slug', 'name', 'source']) {
      assert.equal(typeof f[k], 'string', f.slug + ' needs ' + k);
      assert.ok(f[k].length > 0, f.slug + ' has empty ' + k);
    }
    assert.ok(f.description && f.description.trim(), f.slug + ' has no rules text');
    assert.equal(typeof f.properties, 'object', f.slug);
    assert.match(f.source, /Monsters Book/, f.slug);
  }
});

test('slugs are unique', () => {
  const slugs = features.map((f) => f.slug);
  assert.equal(new Set(slugs).size, slugs.length);
});

test('every non-empty group exists in monsters.json', () => {
  for (const f of features) {
    const g = f.properties.group;
    assert.equal(typeof g, 'string', f.slug);
    if (g !== '') assert.ok(groups.has(g), f.slug + ': unknown group ' + g);
  }
});

test('costs are positive numbers and cost_text agrees with them', () => {
  for (const f of features) {
    const { cost, cost_text: text } = f.properties;
    assert.equal(typeof cost, 'number', f.slug);
    assert.ok(Number.isFinite(cost) && cost > 0, f.slug + ' cost');
    if (text !== undefined) {
      assert.ok(text.startsWith(String(cost)), f.slug + ': cost_text "' + text + '" does not start with ' + cost);
    }
  }
});

test('ability fields have the types monsters.json uses', () => {
  for (const f of features) {
    const p = f.properties;
    if ('keywords' in p) assert.ok(Array.isArray(p.keywords) && p.keywords.every((k) => typeof k === 'string'), f.slug);
    for (const k of ['action_type', 'distance', 'target', 'power_roll', 'tier1', 'tier2', 'tier3', 'effect', 'trigger']) {
      if (k in p) assert.equal(typeof p[k], 'string', f.slug + ' ' + k);
    }
    if ('tier1' in p || 'tier2' in p || 'tier3' in p) {
      assert.ok(p.tier1 && p.tier2 && p.tier3, f.slug + ' has a partial power-roll table');
    }
  }
});

test('basic features exist for every monster', () => {
  const basic = features.filter((f) => f.properties.group === '');
  assert.ok(basic.length >= 2);
});
