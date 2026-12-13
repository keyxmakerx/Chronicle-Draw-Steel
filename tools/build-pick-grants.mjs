// Writes `pick_grants` onto classes (and their subclasses), careers,
// cultures, culture aspects and ancestries, from each entry's own skill rule
// text. Chronicle's hero creator reads the property to ask each pick's
// skills where the pick is made; the text stays the rule, this is its
// machine-readable reading.
//
// A grant is { label, gives: [{name, value}] } for a skill given outright, or
// { label, short?, count, options: [{name, value, group, description}] } for
// a choice. `value` is the sheet's skill id. A "Build your own culture" entry
// lists every aspect, for the creator's environment, organization and
// upbringing steps. tools/test-pick-grants.mjs checks every reading against
// the entry's quick build. Run: node tools/build-pick-grants.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const dataUrl = (f) => new URL('../data/' + f, import.meta.url);
const load = (f) => JSON.parse(readFileSync(dataUrl(f), 'utf8'));
const save = (f, d) => writeFileSync(dataUrl(f), JSON.stringify(d, null, 2) + '\n');

const SKILLS = load('skills.json');
const PERKS = load('perks.json');
const ABILITIES = load('abilities.json');
const BOOK = readFileSync(new URL('../book/chapters/', import.meta.url).pathname + 'culture-and-career.yaml', 'utf8');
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
// carries its own pick_grants and the entry itself gives none.
const BUILD_YOUR_OWN = 'build-your-own';
const ASPECT_LISTS = [['environment', 'environments'], ['organization', 'organizations'], ['upbringing', 'upbringings']];

function buildYourOwn(aspects) {
  const props = { type: 'culture', kind: 'custom culture' };
  for (const [kind, key] of ASPECT_LISTS) {
    props[key] = aspects.filter((a) => a.properties.aspect === kind).map((a) => ({
      name: a.name,
      summary: a.summary,
      skill_options: a.properties.skill_options,
      pick_grants: a.properties.pick_grants
    }));
  }
  props.skill_options = 'One skill from each aspect you pick.';
  props.languages = 'Caelian, plus one language that fits the culture';
  return {
    slug: BUILD_YOUR_OWN,
    name: 'Build your own culture',
    summary: 'Pick an environment, an organization and an upbringing, one aspect at a time, and learn a language that fits.',
    description: 'Pick an environment, an organization and an upbringing, one aspect at a time. You gain one skill from each aspect you pick, and you know Caelian plus one language that fits the culture.',
    properties: props,
    source: aspects[0].source
  };
}

// The living languages the Languages section lists, Caelian first; dead
// languages are not a hero's starting pick.
// Each living language with a line saying who speaks it, from the book's
// lists, so a language card has words of its own like every other card.
function bookLanguages() {
  const sec = BOOK.slice(BOOK.indexOf('- title: Languages'), BOOK.indexOf('title: Dead languages'));
  const out = new Map([['Caelian', 'The common tongue, from the fallen Caelian Empire. Every hero knows it.']]);
  let where = false, item = null;
  const items = [];
  for (const line of sec.split('\n')) {
    if (/title:/.test(line)) { where = /Vasloria/.test(line); continue; }
    const m = line.match(/^\s*- (.+)$/);
    if (m) { item = { text: m[1], where }; items.push(item); } else if (item && /^\s*[^\s-]/.test(line) && !/^\s*\w+:/.test(line)) item.text += ' ' + line.trim();
  }
  for (const { text, where: place } of items) {
    const m = text.match(/^([^:*]+): (?:\*\*([A-Z][\w' -]*?)\*\*|([A-Z][\w' -]*?))(?: \((.+)\)|, (.+)|$)/);
    if (!m) continue;
    const name = m[2] || m[3], note = m[4] || m[5] || '';
    if (out.has(name)) continue;
    const by = m[1].trim();
    let line = (place ? 'Spoken in ' + by : 'Spoken by ' + by.toLowerCase()) + '.';
    if (note) line += ' ' + note.charAt(0).toUpperCase() + note.slice(1) + '.';
    out.set(name, line);
  }
  return out;
}
const LANG_TEXT = bookLanguages();
const LANGS = [...LANG_TEXT.keys()];
const langOpt = (n) => ({ name: n, value: n, description: LANG_TEXT.get(n) || '' });

