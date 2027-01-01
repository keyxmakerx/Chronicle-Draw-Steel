#!/usr/bin/env node
/**
 * An ability a perk, title, treasure, complication or ancestry trait grants
 * shows in the hero's abilities, marked with where it comes from, without
 * being written into abilities_json and without doubling one the hero holds.
 *
 * Run: `node --test tools/test-character-sheet-granted-abilities.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');
const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));

const REFS = {};
['abilities', 'perks', 'titles', 'treasures', 'ancestries', 'complications'].forEach((n) => { REFS[n + '.json'] = load(n + '.json'); });
const HERO = (fields) => ({ name: 'Bren', campaignId: 'c1', entityId: 'e1', fields });
const names = (data) => cs.parseAbilities(data).map((a) => a.name);

test.beforeEach(() => cs.setEditRefs(REFS, null));

test('a perk that grants an ability shows it, from the perk', () => {
  const list = cs.parseAbilities(HERO({ perks_json: JSON.stringify(['Arcane Trick']) }));
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Arcane Trick');
  assert.equal(list[0].grantedFrom, 'Arcane Trick');
  assert.match(cs.pAbilities(HERO({ perks_json: '["Arcane Trick"]' })), /from Arcane Trick/);
});

test('a title grant shows with its cost taken out of the name', () => {
  const list = cs.parseAbilities(HERO({ titles_json: JSON.stringify([{ name: 'Knight' }]) }));
  assert.equal(list[0].name, 'Knightly Challenge');
  assert.equal(list[0].cost, 5);
  assert.equal(list[0].grantedFrom, 'Knight');
  assert.ok(list[0].tiers.length, 'its power roll is there');
});

test('treasure and complication grants show too', () => {
  assert.deepEqual(names(HERO({ treasures_json: '["Mirage Band"]' })), ['Hallucination Field']);
  assert.deepEqual(names(HERO({ complication: 'Medusa Blood' })), ['Stone Eyes']);
});

test('an ancestry grant shows only with its trait (signature, or bought)', () => {
  const poldersig = REFS['ancestries.json'].find((a) => a.name === 'Polder');
  const via = REFS['abilities.json'].find((a) => a.properties.granted_by === 'polder').properties.granted_via;
  const isSig = (poldersig.properties.signature_traits || []).some((t) => t.name === via);
  assert.equal(names(HERO({ ancestry: 'Polder' })).length, isSig ? 1 : 0);
  // Dragon Knight: Dragon Breath is a bought trait.
  assert.deepEqual(names(HERO({ ancestry: 'Dragon Knight' })).includes('Dragon Breath'), false);
  const got = names(HERO({ ancestry: 'Dragon Knight', ancestry_choices_json: '["Dragon Breath"]' }));
  assert.ok(got.includes('Dragon Breath'));
});

test('an ability the hero already holds is not doubled, whatever the case', () => {
  const data = HERO({ abilities_json: JSON.stringify([{ name: 'ARCANE TRICK' }]), perks_json: '["arcane trick"]' });
  assert.equal(cs.parseAbilities(data).length, 1);
});

test('no grant, no data, or nothing loaded shows nothing extra', () => {
  assert.deepEqual(names(HERO({ perks_json: '["Alert"]' })), []);
  cs.setEditRefs({}, null);
  assert.deepEqual(names(HERO({ perks_json: '["Arcane Trick"]' })), []);
});

test('granted abilities are shown, not saved: abilities_json is untouched', () => {
  const data = HERO({ perks_json: '["Arcane Trick"]' });
  cs.parseAbilities(data);
  assert.equal(data.fields.abilities_json, undefined);
});

test('the dashboard ability line says where a granted ability comes from', () => {
  const data = HERO({ perks_json: JSON.stringify(['Arcane Trick']) });
  const a = cs.parseAbilities(data)[0];
  const html = cs.dashAbRow(a, data, 'main', 0, 'u1');
  assert.match(html, /sh-dafrom">from Arcane Trick</);
  const own = cs.dashAbRow({ name: 'Strike' }, data, 'main', 1, 'u1');
  assert.doesNotMatch(own, /sh-dafrom/);
});
