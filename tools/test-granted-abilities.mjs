// test-granted-abilities.mjs — abilities granted by perks, titles, treasures,
// ancestry traits and complications are real abilities.json entries, and the
// source entry and the ability point at each other.
//
// Run: node --test tools/test-granted-abilities.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f + '.json', import.meta.url), 'utf8'));
const ABILITIES = load('abilities');
const BY_SLUG = new Map(ABILITIES.map((a) => [a.slug, a]));
const SOURCES = {
  perk: load('perks'),
  title: load('titles'),
  treasure: load('treasures'),
  ancestry: load('ancestries'),
  complication: load('complications'),
};
const granted = ABILITIES.filter((a) => a.properties.category in SOURCES);

test('ability slugs are unique', () => {
  assert.equal(BY_SLUG.size, ABILITIES.length);
});

test('every grants_abilities slug is an ability of that source kind that points back', () => {
  let n = 0;
  for (const [kind, list] of Object.entries(SOURCES)) {
    for (const src of list) {
      const slugs = src.properties.grants_abilities;
      if (slugs === undefined) continue;
      assert.ok(Array.isArray(slugs) && slugs.length, `${src.slug}: grants_abilities must be a non-empty list`);
      for (const s of slugs) {
        const a = BY_SLUG.get(s);
        assert.ok(a, `${src.slug} grants "${s}", which abilities.json lacks`);
        assert.equal(a.properties.category, kind, `${s} is filed under the wrong category`);
        assert.equal(a.properties.granted_by, src.slug, `${s} does not point back at ${src.slug}`);
        n++;
      }
    }
  }
  assert.ok(n > 0, 'expected granted abilities');
});

test('every granted ability is listed by the entry it names', () => {
  assert.ok(granted.length > 0);
  for (const a of granted) {
    const kind = a.properties.category;
    const src = SOURCES[kind].find((x) => x.slug === a.properties.granted_by);
    assert.ok(src, `${a.slug}: granted_by "${a.properties.granted_by}" is no ${kind}`);
    assert.ok((src.properties.grants_abilities || []).includes(a.slug), `${src.slug} does not list ${a.slug}`);
    assert.ok(a.slug.startsWith(`${kind}-${src.slug}-`), `${a.slug} is not <kind>-<source>-<name>`);
    assert.equal(a.properties.class, undefined, `${a.slug} is not a class ability`);
    assert.equal(a.source, src.source, `${a.slug} should cite its source entry's chapter`);
  }
});