// "Caelian and Anjali" gives both; "Caelian, plus one language that fits the
// culture" gives Caelian and asks one.
function cultureLanguages(text, label) {
  const t = String(text || '');
  const pair = t.match(/^Caelian and (\w[\w' -]*)$/);
  if (pair) return [{ label, kind: 'language', gives: [langOpt('Caelian'), langOpt(pair[1])] }];
  if (/^Caelian, plus one language/i.test(t)) {
    return [{ label, kind: 'language', gives: [langOpt('Caelian')] },
      { label, kind: 'language', short: 'Culture', count: 1, options: LANGS.filter((n) => n !== 'Caelian').map(langOpt) }];
  }
  return [];
}
// A career's "Two languages" and "One interpersonal perk".
function careerPicks(p, label) {
  const out = [];
  const l = String(p.languages || '').match(/^(One|Two|Three) languages?$/i);
  if (l) out.push({ label, kind: 'language', count: WORDS[l[1].toLowerCase()], options: LANGS.filter((n) => n !== 'Caelian').map(langOpt) });
  const k = String(p.perk || '').match(/^One (\w+) perk$/i);
  if (k) {
    const options = PERKS.filter((x) => String(x.properties.group).toLowerCase() === k[1].toLowerCase())
      .map((x) => ({ name: x.name, value: x.name, description: x.summary || '' }));
    if (options.length) out.push({ label, kind: 'perk', short: k[1].charAt(0).toUpperCase() + k[1].slice(1), count: 1, options });
  }
  return out;
}
// A class's 1st-level abilities, as the advancement line in its own chapter
// counts them ("*Abilities: two signature, 3, 5.*"): signature abilities,
// then one heroic ability at each cost. A chapter with no such line (a class
// whose book isn't reproduced) asks nothing.
const CHAPTERS = new URL('../book/chapters/', import.meta.url);
export function classAbilities(cls) {
  const file = 'class-' + cls.toLowerCase() + '.yaml';
  if (!readdirSync(CHAPTERS).includes(file)) return [];
  const line = (readFileSync(new URL(file, CHAPTERS), 'utf8').match(/\*\*1st level:\*\*[^\n]*\*Abilities: ([^*]+)\*/) || [])[1];
  if (!line) return [];
  const own = ABILITIES.filter((a) => a.properties.class === cls && a.properties.level === 1 && !a.properties.subclass);
  const bare = (n) => n.replace(/\s*\([^)]*\)\s*$/, '');
  // The parts the builder's card shows, as the book prints them.
  const parts = (p) => {
    const out = {};
    const put = (k, v) => { if (typeof v === 'string' && v.trim()) out[k] = v.trim(); };
    put('action_type', p.action_type); put('cost', p.cost); put('keywords', p.keywords_display);
    put('distance', p.distance); put('target', p.target); put('trigger', p.trigger); put('power_roll', p.power_roll);
    put('tier1', p.tier1_display); put('tier2', p.tier2_display); put('tier3', p.tier3_display);
    put('effect', p.effect_display || p.effect);
    return out;
  };
  const opt = (a) => ({ name: bare(a.name), value: bare(a.name), description: a.summary || '', ability: parts(a.properties) });
  const out = [];
  const sig = line.match(/^(two |one )?signature/i);
  if (sig) out.push({ label: cls, kind: 'ability', short: 'signature', count: sig[1] ? WORDS[sig[1].trim().toLowerCase()] : 1, options: own.filter((a) => a.properties.type === 'signature').map(opt) });
  for (const m of line.matchAll(/\b(\d+)\b/g)) {
    const cost = Number(m[1]);
    const options = own.filter((a) => a.properties.type === 'heroic' && Number(a.properties.cost_amount) === cost);
    if (options.length) out.push({ label: cls, kind: 'ability', short: cost + '-' + String(options[0].properties.cost_resource || '').trim(), count: 1, options: options.map(opt) });
  }
  return out;
}

// The old name of the property; dropped wherever it is still found.
function dropOld(node) {
  if (Array.isArray(node)) { node.forEach(dropOld); return; }
  if (!node || typeof node !== 'object') return;
  delete node.skill_grants;
  for (const v of Object.values(node)) if (v && typeof v === 'object') dropOld(v);
}

export function buildAll() {
  const aspects = load('culture-aspects.json');
  const aspectByName = new Map(aspects.map((a) => [a.name.toLowerCase(), a]));
  for (const a of aspects) a.properties.pick_grants = readRule(a.properties.skill_options, a.name);

  const classes = load('classes.json');
  for (const c of classes) {
    const p = c.properties;
    const parts = String(p.skills || '').split(/\.\s+Then\s+|\s+and can choose\s+/i);
    p.pick_grants = [...parts.flatMap((s) => readRule(s, c.name)), ...classAbilities(c.name)];
    for (const sub of Array.isArray(p.subclasses) ? p.subclasses : []) {
      const rule = subclassRule(sub.description);
      const grants = rule ? readRule(rule, sub.name) : [];
      if (grants.length) sub.pick_grants = grants;
      else delete sub.pick_grants;
    }
  }

  const careers = load('careers.json');
  for (const c of careers) c.properties.pick_grants = [...readRule(c.properties.skills, c.name), ...careerPicks(c.properties, c.name)];

  const cultures = load('cultures.json').filter((c) => c.slug !== BUILD_YOUR_OWN);
  cultures.push(buildYourOwn(aspects));
  for (const c of cultures) {
    const p = c.properties;
    const names = [[p.environment, 'environment'], [p.organization, 'organization'], [p.upbringing, 'upbringing']]
      .filter((x) => x[0]).map((x) => (x[0] + ' ' + x[1]).toLowerCase());
    p.pick_grants = [...names.flatMap((n) => {
      const a = aspectByName.get(n);
      return a ? a.properties.pick_grants : [];
    }), ...cultureLanguages(p.languages, c.name)];
  }

  const ancestries = load('ancestries.json');
  for (const a of ancestries) {
    const grants = [];
    for (const t of Array.isArray(a.properties.signature_traits) ? a.properties.signature_traits : []) {
      const m = String(t.description || '').match(/You have one skill of your choice from the (\w+) skill group/i);
      if (m) grants.push({ label: t.name, count: 1, options: group(m[1]) });
    }
    if (grants.length) a.properties.pick_grants = grants;
    else delete a.properties.pick_grants;
  }
  const all = { aspects, classes, careers, cultures, ancestries };
  for (const list of Object.values(all)) { dropOld(list); decorate(list); }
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
  if (Array.isArray(node.pick_grants)) {
    for (const g of node.pick_grants) {
      if (!g.options || g.kind) continue;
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
  console.log('pick_grants written');
}
