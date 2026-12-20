// pick_grants is the hero creator's reading of each pick's skill rule: it
// must match the rule (as many skills as the quick build names, and every
// quick-build skill among what it gives or offers) and be what
// tools/build-pick-grants.mjs writes from the shipped text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAll } from './build-pick-grants.mjs';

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
      const all = e.properties.pick_grants;
      assert.ok(Array.isArray(all) && all.length, file + ' ' + e.name + ' has grants');
      // Only skills count against the quick build; languages, perks and
      // abilities carry a kind.
      const g = all.filter((x) => !x.kind);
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
  const sub = (c, s) => cls.find((x) => x.name === c).properties.subclasses.find((x) => x.name === s).pick_grants;
  assert.deepEqual(sub('Censor', 'Exorcist'), [{ label: 'Exorcist', gives: [{ name: 'Read Person', value: 'readPerson' }] }]);
  assert.equal(sub('Tactician', 'Vanguard')[0].count, 1);
  const devil = load('ancestries.json').find((a) => a.name === 'Devil').properties.pick_grants;
  assert.equal(devil[0].label, 'Silver Tongue');
  assert.ok(devil[0].options.some((o) => o.value === 'persuade'));
});

test('the shipped grants are what the builder writes', () => {
  const all = buildAll();
  const pairs = [['classes.json', all.classes], ['careers.json', all.careers], ['cultures.json', all.cultures], ['culture-aspects.json', all.aspects], ['ancestries.json', all.ancestries]];
  for (const [f, built] of pairs) assert.deepEqual(load(f), built, f + ': run node tools/build-pick-grants.mjs');
});

test('languages, perks and abilities are asked where the book gives them', () => {
  const careers = load('careers.json'), cultures = load('cultures.json'), classes = load('classes.json');
  const kind = (e, k) => e.properties.pick_grants.filter((g) => g.kind === k);
  const agent = careers.find((c) => c.name === 'Agent');
  assert.equal(kind(agent, 'language')[0].count, 2, 'Two languages');
  const perk = kind(agent, 'perk')[0];
  assert.equal(perk.short, 'Intrigue');
  const perks = load('perks.json');
  for (const o of perk.options) assert.equal(perks.find((p) => p.name === o.name).properties.group, 'Intrigue', o.name);
  const devil = cultures.find((c) => c.name.startsWith('Devil'));
  assert.deepEqual(kind(devil, 'language').map((g) => (g.gives || []).map((o) => o.name)), [['Caelian', 'Anjali']]);
  const guild = kind(cultures.find((c) => c.name === 'Artisan guild'), 'language');
  assert.deepEqual(guild[0].gives.map((o) => o.name), ['Caelian']);
  assert.ok(guild[1].count === 1 && !guild[1].options.some((o) => o.name === 'Caelian') && guild[1].options.some((o) => o.name === 'Variac'));
  // Every language card says who speaks it, so none reads as blank.
  for (const o of [...guild[0].gives, ...guild[1].options]) assert.match(o.description, /^(The common tongue|Spoken (by|in) [a-z])/i, o.name);
  assert.equal(guild[1].options.find((o) => o.name === 'Anjali').description, 'Spoken by devil, hobgoblin. The language of contract law.');
  const abil = (n) => kind(classes.find((c) => c.name === n), 'ability').map((g) => [g.short, g.count]);
  assert.deepEqual(abil('Censor'), [['signature', 1], ['3-Wrath', 1], ['5-Wrath', 1]]);
  assert.deepEqual(abil('Conduit'), [['signature', 2], ['3-Piety', 1], ['5-Piety', 1]]);
  assert.deepEqual(abil('Tactician'), [['3-Focus', 1], ['5-Focus', 1]], 'signatures come from kits');
  assert.deepEqual(abil('Summoner'), [['5-Essence', 1]], 'no signature pick: every summoner has Summoner Strike');
  assert.deepEqual(abil('Beastheart'), [['signature', 1], ['3-Ferocity', 1], ['5-Ferocity', 1]]);
  const censorSig = kind(classes.find((c) => c.name === 'Censor'), 'ability')[0].options.map((o) => o.name).sort();
  assert.deepEqual(censorSig, ['Back Blasphemer!', 'Every Step... Death!', 'Halt Miscreant!', 'Your Allies Cannot Save You!']);
});
