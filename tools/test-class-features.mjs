// Pins data/class-features.json: every class covered at each level, every
// referenced ability and subclass real, required root fields present.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => JSON.parse(readFileSync(join(root, 'data', f), 'utf8'));
const features = load('class-features.json');
const classes = new Map(load('classes.json').map((c) => [c.slug, c]));
const abilities = new Set(load('abilities.json').map((a) => a.slug));
const KINDS = new Set(['feature', 'domain feature', 'option', 'choice', 'ability choice', 'characteristic increase', 'perk or skill']);
// Beastheart and Summoner chapters carry no feature text yet.
const CLASSES = ['censor', 'conduit', 'elementalist', 'fury', 'null', 'shadow', 'tactician', 'talent', 'troubadour'];

test('required root fields and unique slugs', () => {
  const seen = new Set();
  for (const f of features) {
    for (const k of ['slug', 'name', 'description', 'source']) {
      assert.equal(typeof f[k], 'string', `${f.slug}: ${k}`);
      assert.ok(f[k].length > 0, `${f.slug}: empty ${k}`);
    }
    assert.ok(!seen.has(f.slug), `duplicate slug ${f.slug}`);
    seen.add(f.slug);
    assert.ok(KINDS.has(f.properties.kind), `${f.slug}: kind ${f.properties.kind}`);
    assert.equal(typeof f.properties.subclass, 'string', `${f.slug}: subclass`);
    assert.ok(Number.isInteger(f.properties.level) && f.properties.level >= 1 && f.properties.level <= 10, `${f.slug}: level`);
  }
});

test('every class has entries at every level 1-10', () => {
  for (const c of CLASSES) {
    for (let lv = 1; lv <= 10; lv++) {
      assert.ok(features.some((f) => f.properties.class === c && f.properties.level === lv), `${c} level ${lv}`);
    }
  }
  for (const f of features) assert.ok(CLASSES.includes(f.properties.class), `${f.slug}: class`);
});

test('grants_abilities slugs exist in abilities.json', () => {
  for (const f of features) {
    for (const s of f.properties.grants_abilities || []) assert.ok(abilities.has(s), `${f.slug}: ${s}`);
  }
});

test('named subclasses exist in classes.json', () => {
  for (const f of features) {
    const sub = f.properties.subclass;
    if (!sub) continue;
    const names = classes.get(f.properties.class).properties.subclasses.map((s) => s.name);
    assert.ok(names.includes(sub), `${f.slug}: ${sub}`);
  }
});
