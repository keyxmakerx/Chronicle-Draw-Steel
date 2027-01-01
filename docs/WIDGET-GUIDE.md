# Widget Guide

Ten widgets are registered in `manifest.json`:

| Placed by | Widgets |
|---|---|
| Rulebook chapters (`book/chapters/*.yaml`, a `type: widget` block) | Class Fights, Negotiation Audience, Handbook Credits, Rulebook Front Page (the Lich's Lair) |
| Chronicle, on creature and NPC pages (`entity_panels`) | Creature Stat Block, Negotiation Tracker |
| Chronicle, in its encounter builder | Encounter Budget |
| Chronicle, on hero pages | Character Sheet (`docs/CHARACTER-SHEET-DESIGN.md`) |
| You, in a page layout | Monster Builder, Bestiary |

To place one: open the layout editor and drag the widget from the palette's
**Extensions** section. Chronicle fills `campaign_id`, and `entity_id` on an entity
page. The keys listed below are the ones worth setting by hand.

## Monster Builder

**Slug:** `monster-builder`

The one-page creature editor. Most directors reach it through **Edit stat block** on a
creature or NPC page.

- A new creature starts from **Generate** (the ability library and the published
  formulas), **With an AI** (copies a guide for any AI chat, reads the answer back, and
  replaces its numbers with the formulas') or **From a creature** (the Monsters book, the
  community bestiary or this campaign).
- Placed on a creature page whose stat block panel is showing, it steps aside and points
  at **Edit stat block**. Placed elsewhere it builds a new creature, and Save creates the
  page.
- Figures come from published formulas, or from the director where no formula covers the
  input. A number the director types is never overwritten. The checks say whether a stat
  block is complete; they do not certify balance.

Rules and design: `docs/monster-builder.md`.

## Bestiary

**Slug:** `bestiary-browser`

This campaign's creature pages and the Monsters book (`data/monsters.json`) in one list.
A row opens its stat block in place, with roll buttons and hover cards.

| Key | Default | Meaning |
|-----|---------|---------|
| `layout` | `"full"` | `"full"` for a Bestiary page; `"compact"` for a block on any page, without filters, tray or Add |
| `source` | `"all"` | Starting source: `"all"`, `"campaign"` or `"book"` |
| `creatures` | `""` | Only these creatures, by page name or book id, comma separated |
| `title` | `"Creatures here"` | Heading of a compact block |

- A natural 19 or 20 is always tier 3. Rolls stay in the widget: a toast and the last
  five in the tray.
- **Add to campaign** and **+ New creature** need Scribe or above and the full layout. A
  copied creature remembers its book entry, so **Compare with the book** works on its page.
- For a session or location page, use the compact layout and set `creatures`.

## Creature Stat Block

**Slug:** `statblock-renderer`

The stat block under the title of creature and NPC pages. Its global
`DrawSteelStatblock` is the one stat block drawing; the editor, the bestiary and the
hover cards all use it.

- EV, Stamina and free strike carry a tick when they match the published formula and a
  pen when the director changed them.
- On a page with no stat block yet, a player sees nothing. The director sees **Build its
  stat block**.
- Only the director gets **Edit stat block**, **Publish** (to the Community Bestiary) and
  **Compare with the book**. Compare lists each field that differs from the book entry and
  can put one field, or all of them, back.
- The page's `book_source` field names the book entry. It is director-only and never sent
  to Foundry.
- The picture is the page's art, else its token (`token_image`, a Chronicle media id),
  else a generic monster token.
- In page-layout mode the panel appears only where the layout has the **Game System
  Panels** block.

### In a practice fight

A practice fight is a Director playing a fight alone: nothing is kept and nobody is told.
The manifest's `fight_practice` block tells Chronicle that this widget keeps that promise
(`private_rolls`), that it also draws a hero's line (`hero_view`), and which hero fields
hold Stamina (`hero_stamina`, `hero_stamina_now`). Chronicle marks the mount
`data-practice`.

- Every power roll has a Roll button, on creatures and heroes. The dice are rolled in the
  browser and the result shows only in the panel; a natural 19 or 20 on a main action is a
  critical hit. The mark is read as the button is pressed.
- The panel sends no request that writes. Edit, publish, forms, variants, the Foundry box,
  Compare with the book and the At the table section are left out; Chronicle's fight line
  holds Stamina and conditions.
- A hero page shows class, level, Recoveries, heroic resource and the hero's abilities,
  granted ones included. It shows the page's own numbers, without transformations.
- An NPC that fights as a monster shows that monster's stat block.

## Negotiation Tracker

**Slug:** `negotiation-tracker`

Runs a negotiation on an NPC page. Every number comes from `data/negotiation.json`.

- **State** is saved on the NPC through Chronicle's system-state route
  (`.../system-state/drawsteel/negotiation`) as a `gm` half and a `public` half. The
  widget builds `public` again from `gm` on every save (`derivePublic`), and players only
  ever read `public`.
- **Players** see a read-only card: the meters once the director shows them, and only the
  motivations and pitfalls the party has found.
- **Where Chronicle runs talks** (its layout carries `data-widget="npc-talk"`), the
  director's card holds Chronicle's `npc-talk-box` instead of this widget's panel. It works
  on the same saved negotiation, reads the same `data/negotiation.json`, and can put the
  NPC on the players' screens. This widget's own panel is what an older Chronicle shows.
- A Chronicle without that route shows players nothing and the director one line.
- An appeal to a motivation not used yet uses it up and marks it found, whatever the
  roll. The book counts such an appeal as successful when it has no pitfall and no lie.
- The log keeps the newest 20 lines.
- `ChronicleDrawSteelNegotiation` holds the pure rules. The Foundry module copies them to
  record arguments from Foundry, and its parity test runs both against this file: change
  the two together.

## Class Fights

**Slug:** `class-fights`

A tile per class in the Classes chapter. Each opens a pop-up book with a practice fight.

- `data/class-fights.json` feeds it. The `power-roll`, `winded-and-dying` and
  `class-resource-<class>` entries are published rules. The `example-fight-<class>`
  entries are this package's own (`"source": "custom"`).
- Scenes name triggers by `id` and pieces by `tag`. A class whose scene names something
  its rules lack is dropped, never played wrong.
- The drawings (`PIECE`, `HERO`, `FX`, `EMBLEM`) are in the widget. A class with no
  drawing gets no tile.

## Negotiation Audience

**Slug:** `negotiation-audience`

A practice negotiation with a king, in the Negotiation chapter. The attitude, the
argument and uncovering tables and the offers come from `data/negotiation.json`. The
king, his court, the heroes and their lines were written for this package.

## Handbook Credits

**Slug:** `handbook-credits`

The Rulebook's last chapter: the classes' bow, the MCDM team, where to buy the books and
who made this package. It shows the Creator License notice word for word; keep it that
way. Names and counts come from `data/credits.json`. All art is drawn for this package:
no MCDM art or logo may appear.

## Encounter Budget

**Slug:** `encounter-budget`

Chronicle's encounter builder fires `chronicle:encounter-draft` after every change, and
the widget fills the slot that event carries. There is nothing to place or configure.

- Every figure comes from `DrawSteelFormulas` or `data/encounter-building.json`. A figure
  they cannot cover (a creature typed by name, a page with no EV, a hero with no level) is
  said to be missing and left out of the total.
- Strength is the heroes' levels plus the published Victories adjustment: every 2
  Victories the heroes average count as one more hero of the party's level. A hero page with
  no Victories counts as 0, and the panel names it when others have some.
- With 6 or more average Victories the level check allows creatures 3 levels above the
  heroes; solos stay at 1.
- The director can count the party as up to two heroes stronger or weaker. The choice is
  kept for the campaign in Chronicle's system state (`drawsteel/party`, director half,
  `{"extraHeroes": N}`), and a moved Strength always reads "Changed by you (the rules give
  N)". A Chronicle without that store answers 404, and the panel follows the rules and says so.
