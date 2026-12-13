// Writes `skill_grants` onto classes (and their subclasses), careers,
// cultures, culture aspects and ancestries, from each entry's own skill rule
// text. Chronicle's hero creator reads the property to ask each pick's
// skills where the pick is made; the text stays the rule, this is its
// machine-readable reading.
//
// A grant is { label, gives: [{name, value}] } for a skill given outright, or
// { label, short?, count, options: [{name, value, group, description}] } for
// a choice. `value` is the sheet's skill id. A "Build your own culture" entry
// lists every aspect, for the creator's environment, organization and
// upbringing steps. tools/test-skill-grants.mjs checks every reading against
// the entry's quick build. Run: node tools/build-skill-grants.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const dataUrl = (f) => new URL('../data/' + f, import.meta.url);
const load = (f) => JSON.parse(readFileSync(dataUrl(f), 'utf8'));
const save = (f, d) => writeFileSync(dataUrl(f), JSON.stringify(d, null, 2) + '\n');

const SKILLS = load('skills.json');
// The book's older name for Handle Animals, still in the beastheart's text.
const ALIAS = { 'animal handling': 'Handle Animals' };
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

export function skillOf(name) {
  const n = String(name).trim().toLowerCase();
  const want = ALIAS[n] ? ALIAS[n].toLowerCase() : n;
  const s = SKILLS.find((x) => x.name.toLowerCase() === want);
  return s ? { name: s.name, value: s.slug } : null;
}
function group(g) {
  const k = g.toLowerCase();
  return SKILLS.filter((s) => String(s.properties.group).toLowerCase() === k).map((s) => ({ name: s.name, value: s.slug }));
}
function uniq(list) {
  const seen = new Set();
  return list.filter((o) => o && !seen.has(o.value) && seen.add(o.value));
}
function named(names) {
  return names.map((n) => {
    const s = skillOf(n);
    if (!s) throw new Error('no skill called ' + n);
    return s;
  });
}
// "the crafting or lore skill groups", "the exploration, interpersonal, or
// intrigue skill groups", "either the crafting group or the exploration group"
function groupsIn(text) {
  return [...String(text).matchAll(/\b(crafting|exploration|interpersonal|intrigue|lore)\b/gi)].map((m) => m[1]);
}
// "Alertness, Architecture, ..., or the skills of the exploration skill
// group": named skills plus whole groups.
function optionsIn(text) {
  const t = String(text);
  const out = [];
  const before = t.split(/\bthe skills of\b|\bthe\s+(?:crafting|exploration|interpersonal|intrigue|lore)\b|\beither\b/i)[0];
  for (const part of before.replace(/^\s*from\s+/i, '').split(/,|\bor\b/)) {
    const s = part.trim() && skillOf(part.trim());
    if (s) out.push(s);
  }
  for (const g of groupsIn(t.slice(before.length))) out.push(...group(g));
  return uniq(out);
}

