# Foundry ↔ Chronicle Sync Map (Draw Steel hero and creature)

How this package's fields map onto the Draw Steel Foundry system's actors and items
(`MetaMorphic-Digital/draw-steel`). `manifest.json` is the source of truth: the
`drawsteel-character`, `drawsteel-creature` and `drawsteel-item` presets.

## 1. Overview

The Chronicle Sync module reads `foundry_path`, `foundry_collection`,
`foundry_item_type` and `foundry_item_fields` from each Chronicle field and walks the
Foundry document with them, so a mapping changes here and not in the module. The hero
preset's `foundry_actor_type` is `hero` and the package's `foundry_system_id` is
`draw-steel`. In Draw Steel a hero's class, level, ancestry, career, kit and heroic
resource name live on **items the actor carries**, not on the actor.

**Direction**

- A field with a path is two-way unless the manifest sets `foundry_writable: false`;
  then Chronicle never writes it back.
- `foundry_format: "set"` writes the system's own keys, converted from Chronicle's names
  through the `foundry_choices` list.
- A list of items is pull-only unless it sets `foundry_writable: true`. Then each entry
  Chronicle adds becomes an item, found in the world or a compendium by name, and only an
  item sync added is taken away when Chronicle drops the entry.
- Chronicle withholds fields marked `owner_only` or `gm_only` from other viewers.

**Update the module first.** Update the Chronicle Sync module in every Foundry world
before installing a version of this package that maps skills, languages, perks or
purchased traits both ways: an older module writes those fields wrongly.

---

## 2. Scalar paths

