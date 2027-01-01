// What a pick brings along in Chronicle's hands-on hero creator (the character
// preset's `creator_build.suggest`), read from the package's own data: the book's
// quick builds. Nothing here is chosen by this package; an entry the book gives no
// quick build for suggests nothing.

// The names of `names` found whole in `text`, in the order they stand there.
function found(text, names) {
  const at = (n) => text.search(new RegExp('(?<![\\p{L}\\p{N}])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'u'));
  return names.map((n) => [at(n), n]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]).map(([, n]) => n);
}
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const grants = (p, kind) => (p.pick_grants || []).filter((g) => (g.kind || 'skill') === kind).flatMap((g) => g.options || []).map((o) => o.name);
// A suggestion only for a choice the entry leaves open; what it gives outright needs none.
const open = (p, kind, names) => names.filter((n) => grants(p, kind).includes(n));
const filled = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.length));

export function heroSuggestions({ classes, features, kits, cultures, careers }) {
  const byClass = {};
  for (const c of classes) {
    const p = c.properties;
    const text = features
      .filter((f) => f.properties.level === 1 && f.properties.class === c.name.toLowerCase())
      .flatMap((f) => [...f.description.matchAll(/Quick build: ([^\n]+)/g)].map((m) => m[1]))
      .join(' | ');
    byClass[c.name] = filled({
      subclass: found(text, p.subclasses.map((s) => s.name)).slice(0, p.subclass_count || 1),
      kit: found(text, kits.map((k) => k.name)).slice(0, p.kits || 0),
      ability: found(text.replace(/!/g, ''), [...new Set(grants(p, 'ability'))].map((n) => n.replace(/!/g, '')))
        .map((n) => grants(p, 'ability').find((g) => g.replace(/!/g, '') === n)),
      skill: [...new Set(open(p, 'skill', [...list(p.skills_quick_build), ...[...text.matchAll(/the ([^|.]+?) skill/g)].map((m) => m[1])]))],
    });
  }
  const entries = (rows, make) => Object.fromEntries(rows.map((r) => [r.name, filled(make(r.properties))]).filter(([, v]) => Object.keys(v).length));
  return {
    class: byClass,
    culture: entries(cultures, (p) => ({ skill: open(p, 'skill', list(p.skill_options_quick_build)) })),
    career: entries(careers, (p) => ({ skill: open(p, 'skill', list(p.skills_quick_build)), perk: open(p, 'perk', list(p.perk_quick_build)) })),
  };
}

// A Font Awesome sign for each entry without a picture of its own. A culture
// takes its environment's.
const SIGNS = {
  ancestry: {
    Devil: 'fire-flame-curved', 'Dragon Knight': 'dragon', Dwarf: 'gem', Hakaan: 'mountain', 'High Elf': 'star',
    Human: 'eye', Memonek: 'gears', Orc: 'hand-fist', Polder: 'seedling', Revenant: 'skull',
    'Time Raider': 'hourglass-half', 'Wode Elf': 'leaf',
  },
  career: {
    Agent: 'user-secret', Aristocrat: 'crown', Artisan: 'hammer', Beggar: 'hand-holding', Criminal: 'mask',
    Disciple: 'hands-praying', Explorer: 'compass', Farmer: 'wheat-awn', Gladiator: 'khanda', Laborer: 'person-digging',
    "Mage's Apprentice": 'hat-wizard', Performer: 'masks-theater', Politician: 'landmark', Sage: 'book',
    Sailor: 'anchor', Soldier: 'shield-halved', Warden: 'tree', 'Watch Officer': 'bell',
  },
  subclass: {
    Guardian: 'shield-halved', Prowler: 'paw', Punisher: 'gavel', Spark: 'bolt', Exorcist: 'ghost', Oracle: 'eye',
    Paragon: 'flag', Creation: 'hammer', Death: 'skull', Fate: 'hourglass-half', Knowledge: 'book-open',
    Life: 'heart-pulse', Love: 'heart', Nature: 'leaf', Protection: 'shield-halved', Storm: 'cloud-bolt', Sun: 'sun',
    Trickery: 'masks-theater', War: 'khanda', Earth: 'mountain', Fire: 'fire', Green: 'seedling', Void: 'circle-notch',
    Berserker: 'hand-fist', Reaver: 'wind', Stormwight: 'paw', Chronokinetic: 'stopwatch', Cryokinetic: 'snowflake',
    Metakinetic: 'person-running', 'College of Black Ash': 'smog', 'College of Caustic Alchemy': 'flask',
    'College of the Harlequin Mask': 'mask', Blight: 'biohazard', Graves: 'skull', Spring: 'seedling',
    Storms: 'cloud-bolt', Insurgent: 'fire-flame-curved', Mastermind: 'chess', Vanguard: 'flag',
    Chronopathy: 'stopwatch', Telekinesis: 'hand-sparkles', Telepathy: 'brain', Auteur: 'feather-pointed',
    Duelist: 'khanda', Virtuoso: 'music',
  },
};
const ASPECTS = {
  culture_environment: {
    Urban: 'city', Rural: 'wheat-awn', Nomadic: 'route', Secluded: 'place-of-worship', Wilderness: 'tree',
  },
  culture_organization: {
    Bureaucratic: 'scale-balanced', Communal: 'people-group',
  },
  culture_upbringing: {
    Academic: 'book', Creative: 'palette', Labor: 'hammer', Lawless: 'mask', Martial: 'shield-halved', Noble: 'crown',
  },
};

export function heroSigns({ cultures }) {
  const culture = {};
  for (const c of cultures) culture[c.name] = ASPECTS.culture_environment[c.properties.environment] || 'landmark-dome';
  const whole = Object.fromEntries(Object.entries(ASPECTS).map(([step, signs]) =>
    [step, Object.fromEntries(Object.entries(signs).map(([n, v]) => [n + ' ' + step.slice('culture_'.length), v]))]));
  return { ...SIGNS, culture, ...whole };
}
