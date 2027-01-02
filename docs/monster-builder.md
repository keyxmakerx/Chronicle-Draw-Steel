# Draw Steel Monster Builder

How a creature's stat block is drawn, edited, checked and stored.

| Start in | For |
|---|---|
| `widgets/statblock-renderer.js` | The stat block on the page, forms, variants, "In Foundry", fighting as a monster, the AI Import check |
| `widgets/monster-maker.js` | Editing on the stat block: the lists, dragging, twists, the burst |
| `widgets/monster-builder.js` | The editor's state, its full form, and saving |
| `widgets/monster-engine.js` | The published formulas (`DrawSteelFormulas`), the party suggestion, and reading the campaign's heroes (`MonsterParty`) |

Data format: `docs/DATA-SCHEMA.md`. What reaches Foundry:
[FOUNDRY-SYNC-MAP.md §8](./FOUNDRY-SYNC-MAP.md#8-creatures-npc-actors).

---

## 1. Rules this feature keeps

- Every figure a published formula covers is that formula's, and says so. Where none
  covers it (Swarm, or Stamina without a role), the Director sets it and the page says
  so. Nothing is estimated. This is CLAUDE.md, "The builder's math must carry its own
  provenance".
- A number the Director typed is never overwritten. Opening the editor never rewrites one
  either, whoever wrote it: a figure or an ability's damage that isn't the formula's stays,
  with the formula one press away.
- An organization or role the book doesn't have keeps its name and its figures. No formula
  covers it, and every ability but a villain action is offered for it.
- The checks say whether a stat block is filled in, never whether a fight is balanced.
- The package never runs an AI. "With an AI" uses the Director's own AI chat.
- Everyone who can see the page sees its stat block. Editing, publishing, forms not yet
  shown, variants and the borrowed stat block are the Director's.

---

## 2. What a creature stores

The `drawsteel-creature` preset in `manifest.json` is the source of truth for a
creature's fields. Three of them hold JSON as text:

| Field | Items |
|---|---|
| `traits` | `{name, description}`. Older plain text is read as one trait |
| `abilities_json` | An ability, below |
| `villain_actions_json` | The ability keys plus `order`: `opener`, `crowd-control` or `ultimate`. Leaders and solos only, three at most |

| Ability key | Notes |
|---|---|
| `name`, `type` | `type` is `signature`, `action`, `maneuver` or `triggered` |
| `keywords`, `distance`, `target` | `"Melee, Strike"`, `"Ranged 10"`, `"One creature"` |
| `power_roll` | `"2d10 + 3"`; a bonus that is a number shows the tier odds |
| `tier1`, `tier2`, `tier3` | Results for 11 or lower, 12 to 16, 17 or higher |
| `effect`, `trigger` | Text |
| `spend_vp`, `spend_effect` | Malice the Director spends, and what it buys |
| `auto_damage` | The tiers' leading damage follows the published formula. If the stored damage isn't the formula's when the editor opens, the stored damage stays and this turns off |

A list holds at most 50 items. Sizes are `1T`, `1S`, `1M`, `1L`, `2` and up. Levels run 1
to 20.

---

## 3. The Published Formulas

Evaluated only through `DrawSteelFormulas` in `widgets/monster-engine.js`, reading
`organization-templates.json`, `role-templates.json`, `monster-building.json` and
`encounter-building.json`:

| Figure | Published formula |
|---|---|
| Encounter value | `ceil(((2 × level) + 4) × organization modifier)` |
| Stamina | `ceil(((10 × level) + role modifier) × Stamina organization modifier)` |
| Ability damage | `ceil((4 + level + damage modifier) × tier modifier)`, halved for horde and minion |
| Free strike | the tier 1 ability damage |
| Highest characteristic | `1 + echelon`, +1 for leaders and solos, at most +5 |
| Party encounter strength | `4 + (2 × hero level)` per hero, summed |

- A strike adds the creature's highest characteristic to its damage, and its power roll is
  `2d10 +` that characteristic. Winded is half Stamina, rounded down.
- Leaders and solos have no role and take their modifiers from the table.
- **Swarm** is a creature keyword, not a published organization, so it has no modifiers and
  no formula covers it.
- A new creature's speed, stability and characteristic spread are this package's own
  suggestions (`custom_fields` in the two template files), with the main characteristic at
  the published highest. Draw Steel publishes no such defaults.

### 3.1 Provenance marks

The stat block marks EV, Stamina and free strike for the Director:

| Mark | Meaning |
|---|---|
| Tick | The figure is the published formula's |
| Pen | The Director set it; the explanation names the formula's number where there is one |
| Book | The page was copied from the Monsters book and the figure is still the book's |
| None | The formula data did not load. No mark may imply a check that never ran |

In the editor the same facts sit under each box, and clearing a box hands the figure back
to the formula. A book figure stands for the level, organization and role it was printed at
(`st.fromBook.at`): changing one of those hands it to the formula too, if the formula covers
the creature. A number the Director typed stays.

### 3.2 AI Import review

When the campaign's AI sends a creature through Chronicle's AI Import, the review row sets
each figure beside what the published formulas give (`DrawSteelStatblock.reviewCheck`,
registered as `Chronicle.sheetChecks.creature`): EV, Stamina, Winded, free strike, and each
ability whose tiers open with damage. The Director keeps the AI's figure or takes the
formula's.

- The AI's own figure starts kept. Taking the formula's changes only the number in a tier's
  text, never its damage type or effect.
- Free strike is read only as a bare number or "N damage". An ability whose damage is
  worded another way is named as not checked.
- 20 is the editor's limit: the published formulas state no range, so the review checks what
  the editor accepts, and a level outside 1 to 20 gets no check.
- **A figure the AI left out** gets a tile too. A blank one starts with the formula's figure
  taken, since nothing is overwritten.
- **On an update**, a stored figure equal to the formula under the page's old level,
  organization and role followed it, so it moves with the new one. Any other stored figure
  is the Director's and stays.
- A blank Stamina left untaken keeps Winded blank too, whichever tiles are pressed.
- The four figures carry `"formula": true` in the manifest, which is how Chronicle knows
  the review may add them.

What the AI writes comes from the `format` notes on the preset's fields, which Chronicle
shows it beside each field. They tell it to leave EV, Stamina, Winded and free strike out
of a new creature, never to estimate them, and to mark formula damage with `auto_damage`.

Pinned by `tools/test-creature-review-check.mjs` and `tools/test-creature-ai-figures.mjs`.

---

## 4. Completeness Checks

The side panel is titled **Completeness checks** and always carries the line "These check
the stat block is filled in. They don't judge whether the fight is balanced."

| Severity | When |
|---|---|
| ok / miss | One row per thing the stat block needs: a name, an organization, a role (except leaders and solos), a signature ability, a leader's or solo's villain actions, EV, Stamina, a free strike |
| warn | EV, Stamina or the highest characteristic differs from the published formula. Never raised against a figure no formula covers |
| provenance | A figure no formula covers, or the formula module did not load |

The **encounter budget** beside it places this creature's EV on the party's published
difficulty bands. It looks at this creature alone; the Encounter Budget widget checks a
whole encounter. **Suggest a level, organization and role for this party** applies
`MonsterEngine.suggest` and shows its reasons.

---

## 5. The Widgets

### 5.1 Stat block panel

The manifest declares `statblock-renderer` in `entity_panels` twice, for `creature` and
`npc`, so Chronicle mounts it under the title of both kinds of page, once on a page that is
both and never on a player's character. A player sees it once the page has a stat block; on
a page with none the Director sees one line with **Build its stat block**.

- `applies_to: "creature"` needs a Chronicle that knows that audience. An older one rejects
  the whole manifest, so release this package only once the Chronicle it installs into has
  it.
- In page-layout mode the panel appears only where the layout places the **Game System
  Panels** block.
- `DrawSteelStatblock` is the one stat block drawing: the panel, the editor's preview, the
  Bestiary's open rows and the hover card all use it. It reads a page's `fields_data` or a
  bestiary `statblock_json` (`normalize`) and writes either back (`toFields`,
  `toStatblock`).

**Fights as.** An NPC with no stat block can fight as a monster from the book, this campaign
or the Foundry world. The choice is the page's `fights_as` system state, director half only,
so a player never learns it; players see no stat block until the page has one of its own. The
Foundry module reads the same state and gives the NPC's actor that stat block.
`tools/test-fights-as.mjs` pins the shape.

### 5.2 Editor

**Edit stat block** opens the monster maker (`DrawSteelMonsterMaker`), which edits the stat
block where it stands. Every underlined word and number is a field, and a list beside it
holds what can be added:

- **Abilities**, **Monsters** (whole or by the part), **Twists** (a damage type or a condition
  put on an ability) and **Form**, the whole form below.
- Abilities and Monsters each look in **The book** or **This campaign**. The campaign's list
  is every creature page with a stat block or a part of one, and every NPC page with a stat
  block, read through Chronicle's own page list (`campaignRows`), so it holds only what this
  person may open. It is read when its tab is first opened, and says how many pages it did
  not read.
- A line is dragged across, or added with its +. On a phone the list is a sheet under the
  page: a line is held and then dragged, and the sheet folds to one line.
- The state is the form's own (`DrawSteelCreatureEditor.mount` with `embedded`), so both
  show the same creature and only one of them saves. Undo and Redo cover both, and the
  figures are worked out again after each.
- The list docks when the page can keep 480 pixels, and goes under it when a resize takes
  that room away.
- A page's other forms and a recipe's sample creature open in it too. Each saves through its
  own `saveAs`, never to the page.
- No page is sent the maker with its widgets. The stat block fetches it, and the library,
  the book and the pictures, when a Director opens the editor. If it can't load, the form
  opens by itself (`foldOut`), docked where the page can keep 740 pixels.
- In Foundry the maker is a whole window (`DrawSteelMonsterMaker.frame`, from the widget marked
  `"makes": "creature"`). A save there sends only the fields that changed and the page's time.
  Pictures, the community bestiary and the party's budget stay on the site. The view `pieces` is
  the list alone: a line carried out of it is told to Foundry as where it is written
  (`whereFrom`) with a fingerprint, never as its words, and the only figures it gives are the
  kind, the roll's bonus and each tier's damage (`figuresOf`).

**Damage.** Damage the published formula covers is worked out for this creature. Anything else
comes as written, and is marked until the Director presses **Looks right** or rewrites it; a new
level or organization marks it again. A campaign's own ability always keeps the damage its page
has, Malice and added words included (`ownWords`), and is marked when the level, organization
or role differs. Each of its parts carries `_from` (`page`, `field`, `name`, `nth`) in the
list, and the saved creature does not. A part from a monster of the same level, organization
and role keeps its printed damage, and so does a monster taken whole. An ability changed by
a twist says **Changed by you**.

**Starting from a whole monster** (`wholeFrom`) keeps every figure and ability as it is
printed, or as the campaign's page has it. The page's `book_source` then names that entry, so
its marks and Compare with the book speak of the right one.

**Minions.** The published rule as we hold it adds the highest characteristic to every strike.
Most of the book's minions are printed without it. The formula stands, and a minion's strike
carries a note saying so. `tools/test-monster-maker.mjs` counts them, and fails if the note
stops being true.

**Two Directors.** A save compares the page with what the editor opened (`changedSince`), field
by field and not by time, because Foundry's Stamina moves the page's time in every fight. If
someone else changed a field the editor owns, it says which and asks: keep editing, take
theirs, or save over it. The save then carries the time of the page it compared with
(`expected_updated_at`), so one that lands in between is refused and compared again. Fields
the editor doesn't own are sent only if it changed them (`changedHere`), and a token it didn't
change is left as the page has it (`picFields`).

**Pictures.** `data/ability-pictures.json` holds 96 paintings shared by every ability.
`pictureFor` picks one by a word in the ability's name, then its damage type, then its rules
text, then its kind.

**The burst** (`DrawSteelDropFx`) uses Chronicle's own ink marks and one WebGL canvas. Calm and
Off show none, and so does a browser without WebGL.

**The form** has every field on one page:

- Closing or changing page with unsaved work asks first.
- Chronicle replaces a page's fields wholesale on save, so fields the editor doesn't own are
  carried through untouched (`st.base`).

Four ways to start:

- **Generate**: from a few words, a kind (or "fit my party"), a level and a role. Abilities
  come only from `creature-abilities.json` entries whose `organizations` and `roles` fit. It
  names the creature only when the page has no name, and lists why it chose each thing.
- **With an AI**: copies a guide for any AI chat and reads the pasted answer, even while it
  is still arriving. The AI supplies words and picks only: level, organization, role and
  size must be ones Draw Steel has, and its numbers, a role on a leader or solo, villain
  actions on anything else and unknown reference terms are dropped and listed. The guide
  carries a shortlist of at most 50 book abilities, which the AI picks by id. What it wrote
  is marked until the Director saves; the marks are never saved.
- **From a creature**: a copy from the book, the community bestiary or this campaign, named
  "X (copy)", with its figures worked out again for its level.
- **Blank**.

**Add abilities** lists what this creature can use (`usable`), with **Show all** for the rest.
Nothing is added twice, a second signature joins as a main action, and villain actions go
only to leaders and solos, three at most.

The `monster-builder` widget places the editor on any page; where the stat block panel is
already there it steps aside.

### 5.3 Forms

A creature can have more than one form: a boss's second phase, a disguise and what is under
it. The page's own fields are the first form. Each other form stores only what it changes
(`DrawSteelForms.diff`), so a later change to the first form still reaches every form that
didn't change that figure. List items are matched by name.

Forms live in the page's system state, not in its fields, so **a player never receives a
form the Director hasn't shown**:

| Key | `gm` half | `public` half |
|-----|-----------|---------------|
| `forms` | `{v, order: [ids]}` | `{v, shown: [ids], current: id}` |
| `form-<id>` | the form | the same form once shown, else `{}` |

A form is `{id, name, stamina, changes, lists, art, token}`:

- `changes` holds single figures by field key. `lists` holds `{drop: [names], add: [items]}`
  for `traits`, `abilities_json` and `villain_actions_json`.
- `art` and `token` are media ids, empty to borrow the first form's. With art and no token,
  Foundry may crop the art.
- `stamina` is `carry` (damage carries over) or `fresh` (starts at full Stamina).

Showing a form writes its public copy before the index lists it; hiding does the reverse.
`current` is written by whatever changes the form at the table. At most 12 forms, and 15 KiB
a form (Chronicle allows 16 KiB per half); a bigger one is refused with a reason.

### 5.4 Variants

A campaign makes its own variant rules as homebrew; none ships in this package. **Directors
only: players never read a recipe or a variant's link.**

**A recipe** is made by changing a sample creature in the editor. Nothing is saved to that
creature; what changed becomes steps (`DrawSteelVariants.stepsFrom`): a number moves by the
same amount, an organization or size by the same steps, words are added and dropped, anything
else is set, and lists change by name as forms do. EV, Stamina, winded and free strike are
never steps, because the formulas work them out again. An add-on is a recipe that stacks on
another. Each recipe is its own private Creature page.

**A variant** is a new Creature page, as private as its original, with the steps applied. A
figure the Director typed on the original stays typed. The page keeps the stat block as last
worked out (`base`), so whatever differs from it is the Director's own change and survives.
Opening a variant, or saving its original in the editor, brings it up to date; a change from
Foundry or the AI page reaches it when one of those happens next.

**Rising as a variant** is a house rule the Director builds in Chronicle: a `creature-mark`
part names a recipe, its add-ons and the marked creatures. When the Director runs it,
Chronicle calls this package's `rise-as-variant` action (`DrawSteelRise.run`) with the
creature that died. It makes the variant and notes it on the mark's `variants`, so one
creature never rises twice; one that isn't marked or has risen is left alone.

All of it is one system-state key, `variant`, gm half only:

| Page | `gm` |
|------|------|
| recipe | `{v, recipe: {name, part: base\|addon, label, sample, steps: {changes, lists}}}` |
| variant | `{v, follow: {of, parts: [recipe page ids], base}}` |
| original | `{v, children: [variant page ids]}` |

Recipes are found through Chronicle's director-only listing,
`GET /campaigns/:id/system-state/drawsteel/variant`.

### 5.5 Publishing

**Publish** posts the creature to the Community Bestiary (`POST /bestiary`, private or
public) with the page as its source. The Bestiary widget's **Add to campaign** makes a
Creature page from a Monsters book stat block; that widget lists the campaign and the book,
not the Community Bestiary.
