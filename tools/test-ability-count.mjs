// The Unfinished mark counts a 1st-level hero's ability picks against each
// class's own chapter: signature abilities and one heroic ability per cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');
const ABILITIES = JSON.parse(readFileSync(new URL('../data/abilities.json', import.meta.url)));
const CHAPTERS = new URL('../book/chapters/', import.meta.url);
// Each class chapter's advancement line for 1st level, or null when the
// chapter has no advancement table (a class whose book isn't reproduced).
const firstLevel = readdirSync(CHAPTERS).filter((f) => /^class-.+\.yaml$/.test(f)).map((f) => {
  const src = readFileSync(new URL(f, CHAPTERS), 'utf8');
  const name = src.match(/^title: "?([^"\n]+)"?/m)[1];
  const line = src.match(/\*\*1st level:\*\*[^\n]*\*Abilities: ([^*]+)\*/);
  return [name, line ? line[1] : null];
});

const ab = (name, category, cost) => ({ name, category, cost: cost == null ? null : cost });
// A censor's abilities as Foundry sends them: the class features Judgement
// and My Life for Yours carry the signature category there too.
const censor = (abilities) => ({ name: 'P', canEditIdentity: true, foundryLinked: true, fields: {
  class: 'Censor', subclass: 'Exorcist', ancestry: 'Devil', culture: 'Knightly order', career: 'Disciple', kit: 'Sword and Board',
  heroic_resource_name: 'Wrath', skills_json: JSON.stringify(Array.from({ length: 10 }, (_, i) => 's' + i)),
  abilities_json: JSON.stringify(abilities) } });
const base = [ab('Melee Free Strike', 'freeStrike'), ab('Judgement', 'signature'), ab('My Life for Yours', 'signature')];

test('a censor with no signature pick is unfinished, and the mark says what to pick', () => {
  cs.setAbilityDefs(ABILITIES);
  try {
    const short = censor(base.concat([ab('The Gods Punish and Defend', 'heroic', 3), ab('Purifying Fire', 'heroic', 5)]));
    assert.equal(cs.abilitiesShort(short), '1 signature ability to pick');
    assert.ok(/Unfinished/.test(cs.unfinishedTape(short)), 'the tape shows');
    assert.ok(/sh-miss[^>]*>1 signature ability to pick</.test(cs.pIdentityTodo(short, false)));
    assert.equal(cs.unfinishedTape(Object.assign({}, short, { canEditIdentity: false })), '', 'other readers see no tape');

    assert.equal(cs.abilitiesShort(censor(base)), '1 signature ability and a 3-Wrath ability and a 5-Wrath ability to pick');
    const done = censor(base.concat([ab('Halt Miscreant!', 'signature'), ab('Repent!', 'heroic', 3), ab('Arrest', 'heroic', 5)]));
    assert.equal(cs.abilitiesShort(done), '');
    assert.equal(cs.unfinishedTape(done), '', 'a finished hero has no tape');
    const homebrew = censor(base.concat([ab('Halt Miscreant!', 'signature'), ab('House Smite', 'heroic', 3), ab('Arrest', 'heroic', 5)]));
    assert.equal(cs.abilitiesShort(homebrew), '', 'a homebrew heroic ability counts by its own cost');
  } finally { cs.setAbilityDefs(null); }
});

test('nothing is counted without the package list or for a class it does not cover', () => {
  cs.setAbilityDefs(null);
  assert.equal(cs.abilitiesShort(censor(base)), '');
  cs.setAbilityDefs(ABILITIES);
  try {
    const h = censor(base);
    h.fields = Object.assign({}, h.fields, { class: 'Homebrew Class' });
    assert.equal(cs.abilitiesShort(h), '');
    const none = censor(base);
    delete none.fields.abilities_json;
    assert.equal(cs.abilitiesShort(none), '', 'a sheet with no ability list is not counted');
  } finally { cs.setAbilityDefs(null); }
});

test('the counts match each class chapter, and each class offers that many', () => {
  const src = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
  assert.equal(firstLevel.length, 11, 'every class has its chapter');
  for (const [cls, line] of firstLevel) {
    const row = src.match(new RegExp("'?" + cls.toLowerCase() + "'?: \\{ signature: (\\d), costs: \\[([\\d, ]+)\\] \\}"));
    if (line === null) { assert.equal(row, null, cls + ' is not counted'); continue; }
    assert.ok(row, cls + ' has a row');
    const sig = /^two signature/i.test(line) ? 2 : /^signature/i.test(line) ? 1 : 0;
    assert.equal(Number(row[1]), sig, cls);
    const costs = (line.match(/\b\d+\b/g) || []).map(Number);
    assert.deepEqual(row[2].split(', ').map(Number), costs, cls + ' costs');
    const own = ABILITIES.filter((a) => a.properties.class === cls && a.properties.level === 1 && !a.properties.subclass);
    if (sig) assert.ok(own.filter((a) => a.properties.type === 'signature').length >= sig, cls + ' offers enough signatures');
    for (const c of costs) assert.ok(own.some((a) => a.properties.type === 'heroic' && Number(a.properties.cost_amount) === c), cls + ' offers a ' + c);
  }
});
