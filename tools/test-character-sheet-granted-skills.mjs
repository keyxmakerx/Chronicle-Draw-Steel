#!/usr/bin/env node
/**
 * Skills a career or ancestry gives outright show in the skill editor ticked,
 * greyed and labelled with where they come from, with no box to untick. Pins
 * which rule texts count as a free skill (a named skill, never a choice), the
 * source label, the row's markup, and that saving still writes the free skill
 * into skills_json so the Foundry sync sees the same list as before.
 *
 * Run: `node --test tools/test-character-sheet-granted-skills.mjs`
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

const SKILLS = load('skills.json');
const REFS = {
  'ancestries.json': load('ancestries.json'), 'skills.json': SKILLS, 'perks.json': load('perks.json'),
  'careers.json': load('careers.json'), 'cultures.json': load('cultures.json'), 'kits.json': load('kits.json'),
  'culture-aspects.json': load('culture-aspects.json')
};
const HERO = (fields) => ({ name: 'Bren', campaignId: 'c1', entityId: 'e1', canEditIdentity: true, isOwner: true, foundryLinked: false, fields });

test.beforeEach(() => cs.setEditRefs(REFS, null));

test('fixedSkill: a named skill counts, a choice or a count does not', () => {
  const t = (s) => cs.fixedSkill(s, SKILLS);
  assert.equal(t('The Sneak skill from the intrigue skill group, plus one skill from the interpersonal group'), 'sneak');
  assert.equal(t('The Handle Animals skill (from the interpersonal skill group), plus two skills from the exploration group'), 'handleAnimals');
  assert.equal(t('Swim (from the exploration skill group), plus two more skills from the exploration group'), 'swim');
  assert.equal(t('The Criminal Underworld skill (from the lore skill group)'), 'criminalUnderworld');
  assert.equal(t('The Music or Perform skill (from the interpersonal skill group), plus two more skills'), null, 'a choice of two');
  assert.equal(t('The Blacksmithing skill (from the crafting skill group), the Handle Animals skill (from the interpersonal group), or a skill from the exploration group.'), null, 'one of a list');
  assert.equal(t('Two skills from the crafting skill group'), null);
  assert.equal(t('One skill from the interpersonal skill group and one skill from the lore group'), null);
  assert.equal(t('One skill of your choice from the interpersonal skill group'), null);
  assert.equal(t(''), null);
  assert.equal(t(null), null);
});

test('fixedSkill: every shipped career that names a skill gives that one skill', () => {
  const got = {};
  REFS['careers.json'].forEach((c) => { const s = cs.fixedSkill(c.properties.skills, SKILLS); if (s) got[c.name] = s; });
  assert.deepEqual(got, {
    Agent: 'sneak', Beggar: 'rumors', Criminal: 'criminalUnderworld', Disciple: 'religion', Explorer: 'navigate',
    Farmer: 'handleAnimals', Laborer: 'endurance', "Mage's Apprentice": 'magic', Sailor: 'swim', Warden: 'nature',
    'Watch Officer': 'alertness'
  });
  // Cultures only ever offer choices, so none of them gives a skill outright.
  REFS['cultures.json'].concat(REFS['culture-aspects.json']).forEach((c) => {
    assert.equal(cs.fixedSkill(c.properties && c.properties.skills, SKILLS), null, c.name);
  });
});

test('grantedSkills: each free skill with its career and ancestry sources', () => {
  assert.deepEqual(cs.grantedSkills(HERO({ career: 'Agent', ancestry: 'Human' })), [
    { id: 'sneak', sources: [{ kind: 'career', name: 'Agent' }] }
  ]);
  assert.deepEqual(cs.grantedSkills(HERO({ career: 'Sage' })), [], 'a career of choices gives none');
  assert.deepEqual(cs.grantedSkills(HERO({})), []);
  // A campaign's own ancestry may name a skill too; both sources are kept.
  const refs = Object.assign({}, REFS, {
    'ancestries.json': [{ name: 'Fairy', properties: { skills: 'The Sneak skill (from the intrigue skill group)' } }].concat(REFS['ancestries.json'])
  });
  cs.setEditRefs(refs, null);
  assert.deepEqual(cs.grantedSkills(HERO({ career: 'Agent', ancestry: 'Fairy' })), [
    { id: 'sneak', sources: [{ kind: 'career', name: 'Agent' }, { kind: 'ancestry', name: 'Fairy' }] }
  ]);
});

test('grantSourceText: names every source', () => {
  assert.equal(cs.grantSourceText([{ kind: 'career', name: 'Agent' }]), 'from Agent career');
  assert.equal(cs.grantSourceText([{ kind: 'ancestry', name: 'Fairy' }]), 'from Fairy ancestry');
  assert.equal(cs.grantSourceText([{ kind: 'career', name: 'Agent' }, { kind: 'ancestry', name: 'Fairy' }]), 'from Agent career and Fairy ancestry');
});

test('the editor shows a free skill ticked with its source and no box; picked skills keep theirs', () => {
  const html = cs.edSkillsHtml(HERO({ career: 'Agent', skills_json: JSON.stringify(['lie']) }));
  assert.ok(!/id="cs-ed-sk-sneak"/.test(html), 'no checkbox for the free skill');
  const row = (html.match(/<div class="sh-opt sh-opt-given"[^]*?<\/div>/) || [''])[0];
  assert.match(row, /data-cs-given-skill="sneak"/);
  assert.match(row, /Sneak/);
  assert.match(row, /from Agent career/);
  assert.match(row, /class="sh-sr">Ticked, /, 'a screen reader hears that it is ticked');
  assert.ok(!/<input/.test(row) && !/tabindex/.test(row), 'nothing to focus on the free row');
  assert.match(html, /<input type="checkbox" id="cs-ed-sk-lie"[^>]*checked/);
  assert.match(html, /<input type="checkbox" id="cs-ed-sk-disguise"/);
  assert.match(html, /To lose Sneak, change the career, then untick it\./);
  assert.match(html, /Use the suggested picks/, 'the suggested picks stay');
});

test('the editor without a free skill is unchanged', () => {
  const html = cs.edSkillsHtml(HERO({ career: 'Sage', skills_json: JSON.stringify(['history']) }));
  assert.ok(!/sh-opt-given|To lose/.test(html));
  assert.match(html, /id="cs-ed-sk-history"[^>]*checked/);
});

// A form stand-in holding free rows and boxes in page order.
const form = (nodes, lang) => ({
  querySelectorAll: (sel) => /data-cs-lang-chip/.test(sel) ? (lang ? [lang] : []).map((l) => ({ getAttribute: (a) => (a === 'data-cs-lang-chip' ? l : null) })) : nodes.map((n) => n.given
    ? { getAttribute: (a) => (a === 'data-cs-given-skill' ? n.given : null) }
    : { value: n.value, checked: n.checked !== false, getAttribute: () => null }),
  querySelector: () => null
});

test('saving keeps free skills in skills_json, in page order', () => {
  const hero = HERO({ career: 'Agent' });
  const got = cs.collectEditor('skills', form([{ value: 'disguise' }, { value: 'lie' }, { value: 'hide', checked: false }, { given: 'sneak' }], 'Caelian'), hero);
  assert.equal(got.patch.skills_json, '["disguise","lie","sneak"]');
  assert.equal(got.patch.languages_json, '["Caelian"]');
});
