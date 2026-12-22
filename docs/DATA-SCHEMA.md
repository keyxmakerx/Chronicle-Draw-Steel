# Data Schema Reference

Every file in `data/` is a JSON array of ReferenceItem objects, parsed by Chronicle's system loader on install.

## ReferenceItem Base Format

```json
{
  "slug": "unique-identifier",
  "name": "Display Name",
  "summary": "One line for the list table.",
  "description": "Optional description text.",
  "properties": {},
  "source": "Draw Steel Heroes Book, ch. 3 (mcdm.heroes.v1), via Steel Compendium"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `slug` | string | Yes | Unique identifier (lowercase, hyphenated) |
| `name` | string | Yes | Display name |
| `summary` | string | Derived | One line; the list table's Summary column. Generated from `description` — see "Generated fields" |
| `description` | string | No | Tooltip/detail text |
| `properties` | object | No | Arbitrary key-value metadata |
| `tags` | array | No | Searchable labels |
| `source` | string | Yes | Provenance — see "Provenance" |

**Domain-specific fields go inside `properties`.** The root carries only the
keys Chronicle's `ReferenceItem` reads there (`internal/systems/system.go`):
`slug`, `name`, `summary`, `description`, `properties`, `tags`, `source`. A
domain field at the root is invisible to every consumer. `summary` and
`source` are root fields because `internal/systems/system_pages.templ` prints
`item.Summary` in the list table and `item.Source` in the detail header and
never looks inside `properties`. (`organization-templates.json` and
`role-templates.json` are legacy exceptions with domain fields at the root,
read there by `monster-engine.js` and `monster-builder.js`; do not copy that
shape into a new file.)

## How a data file becomes a page (the rendering contract)

Chronicle renders this package through `internal/systems`, so data has to be shaped for its rules:

1. **`handler.go` `Index()` iterates `manifest.Categories` only.** A file in
   `data/` with no category in `manifest.json` is not in the reference browser at
   all.
2. **A category's `fields[].key` is looked up in `properties`.** If the key is
   absent, `propString` returns `""`: a blank table column and a silently
   omitted detail row, with no error.
3. **`propString` is `fmt.Sprintf("%v", value)`, so it only formats scalars.** An
   object prints as `map[cost:1 name:Beast Legs]`, an array of objects as
   `[map[…] map[…]]`, an array of strings as `[Attack Melee]`, and a JSON `null`
   as `<nil>`.
4. **Every declared field is a list column *and* a detail row** — the template
   has no detail-only slot. The list table is `w-full` inside an
   `overflow-hidden` wrapper, so each added column squeezes the rest.
5. **A category marked `"director": true` is for Directors only.** Chronicle
   keeps its pages, search hits, tooltips and raw data file from players. The
   *Monsters* book datasets and the example creatures (`creatures`, `monsters`,
   `creature-abilities`, `animal-traits`, `monster-building`,
   `encounter-building`) carry it; set it in `tools/_render-fields.mjs`, and
   `tools/test-director-data.mjs` pins the list. Files with no category that
   only widgets read (`organization-templates.json`, `role-templates.json`) go
   in the manifest's top-level `director_data` list instead, which keeps the
   raw file from players the same way.

### Manifest root keys that are not categories

`creator_features` tells Chronicle where to fill a hero's `features_json` from
at creation and level-up: `file` is the data file, `field` the hero field it
fills, `class_field` and `subclass_field` the `properties` keys that tie an
entry to the hero's class and subclass, and `kinds` the `properties.kind`
values taken (`feature`; a `choice` is the player's to make, so it is left out).
`tools/build-render-fields.mjs` rewrites only `categories`, so the key is
hand-edited and survives a rebuild.

`rules` is the one home of the power roll's numbers: `roll.dice` (`2d10`),
`roll.tiers` (the bands 11 or lower, 12 to 16, 17 or higher), `roll.crit`
(`natural_min` 19, always tier 3), `roll.edge` (+2), `roll.bane` (-2),
`roll.double_shifts_tier` (two edges or two banes move the outcome one tier)
and `characteristics` (Might, Agility, Reason, Intuition, Presence). Chronicle
validates it at load and serves it to widgets at
`/campaigns/:id/systems/drawsteel/rules-block`. Where `crafting` leaves a
number out, Chronicle takes it from `rules`; `crafting` still repeats dice,
edge, bane, tiers and characteristics because a Chronicle older than the
rules block reads only that. `tools/test-rules-block.mjs` pins the two
against each other, the `crits` block, the book and the glossary. The key is
hand-edited and survives a rebuild.

### Generated fields

Because of (3), a `properties` value that is an object or an array cannot be a
manifest field. Nor can a value carrying `{@category term}` reference markup:
Chronicle has no renderer for it and prints it verbatim (see "@Reference
Syntax"). `tools/build-render-fields.mjs` derives a scalar twin beside either:

| Key | What it is |
|-----|-----------|
| `<key>_display` | Machine-derived one-line rendering of the structured `<key>`, with any reference markup resolved to the words it displays. The manifest points at this; widgets keep reading `<key>`, markup intact. |
| `<key>_text` | **Authored** prose rendering of a structured value, where a generic render would be worse (`encounter-building.json`'s `budget_band_text`). Never overwritten by the generator. |
| `details_display` | For heterogeneous rules files (`monster-building.json`), everything without its own column, folded into one string. |
| `provenance_display` | `custom_fields` / `derived_from` / `omissions`, folded. |
| `summary` (root) | First sentence of `description`, so the list table's Summary column is never blank. An authored `summary` is kept as-is. |

**After editing any `data/*.json` by hand, run the generator:**

```bash
node tools/build-render-fields.mjs          # rewrite data/*.json + manifest.json
node tools/build-render-fields.mjs --check  # CI mode: fail if anything is stale
```

It also generates `manifest.json`'s `categories` from the single `CATEGORIES`
declaration in `tools/_render-fields.mjs`, resolving each column against the
real data, which makes failure (2) structurally impossible.
`tools/test-render-contract.mjs` re-checks the committed manifest, so a
hand-edit of `manifest.json` is caught.

## Provenance — root `source`, and `properties.custom_fields`

Every entry in `data/` declares its origin in the root `source`, not
`properties.source`, which the detail header never reads. `data/NOTICE.md` is
the licensing position and is only true if published rules text and this
package's own content can be told apart mechanically.

`tools/test-render-contract.mjs` fails if any entry lacks a root `source`
unless its file is in `SOURCE_PENDING` (`tools/_render-fields.mjs`). The list
is pinned both ways: a file that becomes fully sourced must be removed, and no
new file can be added.

Four files predate the rule and are still pending:

| File | Why pending |
|------|-------------|
| `rules-glossary.json` | Each term needs a book and chapter read off the published text |
| `skills.json` | Same |
| `creature-keywords.json` | Whether each keyword is published or authored is unchecked |
| `rulebook-frontpage.json` | Mostly authored UI prose, but some entries carry tier/modifier tables that may reproduce published numbers |

A citation is only worth having if true, so these carry none rather than a
guess. Every other file carries a real root `source`.

A citation must also be true about the licence. All `creatures.json` entries
are `"source": "custom"`: Draw Steel is not CC-BY-4.0 (see `LICENSE` and
`data/NOTICE.md`), and these are example stat blocks written for this package,
not reproduced monsters. The evidence and the trademark caveat are in
`data/NOTICE.md` → "creatures.json is example content".

| Field | Type | Meaning |
|-------|------|---------|
| `source` (root) | string | Provenance. Either a real citation — e.g. `"Draw Steel Heroes Book, ch. 3 (mcdm.heroes.v1), via Steel Compendium"` — or the exact string `"custom"`. |
| `properties.custom_fields` | array | Present on an otherwise-published entry whose *specific listed fields* were written for this package rather than reproduced. E.g. every `ancestries.json` entry carries `["description"]`, because the published ancestry descriptions are setting fiction that is deliberately not reproduced. |
| `properties.derived_from` | string | On a `"custom"` entry that was computed from other data in this package, the file it was computed from — so the derivation can be re-checked. |
| `properties.omissions` | array | Published content deliberately not reproduced, and why. |
| `properties.card_border` | string | The border the entry's card wears in Chronicle's hero creator: a key from Chronicle's border library (`carved-stone`, `earth`, `fire`, `ice`, `storm`, `glass`, `glass-smoke`, `glass-sea`, `glass-rose`, `glass-midnight`, `rune-metal`, `great-rune`, `thorn-glass`, `scales`, `vine`). A key Chronicle does not know gives a plain card. |
| `properties.card_colour` | string | The colour that border takes, as `#` and six lower-case hex digits. Left out, the border keeps its own colour. |

The two card properties are a look, not rules text: the builder never folds
them into Details and the manifest never declares them. Every
`ancestries.json` entry carries both; `tools/test-card-looks.mjs` pins that
each names a real border and a valid colour.

Operator-authored content (new ancestries, creatures, kits) and any worked
example, derived table or helper entry sets the root `"source": "custom"`;
published entries carry their real citation. `tools/test-build-your-own-data.mjs` enforces
this for the build-your-own files, and `tools/test-abilities-data.mjs` for
`abilities.json`.

## creatures.json

Each entry is a full stat block.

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
    "ev": 1,
    "size": "1S",
    "keywords": ["Goblin", "Humanoid"],
    "stamina": 7,
    "winded": 3,
    "speed": 6,
    "stability": 0,
    "might": -2,
    "agility": 1,
    "reason": 3,
    "intuition": 0,
    "presence": 1,
    "free_strike": "2 damage",
    "traits": "Crafty: The goblin sniper can {@movement shift} 1 after making a ranged attack.",
    "abilities_json": "[{\"name\":\"Shortbow\",\"type\":\"signature\",...}]",
    "villain_actions_json": "[]"
  },
  "tags": ["creature", "minion", "artillery", "goblin", "level-1"],
  "source": "custom"
}
```

Shipped creatures are all `"source": "custom"`. A creature reproduced from a
published book needs a real citation naming book and chapter, in the shape used
elsewhere in `data/` (`"Draw Steel Monsters Book, ch. 2 (mcdm.monsters.v1), via
Steel Compendium"`).

### Properties Schema

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `level` | number | Yes | Creature level (1-10) |
| `organization` | string | Yes | Minion, Horde, Platoon, Elite, Leader, Solo, or Swarm |
| `role` | string | Yes | Ambusher, Artillery, Brute, Controller, Defender, Harrier, Hexer, Mount, or Support |
| `ev` | number | Yes | Encounter Value (from org formula) |
| `size` | string | Yes | Size notation (1S, 1M, 1L, 2, 3, etc.) |
| `keywords` | array | Yes | Array of creature keyword strings |
| `stamina` | number | Yes | Hit points (from org formula) |
| `winded` | number | Yes | Half stamina (stamina // 2) |
| `speed` | number | Yes | Movement in squares |
| `stability` | number | Yes | Forced movement reduction |
| `might` | number | Yes | Might characteristic |
| `agility` | number | Yes | Agility characteristic |
| `reason` | number | Yes | Reason characteristic |
| `intuition` | number | Yes | Intuition characteristic |
| `presence` | number | Yes | Presence characteristic |
| `free_strike` | string | Yes | Free strike damage text |
| `traits` | string | No | Trait text (supports @references) |
| `abilities_json` | string | Yes | JSON-encoded array of ability objects |
| `villain_actions_json` | string | No | JSON-encoded array of villain action objects (Leaders/Solos: 3 required) |
| `faction` | string | No | Faction affiliation |
| `immunities` | string | No | Damage/condition immunities |

### Stat Calculation

The published math is evaluated only by `DrawSteelFormulas` in
`widgets/monster-engine.js`, against `data/monster-building.json` and
`data/encounter-building.json` (CLAUDE.md, "The builder's math must carry its
own provenance"). The custom columns of `organization-templates.json` and
`role-templates.json` are this package's own legacy estimates, not published
formulas.

## monsters.json

The Monsters book's stat blocks, the bestiary viewer's "Draw Steel book" source.
Each entry's `properties` are a Creature page's fields, so a book creature reads
and copies like a page: `level`, `organization` and `role` (capitalized, `role`
empty for a leader or solo), `ev`, `size`, `keywords` (comma text), `stamina`,
`winded`, `speed`, `stability`, the five characteristics, `free_strike`
(`"N damage"`), `immunities`, `weaknesses`, `movement` and `with_captain` (comma
text, empty when the book prints "-"), `group` (the book chapter), and `traits`,
`abilities_json` and `villain_actions_json` as JSON text in the shapes the
creature editor writes. A minion carries `ev_note: "for four minions"`. The
`source` cites the chapter. `creatures.json` stays this package's own examples.

## creature-abilities.json

Ability templates for creatures: the creature editor's generator and its Add
abilities drawer offer them. Most are the Monsters book's creature abilities, as
printed, with `organizations` and `roles` from the creature each belongs to and a
`source` citing the book (`"Draw Steel Monsters Book, ch. 2 (Monsters — Goblins)
(mcdm.monsters.v1), via Steel Compendium"`); the rest are this package's own
(`"source": "custom"`). What was left out, and why, is in `data/NOTICE.md`.
Damage numbers are those of the original creature: the editor replaces them
with the published damage for the creature they are added to
(`DrawSteelFormulas.damageTiers`).

```json
{
  "slug": "crushing-blow",
  "name": "Crushing Blow",
  "description": "A powerful melee strike. Good signature ability for Brute creatures.",
  "properties": {
    "type": "signature",
    "organizations": ["minion", "horde", "platoon", "elite", "leader", "solo"],
    "roles": ["brute", "defender"],
    "keywords": ["Attack", "Melee", "Weapon"],
    "distance": "Melee 1",
    "target": "1 creature",
    "power_roll": "Might vs. Agility",
    "tier1": "3 damage",
    "tier2": "6 damage",
    "tier3": "9 damage; {@movement push} 2"
  },
  "source": "custom"
}
```

### Ability Properties

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | `signature`, `action`, `maneuver`, `triggered`, `villain-action`, `trait` |
| `organizations` | array | The organizations it is made for (`minion`, `horde`, `platoon`, `elite`, `leader`, `solo`). The editor offers it only to those; a villain action is only ever for `leader` and `solo` |
| `roles` | array | The roles it suits; ordered first for a creature with one of them. Empty for one made only for leaders and solos, which have no role |
| `keywords` | array | Ability keywords (Attack, Melee, Ranged, Area, Magic, Weapon, Psionic, etc.) |
| `distance` | string | Range notation (Melee 1, Ranged 10, Aura 5, 3 cube within 1, etc.) |
| `target` | string | Target description |
| `power_roll` | string | Roll formula (e.g., "Might vs. Agility") |
| `tier1` | string | Result for roll 11 or lower |
| `tier2` | string | Result for roll 12-16 |
| `tier3` | string | Result for roll 17+ |
| `effect` | string | Non-roll effect text |
| `trigger` | string | Trigger condition (for triggered abilities) |
| `villain_action_order` | string | `opener`, `crowd-control`, or `ultimate` |

## abilities.json

Hero-facing abilities: the eleven classes' abilities, the kit signature abilities,
the common actions every creature has, and the abilities that perks, titles,
treasures, ancestry traits and complications grant. (Monster abilities live in
`creature-abilities.json`, which uses a deliberately similar but smaller shape.)

A granted ability has `properties.category` `perk`, `title`, `treasure`,
`ancestry` or `complication`, no `class`, and `properties.granted_by`: the slug
of the entry in the matching file that grants it (ancestries add `granted_via`,
the trait). Its slug is `<category>-<source slug>-<ability name>`. The source
entry lists the slugs in `properties.grants_abilities`, and the words stay in
its own text too. `tools/test-granted-abilities.mjs` pins both directions.

```json
{
  "slug": "talent-slow-5-clarity",
  "name": "Slow (5 Clarity)",
  "description": "Perhaps they wonder why everyone else is moving so quickly?",
  "properties": {
    "category": "class",
    "type": "heroic",
    "class": "Talent",
    "subclass": "Chronopathy",
    "level": 2,
    "action_type": "Maneuver",
    "cost": "5 Clarity",
    "cost_amount": 5,
    "cost_resource": "Clarity",
    "keywords": ["Chronopathy", "Psionic", "Ranged"],
    "distance": "Ranged 10",
    "target": "Three creatures or objects",
    "power_roll": "Presence",
    "tier1": "The target's speed is halved ({@duration save-ends|save ends})...",
    "tier2": "The target is {@condition slowed} ({@duration save-ends|save ends})...",
    "tier3": "The target is {@condition slowed} ({@duration save-ends|save ends})...",
    "effect": "A target can't use triggered actions while their speed is reduced this way.",
    "strained": "The {@combat potency} of this ability increases by 1...",
    "keywords_display": "Chronopathy, Psionic, Ranged"
  },
  "source": "Draw Steel Heroes Book, ch. 5 (mcdm.heroes.v1), via Steel Compendium"
}
```

Slugs are namespaced by owner — `<class>-<ability>`, `kit-<ability>`,
`common-<ability>` — because ability names repeat across classes.

### Properties Schema

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `category` | string | Yes | `class`, `kit`, or `common` — who grants the ability |
| `type` | string | Yes | `signature`, `heroic` (has a Heroic Resource cost), `free-strike`, `common-ability`, or `ability` |
| `class` | string | class only | Censor, Conduit, Elementalist, Fury, Null, Shadow, Tactician, Talent, or Troubadour |
| `kit` | string | kit only | Granting kit's name |
| `subclass` | string | No | Subclass/tradition/specialization that grants it |
| `level` | number | class only | Level at which it is offered (lowest, if several) |
| `levels` | array | No | Present only when the ability is offered at more than one level |
| `action_category` | string | common only | `main action`, `maneuver`, or `move action` |
| `action_type` | string | No | Main action, Maneuver, Triggered, Free triggered, Free maneuver, Move, or No action |
| `cost` | string | heroic only | e.g. `"5 Clarity"` |
| `cost_amount` | number | heroic only | Numeric half of `cost` |
| `cost_resource` | string | heroic only | Heroic Resource spent |
| `keywords` | array | No | Ability keyword strings; every one must exist in `ability-keywords.json` |
| `distance` | string | No | Melee 1, Ranged 10, 1 aura, 3 cube within 1, Self, … |
| `target` | string | No | Target description |
| `power_roll` | string | No | Characteristic(s) added, e.g. `"Might or Agility"` |
| `tier1`/`tier2`/`tier3` | string | No | Results for ≤11 / 12–16 / 17+; never present without `power_roll` |
| `additional_power_rolls` | array | No | Further rolls in the same ability: `{intro?, power_roll, tier1..3}` |
| `effect` | string | No | Effect text |
| `rules_text` | string | No | Rules prose printed after the Effect entry |
| `trigger` | string | No | Trigger condition, for triggered abilities |
| `strained` | string | No | Strained entry (talent) |
| `special` | string | No | Special entry |
| `mark_benefit` | string | No | Mark Benefit entry (tactician) |
| `spend` | array | No | Optional Heroic Resource spends: `{label, text}` |
| `persistent` | array | No | Persistent entries: `{label, text}` |
| `notes` | array | No | Any other labelled entry: `{label, text}` |
| `omissions` | array | No | Source content deliberately not reproduced, and why |

Provenance is the **root** `source` (see "Provenance"), not a property. The
`*_display` keys beside `keywords`, `spend`, `persistent`, `levels` and
`additional_power_rolls` are generated — see "Generated fields".

`tools/test-abilities-data.mjs` enforces the invariants above in CI.

## ability-keywords.json

Keyword definitions for the tooltip system: the core ability keywords, the
elementalist's elemental specializations, and the talent traditions. Base
ReferenceItem shape, with `properties.group` (`Core`, `Elemental specialization`,
`Talent tradition`, or `Helper`) and a root `source`. Entries that are not
published Draw Steel keywords carry `"source": "custom"` and a `note` explaining
why they exist.

## rules-glossary.json

Rule definitions for the @reference tooltip system.

```json
{
  "slug": "frightened",
  "name": "Frightened",
  "description": "A frightened creature takes a bane on all power rolls against the source of their fear...",
  "properties": {
    "category": "condition"
  }
}
```

### Categories

| Category | Examples |
|----------|----------|
| `condition` | frightened, dazed, slowed, restrained, weakened, bleeding, burning, taunted, prone, charmed, grabbed, hidden |
| `movement` | shift, push, pull, slide, walk, climb-or-swim, jump, crawl, fly, hover, burrow, teleport, vertical |
| `duration` | eot (End of Turn), save-ends |
| `resource` | temporary-stamina |
| `action` | free-strike |
| `combat` | forced-movement, power-roll, stability, winded |

## organization-templates.json

Defines stat formulas per organization type. **Legacy root-field shape** — the
fields sit at the root, not in `properties`, because `monster-engine.js` and
`monster-builder.js` read them there.

```json
{
  "slug": "platoon",
  "name": "Platoon",
  "description": "Standard enemies, one-for-one against heroes. 1:1 hero ratio.",
  "ev_multiplier": 4,
  "stamina_base": 20,
  "stamina_per_level": 6,
  "default_speed": 5,
  "default_stability": 1,
  "villain_action_count": 0,
  "hero_ratio": "1:1",
  "organization_modifier": 1,
  "stamina_organization_modifier": 1,
  "hero_slots_filled": 1,
  "custom_fields": ["description", "ev_multiplier", "stamina_base", "stamina_per_level",
                    "default_speed", "default_stability"],
  "source": "Draw Steel Monsters Book, ch. 1 (Monster Basics) (mcdm.monsters.v1), via Steel Compendium"
}
```

| Field | Provenance | Description |
|-------|-----------|-------------|
| `organization_modifier` | published | Multiplier in the EV and Stamina formulas (see `monster-building.json`). `null` on an organization Draw Steel does not publish. |
| `stamina_organization_modifier` | published | The Stamina-only multiplier; differs from `organization_modifier` for minion (0.125) and solo (5). |
| `hero_slots_filled` | published | Hero slots one creature of this organization fills in Quick Encounter Building. Equals `heroes / creatures` from `hero_ratio`. |
| `hero_ratio` | published | `"creatures:heroes"`. Read by `MonsterEngine.heroesPerCreature`. |
| `villain_action_count` | published | 3 for leaders and solos, 0 otherwise. |
| `ev_multiplier`, `stamina_base`, `stamina_per_level`, `default_speed`, `default_stability` | **custom** | This package's own linear approximations, listed in `custom_fields`. The published formulas are in `monster-building.json` and disagree with them; the widgets still consume these, so they are left in place rather than silently rewritten. |

`swarm` carries `"source": "custom"` and null modifiers: Swarm is a published
creature *keyword*, not a published creature *organization*, so the Monsters book
prints no modifier row, EV formula, or hero-slot rate for it.

## role-templates.json

Defines characteristic baselines per role. Same legacy root-field shape.

```json
{
  "slug": "brute",
  "name": "Brute",
  "description": "High damage, tough, but slow or predictable.",
  "primary_stat": "might",
  "characteristics": {
    "might": 3,
    "agility": 0,
    "reason": -1,
    "intuition": 0,
    "presence": 1
  },
  "role_modifier": 30,
  "damage_modifier": 1,
  "custom_fields": ["description", "primary_stat", "characteristics"],
  "source": "Draw Steel Monsters Book, ch. 1 (Monster Basics) (mcdm.monsters.v1), via Steel Compendium"
}
```

`role_modifier` feeds the published Stamina formula and `damage_modifier` the
published damage formula. `primary_stat` and `characteristics` are this package's
own — Draw Steel publishes no per-role characteristic array.

## ancestry-point-buy.json

The published ancestry-points rules, plus the two derived aids an operator needs
to invent an ancestry. Eight entries, all with `properties.category` set to
`"ancestry-point-buy"` and `properties.rule_type` naming the kind of entry
(`budget`, `trait-class`, `baseline`, `table`, `special-case`, `benchmark`,
`checklist`).

Six entries are published rules. The two that are not —
`custom-ancestry-costing-benchmark` (what 1-point and 2-point traits actually do,
tabulated from the 69 published purchased traits, so an invented trait can be
priced by analogy) and `custom-ancestry-checklist` — carry `"source": "custom"`
and `properties.derived_from`. **Draw Steel publishes no costing table for
inventing ancestry traits; those two entries are this package's own and must never
be presented as rules.**

`ancestry-point-budgets` is derived from `ancestries.json` and pinned against it
by `tools/test-build-your-own-data.mjs`, so editing an ancestry's budget or trait
list without updating the table fails CI.

## monster-building.json

The published monster-making formulas — the ones the Monsters book prints for
approximating a monster you create yourself, alongside the caveat that published
stat blocks are not meant to be modified.

| Slug | What it carries |
|------|-----------------|
| `monster-building-caveat` | Why published stat blocks should be reskinned rather than rebuilt. |
| `reskinning-monsters` | The changes that do not alter a creature's level or challenge. |
| `role-and-damage-modifier-table` | `properties.rows`: `role_modifier` + `damage_modifier` per role, and per organization for elite/leader/solo. |
| `organization-modifier-table` | `properties.rows`: `organization_modifier` + `stamina_organization_modifier`. |
| `encounter-value-formula` | `((2 * level) + 4) * organization_modifier`, rounded up. |
| `stamina-formula` | `((10 * level) + role_modifier) * stamina_organization_modifier`, rounded up. |
| `damage-and-power-roll-tiers` | `(4 + level + damage_modifier) * tier_modifier`, tier modifiers 0.6 / 1.1 / 1.4, halved for horde and minion. |
| `target-count-damage-adjustment` | ×0.8 / ×0.5 / ×1.2 for target counts off the expected. |
| `monster-characteristics-and-potency` | Highest characteristic = `1 + echelon`; potency per tier; leader/solo bonuses; free strike = tier 1. |
| `instant-solo-creature` | Converting a leader or elite into a solo. |
| `animal-trait-point-buy` | 4 free trait points, +2 EV per point beyond. |
| `animal-notation` | The `"Predator B: Swiftness, Pack, Hunter"` shorthand. |

Formula entries state the **equation**, never a table of pre-computed numbers for
one level: `properties.formula` is a string, `properties.rounding` is `"up"`, and
`properties.inputs` names the variables.

## encounter-building.json

The published six-step encounter-building procedure — the creature-side point-buy.
Seventeen entries, `properties.category` = `"encounter-building"`, with
`properties.rule_type` one of `procedure`, `difficulty`, `formula`, `adjustment`,
`constraint`, `guideline`.

The five `difficulty` entries (`difficulty-trivial` … `difficulty-extreme`) each
carry `budget_band` — `{lower, upper, upper_inclusive}` as expressions over
`party_es` and `one_hero_es` — plus `budget_band_text` and `victories`.
`encounter-strength` carries the `4 + (2 * hero_level)` formula and the full
published table for 1–8 heroes at levels 1–10. `quick-encounter-building` carries
`fill_rates` (how many creatures of each organization fill one hero slot) and
`difficulty_adjustments`.

## negotiation.json

The published negotiation rules (Heroes Book ch. 11). Fifty-four entries, each
with `properties.kind`:

| `kind` | Entries | Fields |
|--------|---------|--------|
| `attitude` | The six starting attitudes (Hostile, Suspicious, Neutral, Open, Friendly, Trusting) | `interest`, `patience`: the NPC's starting values |
| `motivation` | The twelve motivations/pitfalls | none beyond `kind`; `description` holds the motivation, pitfall and appeal text |
| `argument-outcome` | Appeal to motivation, motivation already appealed to, no motivation or pitfall, pitfall used, caught in a lie | `tiers` = `{t1, t2, t3}` each `{interest, patience}` deltas for the power-roll cases (`test`, `roll` name the test); `interest`/`patience` deltas for the cases with no roll; no motivation also carries `natural` (`{rolls: [19, 20], patience}`: the patience change on those natural rolls) and `repeat_tier` (the automatic tier for the same argument twice) |
| `offer` | One per Interest level 0-5 | `interest` (the level), `response` (the published "Yes, and..." label) |
| `rule` | The procedural rules | text in `description`; `interest`/`patience` carry `minimum`/`maximum`, `uncovering-motivations` carries `roll` and `tiers` (patience only), `renown-and-negotiation` carries `impression_table`, `language-and-patience` carries `patience_bonus` (`[{speakers, patience}]`, the bonus at the start for at least that many heroes who speak the NPC's language) and `maximum` |

Deltas are signed numbers, `0` meaning no change. The chapter's worked "Sample
Negotiation" is not reproduced (see `data/NOTICE.md`).

## malice-features.json

The Director's Malice features: the basic ones every monster can use
(`group: ""`) and each monster group's own "[Creature] Malice" block, one item
per feature. Features whose cost is "N+" or a range keep the first number in
`cost` and the printed wording in `cost_text`.

```json
{
  "slug": "goblins-tiny-stabs",
  "name": "Tiny Stabs",
  "description": "Each enemy in the encounter takes 1 damage for each goblin adjacent to them.",
  "properties": { "group": "Goblins", "cost": 5 },
  "source": "Draw Steel Monsters Book, ch. 2 (Monsters — Goblins) (mcdm.monsters.v1), via Steel Compendium"
}
```

| Property | Type | Description |
|----------|------|-------------|
| `group` | string | Matches `monsters.json`'s `group` exactly; `""` for a basic feature |
| `cost` | number | Malice to spend (the lowest figure for `N+` and ranges) |
| `cost_text` | string | The printed cost, only when it is not a plain "N Malice" |
| `min_level` | number | Only for groups printed in level tiers (Demons, Undead, War Dogs, Rivals): the tier's level |
| `applies_to` | string | Only for Dragons: which dragon's block the feature is from |
| `action_type`, `keywords`, `distance`, `target`, `power_roll`, `tier1`-`tier3`, `trigger`, `effect` | | The ability fields `monsters.json` uses, present when the feature is printed as an ability |

Director-only like the rest of the Monsters book datasets. The list columns are
`group`, `cost` and `action_type`.

## animal-traits.json

The published animal-trait menu — 35 traits an operator buys to build a custom
animal. This is the one per-creature point-buy Draw Steel actually publishes.

```json
{
  "slug": "swiftness",
  "name": "Swiftness",
  "description": "The animal has a +2 bonus to speed, and they ignore {@combat difficult-terrain|difficult terrain}.",
  "properties": {
    "group": "Mobility",
    "cost": 1,
    "repeatable": 2
  },
  "source": "Draw Steel Monsters Book, ch. 2 (Monsters — Animals) (mcdm.monsters.v1), via Steel Compendium"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `group` | string | Yes | `Mobility`, `Defensive`, `Offensive`, or `Supernatural` |
| `cost` | number | Yes | Point cost (positive integer) |
| `repeatable` | number | No | How many times the trait may be selected; absent means once |
| `upgrade` | object | No | `{cost, text}` — the trait's published "+N Point" upgrade |
| `optional` | string | No | The trait's published "Optional:" line |
| `granted_ability` | object | No | A full ability the trait grants (Web) |

The budget rule lives in `monster-building.json` → `animal-trait-point-buy`, not
here, so this file stays homogeneous: every entry is a trait with a cost.

## perks.json

The 47 perks. A perk's whole published text is its `description`; a perk that
grants an ability carries the ability as plain text in the same field.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `group` | string | Yes | `Crafting`, `Exploration`, `Interpersonal`, `Intrigue`, `Lore`, or `Supernatural` |

## titles.json

The 59 titles. The root `description` is the prerequisite line; the rules are in
`properties`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `echelon` | string | Yes | `1st`, `2nd`, `3rd`, or `4th` |
| `prerequisite` | string | Yes | What a hero does to earn the title |
| `effect` | string | Yes | The benefit, or the benefits a hero chooses between |
| `special` | string | No | The title's published "Special:" line |
| `omissions` | array | No | Setting references dropped or reworded |

## treasures.json

The 98 treasures: consumables, trinkets, leveled treasures and artifacts.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | Yes | `Consumable`, `Trinket`, `Leveled`, or `Artifact` |
| `kind` | string | No | A leveled treasure's kind: `Armor`, `Implement`, `Weapon`, or `Other` |
| `echelon` | string | No | `1st` to `4th`, for consumables and trinkets |
| `keywords` | string | No | The treasure's keywords, comma-separated |
| `item_prerequisite` | string | No | The item the crafting project needs |
| `project_source` | string | No | The texts or lore the crafting project needs |
| `project_roll_characteristic` | string | No | The characteristics the project roll may use |
| `project_goal` | string | No | The project goal, as printed |
| `effect` | string | No | The treasure's effect; an artifact's whole rules text |
| `level_1`, `level_5`, `level_9` | string | No | A leveled treasure's benefit at each level |
| `omissions` | array | No | Setting references dropped or reworded |

## projects.json

The 16 downtime projects, with the same four project fields as a treasure.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `group` | string | Yes | `Crafting`, `Research`, or `Other` |
| `item_prerequisite` | string | No | The item the project needs |
| `project_source` | string | No | The texts or lore the project needs |
| `project_roll_characteristic` | string | No | The characteristics the project roll may use |
| `project_goal` | string | No | The project goal, as printed |
| `omissions` | array | No | Published text left out (Imbue Treasure's enhancement lists) |

## companions.json

The Beastheart's 14 companions, visible to players (the books they come from are
not the Monsters book). `properties`: `kind` (`companion`), `level`, `organization`
(`Companion`), `size`, `speed`, `stability`, `stamina` (printed text, `= yours`),
`free_strike` (printed text, `1 + M`), the five characteristics, `keywords`,
`skills`, `immunities`, and three arrays: `traits` (`{name, description}`),
`abilities` (`{name, type, action_type, keywords, distance, target, trigger,
power_roll, tier1..3, effect}`) and `advancement` (`{level, name, effect}` for
levels 3, 6 and 10).

A creature page tied to a Beastheart as a companion is served the hero's Stamina,
which is what `stamina` "= yours" means. `manifest.json`'s `companion_follows_hero`
declares it for Chronicle: when the hero's `class` is Beastheart (any case), the
companion's `stamina` is the hero's `stamina_max`, and its `winded` is half of it,
rounded down (the published Winded figure). Each rule is `{hero_class_field,
hero_class_value, copies: [{hero_field, companion_field, half?}]}`. Only what is
served changes: the page's own numbers stay as the director typed them, and
current Stamina is never touched. Chronicle ignores a malformed block, so
`tools/test-companion-follows-hero.mjs` checks every key against the presets.

## summons.json

The Summoner's 49 portfolio minions and four portfolio champions. Same shape as
`companions.json`, plus `kind` (`minion` or `champion`), `portfolio` (Demon,
Elemental, Fey, Undead), `circle` (Blight, Storms, Spring, Graves), `role` and
`cost` (the essence cost as printed). A champion's `advancement` holds its
10th-level features, including its Champion Action.

## Hero creation: classes.json, cultures.json and the manifest's creator blocks

Chronicle's hero creator asks one step per text field of the `drawsteel-character`
preset that has a pick list. The preset's `creator_order` puts the steps in the
book's suggested order (ancestry, culture, career, class, subclass, kit,
complication), and each field's `creator` block says what the rules ask of it:

- `"needed": true`: the book expects this pick, so the creator does not offer to
  skip it. It never refuses a hero that leaves it empty.
- `"from": {"step": "class", "property": "subclasses"}`: the subclass step lists
  the items of the chosen class's `subclasses`.
- `"count_from": [...]`: how many kits the chosen class allows, from its `kits`
  number; a subclass's own `kits` overrides its class. `kit_note` is the line the
  creator shows beside it.

`classes.json` therefore carries, per class:

| Property | Type | Meaning |
|---|---|---|
| `kits` | number | Kits the class uses at 1st level: 0 (conduit, elementalist, null, talent, summoner), 1, or 2 (tactician) |
| `kit_note` | string | Plain words on the class's kit rule, shown in the kit step |
| `subclasses` | array of `{name, kits?, kit_note?}` | The subclass choices; the stormwight fury carries `kits: 0` because it uses stormwight kits |
| `subclasses_text` | string | The subclass names, for the reference table |

`cultures.json` holds only whole cultures (the typical ancestry and archetypical
cultures), so a culture pick is never a single aspect. Each carries
`skill_options` (one skill from each of its three aspects),
`skill_options_quick_build` and `languages` (Caelian plus the culture's own, or a
language that fits). The aspects themselves are in `culture-aspects.json`, for
reading and for building a campaign's own culture.
`tools/test-hero-creation-rules.mjs` pins all of this.

## class-features.json

One entry per class or subclass feature, levels 1 to 10, for the nine Heroes Book
classes. The Beastheart and Summoner have none yet. The feature's rules text is
the root `description`; abilities stay in `abilities.json` and are referenced.

| Property | Type | Meaning |
|---|---|---|
| `class` | string | Class slug, as in `classes.json` |
| `subclass` | string | A subclass name from `classes.json`, or `""` for a class-wide feature |
| `domain` | string | Only on censor domain features (kind `domain feature`): the domain, which is not a censor subclass, so the hero builder leaves them for the player to add |
| `level` | number | Level the feature is gained, 1 to 10 |
| `kind` | string | `feature`, `domain feature`, `option` (one of the picks a feature offers, such as a prayer or ward; the hero builder leaves these to the player), `choice`, `ability choice`, `characteristic increase` or `perk or skill` |
| `grants_abilities` | array of strings | `abilities.json` slugs the feature grants or offers a pick from; `grants_abilities_display` is its table twin |
| `increases` | array | What the feature adds to a hero's numbers: `{fields, by, to, max, choose, from, at}`, as Chronicle's `creator_numbers.levels` reads it. An ancestry's purchased trait can carry one too |

`tools/test-class-features.mjs` pins the coverage and the slug references.
`tools/test-level-numbers.mjs` checks each increase against its text.

## languages.json

One entry per language the Heroes Book names: Caelian, the playable peoples'
languages, other speaking peoples', the human languages of Vasloria and beyond,
and the dead languages. A hero's `languages_json` holds these names.

| Property | Type | Meaning |
|---|---|---|
| `group` | string | `Common tongue`, `Playable peoples`, `Other speaking peoples`, `Human languages` or `Dead languages` |
| `spoken_by` | string | Who speaks it (or spoke it, for a dead language), as the book lists them |
| `foundry_key` | string | The Draw Steel system's key for the language (`DRAW_STEEL.languages`), absent where the system has none (Ananjali) |

`tools/test-languages.mjs` pins the groups and that the cultures' languages are all listed.

## Widget-only data files

These files have no manifest category, so they are not in Chronicle's reference
browser; the widgets fetch them from the data route.

| File | Read by | Shape |
|------|---------|-------|
| `class-fights.json` | Class Fights | Per class, a `class-resource-<class>` rules entry and an `example-fight-<class>` scene (`"source": "custom"`), plus `power-roll` and `winded-and-dying`. See WIDGET-GUIDE.md. |
| `credits.json` | Handbook Credits | `mcdm-team` entries (`properties.group`, `role`, `order`) and one `rules-tally` entry with the rule counts. |
| `rulebook-examples.json` | Rulebook Front Page, Example Player | Staged scripts: `properties.stage`, `lines[]`, optional `scene`. |
| `rulebook-frontpage.json` | Rulebook Front Page | Blocks keyed by `properties.kind`: `hero`, `characteristic`, `conditions`, `worked-scene`. |

## @Reference Syntax

Use `{@category term}` in any text field to create a cross-reference:

```
"tier3": "9 damage; {@condition frightened} ({@duration save-ends})"
```

- The renderer (`widgets/reference-renderer.js`) parses these after HTML escaping
- Each term must match a `slug` in `data/rules-glossary.json`
- Display override: `{@condition taunted|taunts}` renders as "taunts" but links to the "taunted" definition

### The markup must never reach Chronicle's reference browser

Only the widgets resolve markers. Chronicle's reference browser prints
`propString(item.Properties, field.Key)` and `item.Summary` as literal text, so
a marker in a declared field shows as raw syntax mid-sentence. The generator
therefore resolves markers in the generated twin only:

| Where | Markers |
|-------|---------|
| structured `properties.<key>`, root `description` | **kept** — the widgets turn them into glossary tooltips |
| `<key>_display`, `details_display`, `provenance_display`, root `summary` | **resolved** — `{@combat dying}` → `dying`, `{@condition taunted\|taunts}` → `taunts` |

A key that carries markup anywhere in its file therefore gets a `_display` twin
even when its value is already a scalar, and the manifest points at the twin.
The decision is per file, not per entry: otherwise a column whose first entry is
marker-free would be declared as the bare key and every marker-bearing entry
would print raw.

`tools/test-render-contract.mjs` pins both halves: no markup in a declared
field, and the structured value still carrying it. Stripping markers from the
data instead of the twins would delete every widget tooltip without failing
anything else.

**Residue:** root `description` keeps its markers and the detail page prints it
verbatim; `ReferenceItem` has no `description_display` slot. The real fix is
resolving markers server-side in Chronicle's `propString`/templ.

## Validation

```bash
node --test tools/test-render-contract.mjs        # manifest keys vs data, scalar values, provenance, derived fields fresh
node --test tools/test-monster-formulas.mjs       # creature stats vs the published formulas
node --test tools/test-build-your-own-data.mjs    # provenance flags, @references, derived tables
node --test tools/test-*.mjs                      # everything
```
