#!/usr/bin/env node
/**
 * The hands-on hero creator's block (`creator_build`) and the class pictures:
 * generated from the data, every name one the creator offers, every limit
 * Chronicle checks kept, and every picture there.
 *
 * Run: `node --test tools/test-hero-build.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const manifest = read('manifest.json');
const preset = manifest.entity_presets.find((p) => p.slug === 'drawsteel-character');
const build = preset.creator_build;
const classes = read('data/classes.json'), kits = read('data/kits.json').map((k) => k.name);
const names = (f) => read('data/' + f + '.json').map((x) => x.name);

test('the block is what the data gives, and opens the character sheet', () => {
  execFileSync(process.execPath, [join(root, 'tools/build-hero-build.mjs'), '--check'], { stdio: 'pipe' });
  assert.ok(manifest.widgets.some((w) => w.slug === build.sheet));
});

test('every suggestion is one its entry allows, within its counts', () => {
  const steps = { class: classes, culture: read('data/cultures.json'), career: read('data/careers.json') };
  for (const [step, list] of Object.entries(build.suggest)) {
    for (const [name, sug] of Object.entries(list)) {
      const p = steps[step].find((e) => e.name === name).properties;
      for (const [kind, picks] of Object.entries(sug)) {
        const where = `${name}: ${kind}`;
        assert.ok(picks.length > 0 && picks.length <= 24 && new Set(picks).size === picks.length, where);
        if (kind === 'subclass') { assert.equal(picks.length, p.subclass_count || 1, where); picks.forEach((x) => assert.ok(p.subclasses.some((s) => s.name === x), x)); continue; }
        if (kind === 'kit') { assert.equal(picks.length, p.kits, where); picks.forEach((x) => assert.ok(kits.includes(x), x)); continue; }
        const open = p.pick_grants.filter((g) => (g.kind || 'skill') === kind).flatMap((g) => g.options || []).map((o) => o.name);
        picks.forEach((x) => assert.ok(open.includes(x), `${where}: ${x}`));
      }
    }
  }
});

test('a class that uses no kit suggests none', () => {
  for (const c of classes) if (!c.properties.kits) assert.equal(build.suggest.class[c.name].kit, undefined, c.name);
});

test('the quick build fills each class\'s abilities, or all the book names', () => {
  const short = classes.filter((c) => {
    const want = c.properties.pick_grants.filter((g) => g.kind === 'ability').reduce((n, g) => n + (g.count || 0), 0);
    return build.suggest.class[c.name].ability.length < want;
  }).map((c) => c.name);
  assert.deepEqual(short, []);
});

test('every list entry has a sign', () => {
  const want = { ancestry: names('ancestries'), career: names('careers'), culture: names('cultures'), subclass: classes.flatMap((c) => c.properties.subclasses.map((s) => s.name)) };
  for (const [step, list] of Object.entries(want)) for (const n of list) assert.match(build.icons[step][n] || '', /^[a-z0-9]+(-[a-z0-9]+){0,5}$/, n);
  const aspects = names('culture-aspects');
  for (const step of ['culture_environment', 'culture_organization', 'culture_upbringing']) for (const n of Object.keys(build.icons[step])) assert.ok(aspects.includes(n), n);
});

test('each class has its two pictures, as Chronicle takes them', () => {
  const hp = manifest.hero_pictures, used = [];
  assert.deepEqual(Object.keys(hp.pictures).sort(), classes.map((c) => c.name).sort());
  for (const p of [hp.none, ...Object.values(hp.pictures)]) {
    for (const f of [p.file, p.small]) {
      assert.match(f, /^pictures\/[a-z0-9-]+\.webp$/);
      assert.ok(statSync(join(root, f)).size <= 512 * 1024, f);
      assert.equal(readFileSync(join(root, f)).toString('latin1', 8, 12), 'WEBP', f);
      used.push(f.slice('pictures/'.length));
    }
    const nums = Object.values(p.motion).flat(2).filter((v) => typeof v === 'number');
    assert.ok(nums.every((n) => n >= 0 && n <= 2), p.file);
  }
  assert.deepEqual(readdirSync(join(root, 'pictures')).sort(), used.sort(), 'no picture lies unused');
});