// One rule sentence or clause into grants.
export function readRule(text, label) {
  const t = String(text || '').trim().replace(/\.$/, '');
  if (!t) return [];
  const out = [];
  // "One of the following: Blacksmithing or Fletching from the crafting skill group; Climb, ..."
  const list = t.match(/^one of the following:\s*(.*)$/i);
  if (list) {
    const names = list[1].split(';').flatMap((p) => p.replace(/\bfrom the .*$/i, '').replace(/^\s*or\s+/i, '').split(/,|\bor\b/)).map((s) => s.trim()).filter(Boolean);
    return [{ label, count: 1, options: named(names) }];
  }
  // "The Music or Perform skill (...), or one skill from the crafting group"
  // and "The Blacksmithing skill (...), the Handle Animals skill (...), or a skill from the exploration group"
  if (/^the\s+\w[\w ]*?\s+skill\b.*\bor (?:one|a) skill from\b/i.test(t) && !/\bplus\b/i.test(t)) {
    const names = [...t.matchAll(/\b[Tt]he\s+([A-Z][\w ]*?)\s+skill\b/g)].flatMap((m) => m[1].split(/\s+or\s+/));
    const g = t.match(/\bor (?:one|a) skill from the (\w+)/i);
    return [{ label, count: 1, options: uniq([...named(names), ...group(g[1])]) }];
  }
  // Given outright: "You gain the Hide and Sneak skills", "You have the Lift
  // skill", "The Sneak skill from ...", "Swim (from ...)", "Nature (from ...)".
  let rest = t;
  const given = t.match(/^(?:[Yy]ou (?:gain|have) the |[Tt]he )?([A-Z][\w ]*?)(?: and ([A-Z][\w ]*?))? skills?\b(?: and can play an instrument)?/)
    || t.match(/^([A-Z][\w ]*?) \(from /);
  if (given && !/\bor\b/.test(given[0]) && skillOf(given[1])) {
    const gives = named([given[1], given[2]].filter(Boolean));
    out.push({ label, gives });
    rest = t.slice(given[0].length);
  } else if (/^the (\w+) or (\w+) skill/i.test(t)) {
    const m = t.match(/^the (\w+) or (\w+) skill/i);
    out.push({ label, count: 1, options: named([m[1], m[2]]) });
    rest = t.slice(m[0].length);
  }
  // Each "N (more|other)? skill(s) from ..." clause asks a choice.
  const clauses = rest.split(/\band (?=(?:one|two|three|a)\b(?: other| more)? skills?\b)/i);
  for (const c of clauses) {
    const m = c.match(/\b(a|an|one|two|three|four|five)\s+(?:more\s+|other\s+)?skills?\s+(from\b.*)$/i);
    if (!m) continue;
    const options = optionsIn(m[2]);
    if (options.length) out.push({ label, count: WORDS[m[1].toLowerCase()], options });
  }
  // A conduit or censor domain: "Skill group: Exploration".
  const dom = t.match(/Skill group: (\w+)/);
  if (dom && !out.length) out.push({ label, count: 1, options: group(dom[1]) });
  return out;
}

function subclassRule(description) {
  const d = String(description || '');
  const m = d.match(/You (?:have|gain) (?:the \w[\w ]* skill(?: and can play an instrument)?|(?:a|one) skill from the \w+ group)/i);
  return m ? m[0] : '';
}

// The book's main way to make a culture is one aspect at a time. This entry
// lists every aspect under its kind, so the creator can ask for an
// environment, an organization and an upbringing after it; each aspect
// carries its own skill_grants and the entry itself gives none.
const BUILD_YOUR_OWN = 'build-your-own';
const ASPECT_LISTS = [['environment', 'environments'], ['organization', 'organizations'], ['upbringing', 'upbringings']];

function buildYourOwn(aspects) {
  const props = { type: 'culture', kind: 'custom culture' };
  for (const [kind, key] of ASPECT_LISTS) {
    props[key] = aspects.filter((a) => a.properties.aspect === kind).map((a) => ({
      name: a.name,
      summary: a.summary,
      skill_options: a.properties.skill_options,
      skill_grants: a.properties.skill_grants
    }));
  }
  props.skill_options = 'One skill from each aspect you pick.';
  return {
    slug: BUILD_YOUR_OWN,
    name: 'Build your own culture',
    summary: 'Pick an environment, an organization and an upbringing, one aspect at a time, and learn a language that fits.',
    description: 'Pick an environment, an organization and an upbringing, one aspect at a time. You gain one skill from each aspect you pick, and you know Caelian plus one language that fits the culture.',
    properties: props,
    source: aspects[0].source
  };
}

export function buildAll() {
  const aspects = load('culture-aspects.json');
  const aspectByName = new Map(aspects.map((a) => [a.name.toLowerCase(), a]));
  for (const a of aspects) a.properties.skill_grants = readRule(a.properties.skill_options, a.name);

  const classes = load('classes.json');
  for (const c of classes) {
    const p = c.properties;
    const parts = String(p.skills || '').split(/\.\s+Then\s+|\s+and can choose\s+/i);
    p.skill_grants = parts.flatMap((s) => readRule(s, c.name));
    for (const sub of Array.isArray(p.subclasses) ? p.subclasses : []) {
      const rule = subclassRule(sub.description);
      const grants = rule ? readRule(rule, sub.name) : [];
      if (grants.length) sub.skill_grants = grants;
      else delete sub.skill_grants;
    }
  }

  const careers = load('careers.json');
  for (const c of careers) c.properties.skill_grants = readRule(c.properties.skills, c.name);

  const cultures = load('cultures.json').filter((c) => c.slug !== BUILD_YOUR_OWN);
  cultures.push(buildYourOwn(aspects));
  for (const c of cultures) {
    const p = c.properties;
    const names = [[p.environment, 'environment'], [p.organization, 'organization'], [p.upbringing, 'upbringing']]
      .filter((x) => x[0]).map((x) => (x[0] + ' ' + x[1]).toLowerCase());
    p.skill_grants = names.flatMap((n) => {
      const a = aspectByName.get(n);
      return a ? a.properties.skill_grants : [];
    });
  }

  const ancestries = load('ancestries.json');
  for (const a of ancestries) {
    const grants = [];
    for (const t of Array.isArray(a.properties.signature_traits) ? a.properties.signature_traits : []) {
      const m = String(t.description || '').match(/You have one skill of your choice from the (\w+) skill group/i);
      if (m) grants.push({ label: t.name, count: 1, options: group(m[1]) });
    }
    if (grants.length) a.properties.skill_grants = grants;
    else delete a.properties.skill_grants;
  }
  const all = { aspects, classes, careers, cultures, ancestries };
  for (const list of Object.values(all)) decorate(list);
  return all;
}

// Each choice names its skills' groups and what each skill is for, which
// the creator shows on the cards, and a culture aspect's choice gets a short name ("Bureaucratic"),
// so the three a culture asks read apart.
const GROUP = new Map(SKILLS.map((s) => [s.slug, s.properties.group]));
const SUMMARY = new Map(SKILLS.map((s) => [s.slug, s.summary]));
function decorate(node) {
  if (Array.isArray(node)) { node.forEach(decorate); return; }
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node.skill_grants)) {
    for (const g of node.skill_grants) {
      if (!g.options) continue;
      for (const o of g.options) {
        if (GROUP.get(o.value)) o.group = GROUP.get(o.value);
        if (SUMMARY.get(o.value)) o.description = SUMMARY.get(o.value);
      }
      const m = String(g.label || '').match(/^(\w+) (?:environment|organization|upbringing)$/);
      if (m) g.short = m[1];
    }
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') decorate(v);
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const all = buildAll();
  save('culture-aspects.json', all.aspects);
  save('classes.json', all.classes);
  save('careers.json', all.careers);
  save('cultures.json', all.cultures);
  save('ancestries.json', all.ancestries);
  console.log('skill_grants written');
}