| Chronicle field (key) | `foundry_path` | Direction |
|---|---|---|
| Might / Agility / Reason / Intuition / Presence (`might`, `agility`, `reason`, `intuition`, `presence`) | `system.characteristics.<name>.value` | two-way |
| Stamina, current (`stamina_current`) | `system.stamina.value` | two-way |
| Stamina, temporary (`stamina_temporary`) | `system.stamina.temporary` | two-way |
| Stamina, max (`stamina_max`) | `system.stamina.max` | two-way in the manifest; Foundry derives it |
| Winded (`winded`) | `system.stamina.winded` | two-way in the manifest; Foundry derives it |
| Recoveries (`recoveries`, `recoveries_max`) | `system.recoveries.value` / `.max` | two-way |
| Heroic resource, current (`heroic_resource_current`) | `system.hero.primary.value` | two-way |
| Surges (`surges`) | `system.hero.surges` | two-way |
| Victories, Renown, XP, Wealth (`victories`, `renown`, `xp`, `wealth`) | `system.hero.<name>` | two-way |
| Epic resource, current (`epic_resource_current`) | `system.hero.epic.value` | two-way |
| Age (`age`) | `system.biography.age` | two-way |
| Height, Weight (`height`, `weight`) and their units (`height_units`, `weight_units`) | `system.biography.height.value` / `.units`, `system.biography.weight.value` / `.units` | two-way |
| Size letter (`size_letter`) | `system.combat.size.letter` | pull-only |
| Speed (`speed`) | `system.movement.value` | pull-only |
| Disengage (`disengage`) | `system.movement.disengage` | pull-only |
| Movement modes (`movement_types`) | `system.movement.types` | pull-only |
| Hover (`movement_hover`) | `system.movement.hover` | pull-only |
| Stability (`stability`) | `system.combat.stability` | pull-only |
| Size (`size`) | `system.combat.size.value` | pull-only |
| Save threshold / bonus (`save_threshold`, `save_bonus`) | `system.combat.save.threshold` / `.bonus` | pull-only |
| Potency (`potency_weak`, `potency_average`, `potency_strong`) | `system.potency.weak` / `.average` / `.strong` | pull-only |
| Damage immunities (`immunities`) | `system.damage.immunities` | pull-only |
| Damage weaknesses (`weaknesses`) | `system.damage.weaknesses` | pull-only |
| Status immunities (`status_immunities`) | `system.statuses.immunities` | pull-only |
| Skills (`skills_json`) | `system.skills.value` (a Set of skill ids, serialized to an array) | two-way, as the keys of `DRAW_STEEL.skills.list`; a skill an item's advancement grants stays the item's |
| Languages (`languages_json`) | `system.biography.languages` | two-way, names written as the keys of `DRAW_STEEL.languages` |
| Conditions (`conditions_json`) | `statuses` (the actor's core status Set, serialized to an array) | pull-only; a player's play edit is still written (`play.to_foundry`) |
| Portrait (`portrait_url`) | `prototypeToken.texture.src` | two-way |
| Biography / backstory (`backstory`) | `system.biography.value` | two-way, `owner_only` |
| GM / Director notes (`gm_notes`) | `system.biography.director` | two-way, `gm_only` |

Chronicle-only fields: `pronouns`, `gender`, `appearance`, `culture_environment`,
`culture_organization`, `culture_upbringing`, `faction`, `token_image`, `initiative`,
`in_combat`, `combat_round`. The sheet does not show the last three.

---

## 3. Embedded-Item paths

Read from the actor's items (`foundry_collection: items`) of one `foundry_item_type`.
Each is `foundry_item_single: true`: the module makes one record of the matching items,
picked by the first `foundry_item_fields` key in the order written, so keep that order.

| Chronicle field (key) | Item type | Field within the item |
|---|---|---|
| Class (`class`) | `class` | `name` |
| Level (`level`) | `class` | `system.level` |
| Heroic resource name (`heroic_resource_name`) | `class` | `system.primary` |
| Subclass (`subclass`) | `subclass` | `name` |
| Ancestry (`ancestry`) | `ancestry` | `name` |
| Career (`career`) | `career` | `name` |
| Culture (`culture`) | `culture` | `name` |
| Kit (`kit`) | `kit` | `name` |
| Complication (`complication`) | `complication` | `name` |

Kit details arrive as one projection, `kit_details_json`, from the `kit` item:

| Projected key | Path within the kit item |
|---|---|
| `name` | `name` |
| `meleeDamageT1` / `T2` / `T3` | `system.bonuses.melee.damage.tier1` / `tier2` / `tier3` |
| `rangedDamageT1` / `T2` / `T3` | `system.bonuses.ranged.damage.tier1` / `tier2` / `tier3` |
| `meleeDistance` / `rangedDistance` | `system.bonuses.melee.distance` / `system.bonuses.ranged.distance` |
| `stability`, `speed`, `stamina`, `disengage` | `system.bonuses.<name>` |

### A campaign's own kit, class, career or ancestry

One a campaign wrote itself has no Foundry item to copy, so sync makes it from the
entry's properties.

**Kit** (`foundry_entry_fields`), along the same paths as above:

| Entry property | Path within the made kit item |
|---|---|
| `stamina_bonus`, `speed_bonus`, `stability_bonus`, `disengage_bonus` | `system.bonuses.<name>` |
| `melee_damage_bonus` / `ranged_damage_bonus` (`"+2/+2/+4"`) | `system.bonuses.melee.damage.tier1` to `tier3` / `system.bonuses.ranged.damage.tier1` to `tier3` |
| `melee_distance_bonus` / `ranged_distance_bonus` | `system.bonuses.melee.distance` / `system.bonuses.ranged.distance` |

**Class**: an item in the world's Items (folder "Chronicle: Classes"), so "Finish your
hero" can hand it to the sheet. Starting Stamina, Stamina per level, Recoveries and heroic
resource are written on it, and its level table becomes level-up steps. A feature or
ability a level gives is an item beside it; a choice of skills, languages, perks, features
or abilities is a choice step; +1 to a characteristic is a characteristic step. Draw Steel
has no step for raising any other number, so such a raise is left out and the GM is told.
A class the world or a compendium already has under that name is left as it is.

**Career** (`foundry_entry_fields`): `project_points` goes to `system.projectPoints`;
`renown` and `wealth` go to the paths of those names only when the item is made
(`once`). The system adds them to the hero when the item is created and subtracts them
when it is deleted, so rewriting them later would change what the hero keeps.

**Ancestry** (`foundry_entry_effects`): its numbers change the hero, on one Active Effect
the made item carries, so the hero loses them when the ancestry goes.

| Entry property | Change to the hero |
|---|---|
| `speed` | `system.movement.value`, raised to at least this (upgrade) |
| `size` (`"1S"`, `"2"`) | `system.combat.size.value`, and `.letter` for size 1 (override). A size that doesn't read as one is left out |
| `stability` | `system.combat.stability`, added |

Its signature traits become `ancestryTrait` items (`foundry_entry_items`), one per trait
with no point cost, which is how the system marks a signature trait. They follow the entry
and go when the ancestry goes.

---

## 4. Ability items

Items of type `ability`, projected into `abilities_json`; two-way (`foundry_writable:
true`), so an ability Chronicle adds is made in Foundry. Without the projection they would
sync as **names only**.

| Projected key | Path within the ability item |
|---|---|
| `name` | `name` |
| `type` | `system.type` (action / maneuver / triggered …) |
| `category` | `system.category` |
| `cost` | `system.resource` (heroic-resource cost to use) |
| `keywords` | `system.keywords` (a Set, serialized to an array) |
| `distanceType` | `system.distance.type` |
| `distance` | `system.distance.primary` |
| `distanceSecondary` | `system.distance.secondary` |
| `targetType` | `system.target.type` |
| `target` | `system.target.value` |
| `targetCustom` | `system.target.custom` |
| `powerRollFormula` | `system.power.roll.formula` |
| `powerRollChars` | `system.power.roll.characteristics` (a Set, serialized to an array) |
| `tiers` | `system.power.effects` (a **collection**, not `tier1/2/3` scalars; serialized to an array) |
| `trigger` | `system.trigger` |
| `effects` | `system.effects` (Draw Steel 1.1+: a **collection** of rules-text entries, each with `description`, `before` and `type`; serialized to an array. The sheet folds it into `effectBefore` / `effectAfter`) |
| `effectBefore` / `effectAfter` | `system.effect.before` / `system.effect.after` (before Draw Steel 1.1; empty on later versions) |
| `story` | `system.story` |
| `damageDisplay` | `system.damageDisplay` |

---

## 5. Other item lists

Projected the same way:

| Chronicle field (key) | Item type | Projected keys (path within the item) |
|---|---|---|
| Features (`features_json`) | `feature` | `name`, `description` (`system.description.value`), `level` (`system.prerequisites.level`), `dsid` (`system._dsid`), `sourceBook` (`system.source.book`); two-way |
| Perks (`perks_json`) | `perk` | `name`, `perkType` (`system.perkType`), `description`, `dsid`; two-way |
| Purchased traits (`ancestry_choices_json`) | `ancestryTrait` | the names of the traits with `system.points` (a signature trait has none), as the list of names Chronicle keeps (`foundry_format: "names"`); two-way |
| Titles (`titles_json`) | `title` | `name`, `echelon` (`system.echelon`), `description`, `story` (`system.story`), `dsid`; two-way |
| Projects (`projects_json`) | `project` | `name`, `type`, `goal`, `points`, `rollCharacteristic`, `projectSource`, `prerequisites`, `description` |
| Treasures (`treasures_json`) | `treasure` | `name`, `category` (`system.category`), `kind` (`system.kind`), `echelon`, `keywords`, `quantity` (`system.quantity`), `description` |

---

## 6. Not on the actor

| Concept | Where it is |
|---|---|
| Hero Tokens | World setting: `game.settings.get("draw-steel", "heroTokens")`. The party's, not one hero's |
| Malice | World setting: `game.settings.get("draw-steel", "malice")` |
| Heroic resource maximum | Nowhere. Heroic resources have no fixed maximum, so the manifest has no max field and the sheet shows a bare count |

---

## 7. Gotchas

- `system.details.level` and `system.hero.resource.name` do not exist; both live on the
  class item (§3).
- Foundry works out Stamina max and winded itself, so a value Chronicle pushes there is
  overwritten on Foundry's next recompute.
- Sets (skills, keywords, statuses, power-roll characteristics) and the tier collection
  serialize to `{}` unless the module converts them to arrays (`normalizeFoundryValue`).
  The `*_json` fields rely on that.

---

## 8. Creatures (`npc` actors)

The `drawsteel-creature` preset maps a Creature page onto a Draw Steel `npc` actor.
Chronicle owns the stat block: it writes every mapped field, and Foundry sends back only
the preset's `foundry_pull_fields` (current Stamina and conditions), and only once the
Director turns that on. `tools/test-creature-foundry-map.mjs` pins every path below to the
system's NPC data model.

The Chronicle Sync module reads these paths from Chronicle's
`GET /api/v1/campaigns/:id/systems/:systemId/creature-fields` (the creature
preset's fields with their Foundry annotations, plus `foundry_pull_fields`; an
empty `fields` list when the system has no creature preset). A Chronicle without
that route gets no creature sync.

| Chronicle field (key) | `foundry_path` | Conversion |
|---|---|---|
| Level (`level`) | `system.monster.level` | |
| Organization (`organization`) | `system.monster.organization` | `foundry_choices`: a key of `CONFIG.DRAW_STEEL.monsters.organizations` |
| Role (`role`) | `system.monster.role` | `foundry_choices`: a key of `...monsters.roles` |
| Keywords (`keywords`) | `system.monster.keywords` | `foundry_format: set` of `...monsters.keywords` keys |
| EV (`ev`) | `system.ev` | |
| Free strike (`free_strike`) | `system.monster.freeStrike` | `foundry_format: integer` (the number in "5 damage") |
| Size (`size`) | `system.combat.size` | `foundry_format: size` ("1S" is value 1, letter S) |
| Stamina (`stamina`) / current (`stamina_current`) | `system.stamina.max` / `.value` | current is sent back |
| Speed (`speed`), Stability (`stability`) | `system.movement.value`, `system.combat.stability` | |
| Characteristics | `system.characteristics.<name>.value` | |
| Conditions (`conditions_json`) | `statuses` | sent back |

A value with no matching Foundry key (Swarm, a keyword the system doesn't list) is left
unset, never guessed.

The module turns these page fields into Foundry data with its own code, so they carry no
`foundry_path` (its `_creature-abilities.mjs` and `_creature-resist.mjs`):

- `abilities_json` and `villain_actions_json` become ability items, and `traits` become
  features.
- `immunities`, `weaknesses` and `movement` text becomes the system's own damage and
  movement values.

Not written to the actor: `winded` (Foundry works it out), `faction`, `with_captain`,
`ev_note` and `book_source` (the Monsters book entry a page was copied from). The token and page
pictures are media ids behind signed links, so the module fetches them itself and sets the
actor's token and portrait.

**Sending back** is off until the Director turns it on in the "In Foundry" box under the
stat block. The toggle is the page's `foundry` system state (`gm.sendBack`), which the
module reads before it sends anything. Saving the stat block in the editor keeps whatever
Foundry already sent back.

**Which monster it is in Foundry.** The same box matches the page to the monster of the
same name Foundry reported (a world actor or a compendium entry), and the Director chooses
under "In play, use" whose numbers play: Foundry's (it places its own actor and nothing on
the page is sent, so the send-back toggle is not shown) or this page's (sync makes the
actor, as for a homebrew monster). The box uses Chronicle's
`/api/v1/campaigns/:id/entities/:eid/foundry-match`; an older Chronicle answers 404 and the
box shows no match.