- It reports what the published guidelines say. It is not a balance check.

## Rulebook Front Page

**Slug:** `rulebook-frontpage`

The rules on one screen: the hero power roll, the five characteristics, the conditions,
and the Lich's Lair, a pop-up book of worked examples. In the How to Play chapter it shows
the Lair alone. Placed on a dashboard or a page of its own it shows the full spread.

- `data/rulebook-frontpage.json` holds the copy (`properties.kind`: `hero`,
  `characteristic`, `conditions` or `worked-scene`). A worked scene's `parts[]` (`slug` and
  `play`, the script's slug) are the chapters in order. `openOn` is the part it opens on,
  the first when absent.
- Condition text comes from `rules-glossary.json` entries whose `properties.category` is
  `condition`.
- Pop-up cards also quote `creatures.json` and `role-templates.json`. Both are optional:
  without them a card shows only what its script says.

## Shared modules

`manifest.json` lists these under `text_renderers`. Chronicle loads them as globals before
the widgets that name them in `needs`. None has a page of its own.

| File | Global | What it does |
|---|---|---|
| `reference-renderer.js` | `DrawSteelRefRenderer` | Turns `{@category term}` into tips and hover cards |
| `monster-engine.js` | `MonsterEngine`, `DrawSteelFormulas`, `MonsterParty` | `DrawSteelFormulas` is the only place published formulas are evaluated. `MonsterParty` reads the campaign's heroes into a party profile; a stat a hero lacks is skipped, never counted as zero |
| `monster-maker.js` | `DrawSteelMonsterMaker`, `DrawSteelDropFx` | Edits a creature on its stat block. No widget names it in `needs`, so nobody is sent it with a page; the stat block fetches it when a Director opens the editor |
| `rulebook-fold-engine.js` | `RulebookFoldEngine` | The fold-open cards, rows and sheets |
| `rulebook-example-player.js` | `RulebookExamplePlayer` | Plays a worked example |

