// test-two-roll-abilities.mjs — an ability whose stat block holds two rolls
// (its own power roll and a test, or two power rolls) keeps the first roll in
// its tiers and spells the second out in its text, so neither is lost.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const monsters = new Map(load('monsters.json').map((m) => [m.slug, m.properties]));
const abilities = new Map(load('creature-abilities.json').map((a) => [a.slug, a.properties]));

const CASES = [
  ['war-dog-phosphorite', 'abilities_json', 'Caustic Detonator', 'caustic-detonator', ['4 acid', '6 acid', '10 acid'], 'the detonator is disarmed and destroyed'],
  ['wode-hag', 'villain_actions_json', 'Snackies for Sweeties', 'snackies-for-sweeties', ['6 poison', '10 poison', '13 poison'], 'the pastry is not removed'],
  ['fossil-cryptic', 'villain_actions_json', 'No Escape', 'no-escape', ['5 damage', '9 damage', '12 damage'], '4 damage; vertical'],
];

for (const [slug, list, name, ability, damage, second] of CASES) {
  test(name + ' keeps both of its rolls', () => {
    const inBlock = JSON.parse(monsters.get(slug)[list]).find((a) => a.name === name);
    for (const a of [inBlock, abilities.get(ability)]) {
      damage.forEach((d, i) => assert.ok(a['tier' + (i + 1)].startsWith(d), a['tier' + (i + 1)]));
      assert.ok(a.effect.includes(second), a.effect);
    }
  });
}

test("the lich's Rejuvenation says what the Might test does", () => {
  const t = JSON.parse(monsters.get('lich').traits).find((x) => x.name === 'Rejuvenation');
  assert.match(t.description, /300 Stamina/);
  assert.match(t.description, /winded value/);
});
