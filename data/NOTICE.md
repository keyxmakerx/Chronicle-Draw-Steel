# Attribution — reference data (`data/*.json`)

## What is reproduced, and from where

The rules text in the following files is **DRAW STEEL** game content, reproduced
from the published Draw Steel 1.0 ruleset (the *Heroes Book*):

| File | Content | Source location |
|------|---------|-----------------|
| `rules-glossary.json` | Conditions, keywords, movement, actions, and other glossary terms | *Heroes Book* ch. 1 (The Basics), ch. 5 (Classes), ch. 10 (Combat) |
| `skills.json` | Skill names and their uses | *Heroes Book* ch. 9 (Tests) |
| `ancestries.json` | The twelve ancestries: signature traits, purchased traits, point costs, and granted abilities | *Heroes Book* ch. 3 (Ancestries) |
| `kits.json` | The twenty-one kits: equipment, armor and weapon categories, Stamina/speed/stability/damage/distance/disengage bonuses, and signature abilities | *Heroes Book* ch. 6 (Kits) |
| `careers.json` | The eighteen careers: description, skills, languages, perk, Renown, wealth and project points where a career grants them, the Quick Build picks, the career questions, and the six inciting incidents | *Heroes Book* ch. 4 (Background) |
| `classes.json` | The eleven classes at class level (the Beastheart and Summoner rows come from their own books, see below): Heroic Resource, starting characteristics and primary characteristics, potency, starting Stamina, Stamina per level, Recoveries, skills, the subclass names, and whether the class uses a kit at 1st level (abilities live in `abilities.json`) | *Heroes Book* ch. 5 (Classes) |
| `languages.json` | The languages the book names: Caelian, the playable and other speaking peoples' languages with who speaks them, the human languages of Vasloria and beyond, and the dead languages with the lore each holds | *Heroes Book* ch. 4 (Background) |
| `class-features.json` | Class and subclass features by level, 1st to 10th, for the nine Heroes Book classes, and for the Beastheart and Summoner from their own books (see below): what each level grants, each domain, order, aspect, college, tradition or doctrine feature, the characteristic increases, the perk and skill picks, and which abilities in `abilities.json` a feature grants or offers | *Heroes Book* ch. 5 (Classes) |
| `cultures.json` | The Typical Ancestry Cultures and Archetypical Cultures tables as sample cultures, each with the skill options of its three aspects and its languages (Caelian plus the culture's own) | *Heroes Book* ch. 4 (Background) |
| `culture-aspects.json` | The thirteen culture aspects (five environments, two organizations, six upbringings) with their skill options | *Heroes Book* ch. 4 (Background) |
| `complications.json` | The one hundred complications with their benefit and drawback text (including the abilities and projects a few of them grant) | *Heroes Book* ch. 8 (Complications) |
| `abilities.json` | 634 abilities: the eleven classes' signature/heroic/other abilities with their Heroic Resource costs, the twenty-one kit signature abilities, the common main actions, maneuvers and move actions, and the thirty abilities that perks, titles, treasures, ancestry traits and complications grant (copied from those entries, each pointing back by `granted_by`) — each with keywords, type, distance, target, power-roll tiers and effect text | *Heroes Book* ch. 3 (Ancestries), ch. 5 (Classes), ch. 6 (Kits), ch. 7 (Perks), ch. 8 (Complications), ch. 10 (Combat), ch. 13 (Rewards) |
| `ability-keywords.json` | The ability keywords, the four elemental specializations, and the talent traditions | *Heroes Book* ch. 5 (Classes) |
| `ancestry-point-buy.json` | The ancestry-points budget rule, signature vs. purchased traits, the starting size/speed/stability baseline, the per-ancestry budget table, and the revenant's Previous Life case | *Heroes Book* ch. 3 (Ancestries) |
| `transformations.json` | The ready-made transformations a Director can put on a hero partway through a campaign: Vampire Scion (the complication's benefit and drawback text) and Revenant (its signature and purchased traits, its ancestry points, and its immunity and weakness figures). The text is copied from `complications.json` and `ancestries.json`; the field changes are this package's own arrangement of it | *Heroes Book* ch. 3 (Ancestries), ch. 8 (Complications) |
| `monster-building.json` | The monster-making formulas: role/damage and organization modifier tables, the EV, Stamina, and damage-tier equations, characteristics and potency, target-count adjustment, Instant Solo Creature, reskinning, and the animal-trait point budget | *Monsters Book* ch. 1 (Monster Basics), ch. 2 (Monsters — Animals) |
| `encounter-building.json` | The six-step encounter-building procedure: the five difficulty tiers with their budget bands and Victory awards, encounter strength and its table, budget spending rules, creature level and count limits, initiative groups, and Quick Encounter Building | *Monsters Book* ch. 1 (Monster Basics) |
| `monsters.json` | 394 creature stat blocks from the bestiary: each creature's level, organization, role, EV, size, Stamina, speed, stability, free strike, characteristics, immunities, weaknesses and movement, with its traits, abilities and villain actions as printed | *Monsters Book* ch. 2 (Monsters) |
| `creature-keywords.json` | The seventeen creature keywords the book defines, with their text. Ten more are this package's own (below) | *Monsters Book* ch. 1 (Monster Basics) |
| `creature-abilities.json` | 1,555 creature abilities, traits and villain actions from the bestiary, each with keywords, type, distance, target, power-roll tiers and effect text, alongside 51 of this package's own templates | *Monsters Book* ch. 2 (Monsters) |
| `malice-features.json` | 188 Director's Malice features: the 2 every monster can use and each monster group's own "[Creature] Malice" block (45 groups), with cost, action type, keywords, distance, target and power-roll tiers where printed | *Monsters Book* ch. 1 (Monster Basics — Malice) and ch. 2 (Monsters), the group Malice features |
| `animal-traits.json` | The thirty-five animal traits with their point costs, upgrades, and optional lines | *Monsters Book* ch. 2 (Monsters — Animals) |
| `negotiation.json` | The negotiation rules: the six starting attitudes with their Interest and Patience, the twelve motivations and pitfalls, the argument outcomes, the offer at each Interest level, and the procedural rules (when to negotiate, stats, opening, uncovering motivations, making arguments, Renown and Impression, ending) | *Heroes Book* ch. 11 (Negotiation) |
| `tests.json` | The test rules: when to test, difficulty and its outcome table, the five characteristics, consequences and rewards, who rolls and reactive tests, how skills apply, assisting, hiding and group tests, with three examples | *Heroes Book* ch. 9 (Tests) |
| `montages.json` | The montage test rules: scene, rounds, limits, the three difficulties with party-size adjustments, outcomes and Victories, and the sample montage | *Heroes Book* ch. 9 (Tests, Montage Tests) |
| `downtime.json` | The downtime rules: respite and its activities, how projects are started and tracked, the project roll and breakthroughs, project events, and the crafting and research rules. The sample projects are in `projects.json` | *Heroes Book* ch. 1 and ch. 12 (Downtime Projects) |
| `class-fights.json` | The class pop-up books' rules: for each of the eleven classes, its Heroic Resource, the quote and gain text from its class chapter, the start-of-fight and start-of-turn gains, the triggers with how often each pays and how much, the 3 and 5 costs of its 1st-level heroic abilities (the Beastheart's 3 and 5; the Summoner's 7, because its example fight plays a 3rd-level hero), and its own rules (the conduit's prayer, the shadow's edge discount, the talent's strain, the troubadour's death and return); plus the power roll and the winded and dying thresholds the fights use | *Heroes Book* ch. 1 (The Basics), ch. 5 (Classes), ch. 10 (Combat) |
| `director-rules.json` | Nine rules for the Director: the Victories each kind of challenge is worth, when to award hero tokens, and how many retainers a party can have | *Heroes Book* ch. 15 (For the Director) |
| `perks.json` | The forty-seven perks with their full text, including the abilities a few of them grant | *Heroes Book* ch. 7 (Perks) |
| `titles.json` | The fifty-nine titles: echelon, prerequisite, benefits and special lines | *Heroes Book* ch. 13 (Rewards) |
| `treasures.json` | The ninety-eight treasures (consumables, trinkets, leveled treasures and artifacts): keywords, crafting-project lines, effects and the benefits at 1st, 5th and 9th level | *Heroes Book* ch. 13 (Rewards) |
| `projects.json` | The sixteen downtime projects: prerequisite, source, roll characteristics, goal and rules text | *Heroes Book* ch. 12 (Downtime Projects) |

It was compiled with reference to the community **Steel Compendium**
(<https://steelcompendium.io>, GitHub `SteelCompendium/data-md`), which publishes
this material under the same Creator License and carries the same attribution
disclaimer. The specific files consulted for `ancestries.json` were
`Rules/Ancestries/*.md` (the twelve per-ancestry files) and
`Rules/Chapters/Ancestries.md`; the glossary additions came from
`Rules/Chapters/Combat.md`, `Rules/Chapters/Classes.md`, and
`Rules/Chapters/The Basics.md`.

The files consulted for `kits.json` were `Rules/Kits/*.md` (the twenty-one
per-kit files), `Rules/Kits/Kits Table.md` (the summary table of every kit's
numeric bonuses, used to cross-check each entry), and `Rules/Chapters/Kits.md`
(the armor, weapon, bonus, and signature-ability rules that define what those
numbers mean). The `echelon` glossary entry added alongside them comes from
`Rules/Chapters/The Basics.md` ("Echelons of Play"), reduced to its level bands —
the surrounding passage names setting locations and characters and is excluded
(see below).

The files consulted for `careers.json`, `classes.json`, `cultures.json` and
`complications.json` were `Rules/Careers/*.md` (18 files), `Rules/Classes/*.md`
(the Basics section and the subclass choice of each of the nine files),
`Rules/Cultures/{Environments,Organization,Upbringing}/*.md` (13 files) with the
two sample-culture tables in `Rules/Chapters/Background.md`, and
`Rules/Complications/*.md` (100 files). They were converted mechanically; links
and bold or italic markers are stripped and the text is otherwise as printed. These
files follow the same setting-material rule as the ancestries: a sentence that
names a setting character, place, god or in-world people is dropped, or its
proper noun replaced by a neutral phrase, with the mechanics kept complete and the
change recorded in the entry's `properties.omissions`. Affected entries:
`complications.json` Hawk Rider (the riders who keep giant hawks), Infernal
Contract (the place the archdevil sends its servants), Refugee (a named
conqueror), Shadow Born (the ruler of the dusk land and a chapter pointer),
War Dog Collar (the owner of the war dogs), Exile and Ivory Tower (a pointer
naming the setting world); `culture-aspects.json` Urban environment (a named city);
`classes.json` Shadow and Troubadour (the epigraph quotations and their
attributions). Language names, the word "timescape", and ancestry and monster
names used as mechanics stay. The names of Prisoner of the Synlirii and
Wodewalker, which are the complications' own titles, stay as printed. The Steel
Compendium file for Sailor prints its six inciting incidents
as one paragraph without the d6 numbers; they are numbered 1 to 6 in the order
printed. Class entries do not copy ability text (see `abilities.json`) or the
deity and domain lists; a conduit's subclass is its pair of domains, so the twelve
domain names are the subclass names there.

The files consulted for `abilities.json` were `Rules/Abilities/**/*.md` — all 545
of them: `Common/{Main Actions,Maneuvers,Move Actions}` (17 files), `Kits/<kit>/`
(21 files, one signature ability per kit), and the nine class folders
`{Censor, Conduit, Elementalist, Fury, Null, Shadow, Tactician, Talent,
Troubadour}/<N>-Level Features/` (507 files). Each file's YAML frontmatter
carries the ability's type, keywords, distance, target, level, cost and flavor
line, and its body carries the power-roll tiers and effect text; both were
converted mechanically, so every field traces back to a specific source file.
Twenty-one abilities are printed at more than one level; the per-level duplicates
are merged into one entry that lists every level it is offered at in
`properties.levels`. Five domain abilities (Blessing of Secrets, Faithful Friend,
Grave Speech, Guided to Your Side, Hands of the Maker) are printed for both the
censor and the conduit; those stay as two entries, one per class, because the
slugs are namespaced by class.

The **build-your-own** files draw on a second published source and a second Steel
Compendium repository. `ancestry-point-buy.json` reproduces the "Ancestry Traits"
and "Starting Size and Speed" sections of `Rules/Chapters/Ancestries.md` in
`SteelCompendium/data-md`, the same file already consulted for `ancestries.json`.
`monster-building.json`, `encounter-building.json`, and `animal-traits.json` come
from `SteelCompendium/data-bestiary-md`, the markdown of the *Draw Steel Monsters*
book (`source: mcdm.monsters.v1`), which carries the same DRAW STEEL Creator
License attribution as `data-md`. The specific files consulted were
`Monsters/Chapters/Monster Basics.md` — its "Monster Basics" (Encounter Value,
Creature Organization, Creature Roles, Villain Actions), "Malice",
"Step-by-Step Encounter Building", "Quick Encounter Building",
"Reskinning Monsters", and "Adjusting Monster Levels" sections — and
`Monsters/Chapters/Monsters.md`, whose "Animals" section carries the animal-trait
point budget, the four trait categories, and the Animal Notation shorthand.

Three glossary entries were added alongside them: `encounter-value` and
`encounter-strength` from "Monster Basics" and "Step 3: Determine Encounter
Strength", and `malice` from the "Malice" and "Earning Malice" sections. They
exist because the build-your-own text refers to all three constantly and the
tooltip system had definitions for neither.

`negotiation.json` comes from `Rules/Chapters/Negotiation.md` in
`SteelCompendium/data-md` (`source: mcdm.heroes.v1`), the same repository and
licence attribution as the files above. The Starting Attitudes and Impression
tables, the Interest 0-5 offers, the argument power-roll tables and the twelve
motivation/pitfall descriptions were converted from that file; the tier numbers
in `properties.tiers` and the interest/patience values are encodings of the
published text, not new rules.

The class entries in `class-fights.json` (`class-resource-*`) come, for the nine
Heroes book classes, from the nine class files `Rules/Classes/*.md` in `SteelCompendium/data-md` (`source:
mcdm.heroes.v1`): each class's opening quote and its "<Resource> in Combat" and
"<Resource> Outside of Combat" sections. The `power-roll` entry comes from
`Rules/Chapters/The Basics.md` and `winded-and-dying` from
`Rules/Chapters/Combat.md`. The numbers in `properties` (`turn_gain`, each
trigger's `amount` and `per`, `prayer`, `strain`, `death`, `edge_discount`) are
encodings of that text, not new rules; `heroic_ability_costs` is the 3 and 5 that
every class's 1st-level heroic abilities in `abilities.json` cost.

The keyword definitions in `ability-keywords.json` come from
`Rules/Chapters/Classes.md` ("Ability Keywords") for the core keywords,
`Rules/Classes/Elementalist.md` for the elemental specializations,
`Rules/Classes/Talent.md` for the talent traditions, and
`Rules/Classes/Troubadour.md` ("Routines") for Performance.

## Licence

Chronicle Draw Steel is an independent product published under the **DRAW STEEL
Creator License** and is not affiliated with MCDM Productions, LLC.
**DRAW STEEL © 2026 MCDM Productions, LLC.**

That is the notice the Creator License (<https://www.mcdmproductions.com/draw-steel-creator-license>) requires, with
this package's name in place of "[Product Name]". The maintainer has read the licence
and confirmed that it allows this package to copy Draw Steel rules text, including the
*Monsters* book's, with that notice. In its own words: "You can reuse and freely
reference the DRAW STEEL text, mechanics, and game rules", and "You can share raw text
from the listed products but not screenshots of the pages or artwork." No MCDM
trademarks, logos, art, page images or proprietary setting material are used here.

Not separately confirmed: whether offering this package's own work under CC-BY-4.0
alongside the rules text fits the licence's terms. That part is this project's
good-faith position, not legal advice.

### What is licensed how

This package is not licensed as one thing. `LICENSE` at the repository root states
both halves:

| Material | Position |
|----------|----------|
| The Draw Steel rules text in `data/` (the table at the top of this file) | Reproduced under the **DRAW STEEL Creator License**. This package cannot sublicense it; a redistributor relies on the same licence and carries the same attribution. |
| The Rulebook book in `book/` | Written in this package's own words, but it summarises the rules above and repeats their terms, figures and short rule statements, so it is held to the same position as the rules text rather than claimed as this package's own work. |
| The class chapters `book/chapters/class-*.yaml` | Each class's features, Heroic Resource rules and advancement, reproduced closely from the *Heroes Book* ch. 5 for the nine classes it covers; the Beastheart and Summoner chapters hold only what this package's data already has from their own books. Same position as the rules text. |
| This package's own work — `widgets/*.js`, `tools/*.mjs`, `docs/*`, `manifest.json`, and every data entry flagged `"source": "custom"` or field named in `properties.custom_fields` | **CC-BY-4.0**, © the Chronicle Draw Steel contributors. |

Keeping those apart is why the provenance contract below exists: the licensing
position can only be true if published rules text and this package's own content can
be told apart mechanically, per entry.

### Setting material deliberately excluded

The published ancestry entries are mostly proprietary setting fiction — narrative
vignettes with named characters, named places, and named gods. **None of that is
reproduced here.** Only the "<Ancestry> Traits" rules sections carry over. Where a
trait's opening flavor sentence named a place or an in-world term, that sentence was
dropped and only the mechanics kept; the affected traits record this in
`properties.omissions` (memonek Keeper of Order / Nonstop / Useful Emotion, and the
dragon knight's Remember Your Oath, whose recited verse is omitted). The mechanics of
every such trait are complete.

The perks, titles, treasures and downtime projects were treated the same way. Each
title's opening quotation is left out, because the quotations are spoken by named
setting characters. Where a title or a treasure named a setting character, place or
people inside its rules, the name was replaced with a neutral phrase and the entry
records it in `properties.omissions` (the titles Ancient Loremaster and Marshal; the
treasures Black Ash Dart, Elixir of Saint Elspeth, Blade of Quintessence, Thief of Joy
and Gallios Visiting Card). A treasure keeps its own printed name. Three things are
left out for size rather than setting: the boxed asides in those chapters, the
Director's project-events tables, and the enhancement lists under Imbue Treasure,
which that entry records in `properties.omissions`. The twenty-three movement terms
added to `rules-glossary.json` are the published text from ch. 10 (Combat).

The ability entries needed none of this treatment either. Ability names, flavor lines,
and effect text are mechanics and fighting-style description; nothing in the 545 source
files names a character, a place, or a god. One structural omission is recorded rather
than reproduced: the elementalist's Summon Source of Earth ability prints a full
stat block for the summoned elemental, which is a creature rather than part of the
ability, so it is left for `creatures.json` and the entry records the fact in
`properties.omissions`. Book-internal cross-references ("see Free Strikes below",
"see Conditions in Chapter 5") survive as plain text, because rewriting them would be
editorialising published rules; the page-number anchors they linked to are dropped, as
they address a PDF this package does not ship.

The build-your-own files needed one deliberate cut. Each published animal trait ends
with a **"Typically Used By"** line naming example creatures, and some of those are
invented Draw Steel creature names rather than real-world animals (mohlers,
quadrakangas, thrazzes, thunderjellies). Those lines are flavor, not mechanics, so
none of them are reproduced in `animal-traits.json`; every trait's cost, effect,
upgrade, and optional line is complete. `encounter-building.json` and
`monster-building.json` needed no cuts — the encounter-building and monster-making
sections name no character, place, or god.

From the rest of the Monsters book's bestiary (`Monsters/Monsters/*/Statblocks/*.md`
in `data-bestiary-md`), the creatures' **stat blocks** are reproduced in
`monsters.json`, and their **abilities** again in `creature-abilities.json`: each
ability, trait and villain action as printed, with its organization and role taken
from the creature it belongs to. The lore and the art are not. These cuts keep
setting material out of both:
- **Named villains are left out whole:** Ajax the Invincible, Count Rhodar von
  Glauer, Lord Syuul, Xorannox the Tyract and his eyes, the ten named War Dog
  and Time Raider leaders (Aeolyxria, Hoplon, Dorzinuuth, Doru, Locratix, Vesper,
  Lydixavus, Myxovidan, Phrrygalax, Alkestis), and the Orc Eye of Grole, whose
  name is a god's.
- **Any ability that names a character or god is left out.** One creature, the
  dwarf marauder, loses one ability to this.
- **In `creature-abilities.json` only, Malice features with no action type and the
  "Solo Monster" rules block are left out**, because the library has nowhere to
  put them. `monsters.json` keeps both, as traits.
- **A creature printed with no organization (a retainer) is left out of
  `monsters.json`**, because the viewer and the formulas place every creature by
  its organization.

Five stat blocks carry corrections from MCDM's core rules errata (last updated
14 November 2025) that the Steel Compendium files do not have: Predator A and
Predator B (Natural Weapon's tier 3 potency), Predator B (level 2), the level 5
Rival Null (Agile Stride's tier 2 potency damage), the level 10 Rival Fury
(Death Grip's damage) and the Crucible Dragon (Hammer and Anvil's last sentence).

Eighteen combat entries in `rules-glossary.json` (the area shapes, distance,
line of effect, high ground, damage types, unconscious, ending combat,
objectives, signature abilities, Grab, Escape Grab, Knockback, Charge and
opportunity attacks) are published text from the *Heroes Book*, each citing
its page in `source`. Some are shortened, and Grab, Escape Grab and Knockback
are set out as a sentence instead of the book's ability layout; the rule is unchanged.
The one-line `summary` on the combat entries is this package's own short
wording of the published rule beside it in `description`, written for the
rule card that opens on a stat block; the `description` stays the authority.

The nine conditions in `rules-glossary.json` are the text of
`Rules/Conditions/*.md`, with the chapter pointers removed. Burning and charmed
are not conditions: an ability that uses one says what it does, and their
glossary entries are this package's own note saying so.

In `monsters.json` a minion's EV is printed "for four minions"; the number is
kept and `properties.ev_note` keeps the words. Winded is half the printed
Stamina, rounded down. The header table's "With Captain" cell is kept as
`with_captain`, and each creature's chapter as `group`.

Abilities that several creatures share appear once, made for each of those
creatures' organizations and roles. Where a Malice cost is printed after a name,
it stays in the name ("Shadow Chains (3 Malice)"). The `{@condition}`,
`{@duration}` and `{@movement}` markup is added only where the printed text names
a condition with "(save ends)" or "(EoT)", or a push, pull, slide or shift with a
distance.

The kit entries needed almost none of this treatment: the published kit text is rules
and fighting-style description, and names no character, place, or god. Each kit's
`description` is therefore the published introductory paragraph, reproduced as-is —
these are **not** custom text and carry no `custom_fields` flag. Two small omissions:
the Raider kit's signature-ability flavor line carries a parenthetical noting that
ability's former name, which is editorial rather than rules text and is dropped; and
the `echelon` glossary entry keeps only the four level bands, dropping the passage's
examples of what heroes do at each echelon because those name setting locations and
an in-world figure.

The Negotiation chapter's "Sample Negotiation" (a worked scene with named
characters, a named barony and guild, and a played transcript) is **not**
reproduced, and neither are the example arguments printed under each motivation
(they name characters, places, gods and invented items) or the chapter's other
named-setting examples. Where a rule paragraph carried such an example sentence,
the sentence was dropped and the rule text kept; the per-Interest example
paragraphs ("the guildmaster...") are likewise omitted, which is why the Interest 4
entry begins its second paragraph at "It's possible that the heroes could push for
a little more".

## Custom (non-published) content

Anything in `data/` that is **not** reproduced from published Draw Steel rules is
flagged on that entry, so it can be told apart from published content at a glance:

- **root `source: "custom"`** — marks an entry that is wholly original
  (operator-authored ancestries, creatures, worked examples, derived tables, helper
  entries). Published entries instead carry their real provenance in the same
  field, e.g. `"Draw Steel Heroes Book, ch. 3 (mcdm.heroes.v1), via Steel
  Compendium"`. It is a **root** field, not a property, because that is where
  Chronicle reads it from (`internal/systems/generic_tooltip.go` prints it in an
  entry's tooltip); provenance parked in `properties` is displayed nowhere.
- **`properties.custom_fields`** — lists the fields on that entry that were written
  for this package rather than reproduced. In `ancestries.json`, every entry carries
  `"custom_fields": ["description"]`: because the published ancestry descriptions are
  setting fiction (see above), each `description` is an original, neutral mechanical
  summary written for this package. The `signature_traits` and `purchased_traits`
  on those same entries are published rules text.

Operators adding their own ancestries, kits, and creatures should set
`"source": "custom"` on those entries. This is a contract, not a habit, and it is
enforced with a named exception list rather than assumed: `docs/DATA-SCHEMA.md`
→ "Provenance" states the rule and enumerates the four pre-existing files still
pending a citation; `tools/test-render-contract.mjs` fails CI on any entry in any
other file that carries no root `source`, and on any attempt to grow that pending
list. `tools/test-build-your-own-data.mjs` additionally fails on a build-your-own
entry that claims a published source without naming Draw Steel.

**`ancestry-point-buy.json` contains two custom entries, and they exist because a
published rule does not.** Draw Steel ships no rules for building a custom
ancestry — no costing table for pricing an invented trait. Chapter 3 presents the
twelve pre-designed ancestries and nothing else.
`custom-ancestry-costing-benchmark` is therefore not a rule: it is a benchmark
computed from `data/ancestries.json` by tabulating what the 69 published purchased
traits actually do at 1 point and at 2 points, so an invented trait can be priced
by analogy against the closest published one. `custom-ancestry-checklist` is the
shape every published ancestry actually has, written down. Both carry
`"source": "custom"` and `properties.derived_from`, and both say in their own
`description` that they are not published rules. The other six entries in that
file are published rules text with their real provenance.

**`rules-glossary.json` contains fourteen custom entries.** `burning` and `charmed`
are this package's own notes (see above). `speed`, `size`, `might`, `agility`,
`reason`, `intuition` and `presence` are its own short explanations of those terms.
The other five are `montage-test`, `minion`, `captain`, `solo`, and `victories`. They exist for the same reason the
`malice` / `encounter-value` / `encounter-strength` additions above do: the
Lich's Lair worked example (`rulebook-frontpage.json`'s "THIS SCENE TEACHES →"
chips and `rulebook-examples.json`'s played scripts) cross-references all five
constantly, and the glossary had no term for any of them yet. Unlike those
three, these five are not reproduced published text. `minion`, `solo`, and
`victories` name organizations and awards this package already sources
elsewhere (`monster-building.json`, `organization-templates.json`,
`encounter-building.json`); `captain` and `montage-test` describe published
mechanics the same worked example leans on. For all five, the wording here —
written for the hover-card and the example player's live Malice/Victories
counters — is this package's own, not copied from a book. All fourteen carry
`"source": "custom"`. The other 214 entries in the file are published rules
text: 169 carry their real provenance, and 45 are the ones `docs/DATA-SCHEMA.md` →
"Provenance" tracks as still pending a per-entry citation, not as custom.

**`monster-building.json`, `encounter-building.json`, and `animal-traits.json`
contain no custom content.** Every entry is published rules text or a published
number. As with `kits.json`, the only non-published thing about them is the
*shape*: field names such as `stamina_organization_modifier`, `hero_slots_filled`,
and `budget_band`, the expression form the difficulty budget bands are written in
(`party_es + one_hero_es` rather than prose), and the `{@category term}`
cross-references woven into the text. Those encode published facts rather than
adding new ones, so they carry no flag.

**`organization-templates.json` and `role-templates.json` are mixed, and now say
so per field.** Their `hero_ratio`, `villain_action_count`, and the newly added
`organization_modifier` / `stamina_organization_modifier` / `hero_slots_filled` /
`role_modifier` / `damage_modifier` are published. Their `ev_multiplier`,
`stamina_base`, `stamina_per_level`, `default_speed`, `default_stability`,
`primary_stat`, and `characteristics` are this package's own approximations and
are listed in each entry's `properties`-equivalent `custom_fields` array. They do
not agree with the published formulas now in `monster-building.json` — the
published EV is `((2 × Level) + 4) × Organization Modifier`, not
`ev_multiplier × Level`, and published Stamina depends on the creature's *role*,
which the templates' organization-only model cannot express. These fields are
kept as this package's own suggestions. The creature editor fills a new
creature's speed, stability and lesser characteristics from the last four and
says they are suggestions, and `primary_stat` helps the party suggestion pick a
role; no figure a published formula covers is computed from them. The widgets evaluate the published formulas only (`DrawSteelFormulas`
in `widgets/monster-engine.js`), and `creatures.json`'s EV, Stamina, free strike
and highest characteristic are what those formulas give.

**The `swarm` organization is this package's own.** Swarm is a published creature
*keyword*, not a published creature *organization*: the Monsters book's
Organization Modifier table has rows for minion, horde, platoon, leader, elite,
and solo only. The `swarm` entry carries `"source": "custom"` and null modifiers.

**`ability-pictures.json` is this package's own.** Its 96 small paintings of weapons,
beasts and elements were generated for this package with an image model, from prompts
that name no Draw Steel art, character or creature. They copy no published picture, and
every entry carries `"source": "custom"`.

**`abilities.json` contains no custom content.** Every one of the 634 entries is
published rules text and carries its real provenance in its root `source`
(ch. 5 for the nine Heroes book classes' abilities, the Beastheart and Summoner books for theirs, ch. 6 for kit signature abilities, ch. 10 for the
common actions, and the chapter of the perk, title, treasure, ancestry or complication that grants an ability for the granted ones). As with `kits.json`, the only non-published thing about the file
is the *shape* of the data: field names such as `cost_resource` and
`additional_power_rolls`, the `class`/`kit`/`common`/`perk`/`title`/`treasure`/`ancestry`/`complication` split in `properties.category`,
the `signature`/`heroic`/`free-strike`/`ability`/`common-ability` values in
`properties.type` (derived from whether the published ability names itself a
signature ability and whether it has a Heroic Resource cost), and the
`{@category term}` cross-references woven into the text. Those encode published
facts rather than adding new ones, so they carry no flag. The twenty-one kit
signature abilities appear here *and* in `kits.json`; both are generated from the
same source files, so the two must agree.

**`ability-keywords.json` contains two custom entries**, both pre-dating this
dataset and both kept: `attack` and `resistance` are not published Draw Steel
ability keywords, and no published ability in `abilities.json` uses either. They
are flagged `"source": "custom"` with a `note` saying so, and are retained only as
generic tags for operator-authored content. The other twenty-five entries are
published definitions and carry their real provenance. Two published elements —
Air and Water — are deliberately absent: Draw Steel 1.0 ships no elementalist
specialization for them, so no ability in this package carries those keywords.

**`creature-keywords.json` contains ten custom entries**, each flagged
`"source": "custom"`. Devil, Dwarf, Goblin and Orc are printed on *Monsters* stat
blocks, but the book has no definition for them, so the wording is ours. Elf,
Insect, Monstrous, Planar, Revenant and Shapechanger are not on any published stat
block in this package and are kept as tags for a Director's own creatures.

**`negotiation.json` contains no custom content.** Every entry is published
rules text and carries its real provenance in its root `source`. The non-published
parts are the *shape*: `properties.kind`, the numeric `interest`/`patience` and
`tiers` encodings, the `list` of motivation names, and the `impression_table`
rows.

**`class-fights.json` is mixed, and says so per entry.** The `power-roll`,
`winded-and-dying` and eleven `class-resource-*` entries are published rules text and
carry their real provenance. The eleven `example-fight-*` entries are this package's
own: the scenes, the foes and their Stamina, the hero's example numbers, every
spoken line, the damage each move deals and the stage layout were written for the
pop-up books, and each carries `"source": "custom"`. The widget's footer says so on
every fight. The drawings are in `widgets/class-fights.js`, not in the data.

**`kits.json` contains no custom content.** All twenty-one entries — description,
equipment line, every bonus, and every signature ability — are published rules text
or published numbers, and each carries
`"source": "Draw Steel Heroes Book, ch. 6 (mcdm.heroes.v1), via Steel Compendium"`.
The only non-published thing about the file is the *shape* of the data: field names
such as `melee_damage_bonus` and `stamina_bonus_scaling`, and the choice to record a
"—" in the published Kits table as `0` or `null`. That is an encoding of published
facts, not new content, so it carries no flag.

## creatures.json is example content, not reproduced monsters

The 35 entries in `creatures.json` carry `"source": "custom"`. They are example stat
blocks written for this package's monster-builder and bestiary widgets, expressed in
Draw Steel's published vocabulary (organizations, roles, EV, Stamina, characteristics)
but not reproduced from any published bestiary. They previously carried an incorrect
claim — `"source": "Draw Steel CC-BY-4.0, MCDM Productions"`, which Chronicle printed
on all 35 creature pages — false about the licence *and* false about the provenance.

The reclassification is evidenced, not assumed:

- **The roster is not a Draw Steel roster.** It includes Beholder Tyrant, Mind Flayer
  Adept, Death Knight, Lich Overlord, Vampire Lord and Ancient Wyrm — generic and
  other-publisher fantasy monsters that do not appear in the Draw Steel *Monsters*
  book.
- **The stat blocks are sketches.** 19 of the 35 have no trait at all, and the 35
  share 63 abilities between them, most of them one line per tier. A reproduced stat
  block would carry the book's traits and ability text.
- **The commit history says so** — `bce204f` ("Expand bestiary to 35 creatures"),
  `fc8432b` ("…example creatures").
- **None of the 35 is in the book.** The book's own stat blocks are in
  `monsters.json`, each citing its chapter (see above).

**Flagged for a human, not fixed here:** *Beholder* and *Mind Flayer* are Wizards of
the Coast trademarks, and using them as creature names is a separate IP problem from
the one this pass corrects. Renaming them changes slugs that `bestiary-browser.js`,
`monster-builder.js` and any campaign that imported a creature already reference, so
it is a content decision for the maintainers rather than a licensing correction.

## pictures/ and the hero creator's suggestions

`pictures/*.webp` are this package's own class pictures, made for it with an
image generator. No MCDM art was copied or used as a source, and they fall under
section 2 of `LICENSE`.

`creator_build.suggest` in `manifest.json` repeats the book's quick builds by
name. `tools/build-hero-build.mjs` reads them from `class-features.json`,
`classes.json`, `cultures.json` and `careers.json`, so they stand under the same
position as those files. The signs beside it (`icons`) are this package's own.

## credits.json holds names, not rules text

`credits.json` feeds the Handbook's Credits chapter (the `handbook-credits`
widget). Its ten `mcdm-team` entries are the MCDM Productions team, each with
their role, copied as printed on the credits page of MCDM's published preview of
*Draw Steel: Encounters*; their `source` says so. The credits pages of the
*Heroes* and *Monsters* books were not available to anyone working on this
package, so the designers, writers and playtesters credited only there are not
listed yet. Add them only from those printed pages, never from memory or a fan
site.

The `rules-tally` entry is `"source": "custom"`: counts of this package's own
data files, which `tools/test-handbook-credits.mjs` checks against the files.

## creature-abilities.json: the 51 entries that are this package's own work

51 of the 1,606 entries carry `"source": "custom"`. They are ability templates for the
creature editor, written in Draw Steel's vocabulary but not reproduced from the
*Monsters* book. The other 1,555 are the book's own, each with its real `source` (see
the table at the top).

- **The 23 older templates** were committed with the example creatures, described
  as "template abilities" (`746cac0`, `bce204f`). Each one with a power roll writes
  it as "Might vs. Agility". None of the 634 published abilities in
  `abilities.json` uses that form, so the templates were not copied from a book.
- **The 28 newer ones** (Pack Bite through Rising Fury) were written for the
  creature codex.
- **Their damage numbers are placeholders.** The editor replaces them with the
  published damage for the creature's level and organization.

## The CC-BY-4.0 misstatement, and where it was corrected

`manifest.json`, `README.md`, `LICENSE`, `data/creatures.json`, `docs/DATA-SCHEMA.md`,
`docs/PROJECT-HANDOFF.md`, and `docs/implementation-checklist.md` (the last two are no
longer in this repository) all described the Draw Steel content in this package as **CC-BY-4.0**. That was incorrect: MCDM has not
released Draw Steel under Creative Commons, and there is no Draw Steel SRD or free
Basic Rules tier. A package that ships someone else's licensed rules text while
declaring itself CC-BY-4.0 misrepresents what a downstream user may do with it.

Every claim has been corrected:

| Where | Was | Now |
|-------|-----|-----|
| `LICENSE` | "This content pack contains material licensed under CC-BY-4.0" | Two-part statement: Creator License for the rules text, CC-BY-4.0 for this package's own work, plus a record of what the maintainer confirmed from the licence |
| `README.md` → License | "Content is licensed under **CC-BY-4.0**" | Both positions stated separately, with the attribution block and the limitation |
| `manifest.json` → `license` | `"CC-BY-4.0"` | `"DRAW STEEL Creator License (rules text) / CC-BY-4.0 (this package's own work)"` — rendered in Chronicle's Admin → Extensions list and system diagnostics header |
| `manifest.json` → `description` | "Content sourced from publicly available CC-BY-4.0 material." | Creator License attribution + pointer to this file |
| `data/creatures.json` (×35) | `"source": "Draw Steel CC-BY-4.0, MCDM Productions"` | `"source": "custom"` (see above) |
| `docs/DATA-SCHEMA.md` | the same string, as the worked `creatures.json` example | `"custom"`, with the rule in "Provenance" |
| `docs/PROJECT-HANDOFF.md` | `LICENSE \| CC-BY-4.0`; "if Draw Steel CC-BY-4.0 content is available" | both corrected to the Creator License position |
| `docs/implementation-checklist.md` | "Sourced from CC-BY-4.0 Draw Steel content only" | removed with the rest of that old sprint plan |

`docs/CHARACTER-SHEET-DESIGN.md` already stated the Creator License position and was
left as-is.

**The correction is enforced.** `tools/test-licence-claims.mjs` fails CI if a CC-BY or
Creative Commons mention appears anywhere outside the handful of places allowed to
scope it to this package's own work, if any `data/*.json` entry's `source` mentions
Creative Commons, or if the Creator License notice
goes missing from `LICENSE`, `README.md`, or this file. The misstatement survived
because nothing was watching for it.

## The Beastheart and the Summoner

*The Beastheart for Draw Steel* and *The Summoner* are separate MCDM books, not
chapters of the Heroes book. MCDM's Creator License names both in the note at
its top, next to the Heroes and Monsters books and the two backer packets, so
their rules text is reproduced here under the same licence and notice as the
rest; `LICENSE` quotes the note's opening and the licence's FAQ line on what
it covers, and the maintainer has read the note. The licence
does not name *Encounters*, so nothing from that book is here.

| File | Content | Source |
|------|---------|--------|
| `classes.json` (2 entries) | The Beastheart and Summoner at class level: Heroic Resource, characteristics, potency, Stamina, Recoveries, skills, the Summoner's four circles (Blight, Graves, Spring, Storms) and the Beastheart's four wild natures (Guardian, Prowler, Punisher, Spark) as subclasses | *The Beastheart for Draw Steel*, *The Summoner*: the class chapters |
| `abilities.json` (85 entries) | 59 Beastheart abilities and 26 Summoner abilities with keywords, distance, target, power-roll tiers, spend lines and effect text | each book's ability pages |
| `ability-keywords.json` (3 entries) | Beastheart, Companion (both from the Beastheart's companion rules) and Champion (from the Summoner's portfolio champion rules) | the two books |
| `class-fights.json` (2 `class-resource-*` entries) | Ferocity and Essence: what each gains at the start of a fight and of a turn, and its own trigger | the two books' Ferocity and Essence features |
| `companions.json` | The Beastheart's 14 companions: stat block, the companion's own abilities and traits, and the features they gain at levels 3, 6 and 10 | *The Beastheart for Draw Steel*, the companion stat blocks and advancement features |
| `class-features.json` (154 entries) | The Beastheart's (73) and Summoner's (81) class and subclass features by level, 1st to 10th, in the same shape as the other classes' rows: the wild nature and circle choices and their features, ability picks, characteristic increases, perks and skills (the companions' and minions' own level features stay in `companions.json` and `summons.json`) | *The Beastheart for Draw Steel*, *The Summoner*: the class feature pages (`en/books/beastheart/md/feature/beastheart/level-N/`, `en/books/summoner/md/feature/summoner/level-N/`) and the class pages' advancement tables |
| `summons.json` | The Summoner's 49 portfolio minions (12 Blight, 13 Storms, 12 Spring, 12 Graves) and four portfolio champions with their 10th-level features | *The Summoner*, the minion and champion stat blocks and advancement features |

They were converted mechanically from the Steel Compendium's `data-unified`
repository (`SteelCompendium/data-unified`, `en/unified/json/`: `class/`,
`feature/ability/{beastheart,summoner}/`, `monster/companion/`,
`monster/minion/summoner/`, `monster/champion/summoner/` and the matching
`advancement-features/` folders; the class features also come from the
Steel Compendium's markdown for each book, `en/books/{beastheart,summoner}/md/`), which publishes them under the same Creator
License notice. `{@category term}` markers replace the source's links where a
glossary entry exists and plain words where it does not.

What is left out, so nobody mistakes a gap for an oversight: perks, titles, treasures, the Summoner's circle
fixtures, retainers and rivals, and each book's chapters of advice and setting.

Two things do not match the other classes, and both are in the data on purpose:

- **Summoner heroic-ability costs.** The published data prints no cost on any
  Summoner ability. The class's own features state them: each ability offered at
  3rd, 6th and 9th level costs 7, 9 and 11 essence, and those are `heroic` entries
  with that cost. The class's 1st-level features say the summoner picks one
  5-essence heroic ability but the Steel Compendium leaves out the list. The
  Draw Steel system for Foundry (`MetaMorphic-Digital/draw-steel`, its
  `abilities` compendium, folder "5 Essence") files six of the 14 1st-level
  abilities there with a cost of 5: Distraction Tactics, Essence Transfer,
  Explosive Parade, Rallying Cry, Shields of Essence and Summoner's Sword.
  Those six are `heroic` entries costing 5 essence; the other eight (Call Forth,
  the four quick commands, Minion Bridge, Strike for Me and Summoner Strike)
  are features every summoner has or chooses, and stay `ability` entries. The
  book itself has not been checked.
- **Setting names.** The same rule as above. The Beastheart ability *Let's Take
  This Outside* named two planes of the setting; both are replaced by neutral
  phrases and the entry's `properties.omissions` says so. Creature names, circle
  names and the word "timescape" stay as mechanics.

`example-fight-beastheart` and `example-fight-summoner` in `class-fights.json` are
this package's own and carry `"source": "custom"`, like the other nine.

## Corrections to previously-shipped rules text

Entries here were **wrong in a way a table would feel**, and are listed so anyone
who has been playing from this package knows a rule changed under them.

### `save-ends` — corrected 2026-08-08

| | |
|---|---|
| **Was** | *"roll 2d10; 10+ ends the effect"* |
| **Is** | *"roll a d10; on a 6 or higher the effect ends"* |
| **Source** | `Rules/Chapters/Classes.md` — *"To make a saving throw, a creature rolls a d10. On a 6 or higher, the effect ends. Otherwise, it continues."* |

**Why this one matters more than its size suggests.** `save-ends` is the tooltip
behind **327 `{@duration save-ends}` cross-references** across this package — it
is one of the most-hovered definitions in the whole dataset. The old text was not
a typo but a different die and a different threshold: 2d10 needing 10+ succeeds
about 64% of the time, while a d10 needing 6+ succeeds 50%. **Any table that read
this tooltip has been ending conditions too easily**, on every saving throw, for
as long as the entry has shipped.

Nothing else in the package depended on the wrong text — the abilities, kits and
ancestry data all carry the reference, never a restatement of the rule — so
correcting the single glossary entry corrects all 327 sites at once.

**How it was found:** an adversarial verification pass checked shipped glossary
text against the sources rather than trusting it, on the principle that content
nobody has re-read is content nobody has checked. The other pre-existing glossary
entries were re-verified in the same pass.
