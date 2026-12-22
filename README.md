<h1 align="center">Draw Steel for Chronicle</h1>

<p align="center">
  <b>Draw Steel rules, stat blocks and a rulebook inside your <a href="https://github.com/keyxmakerx/Chronicle">Chronicle</a> campaign.</b><br>
  An independent package for MCDM's Draw Steel RPG.
</p>

![A creature page with its Draw Steel stat block under the title](docs/images/readme/stat-block.webp)

## What it adds

### Stat blocks on creature pages

Creature and NPC pages get a Draw Steel stat block under the title. Characteristics, abilities with their power-roll tiers, and villain actions are all there, and rules terms explain themselves on hover. The director edits it in place: Encounter Value, Stamina and free strike follow the published formulas, and each figure says whether it came from a formula or from you. Start blank or from a creature in the Draw Steel book, generate one that fits your party, or have any AI chat fill it in from a guide the editor copies for you.

An NPC who only needs to fight can instead fight as a monster from the book, this campaign or your Foundry world: the page shows you that stat block, borrowed (players see none until the page has a stat block of its own), and the Chronicle Foundry module gives the NPC's actor the same numbers and abilities. The checks panel tells you whether the stat block is filled in. It does not tell you whether the fight is balanced.

### A rulebook players can read

Chronicle's Rules page opens the package as a handbook you turn the pages of. There is a Player's book and a Director's book, a Players Screen for mid-fight lookups, and chapters on making a hero, tests, combat, negotiation and downtime. Each class, and an audience with a king, opens as a cut-paper pop-up book with a practice scene to play through.

![The Draw Steel handbook open at How to Play](docs/images/readme/rulebook.webp)

### And the rest