---

## 9. Items (`treasure` items)

The `drawsteel-item` preset holds the treasure fields a campaign's Items take when the
Director accepts the switch Chronicle offers on the Items list. The preset's `switch` block
names the fields it sets aside (`rarity`, `attunement`) and the one it reuses (`type`). A
campaign that turns Draw Steel on with no item pages yet gets them at once. Until a
campaign has switched, `GET /api/v1/campaigns/:id/systems/:systemId/item-fields` answers an
empty `fields` list and the module sends plain named items.

After the switch, an item a hero carries reaches Foundry as a `treasure` item
(`foundry_item_type`) with these fields. Foundry sends back only quantity and equipped, as
for every carried item. `tools/test-item-preset.mjs` pins every path to the system's
treasure data model.

| Chronicle field (key) | `foundry_path` | Conversion |
|---|---|---|
| Type (`type`) | `system.category` | `foundry_choices`: a key of `CONFIG.DRAW_STEEL.equipment.categories` |
| Kind (`kind`) | `system.kind` | `foundry_choices`: a key of `...equipment.kinds` |
| Echelon (`echelon`) | `system.echelon` | `foundry_format: integer` ("2nd" is 2) |
| Keywords (`keywords`) | `system.keywords` | `foundry_format: treasure_keywords`: each word's key in the lists under `...equipment` ("Heavy Weapon" is the weapon list's `heavy`); a word no list has keeps its text |
| Effect, 1st/5th/9th level | `system.description.value` | `foundry_format: html_section`: each a headed section after the page's own words |
| Needs (`item_prerequisite`) | `system.project.prerequisites` | |
| Lore from (`project_source`) | `system.project.source` | |
| Project roll (`project_roll_characteristic`) | `system.project.rollCharacteristic` | `foundry_format: set` of `CONFIG.DRAW_STEEL.characteristics` keys ("Reason or Intuition") |
| Project goal (`project_goal`) | `system.project.goal` | `foundry_format: integer`, only when the goal is one number |

`book_source` is the Director's note of where a page was copied from; it is
GM-only and has no Foundry path.
