# Draw Steel Character Sheet: Design

> How the hero sheet (`widgets/character-sheet.js`) is built and the rules it
> keeps. Field paths are in `docs/FOUNDRY-SYNC-MAP.md`.

## Purpose

The sheet is a reference for the hero's player and the Director: every ability,
number and origin on one page. Foundry works the hero's numbers out when a world
is linked, so the sheet shows most of them and changes only what is listed below.

## What the sheet can change

| What | Who | How it is saved |
|---|---|---|
| Ancestry, culture, career, complication, kit, and class when no Foundry world is linked | A viewer Chronicle lets change the identity (`canEditIdentity`) | `Chronicle.pickChoice` |
| Bought ancestry traits, skills, languages, pronouns and looks, backstory | The same viewer | `saveFields` |
| Perks | The same viewer, only while no Foundry world is linked: Foundry owns them there | `saveFields` |
| GM lore | The Director | `saveFields` |
| Stamina, temporary Stamina, Surges, heroic resource, Recoveries | The hero's owner and the Director | `saveFields` |
| Victories, XP, Renown, Wealth | The hero's owner and the Director | `saveFields` |
| Transformation layers | A Director Chronicle answers `canEdit` | Chronicle's layer routes |

- `saveFields` sends `PUT /campaigns/:id/entities/:eid/fields` with
  `{fields_patch}` holding only the changed keys. Chronicle decides again who may
  write each field; the manifest's `play` blocks name what an owner may.
- Level is read-only on the sheet: a level-up asks for new choices, made in the
  hero builder or in Foundry. Conditions, speed, stability, size and the
  characteristics are read-only too.
- A save sends new totals, never "add 2". Banking Victories here and taking a respite
  in Foundry can then not count the same victories twice.
- Saves of the vitals run one at a time, in order, so the last change lands last.
- Damage, Heal, a spent Recovery, plus and minus, and Undo are changes, not totals:
  just before saving, `change` reads the hero again and works the new total out from
  that, so what the Director or Foundry did meanwhile stays. A typed number is exact
  and is sent as typed. A press after a lost answer isn't made twice.
- A test rolled from the sheet goes to the Table's log and changes nothing on the hero.

## Two layouts

- **Paper layout**, used whenever `Chronicle.sheetMotion` exists. Chronicle loads it
  on every page, so this is what people see.
- **Box layout**, the fallback without it: `buildSchema` puts one box per section in
  Chronicle's surface frame, with the abilities as a list beside a detail pane. It has
  none of the editors except the origin picker, and no Changes drawer.

