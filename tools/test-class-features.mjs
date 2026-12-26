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
const CLASSES = ['beastheart', 'censor', 'conduit', 'elementalist', 'fury', 'null', 'shadow', 'summoner', 'tactician', 'talent', 'troubadour'];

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

const bySlug = new Map(features.map((f) => [f.slug, f]));
const groups = (file) => new Set(load(file).map((x) => x.properties.group));

test('asks name only what the package has', () => {
  const known = { perk: groups('perks.json'), skill: groups('skills.json') };
  for (const f of features) {
    for (const a of f.properties.asks || []) {
      const at = `${f.slug}: ${JSON.stringify(a)}`;
      assert.ok(['perk', 'skill', 'ability', 'feature'].includes(a.kind), at);
      assert.ok(f.properties.level >= 2, `${at}: level 1 is the hero creator's`);
      for (const g of a.groups || []) assert.ok(known[a.kind].has(g), at);
      const from = a.from || (a.kind === 'ability' ? f.properties.grants_abilities : []);
      if (a.kind === 'ability') assert.ok(from.length > 0 && from.every((s) => abilities.has(s)), at);
      if (a.kind === 'feature') {
        assert.ok(from.length > 1, at);
        for (const s of from) assert.equal(bySlug.get(s)?.properties.class, f.properties.class, `${at}: ${s}`);
      }
    }
  }
});

test('every choice past level 1 is asked, as its text says', () => {
  for (const f of features) {
    const { kind, level, asks = [] } = f.properties;
    if (level < 2) continue;
    if (kind === 'ability choice') assert.deepEqual(asks.map((a) => a.kind), ['ability'], f.slug);
    if (kind !== 'perk or skill') continue;
    const text = f.description.toLowerCase();
    assert.deepEqual(asks.map((a) => a.kind), ['perk', 'skill'].filter((k) => new RegExp(`\\b${k} of your choice`).test(text)), f.slug);
    const named = [...text.split('perk')[0].matchAll(/crafting|exploration|interpersonal|intrigue|lore|supernatural/g)].map((m) => m[0]).sort();
    const perk = asks.find((a) => a.kind === 'perk');
    if (perk) assert.deepEqual((perk.groups || []).map((g) => g.toLowerCase()).sort(), named, f.slug);
  }
});

test('an ability choice is filed under the subclass its abilities belong to', () => {
  const subclassOf = new Map(load('abilities.json').map((a) => [a.slug, a.properties.subclass || '']));
  for (const f of features.filter((x) => x.properties.kind === 'ability choice')) {
    const words = new Set(f.properties.grants_abilities.map((s) => subclassOf.get(s)));
    if (words.size !== 1 || words.has('')) continue;
    assert.ok(f.properties.subclass.includes([...words][0]), `${f.slug}: ${[...words][0]}`);
  }
});
