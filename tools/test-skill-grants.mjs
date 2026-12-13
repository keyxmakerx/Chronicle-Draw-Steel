// skill_grants is the hero creator's reading of each pick's skill rule: it
// must match the rule (as many skills as the quick build names, and every
// quick-build skill among what it gives or offers) and be what
// tools/build-skill-grants.mjs writes from the shipped text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAll } from './build-skill-grants.mjs';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const qb = (s) => String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const total = (gs) => gs.reduce((n, g) => n + (g.gives ? g.gives.length : g.count), 0);
const names = (gs) => new Set(gs.flatMap((g) => (g.gives || g.options).map((o) => o.name.toLowerCase())));

test('every grant matches its quick build', () => {
  const skills = new Set(load('skills.json').map((s) => s.slug));
  for (const [file, key] of [['classes.json', 'skills_quick_build'], ['careers.json', 'skills_quick_build'], ['cultures.json', 'skill_options_quick_build'], ['culture-aspects.json', 'skill_options_quick_build']]) {
    for (const e of load(file)) {
      // Its aspects give its skills, at their own steps.
      if (e.slug === 'build-your-own') continue;
      const g = e.properties.skill_grants;
      assert.ok(Array.isArray(g) && g.length, file + ' ' + e.name + ' has grants');
      const want = qb(e.properties[key]).map((n) => (n === 'animal handling' ? 'handle animals' : n));
      assert.equal(total(g), want.length, file + ' ' + e.name);
      for (const n of want) assert.ok(names(g).has(n), file + ' ' + e.name + ' offers ' + n);
      for (const x of g) {
        for (const o of x.gives || x.options) assert.ok(skills.has(o.value), o.value + ' is a skill id');
        if (x.options) assert.ok(x.count >= 1 && x.options.length >= x.count, e.name + ' asks no more than it offers');
      }
    }
  }
});

test('subclasses and ancestries that name a skill carry it', () => {
  const cls = load('classes.json');
  const sub = (c, s) => cls.find((x) => x.name === c).properties.subclasses.find((x) => x.name === s).skill_grants;
  assert.deepEqual(sub('Censor', 'Exorcist'), [{ label: 'Exorcist', gives: [{ name: 'Read Person', value: 'readPerson' }] }]);
  assert.equal(sub('Tactician', 'Vanguard')[0].count, 1);
  const devil = load('ancestries.json').find((a) => a.name === 'Devil').properties.skill_grants;
  assert.equal(devil[0].label, 'Silver Tongue');
  assert.ok(devil[0].options.some((o) => o.value === 'persuade'));
});

test('the shipped grants are what the builder writes', () => {
  const all = buildAll();
  const pairs = [['classes.json', all.classes], ['careers.json', all.careers], ['cultures.json', all.cultures], ['culture-aspects.json', all.aspects], ['ancestries.json', all.ancestries]];
  for (const [f, built] of pairs) assert.deepEqual(load(f), built, f + ': run node tools/build-skill-grants.mjs');
});