- **Bestiary**: your campaign's creatures and the Monsters book's 394 stat blocks in one list. Open a stat block in place, roll its power rolls, and add a book creature to your campaign.
- **Negotiation tracker**: run a negotiation on an NPC page with the published rules for interest, patience, motivations and pitfalls.
- **Hero builder**: players make a hero in Chronicle from the package's ancestries, cultures, careers, classes, kits and complications, with the rules beside each choice.
- **Hero sheet**: abilities worked out for the hero, origins, features and skills. The hero's player changes Stamina, Recoveries, Surges, Victories and their choices on it, and rolls tests from it.
- **Encounter budget**: party Strength, EV spent and the published guidelines, inside Chronicle's encounter builder.
- **DM Screen**: Stamina, Recoveries, the heroic resource and current conditions for each hero, with Malice, hero tokens and the respite.
- **Page types**: Hero, Creature and Item types. With the [Chronicle Sync module](https://github.com/keyxmakerx/Chronicle-Foundry-Module), heroes and creatures sync with Foundry VTT actors.
- **Reference data**: 634 hero abilities, 12 ancestries, 21 kits, 18 careers, 11 classes, 14 Beastheart companions, 53 Summoner minions and champions, 27 cultures, 13 culture aspects, 100 complications, 57 skills, 47 perks, 59 titles, 98 treasures, 16 downtime projects, 228 glossary entries, the negotiation rules, 1,606 creature abilities (1,555 of them from the Monsters book), the Monsters book's 394 stat blocks (named villains left out, see `data/NOTICE.md`) and 35 example creatures written for this package.

## Install

You need a running [Chronicle](https://github.com/keyxmakerx/Chronicle) and an admin account on it.

1. In the admin sidebar, open **Game systems & modules** and press **Add package**. Paste `https://github.com/keyxmakerx/Chronicle-Draw-Steel`, with **Game system** as the type. Chronicle installs the latest release.
2. In your campaign, open **Campaign settings > Game & features** and pick **Draw Steel** in the **Game system** card.

To update, install the newer release from **Game systems & modules**, or turn on automatic updates there. New sheet fields reach campaigns already using Draw Steel the next time Chronicle starts. A field a GM deleted never comes back.

If your campaign syncs with Foundry, update the [Chronicle Sync module](https://github.com/keyxmakerx/Chronicle-Foundry-Module) in every world first: an older module writes this package's skills, languages, perks and purchased traits to Foundry wrongly.

Stat blocks and the negotiation tracker show on pages of the types listed under NPCs on the **Characters** page, and stat blocks on creature pages too. If you arranged a type's page layout yourself, it needs the **Game System Panels** block.

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/keyxmakerx/Chronicle-Draw-Steel/issues).

<details>
<summary><b>Working on the data and widgets</b></summary>

Every file in `data/` is a JSON array of Chronicle **ReferenceItem** objects. Each one has a `slug`, a `name` and a `source` (the exact string `"custom"` for this package's own entries), plus optional `summary`, `description`, `properties` and `tags`. Schemas are in [`docs/DATA-SCHEMA.md`](docs/DATA-SCHEMA.md).

- Rules cross-references in text use `{@category term}`, for example `{@condition frightened}`. Every term needs an entry in `data/rules-glossary.json`.
- Creature numbers come from `DrawSteelFormulas` in `widgets/monster-engine.js`, the only place the published formulas are evaluated.
- After editing `data/*.json`, run `node tools/build-render-fields.mjs` to regenerate the display fields and the manifest's categories.
- Widgets are ES5 (`var`, no arrow functions), register with `Chronicle.register()`, escape with `Chronicle.escapeHtml()` and inject their own `<style>`.
- `book/` is the Rulebook, in the YAML format from Chronicle's `docs/system-rulebook-book.md`.

```bash
node --test tools/test-*.mjs
```

[`docs/WIDGET-GUIDE.md`](docs/WIDGET-GUIDE.md) covers each widget, [`docs/monster-builder.md`](docs/monster-builder.md) the stat block editor, [`docs/CHARACTER-SHEET-DESIGN.md`](docs/CHARACTER-SHEET-DESIGN.md) the hero sheet and [`docs/FOUNDRY-SYNC-MAP.md`](docs/FOUNDRY-SYNC-MAP.md) which Foundry value each field holds.

Releases come from **Actions > Release > Run workflow** with a version such as `4.0.0`. The Git tag is the version. Chronicle installs the source zip of the newest release that is not a prerelease, and `.gitattributes` keeps `tools/` and `.github/` out of it.

</details>

## License

This package carries **two** licensing positions, because it contains two kinds of
material. See [LICENSE](LICENSE) for the full statement and
[data/NOTICE.md](data/NOTICE.md) for the file-by-file attribution.

**The Draw Steel rules text in `data/`** — glossary, skills, ancestries, kits,
careers, classes, cultures, complications, abilities, ability keywords, the ancestry point-buy, the monster-making and
encounter-building formulas, the animal traits, and the negotiation rules — is reproduced under MCDM's
**DRAW STEEL Creator License**. It is *not* Creative Commons material: MCDM has not
released Draw Steel under any CC licence, and there is no Draw Steel SRD.

> Chronicle Draw Steel is an independent product published under the DRAW STEEL
> Creator License and is not affiliated with MCDM Productions, LLC.
> **DRAW STEEL © 2026 MCDM Productions, LLC.**

No MCDM trademarks, logos, art, or setting material are reproduced here — only rules
text and its mechanical numbers. MCDM endorsement is not implied. This package cannot
sublicense that text; anyone redistributing it relies on the same Creator License and
must carry the same attribution.

**This package's own work** — `widgets/*.js`, `tools/*.mjs`, `docs/*`, `manifest.json`,
and the data entries flagged `"source": "custom"` (including the 35 example creatures in
`creatures.json`) — is licensed **CC-BY-4.0**, © the Chronicle Draw Steel contributors.

The maintainer has read the Creator License and confirmed that it allows this
package to copy Draw Steel rules text with the notice above. What it says, and the one
point not separately confirmed, are in the closing section of [LICENSE](LICENSE).

<sub>Screenshots are from a demo campaign running Chronicle with this package.</sub>