In both, Background (the player's story) and GM Lore are permission gates: a viewer
who may not read them gets no box or panel at all, never an empty one. The sheet's
own Inventory shows only when the page has no Items and money panel of Chronicle's.

## Paper layout

- The root carries `data-sheet`. A part with more to show has a `data-sheet-open`
  button, and its panel is a `<template data-sheet-panel>` (`paperPanels` lists them).
- The engine clones the template on every open, so wire a panel's content from the
  `sheet:panel-ready` event, never at mount.
- Changing numbers carry `data-v` or `data-pv`. Every copy of a number on the sheet
  follows a save, and `Chronicle.sheetMotion.land` plays the change.
- Style rules live in the widget's injected `<style>`, scoped to `[data-sheet]` and
  reading `--paper-*` tokens.
- `modern`, the default style, is the quiet look (`quietLookCss`). The other styles
  keep their own frames.
- Both versions of the identity (`sh-id-l`, `sh-id-q`) and of the face (`sh-fq`, and
  `sh-dq` for the dashboard) are always in the markup and the style shows one, so a
  style switch needs no redraw.

### Choices still to make

A choice not made yet (ancestry, culture, career, kit, too few skills or abilities) is
never printed as an empty value. It is named under "Still to choose", and each word
opens its picker. Players who may edit also see an Unfinished mark that leads to the
first one.

A class that uses no kit (`kits: 0` in `classes.json`; a subclass's own `kits` wins) is
never asked for one: the sheet reads "Not used" with the pack's `kit_note`. A kit the
hero has anyway still shows.

### The computer dashboard

In the quiet look, a sheet at least 820px wide becomes a dashboard (`dashCss`, a
container query, so the sheet's own width decides). A narrower sheet and the paper styles keep
the face described below.

- **Header** (`dashPortrait`, `dashTodoTags`, `dashProg`): portrait, name, identity
  tags and the progression box, which opens the Progression panel.
- **Number boxes** (`dashBoxes`, `dashUnder`): characteristics, Stamina, speed,
  stability, disengage, size, save and moves, then heroic resource, surges, potency,
  immunities and weaknesses, and conditions. Potency is the synced fields, or the
  glossary rule from the highest characteristic.
- **Stat cards** (`statCardHtml`): pressing a box explains its number from the glossary
  and lists the ancestry and kit parts (`statSources`). The card says so when the parts
  do not add up to the number shown.
- **Tabs**: Abilities, Skills, Features, Equipment and Story. From 1100px a left column
  (`dashRailInner`) holds skills, languages and the kit's numbers, and the Skills tab goes.
- **Pinned strip** (`attachDashPin`): repeats the live numbers once the boxes scroll
  away. It is hidden from screen readers because it repeats the page.
- `data-sheet-wide` asks Chronicle for the wider page. `data-sheet-names-page`, set
  while the dashboard prints the name, makes Chronicle's header keep its own for screen
  readers only. `syncPageHooks` keeps both true after a style switch.

### Rolling a test

A characteristic's card rolls a test for the hero's player and the Director only
(`canRollStats`). Roll sends the power roll the Table would make, planned by
`Chronicle.powerRoll.plan` with the campaign's rules from
`GET /campaigns/:id/rolls/power`. Everyone sees the roll, under the presser's name. It
carries the hero's page id (`characterId`), so Foundry can post it as the hero's linked
actor; Chronicle keeps that id only for the hero's player or the Director.

### Playing from the sheet

- **Roll and pay** (`useBarHtml`, `attachUse`): an ability's card rolls it and takes its cost
  in one press, for the hero's player and the Director. The roll goes first; the cost is a
  second save (`vt.pay`) made only once the roll lands, so a failed roll costs nothing. With
  too little to pay it rolls unpaid and says so. Undo gives the cost back on top of the
  number the hero has by then. A save whose answer is lost is looked up before the sheet
  says what was paid.
- **Conditions** (`attachConditions`): each tap reads the hero again and changes that one
  condition, so what someone else set stays, and so does anything the list doesn't offer.
  Chronicle takes only its listed conditions from a player, so a hero holding another says
  the Director has to change them (`condStuck`).
- **On a phone** the numbers a fight needs come before the picks, which fold into one line.
  The pinned strip's numbers open the same controls as the boxes.

### A hero made only in Chronicle

Foundry works out speed, stability and the like for a linked hero. For any other,
`fillFromBook` fills the blanks from the package: the ancestry, its traits and the kit, and
the class's resource. `data.fromBook` lists them; the sheet marks them with a small book and
the stat card shows the sum. They are never saved, never shown on a linked hero, and a
number the hero holds always wins. `rebook` works them out again after a new pick.
`classAbilities` and the kit's signature ability join the list the same way; where the class
offers a choice, nothing is guessed.

### Abilities

- **Grouping** (`actionKind`): Main action, Maneuver, Triggered, Free strike, from
  Foundry's `system.type`, with `category: freeStrike` for free strikes. Moves share
  Maneuver. An unknown type falls back to what the ability is.
- **Common moves**: the hero's own abilities come first. The ones every hero has
  (`COMMON_ABILITIES`, by name) follow together.
- **Free strike**: always listed. Without a synced one the line comes from the kit's
  damage bonus, because the base damage is Foundry's and is not invented here.
- **Cost** (`heroReach`, `cantPay`): only an ability with a cost can be out of reach. A
  Talent may go below zero clarity, down to minus (1 + Reason), unless the ability
  forbids negative clarity.
- **The dashboard's card** (`dashAbCard`): the rules on the left; on the right this
  hero's roll, how often each tier comes up, the results filled in and the cost.
- The Abilities panel lists all of them in Signature, Heroic and Other tabs, with a
  filter box from 10 abilities.

What the sheet computes for a hero, and what it leaves out:

- Odds (`tierOdds`) count all 100 outcomes of 2d10, with a natural 19 or 20 as tier 3.
- Damage puts the hero's characteristic into each tier's formula (`substituteFormula`).
- It does not judge hits (Draw Steel has no armour class), target state, or edges and
  banes, which depend on the situation. The kit's damage bonus is left to the Kit card
  and never added into an ability's results.

### Origins and descriptions

Descriptions come from the pack's files (`kits.json`, `ancestries.json`, `cultures.json`,
`careers.json`, `classes.json`), read through `editRefs`.

- The Story tab gives each origin a short row (`originRows`), which every reader sees.
  The backstory and GM lore under it keep their gates.
- A row's link opens an `origin-<kind>` panel (`originPanelHtml`) with the whole text and
  what the entry gives.
- On phones and in the paper styles the rows sit in the Story panel, for the owner and the
  Director, and open nothing: a panel opened from a panel loses its way back.
- A name the pack does not have reads "No description yet."

### Features

Foundry stores class, ancestry, kit, culture and career features all as `feature` items,
and none records which item granted it (`system.source` is the book). `classifyFeature`
matches each feature's `_dsid` and name against the hero's own origins. What it cannot
place goes under a generic heading, so at worst features are ungrouped, never dropped. A
skill id the sheet does not know is likewise shown under "Other".

## Redraws keep what the reader is doing

- Chronicle reloads the page's sheet after a save. `holdsWork` makes the redraw wait while
  an editor, an origin picker, a stat card, a panel or a transformation preview is open.
- `keepDashView` and `applyDashView` carry the open tab, filter and unfolded rows over to
  the new element, matched by name.
- The reader's own save is newer than any load under way, so those loads lose
  (`wroteHere`).
- A failed background check changes nothing on the page.

## Lines Chronicle adds

Each comes from its own route. A refusal or failure shows nothing, never an error.

- **Choice rules** (`GET …/entities/:eid/fields`): picks no longer offered and requests
  waiting for the Director. For the hero's player and Directors.
- **Time to change picks** (`GET …/entities/:eid/hero-changes`): days left, or a button to
  ask for more time (`POST …/hero-changes/ask`). For the hero's player only.
- **Marks**: what a Homebrew rule or played card changed on a number, with Undo. For
  viewers who may change those numbers. The server decides what is listed and what may be
  undone.

## Transformation layers

A layer is a transformation over the hero (Revenant, Vampire Scion). Chronicle stores it
beside the page and the sheet applies it when it draws. The hero's own fields are never
written, so taking a layer off restores them.

- **Read**: `GET /campaigns/:id/pages/:eid/layers` answers `{layers, canEdit}`. A refusal,
  such as the Transformations add-on being off, means no layers.
- **Shown**: a changed value has the old one struck through, added features carry the
  layer's tag, and features it removed are listed under "Set aside by a transformation".
- **Presets**: `data/transformations.json` (Director data) and the Director's own, kept in
  the Homebrew Workshop as recipes with one Director-only `transformation` part.
- **Drawer** (`pChanges`): for a Director only. Picking a preset previews it on the sheet;
  only that Director sees the preview. Nothing is stored until Push (`POST`). Taking a
  layer off is a `DELETE`. Overspent ancestry points hold Push back.
- **Numbers by hand**: the Director can correct Recoveries, Stamina, speed and stability,
  because a lost trait may have changed them and only Foundry knows how.
- **From a Workshop rule**: "Put the transformation on the hero"
  (`Chronicle.homebrewActions['put-on-transformation']`) opens the hero with the preset
  previewed (`?transform=<recipe>`). A rule never puts a layer on by itself: the Director
  still presses Push.

`tools/test-hero-layers.mjs` pins the engine, the presets' wording and the drawer.

## Glossary and skills

Rule terms (`{@condition slowed}`), bare condition names in synced prose, keyword badges
and skill names open a small tip with the definition from `data/rules-glossary.json` or
`data/skills.json`, through `widgets/reference-renderer.js`. Only condition names are
found in plain prose, not movement terms.

`data/skills.json` and the glossary's `keyword` entries come from steelcompendium.io's
`data-md`, under MCDM's Draw Steel Creator License. `data/NOTICE.md` has the attribution.

## Tests

- The file exports its pure helpers for Node, and its `Chronicle.register` call is
  skipped when there is no `Chronicle`. Start with `tools/test-character-sheet.mjs`;
  `tools/test-character-sheet-xss.mjs` pins escaping.

## Do not want

Rejected; do not propose again:

- Hover to open an ability's main card. Hover is for the small glossary tips.
- Actions as dropdown menus.
- Every ability fully open at once.
- The full card as the default. The short form comes first and the full card is a press away.
