// The Unfinished mark counts skills: a hero holding fewer than the picks
// give is unfinished, checked against the shipped data with the party's
// own picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');
const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url)));
const REFS = {};
for (const f of ['classes.json', 'careers.json', 'cultures.json', 'ancestries.json', 'kits.json', 'complications.json']) REFS[f] = load(f);

const hero = (fields, extra) => Object.assign({ name: 'H', canEditIdentity: true, foundryLinked: true, fields }, extra);
const skills = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => 's' + i));

test('skills a level 1 hero should hold, from class, subclass, ancestry, culture and career', () => {
  cs.setEditRefs(Object.assign({}, REFS));
  try {
    // Tactician (Lead + 2) + Vanguard 1 + Noble house 3 + Politician 2.
    assert.equal(cs.skillsWanted(hero({ class: 'Tactician', subclass: 'Vanguard', ancestry: 'Human', culture: 'Noble house', career: 'Politician' })), 9);
    // Censor 2 + Exorcist 1 + Devil's Silver Tongue 1 + Knightly order 3 + Disciple 3.
    assert.equal(cs.skillsWanted(hero({ class: 'Censor', subclass: 'Exorcist', ancestry: 'Devil', culture: 'Knightly order', career: 'Disciple' })), 10);
    // Shadow 7 + Caustic Alchemy 1 + culture 3 + Sage 2.
    assert.equal(cs.skillsWanted(hero({ class: 'Shadow', subclass: 'College of Caustic Alchemy', ancestry: 'Drakari', culture: 'Dragon knight Culture', career: 'Sage' })), 13);
    // Two domains still give one skill.
    assert.equal(cs.skillsWanted(hero({ class: 'Conduit', subclass: 'Life, Nature', ancestry: 'Fairy', culture: 'Communal organization', career: 'Warden' })), 9);
    assert.equal(cs.skillsWanted(hero({ class: 'Nobody' })), 0, 'an unknown class counts nothing');
  } finally { cs.setEditRefs({}); }
});

test('short skills mark the hero unfinished, for its player and Directors only', () => {
  cs.setEditRefs(Object.assign({}, REFS));
  try {
    const f = { class: 'Censor', subclass: 'Exorcist', ancestry: 'Devil', culture: 'Knightly order', career: 'Disciple', kit: 'Sword and Board', skills_json: JSON.stringify(['religion', 'readPerson']) };
    assert.equal(cs.skillsShort(hero(f)), '2 of 10 skills');
    assert.ok(/Unfinished/.test(cs.unfinishedTape(hero(f))), 'the tape shows');
    const todo = cs.pIdentityTodo(hero(f, { campaignId: 'c1' }), false);
    assert.ok(/sh-miss[^>]*>2 of 10 skills </.test(todo) && /under Skills/.test(todo), todo);
    assert.ok(/sh-miss-where">· <button type="button"[^>]*data-cs-skills-go>pick 8 more<\/button>/.test(todo), 'the count is a link to the picker, written out, not only a hover title');
    assert.equal(cs.skillsLeft(hero(f)), 8);
    assert.ok(/data-cs-ed-open="skills"[^>]*>Pick 8 more skills</.test(cs.pSkillsPanel(hero(f, { campaignId: 'c1' }))), 'the panel\'s link says what is owed');
    const noEditor = cs.pIdentityTodo(hero(f), false);
    assert.ok(/pick them in Foundry/.test(noEditor), 'with no campaign to save to, a linked hero is sent to Foundry');
    assert.equal(cs.unfinishedTape(hero(f, { canEditIdentity: false })), '', 'other readers see no tape');
    assert.ok(!/skills/.test(cs.pIdentityTodo(hero(f, { canEditIdentity: false }), false)), 'nor the count');
    const done = Object.assign({}, f, { skills_json: skills(10) });
    assert.equal(cs.skillsShort(hero(done)), '');
    assert.ok(/>Choose skills and languages</.test(cs.pSkillsPanel(hero(done, { campaignId: 'c1' }))), 'a full hero keeps the plain link');
    assert.equal(cs.skillsTallyText(9, 6), '3 left to pick');
    assert.equal(cs.skillsTallyText(9, 9), 'All 9 picked');
    assert.equal(cs.skillsTallyText(9, 10), '10 picked; your choices give 9');
    assert.equal(cs.skillsTallyText(0, 4), '', 'an unknown count says nothing');
    const ed = cs.edSkillsHtml(hero(f, { campaignId: 'c1' }));
    assert.ok(/class="sh-ed-foot"><p class="sh-ed-left" data-cs-ed-left data-want="10"[^>]*>8 left to pick</.test(ed), 'the picker counts down beside Save');
    assert.equal(cs.unfinishedTape(hero(done)), '', 'a finished hero has no tape');
  } finally { cs.setEditRefs({}); }
});

test('every class and career quick build is as long as the skills its text gives', () => {
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  for (const e of [...REFS['classes.json'], ...REFS['careers.json']]) {
    const p = e.properties || {};
    const text = String(p.skills || '');
    let n = 0;
    for (const m of text.matchAll(/\b(one|two|three|four|five)\s+(?:more\s+|other\s+)?skills?\b/gi)) n += words[m[1].toLowerCase()];
    const fixed = text.match(/^(?:You gain the|The)\s+([A-Z][\w ]*?)(?: and ([A-Z][\w ]*?))? skills?\b/) || text.match(/^([A-Z][\w ]*?) \(from/);
    if (fixed && !/\bor\b/.test(fixed[0])) n += fixed[2] ? 2 : 1;
    else if (/^The \w+ or \w+ skill/.test(text)) n += 1;
    assert.equal(String(p.skills_quick_build || '').split(',').filter((s) => s.trim()).length, n, e.name + ': ' + text);
  }
});

test('the skill editor names every source: class, subclass and ancestry above culture and career', () => {
  cs.setEditRefs(Object.assign({}, REFS));
  try {
    const rows = cs.grantRows(hero({ class: 'Censor', subclass: 'Exorcist', ancestry: 'Devil', culture: 'Knightly order', career: 'Disciple' }, { foundryLinked: false }), 'skills');
    assert.deepEqual(rows.map((r) => r.label), ['Class', 'Subclass', 'Ancestry', 'Culture', 'Career']);
    assert.equal(rows[1].text, 'You have the Read Person skill.');
    assert.ok(/interpersonal skill group/.test(rows[2].text) && /Silver Tongue/.test(rows[2].name));
    const dom = cs.classSkillRows(hero({ class: 'Conduit', subclass: 'Life, Nature' }));
    assert.deepEqual(dom.filter((r) => r.label === 'Subclass').map((r) => r.text), ['One skill from the exploration skill group (one for all your domains).']);
  } finally { cs.setEditRefs({}); }
});
