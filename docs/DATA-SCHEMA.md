# Data Schema Reference

Every file in `data/` is a JSON array of ReferenceItem objects. Chronicle reads
them when the package is installed and serves each file to widgets.

## ReferenceItem Base Format

```json
{
  "slug": "unique-identifier",
  "name": "Display Name",
  "summary": "One line for lists.",
  "description": "Optional description text.",
  "properties": {},
  "source": "Draw Steel Heroes Book, ch. 3 (mcdm.heroes.v1), via Steel Compendium"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `slug` | string | Yes | Unique in its file, lowercase and hyphenated. Chronicle skips an entry with no slug and a second entry with the same one |
| `name` | string | Yes | Display name |
| `summary` | string | Derived | One line for lists and the hero creator. Generated from `description` (see "Generated fields") |
| `description` | string | No | The full text |
| `properties` | object | No | Everything specific to the file |
| `tags` | array | No | Searchable labels |
| `source` | string | Yes | Where the entry comes from (see "Provenance") |

**Fields specific to a file go inside `properties`.** Chronicle's `ReferenceItem`
(`internal/systems/system.go`) reads only the keys above at the root, so any other
root key is invisible to it. `organization-templates.json` and `role-templates.json`
are the exceptions: `monster-engine.js` and `monster-builder.js` read their fields
at the root. Do not copy that shape into a new file.

## How a data file becomes a page (the rendering contract)

A file shows in Chronicle's reference lists only when it has a category in
`manifest.json`. The lists are at `/campaigns/:id/systems/drawsteel/browse`; the
Rules page itself opens the book. Chronicle uses an entry in four places:

| Where | What it prints |
|---|---|
| Category list | `name` and `summary` |
| Entry page, "At the table" | Each declared field, in order. Where the field is a `_display` twin, the structured value it was made from is drawn instead |
| The Rulebook's generated lists | Each declared field as text. An object, an array or a missing key is left out |
| Tooltip route | Each declared field with Go's `%v`, so an object prints as `map[cost:1 name:Beast Legs]`, an array as `[Attack Melee]`, and `{@category term}` markup prints as it is written |

The rules that follow from it:

1. **A declared `fields[].key` must exist in the data and hold a text, number or
   true/false.** Otherwise it is missing or garbage, with no error.
2. **A value that is an object or an array, or that carries `{@category term}`
   markup anywhere in its file, is declared through its generated `_display` twin.**
3. **No property is `null`.** Leave the key out.
4. **A category marked `"director": true` is for Directors only.** Chronicle keeps
   its pages, search hits, tooltips and raw data file from players. The *Monsters*
   book datasets and the example creatures carry it (`creatures`, `monsters`,
   `creature-abilities`, `malice-features`, `animal-traits`, `monster-building`,
   `encounter-building`); set it in `tools/_render-fields.mjs`.
5. **A widget-only file players must not read goes in the manifest's top-level
   `director_data` list**, which keeps the raw file from players the same way
   (`organization-templates.json`, `role-templates.json`, `transformations.json`,
   `ability-pictures.json`).

`tools/test-render-contract.mjs` checks 1 to 3 and `tools/test-director-data.mjs`
pins the lists in 4 and 5. Chronicle refuses a manifest with more than 40
categories or 100 fields in one.

### Manifest root keys that are not categories

`tools/build-render-fields.mjs` rewrites only `categories`, so these are edited by
hand and survive a rebuild.

`creator_features` tells Chronicle where to fill a hero's `features_json` from at
creation and level-up: `file` is the data file, `field` the hero field it fills,
`class_field` and `subclass_field` the `properties` keys that tie an entry to the
hero's class and subclass, and `kinds` the `properties.kind` values taken
(`feature`; a `choice` is the player's to make, so it is left out).

`rules` is the one home of the power roll's numbers: `roll.dice` (`2d10`),
`roll.tiers` (11 or lower, 12 to 16, 17 or higher), `roll.crit` (`natural_min` 19,
always tier 3), `roll.edge` (+2), `roll.bane` (-2), `roll.double_shifts_tier` (two
edges or two banes move the outcome one tier) and `characteristics`. Chronicle
checks it at load and serves it at `/campaigns/:id/systems/drawsteel/rules-block`.
`crafting` repeats dice, edge, bane, tiers and characteristics because a Chronicle
older than the rules block reads only that. `tools/test-rules-block.mjs` pins the
two against each other, the `crits` block, the book and the glossary.

`fight_practice` names what can run in a practice fight, which keeps and tells nothing:
`private_rolls` (widgets that write and post nothing there), `hero_view` (the widget that
draws a hero's line) and `hero_stamina` / `hero_stamina_now` (the hero fields for the
most and current Stamina). See `docs/WIDGET-GUIDE.md`.

### Generated fields

| Key | What it is |
|-----|-----------|
| `<key>_display` | One-line text made from the structured `<key>`, with reference markup resolved to the words it shows. The manifest points at this; widgets keep reading `<key>` |
| `<key>_text` | The same in **authored** prose, where a generated line would be worse (`encounter-building.json`'s `budget_band_text`). The generator never overwrites it |
| `details_display` | In files whose entries don't share a key set, everything without its own column, in one string |
| `provenance_display` | `custom_fields`, `derived_from` and `omissions`, in one string |
| `summary` (root) | The first sentence of `description`. A `summary` written by hand is kept |

**After editing any `data/*.json` by hand, run the generator:**

```bash
node tools/build-render-fields.mjs          # rewrite data/*.json + manifest.json
node tools/build-render-fields.mjs --check  # CI mode: fail if anything is stale
```

It also writes `manifest.json`'s `categories` from the `CATEGORIES` declaration in
`tools/_render-fields.mjs`, so change columns there, never in the manifest.

## Provenance

The root `source` is either a real citation (`"Draw Steel Heroes Book, ch. 3
(mcdm.heroes.v1), via Steel Compendium"`) or the exact string `"custom"` for this
package's own work. It is what tells published rules text and this package's own
content apart, which the licensing position in `data/NOTICE.md` depends on.

- Never put `source` inside `properties`.
- A citation must be true. Leave it out rather than guess, and never cite Creative
  Commons for Draw Steel rules text (see `LICENSE` and `data/NOTICE.md`).
- `tools/test-render-contract.mjs` fails an entry with no `source` unless its file is
  in `SOURCE_PENDING` (`tools/_render-fields.mjs`). No new file can join that list,
  and a file that becomes fully sourced must leave it.

| File still pending | Why |
|------|-------------|
| `rules-glossary.json` | 45 of its terms still need a book and chapter |
| `skills.json` | Each skill needs a book and chapter |
| `rulebook-frontpage.json` | Mostly authored page text, but some entries carry tier and modifier tables that may reproduce published numbers |

These `properties` go with it:

| Field | Type | Meaning |
|-------|------|---------|
| `custom_fields` | array | On a published entry, the fields written for this package. Every `ancestries.json` entry carries `["description"]`, because the published descriptions are setting fiction and are not reproduced |
| `derived_from` | string | On a `"custom"` entry computed from other data here, the file it came from, so it can be checked again |
| `omissions` | array | Published content left out, and why |

### Card looks

`properties.card_border` and `properties.card_colour` say how Chronicle's hero
creator draws an entry's card. They are a look, not rules text: they are never
folded into Details and never declared in the manifest.

- `card_border` is a key from Chronicle's border library: `carved-stone`, `earth`,
  `fire`, `ice`, `storm`, `glass`, `glass-smoke`, `glass-sea`, `glass-rose`,
  `glass-midnight`, `rune-metal`, `great-rune`, `thorn-glass`, `scales` or `vine`. An
  unknown key gives a plain card.
- `card_colour` is `#` and six lower-case hex digits. Without it the border keeps its
  own colour.

Every `ancestries.json` entry carries both (`tools/test-card-looks.mjs`).

## creatures.json

This package's own example stat blocks, all `"source": "custom"`. A creature copied
from a published book needs a real citation naming book and chapter.

```json
{
  "slug": "goblin-sniper",
  "name": "Goblin Sniper",
  "summary": "L1 Artillery Minion",
  "description": "A small, cunning goblin that pelts enemies with arrows...",
  "properties": {
    "level": 1,
    "organization": "Minion",
    "role": "Artillery",
    "ev": 3,
    "size": "1S",
    "keywords": "Humanoid",
    "faction": "Goblin, Evil",
    "stamina": 3,
    "winded": 1,
    "speed": 5,
    "stability": 0,
    "might": -2,
    "agility": 1,
    "reason": 2,
    "intuition": 0,
    "presence": 1,
    "free_strike": "2 damage",
    "traits": "",
    "abilities_json": "[{\"name\":\"Shortbow Shot\",\"type\":\"signature\",...}]",
    "villain_actions_json": ""
  },
  "tags": ["minion", "artillery", "level-1", "humanoid"],
  "source": "custom"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `level` | number | Yes | Creature level |
| `organization` | string | Yes | Minion, Horde, Platoon, Elite, Leader, Solo or Swarm |
| `role` | string | Yes | Ambusher, Artillery, Brute, Controller, Defender, Harrier, Hexer, Mount or Support |
| `ev` | number | Yes | Encounter Value |
| `size` | string | Yes | Size notation (1S, 1M, 1L, 2, 3) |
| `keywords` | string | Yes | Creature keywords, comma separated |
| `stamina`, `winded` | number | Yes | Stamina, and half of it rounded down |
| `speed` | number | Yes | Squares |
| `stability` | number | Yes | Forced movement reduction |
| `might`, `agility`, `reason`, `intuition`, `presence` | number | Yes | Characteristics |
| `free_strike` | string | Yes | Damage text (`"2 damage"`) |
| `traits` | string | No | Trait text, with reference markup. Empty when it has none |
| `abilities_json` | string | Yes | JSON text: an array of abilities |
| `villain_actions_json` | string | No | JSON text: an array of villain actions, empty when it has none. A Leader or Solo needs three |
| `faction` | string | No | Faction and leaning, comma separated (`"Goblin, Evil"`) |
| `immunities` | string | No | Damage and condition immunities |

### Stat Calculation

EV, Stamina, free strike and highest characteristic must be what the published
formulas give (swarms excepted; Draw Steel publishes none for them). The formulas are
evaluated only by `DrawSteelFormulas` in `widgets/monster-engine.js`, against
`monster-building.json` and `encounter-building.json`.

## monsters.json

The Monsters book's stat blocks, the Bestiary's "Draw Steel book" source. Each
entry's `properties` are a Creature page's fields, so a book creature reads and
copies like a page. It differs from `creatures.json` in these:

- `role` is empty for a leader or solo.
- `immunities`, `weaknesses`, `movement` and `with_captain` are on every entry, as
  comma text, empty when the book prints "-".
- `group` is the book chapter. `traits`, `abilities_json` and `villain_actions_json`
  are JSON text in the shapes the creature editor writes.
- A minion carries `ev_note: "for four minions"`.

`tools/test-render-contract.mjs` keeps named villains, characters and gods out.

## creature-abilities.json

Ability templates the creature editor's generator and Add abilities drawer offer.
Most are the Monsters book's creature abilities as printed; the rest are this
package's own. What was left out, and why, is in `data/NOTICE.md`. Damage numbers are
those of the original creature: the editor replaces them with the published damage
for the creature they are added to (`DrawSteelFormulas.damageTiers`).

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | `signature`, `action`, `maneuver`, `triggered`, `villain-action` or `trait` |
| `organizations` | array | `minion`, `horde`, `platoon`, `elite`, `leader`, `solo`. The editor offers it only to those. A villain action is only ever for `leader` and `solo` |
| `roles` | array | The roles it suits, offered first to a creature with one of them. Empty for one made only for leaders and solos, which have no role |
| `keywords` | array | Ability keywords |
| `distance`, `target` | string | As printed (`Melee 1`, `3 cube within 1`) |
| `power_roll` | string | What is added to the roll |
| `tier1`, `tier2`, `tier3` | string | Results for 11 or lower, 12 to 16, 17 or higher |
| `effect` | string | Effect text |
| `trigger` | string | What sets off a triggered ability |
| `villain_action_order` | string | `opener`, `crowd-control` or `ultimate` |

## abilities.json

Hero abilities: the eleven classes', the kits' signature abilities, the common
actions every creature has, and those that perks, titles, treasures, ancestry traits
and complications grant.

Slugs are namespaced by owner (`<class>-<ability>`, `kit-<ability>`,
`common-<ability>`) because ability names repeat across classes.

A **granted ability** has `category` `perk`, `title`, `treasure`, `ancestry` or
`complication`, no `class`, and `granted_by`: the slug of the entry that grants it
(ancestries add `granted_via`, the trait). Its slug is
`<category>-<source slug>-<ability name>`. The granting entry lists it in
`properties.grants_abilities` and keeps the words in its own text too.
`tools/test-granted-abilities.mjs` pins both directions.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `category` | string | Yes | Who grants it: `class`, `kit`, `common`, or one of the five above |
| `type` | string | Yes | `signature`, `heroic` (costs Heroic Resource), `free-strike`, `common-ability` or `ability` |
| `class` | string | class only | The class's name |
| `kit` | string | kit only | The kit's name |
| `subclass` | string | No | The subclass, tradition or specialization that grants it |
| `level` | number | class only | Level at which it is offered (lowest, if several) |
| `levels` | array | No | Only when it is offered at more than one level |
| `action_category` | string | common only | `main action`, `maneuver` or `move action` |
| `action_type` | string | No | Main action, Maneuver, Triggered, Free triggered, Free maneuver, Move or No action |
| `cost` | string | heroic only | `"5 Clarity"`; `cost_amount` and `cost_resource` are its two halves |
| `keywords` | array | No | Every one must exist in `ability-keywords.json` |
| `distance`, `target` | string | No | As printed |
| `power_roll` | string | No | Characteristics added, such as `"Might or Agility"` |
| `tier1`, `tier2`, `tier3` | string | No | Never present without `power_roll` |
| `additional_power_rolls` | array | No | Further rolls in the same ability: `{intro?, power_roll, tier1..3}` |
| `effect`, `trigger`, `special` | string | No | The entries of those names |
| `rules_text` | string | No | Rules prose printed after the Effect entry |
| `strained` | string | No | Talent |
| `mark_benefit` | string | No | Tactician |
| `spend`, `persistent` | array | No | `{label, text}` entries |
| `omissions` | array | No | See "Provenance" |

`tools/test-abilities-data.mjs` enforces these.

## ability-keywords.json

Ability keyword definitions. `properties.group` is `Core`, `Elemental
specialization`, `Talent tradition`, `Beastheart ability`, `Summoner ability` or
`Helper`. An entry that is not a published keyword is `"source": "custom"` with a
`note` saying why it exists.

## rules-glossary.json

The definitions behind `{@category term}` tooltips and the Rulebook's terms: the term
is the entry's `slug`, and `properties.category` is one of:

| Category | Examples |
|----------|----------|
| `condition` | frightened, dazed, slowed, bleeding, grabbed, hidden |
| `movement` | shift, push, pull, slide, climb-or-swim, crawl, burrow |
| `duration` | eot (End of Turn), save-ends |
| `resource` | temporary-stamina, surge, recovery, malice, victories, hero-token |
| `action` | free-strike, main-action, maneuver, catch-breath, grab, charge |
| `combat` | forced-movement, power-roll, stability, winded, potency, flanking |
| `keyword` | magic, psionic, melee, strike, kit, the characteristics |
| `subclass` | one entry per subclass, with `properties.class` |

## organization-templates.json

What the creature editor knows about each organization. The fields sit at the root.

| Field | Provenance | Description |
|-------|-----------|-------------|
| `organization_modifier` | published | Multiplier in the EV and Stamina formulas |
| `stamina_organization_modifier` | published | The Stamina-only multiplier; differs for minion (0.125) and solo (5) |
| `hero_slots_filled` | published | Hero slots one creature fills in Quick Encounter Building |
| `hero_ratio` | published | `"creatures:heroes"`, read by `MonsterEngine.heroesPerCreature` |
| `villain_action_count` | published | 3 for leaders and solos, 0 otherwise |
| `default_speed`, `default_stability` | **custom** | This package's suggestion for a new creature |
| `ev_multiplier`, `stamina_base`, `stamina_per_level` | **custom** | This package's own linear approximations. They disagree with the published formulas, and no creature figure is computed from them |

`custom_fields` lists the custom ones on each entry. `swarm` is `"source": "custom"`
with null modifiers: Swarm is a published creature *keyword*, and the Monsters book
prints no modifier, formula or hero-slot rate for it, so a swarm's EV and Stamina are
the Director's to set.

## role-templates.json

One entry per role, fields at the root. `role_modifier` feeds the published Stamina
formula and `damage_modifier` the published damage formula. `primary_stat` and
`characteristics` are this package's own suggestion; Draw Steel publishes no
characteristics per role.

## ancestry-point-buy.json

The published ancestry-point rules, plus two aids for inventing an ancestry.
`properties.rule_type` is `budget`, `trait-class`, `baseline`, `table`,
`special-case`, `benchmark` or `checklist`.

**Draw Steel publishes no costing table for inventing ancestry traits.** The two aids,
`custom-ancestry-costing-benchmark` (what the published 1-point and 2-point traits do)
and `custom-ancestry-checklist`, are `"source": "custom"` with `derived_from`, and must
never be presented as rules. `ancestry-point-budgets` is made from `ancestries.json`
and pinned against it by `tools/test-build-your-own-data.mjs`, so change both together.

## monster-building.json

The published rules for making a monster. A formula entry states the **equation**
(`formula` is text, `rounding` is `"up"`, `inputs` names the variables), never a table
of figures for one level.

| Slug | What it carries |
|------|-----------------|
| `monster-building-caveat`, `reskinning-monsters` | Why published stat blocks should be reskinned, and what may change |
| `role-and-damage-modifier-table` | `rows`: `role_modifier` and `damage_modifier` per role, and per organization for elite, leader and solo |
| `organization-modifier-table` | `rows`: `organization_modifier` and `stamina_organization_modifier` |
| `encounter-value-formula` | `((2 * level) + 4) * organization_modifier`, rounded up |
| `stamina-formula` | `((10 * level) + role_modifier) * stamina_organization_modifier`, rounded up |
| `damage-and-power-roll-tiers` | `(4 + level + damage_modifier) * tier_modifier`, tier modifiers 0.6 / 1.1 / 1.4, halved for horde and minion |
| `target-count-damage-adjustment` | ×0.8 / ×0.5 / ×1.2 for target counts off the expected |
| `monster-characteristics-and-potency` | Highest characteristic = `1 + echelon`; potency per tier; leader and solo bonuses; free strike = tier 1 |
| `instant-solo-creature` | Turning a leader or elite into a solo |
| `animal-trait-point-buy`, `animal-notation` | 4 free trait points and +2 EV per point beyond; the `"Predator B: Swiftness, Pack"` shorthand |
| `organization-*`, `role-*` | What each organization and role is |

## encounter-building.json

The published encounter-building steps. `properties.rule_type` is `procedure`,
`difficulty`, `formula`, `adjustment`, `constraint` or `guideline`.

- The five `difficulty-*` entries carry `budget_band` (`{lower, upper,
  upper_inclusive}`, as expressions over `party_es` and `one_hero_es`),
  `budget_band_text` and `victories`.
- `encounter-strength` carries the `4 + (2 * hero_level)` formula and the published
  table for 1 to 8 heroes at levels 1 to 10.
- `quick-encounter-building` carries `fill_rates` and `difficulty_adjustments`.

## negotiation.json

The published negotiation rules (Heroes Book ch. 11), by `properties.kind`. Interest
and patience changes are signed numbers; `0` means no change. The chapter's sample
negotiation is not reproduced (see `data/NOTICE.md`).

| `kind` | Entries | Fields |
|--------|---------|--------|
| `attitude` | The six starting attitudes | `interest`, `patience`: the NPC's starting values |
| `motivation` | The twelve motivations and pitfalls | The text is in `description` |
| `argument-outcome` | What an argument does: appeal to a motivation, one already used, neither, a pitfall, caught in a lie | With a power roll, `test`, `roll` and `tiers` (`{t1, t2, t3}`, each `{interest, patience}`); with none, `interest` and `patience`. The "neither" entry also has `natural` (the patience change on those natural rolls) and `repeat_tier` (the automatic tier for the same argument twice) |
| `offer` | One per Interest level 0 to 5 | `interest`, `response` (the published "Yes, and..." label) |
| `rule` | The procedure | `minimum` and `maximum` on interest and patience; `roll` and `tiers` on `uncovering-motivations`; `impression_table` on `renown-and-negotiation`; `patience_bonus` (`[{speakers, patience}]`, for at least that many heroes who speak the NPC's language) on `language-and-patience` |

## malice-features.json

The Director's Malice features: the basic ones any monster can use, and each monster
group's own.

| Property | Type | Description |
|----------|------|-------------|
| `group` | string | Matches `monsters.json`'s `group` exactly; `""` for a basic feature |
| `cost` | number | Malice to spend (the lowest figure for "N+" and ranges) |
| `cost_text` | string | The printed cost, only when it is not a plain "N Malice" |
| `min_level` | number | Only for groups printed in level tiers: the tier's level |
| `applies_to` | string | Dragons only: which dragon's block it is from |
| `action_type`, `keywords`, `distance`, `target`, `power_roll`, `tier1` to `tier3`, `trigger`, `effect` | | As in `monsters.json`, when the feature is printed as an ability |

## animal-traits.json

The published menu of traits bought to build a custom animal. The budget rule is in
`monster-building.json`, `animal-trait-point-buy`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `group` | string | Yes | `Mobility`, `Defensive`, `Offensive` or `Supernatural` |
| `cost` | number | Yes | Points |
| `repeatable` | number | No | How many times it may be taken; absent means once |
| `upgrade` | object | No | `{cost, text}`, the published "+N Point" upgrade |
| `optional` | string | No | The published "Optional:" line |
| `granted_ability` | object | No | A full ability the trait grants |

## treasures.json and projects.json

Both carry the four crafting-project lines as printed: `item_prerequisite`,
`project_source`, `project_roll_characteristic` and `project_goal`.

| Field | File | Description |
|-------|------|-------------|
| `type` | treasures | `Consumable`, `Trinket`, `Leveled` or `Artifact` |
| `kind` | treasures | A leveled treasure's kind: `Armor`, `Implement`, `Weapon` or `Other` |
| `echelon` | treasures | `1st` to `4th`, for consumables and trinkets |
| `keywords` | treasures | Comma-separated text |
| `effect` | treasures | The effect; for an artifact, its whole rules text |
| `level_1`, `level_5`, `level_9` | treasures | A leveled treasure's benefit at each level |
| `group` | projects | `Crafting`, `Research` or `Other` |

## companions.json and summons.json

The Beastheart's companions, and the Summoner's portfolio minions and champions.
Players see both: they are not from the Monsters book. They share `kind`
(`companion`, `minion`, `champion`), `level`, `organization`, `size`, `speed`,
`stability`, `stamina` (printed text, `= yours`), `free_strike` (printed text,
`1 + M`), the five characteristics, `keywords`, `immunities`, and three arrays:
`traits` (`{name, description}`), `abilities` and `advancement` (`{level, name,
effect}`).

- Companions add `skills`. Summons add `portfolio` (Demon, Elemental, Fey, Undead),
  `circle` (Blight, Storms, Spring, Graves), `role` and `cost` (the essence cost as
  printed).
- `manifest.json`'s `companion_follows_hero` declares "= yours" for Chronicle: when the
  hero's `class` is Beastheart, a tied companion page is served the hero's
  `stamina_max` as its `stamina` and half of it, rounded down, as `winded`. Only what is
  served changes; the page's own numbers stay as the Director typed them, and current
  Stamina is never touched. Chronicle ignores a malformed block, so
  `tools/test-companion-follows-hero.mjs` checks every key.

## Hero creation: classes.json, cultures.json and the manifest's creator blocks

Chronicle's hero creator asks one step per text field of the `drawsteel-character`
preset that has a pick list, in the preset's `creator_order`. Each field's `creator`
block says what the rules ask of it:

- `"needed": true`: the book expects this pick, so the creator does not offer to skip
  it. It never refuses a hero that leaves it empty.
- `"from": {"step": "class", "property": "subclasses"}`: the step lists what the
  earlier pick's entry carries. The three culture steps read a "Build your own
  culture" pick the same way.
- `"count_from": [...]`: how many to pick, from a number on the earlier pick's entry. A
  subclass's own `kits` overrides its class; `kit_note` is the line shown beside it.
- `"grants"`: the property (`pick_grants`) that lists the skills, languages, perks and
  abilities a pick gives, and the hero field each lands in.

| `classes.json` property | Meaning |
|---|---|
| `kits` | Kits the class uses at 1st level: 0, 1 or 2 |
| `kit_note` | The class's kit rule in plain words |
| `subclasses` | Array of `{name, kits?, kit_note?}`. The stormwight fury carries `kits: 0` because it uses stormwight kits |
| `subclasses_text` | The subclass names, for the reference table |
| `subclass_count` | How many subclasses to pick, when it is not one |

`cultures.json` holds only whole cultures, so a culture pick is never a single aspect;
the aspects are in `culture-aspects.json`. Each culture carries `skill_options` (one
skill from each of its three aspects), `skill_options_quick_build` and `languages`.
`tools/test-hero-creation-rules.mjs` pins all of this.

`pick_grants` (classes, subclasses, careers, cultures, culture aspects, ancestries) is
written by `node tools/build-pick-grants.mjs` from each entry's own rule text; the text
stays the rule. A grant is `{label, kind?, short?, gives: [{name, value}]}` for
something given outright, or `{label, kind?, short?, count, options: [...]}` for a
choice. `kind` is `language`, `perk` or `ability`; without one it is a skill.

## class-features.json

One entry per class or subclass feature, levels 1 to 10, for all eleven classes. The
feature's rules text is `description`; abilities stay in `abilities.json`.

| Property | Type | Meaning |
|---|---|---|
| `class` | string | Class slug, as in `classes.json` |
| `subclass` | string | A subclass name from `classes.json`, or `""` for a class-wide feature |
| `domain` | string | Censor domain features only. The domain is not a censor subclass, so the hero creator leaves them for the player to add |
| `level` | number | Level the feature is gained |
| `kind` | string | `feature`, `domain feature`, `option` (one of the picks a feature offers; left to the player), `choice`, `ability choice`, `characteristic increase` or `perk or skill` |
| `grants_abilities` | array | `abilities.json` slugs the feature grants or offers a pick from |
| `asks` | array | What the player chooses when a level-up reaches the feature's level: `{kind, count?, from?, groups?, pool?}`. `kind` is `perk`, `skill`, `ability` or `feature`; `groups` limits it to those perk or skill groups; `from` lists slugs, and an ability choice without it offers `grants_abilities`; items with one `pool` at a level are one choice between them. Level 1 has none, because the hero creator asks through `pick_grants` |
| `increases` | array | What the feature adds to a hero's numbers: `{fields, by, to, max, choose, from, at}`, read by Chronicle through `creator_numbers.levels`. An ancestry's purchased trait can carry one too |

`tools/test-class-features.mjs` pins the coverage and the slug references, and
`tools/test-level-numbers.mjs` checks each increase against its text.

## languages.json

A hero's `languages_json` holds these names.

| Property | Type | Meaning |
|---|---|---|
| `group` | string | `Common tongue`, `Playable peoples`, `Other speaking peoples`, `Human languages` or `Dead languages` |
| `spoken_by` | string | Who speaks it, as the book lists them |
| `foundry_key` | string | The Foundry system's key for it (`DRAW_STEEL.languages`); absent where the system has none |

## Other reference files

| File | `properties` |
|---|---|
| `ancestries.json` | `size`, `speed`, `stability`, `ancestry_points`, `quick_build`, `signature_traits`, `purchased_traits` |
| `kits.json` | `armor`, `weapon`, `equipment`, the bonuses, `signature_ability` (also in `abilities.json`; the two must agree) |
| `careers.json` | `skills`, `languages`, `perk`, `renown`, `wealth`, `project_points`, `questions`, `inciting_incidents`, and the quick-build picks |
| `complications.json` | `benefit` and `drawback`, or `benefit_and_drawback` when the book prints them as one |
| `perks.json` | `group`. The perk's whole text is its `description` |
| `titles.json` | `echelon`, `prerequisite`, `effect`, `special` |
| `skills.json` | `group`: Crafting, Exploration, Interpersonal, Intrigue or Lore. The `slug` is the Foundry system's key for the skill, which is what a hero stores |
| `creature-keywords.json` | None: a name and a description |
| `tests.json`, `montages.json`, `downtime.json` | `kind` and `topic`; the text is in `description` |
| `director-rules.json` | `rule_type`; `challenge` and `victories` on the Victory awards |

## Widget-only data files

These have no manifest category, so they are not in the reference lists. Widgets fetch
them from the data route.

| File | Read by | Shape |
|------|---------|-------|
| `class-fights.json` | Class Fights | Per class, a `class-resource-<class>` rules entry and an `example-fight-<class>` scene (`"source": "custom"`), plus `power-roll` and `winded-and-dying`. See WIDGET-GUIDE.md |
| `credits.json` | Handbook Credits | `mcdm-team` entries (`group`, `role`, `order`) and one `tally` entry with the rule counts |
| `rulebook-examples.json` | Rulebook Front Page, Example Player | Staged scripts: `stage`, `lines[]`, optional `scene` |
| `rulebook-frontpage.json` | Rulebook Front Page | Blocks by `kind`: `hero`, `characteristic`, `conditions`, `worked-scene` |
| `organization-templates.json`, `role-templates.json` | Creature editor and generator | See their sections. Directors only |
| `ability-pictures.json` | Monster maker | One entry per sheet: `image`, a `data:image/webp` picture of a four by four grid, and `pictures`, its sixteen in reading order (`name`, and what each stands for: `words` in an ability's name, `element`, `text` in its rules, `kinds`). Under 500 KB in all. Directors only |
| `transformations.json` | Character Sheet's Changes drawer | Ready-made hero changes: `kind`, `from` (`<file>#<slug>`), `changes` (`{field, op, value, label?}`), `choices`. Directors only |

## @Reference Syntax

`{@category term}` in a text field names a glossary term:

```
"tier3": "9 damage; {@condition frightened} ({@duration save-ends})"
```

- `term` must be a `slug` in `rules-glossary.json`.
- `{@condition taunted|taunts}` shows "taunts" and opens the "taunted" definition.
- `widgets/reference-renderer.js` turns it into a tooltip after escaping the text.
  `REF_MARKER_SOURCE` in `tools/_render-fields.mjs` must stay the same pattern.

**Keep the markup in the structured value and the `description`**, where widgets and
the Rulebook turn it into terms. It is resolved to plain words only in the generated
`_display` twins and `summary`, which some places print as they are. The choice of twin
or bare key is per file: if one entry's value carries markup, the manifest points at
the twin for all of them. Stripping the markup from the data instead would delete every
tooltip with nothing failing, so `tools/test-render-contract.mjs` pins both halves.

## Validation

```bash
node --test tools/test-render-contract.mjs        # manifest keys, scalar values, provenance, derived fields fresh
node --test tools/test-monster-formulas.mjs       # creature stats vs the published formulas
node --test tools/test-build-your-own-data.mjs    # provenance flags, @references, derived tables
node --test tools/test-*.mjs                      # everything
```
