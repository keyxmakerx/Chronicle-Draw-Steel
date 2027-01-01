#!/usr/bin/env node
/**
 * An ability picked in Chronicle's hero builder is saved as its name alone, and
 * the sheet draws the rest from the package: action, cost, keywords, distance,
 * target and roll. Foundry's abilities and a player's own text stay as they are.
 *
 * Run: `node --test tools/test-builder-abilities.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const cs = createRequire(import.meta.url)('../widgets/character-sheet.js');
const PACK = JSON.parse(readFileSync(new URL('../data/abilities.json', import.meta.url), 'utf8'));
const hero = (cls, list, more) => ({ name: 'Bren', campaignId: 'c1', entityId: 'e1', fields: { class: cls, might: 2, agility: 2, abilities_json: JSON.stringify(list), ...more } });

test.beforeEach(() => cs.setAbilityDefs(PACK));
test.after(() => cs.setAbilityDefs(null));

test('a builder hero gets each ability whole, and nothing is written back', () => {
  const data = hero('Fury', [{ name: 'Brutal Slam' }, { name: 'Back!' }]);
  const saved = data.fields.abilities_json;
  const [slam, back] = cs.parseAbilities(data);
  const book = PACK.find((e) => e.name === 'Brutal Slam').properties;
  assert.equal(slam.type, 'main');
  assert.equal(slam.category, 'signature');
  assert.equal(slam.distance, book.distance);
  assert.equal(slam.target, book.target);
  assert.deepEqual(slam.keywords, book.keywords);
  assert.deepEqual(slam.powerRollChars, ['might']);
  assert.equal(back.cost, 3);
  assert.equal(back.category, 'heroic');
  assert.equal(data.fields.abilities_json, saved);
});

test('the damage is worked out for the hero, and the rest of the tier is kept', () => {
  cs.setAbilityDefs([{ name: 'Test Blow', properties: { action_type: 'Main action', power_roll: 'Might or Agility',
    tier1: '3 + M or A holy damage; push 1', tier2: '5 + M or A holy damage; push 2', tier3: '8 + M or A holy damage; push 3' } }]);
  const html = cs.pAbilities(hero('Fury', [{ name: 'Test Blow' }]));
  const a = cs.parseAbilities(hero('Fury', [{ name: 'Test Blow' }]))[0];
  assert.equal(a.tiers[0].damage.tier2.value, '5 + @chr');
  assert.deepEqual(a.tiers[0].damage.tier2.types, ['holy']);
  assert.equal(a.tiers[1].tier3, 'push 3');
  assert.match(html, /push 2/);
});

test('every printed roll in the package keeps its words, whichever way it is read', () => {
  const words = (s) => String(s).replace(/[^a-z0-9]+/gi, ' ').trim();
  for (const e of PACK.filter((x) => x.properties.tier1)) {
    const a = cs.fillFromPackage({ name: e.name }, e.properties.class);
    for (const n of [1, 2, 3]) {
      const key = 'tier' + n;
      const said = a.tiers.map((t) => (t.damage ? t.damage[key].value.replace('@chr', '') + ' ' + t.damage[key].types.join(' ') + ' damage' : t[key] || '')).join(' ');
      for (const w of words(e.properties[key + '_display']).split(' ')) {
        if (/^([MARIP]|or)$/.test(w)) continue;
        assert.ok(words(said).split(' ').includes(w), `${e.slug} ${key} lost "${w}"`);
      }
    }
  }
});

test('a Foundry ability keeps what Foundry sent, empty values included', () => {
  const sent = { name: 'Brutal Slam', type: 'maneuver', category: '', cost: null, distance: 9, distanceType: 'ranged', target: 1, targetType: 'enemy', powerRollChars: [], tiers: [], effectAfter: '<p>Mine.</p>' };
  assert.deepEqual(cs.parseAbilities(hero('Fury', [sent]))[0], sent);
});

test('an ability a player wrote under a book name keeps their text and gains no book roll', () => {
  const a = cs.parseAbilities(hero('Fury', [{ name: 'Brutal Slam', effectAfter: 'I throw a chair.' }]))[0];
  assert.equal(a.effectAfter, 'I throw a chair.');
  assert.equal(a.tiers, undefined);
  assert.equal(a.distance, undefined);
});

test('a name two classes share is read from the hero\'s own class', () => {
  const both = ['Censor', 'Conduit'];
  for (const cls of both) {
    const [friend, trinity] = cs.parseAbilities(hero(cls, [{ name: 'Faithful Friend' }, { name: 'Trinity of Trickery' }]));
    const own = (n) => PACK.find((e) => e.name.startsWith(n) && e.properties.class === cls).properties;
    assert.equal(friend.type, 'main');
    assert.match(friend.effectAfter, /conjure a spirit/);
    assert.equal(trinity.cost, own('Trinity of Trickery').cost_amount);
  }
  cs.setAbilityDefs(both.map((c, i) => ({ name: 'Twin', properties: { class: c, action_type: i ? 'Maneuver' : 'Main action', cost_amount: i ? 5 : 3, effect: c } })));
  const twin = cs.parseAbilities(hero('conduit', [{ name: 'Twin' }]))[0];
  assert.deepEqual([twin.type, twin.cost, twin.effectAfter], ['maneuver', 5, 'Conduit']);
});

test('a name the package does not know stays as written', () => {
  assert.deepEqual(cs.parseAbilities(hero('Fury', [{ name: 'Chair Throw' }]))[0], { name: 'Chair Throw' });
});