### Reference renderer

1. `new DrawSteelRefRenderer(basePath, campaignId)`, then `.load()`, reads the glossary
   and `ability-keywords.json`.
2. `.renderText(escapedHtml)` replaces the markup. Pass it text already escaped with
   `Chronicle.escapeHtml()`, never raw text.
3. `.scanText(escapedHtml)` also marks bare condition names, the first of each.
4. `.injectStyles()` adds the tip styles once per page.

### Fold engine and example player

Neither knows any rules. The caller builds the page with the data attributes listed at the
top of each file and calls `mount(root, options)`. The pure logic is apart from the page
code, so Node can test it. Glossary text is set with `textContent`, so it stays inert.

Scripts are `data/rulebook-examples.json` entries: `properties.stage` and
`properties.lines[]` (`speaker`, `kind` of `dir`, `pc` or `roll`, `text`, `dice`, `steps`,
`tier`, optional `_effects` that move the Lair's table). `startMalice` and `startStamina`
(`{ heroSlug: percent }`, full when unnamed) set how a Lair part begins. In text,
`**bold**` and `~~dmg~~` are the only markup.

### Pop-up scenes

A script with a valid `properties.scene` plays as a paper pop-up book. One without, or one
`validateScene` cannot draw, falls back to the flat stage. The widget has no code for a
single part: every scene is data over one shared kit.

```json
"scene": {
  "backdrop": "hall",
  "pieces": [
    { "id": "kaelen", "kit": "knight", "x": 150, "y": 150, "card": "kaelen", "label": "Kaelen" },
    { "id": "dice", "kit": "dice", "x": 265, "y": 172, "show": [2, 2], "card": "roll", "label": "The dice" },
    { "id": "flag", "kit": "flag", "x": 384, "y": 190, "show": [4], "text": "7 damage" }
  ],
  "beats": [
    { "line": 0, "cues": [{ "who": "kaelen", "do": "step" }] },
    { "line": 2, "tier": true, "cues": [] }
  ],
  "cards": {
    "kaelen": { "kicker": "HERO", "title": "Kaelen", "stats": [["Might", "+2"]], "from": "frontpage:characteristic-might" },
    "roll": { "kicker": "RULE", "from": "glossary:power-roll", "roll": true, "tiers": "hero-power-roll" }
  }
}
```

- **`backdrop`**: `hall`, `gate`, `mouth` or `throne`.
- **`pieces[]`**:
  - `id` (unique) and `kit`, a name from the player's `KIT`.
  - `x` is the left edge and `y` the hinge line, on a 600 x 250 spread; `y` 0 is the back.
  - Optional `w`, `h`, `face: -1` (faces left), `flip` (mirrors the art) and `text` (a flag's
    words).
  - `show`: `[from]` or `[from, to]` beat indexes, inclusive. Absent means it always stands.
  - `card` and `label` together make the piece a button that opens that card.
- **`beats[]`**:
  - `line` is a script line and never goes back. `tier: true` stamps the roll's tier on this
    beat.
  - `cues` are `{ who, do, hold }`; `do` is a name from the player's `MOTIONS`. A cue lasts
    its beat, and `hold` keeps it for the rest of the part.
  - Without `beats` there is one beat per line.
- **`cards{}`**:
  - `from` is `glossary:`, `creature:`, `role:` or `frontpage:` and a slug, or `tier:` and a
    front-page hero slug for the band the roll landed in.
  - `kicker`, `title`, `role`, `tiers`, `roll`, `stats`, `says` (line indexes quoted) and
    `links` are optional extras.
  - Rules text comes only from the `from` entry, word for word. A number from the script
    marks the card **SAMPLE**.

## Rules for every widget

- **Data route.** Reference data comes only from
  `/campaigns/<id>/systems/drawsteel/data/<file>`; the glossary has its own
  `/campaigns/<id>/systems/drawsteel/rules-glossary`. With no campaign id, do not fetch: say
  what is missing instead.
- **API calls.** Use `Chronicle.apiFetch(url, options)`.
- **Escaping.** Escape all text with `Chronicle.escapeHtml()` before it goes into the page.
  The reference renderer runs after escaping.
- **Motion.** Honour `prefers-reduced-motion`.
- **Loading.** Every script is `on_sight`. List in `needs` each shared script whose global
  the widget uses (`tools/test-widget-loading.mjs`).
