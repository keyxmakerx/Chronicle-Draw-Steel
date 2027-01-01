/**
 * Draw Steel Monster Engine — pure encounter math for the monster builder.
 *
 * Every number comes from the published formulas in data/monster-building.json
 * and data/encounter-building.json, evaluated by DrawSteelFormulas below, or
 * from the organization templates (data/organization-templates.json). No Draw
 * Steel math is invented here. The rules are in docs/monster-builder.md.
 *
 * Loading: in the browser this attaches the `MonsterEngine` global, served via
 * the manifest `text_renderers` section which loads BEFORE widget scripts (the
 * same seam DrawSteelRefRenderer uses). In Node it exports the same object so the
 * math is unit-tested off-DOM (tools/test-*.mjs, `node --test`).
 */
var MonsterEngine = (function () {
  'use strict';

  // Resolves DrawSteelFormulas, the module holding the PUBLISHED Draw Steel
  // math (the DrawSteelFormulas SECTION at the foot of this file). In the
  // browser it is the global that section defines; under `node --test` it is
  // read from this file's exports. Resolved on each call, because the section
  // runs after this one.
  function formulas() {
    if (typeof DrawSteelFormulas !== 'undefined' && DrawSteelFormulas) return DrawSteelFormulas;
    if (typeof require === 'function') {
      try { return module.exports && module.exports.Formulas ? module.exports.Formulas : null; } catch (e) { return null; }
    }
    return null;
  }

  // heroesPerCreature parses an org template's `hero_ratio`, written
  // "creatures:heroes" (minion "8:1" = 8 creatures per 1 hero; solo "1:6" = 1
  // creature per 6 heroes), into the number of heroes ONE creature of that org
  // is worth. Returns null for a malformed ratio.
  function heroesPerCreature(ratio) {
    if (typeof ratio !== 'string') return null;
    var parts = ratio.split(':');
    if (parts.length !== 2) return null;
    var creatures = parseFloat(parts[0]);
    var heroes = parseFloat(parts[1]);
    if (!isFinite(creatures) || !isFinite(heroes) || creatures <= 0) return null;
    return heroes / creatures;
  }

  // Not part of the budget path — encounterBudget uses the published
  // encounter-strength formula instead. Kept because it documents the shipped
  // org templates' internal consistency: for every org tier,
  // `ev_multiplier / heroesPerCreature` equals the Platoon multiplier of 4
  // (Platoon is the 1:1 "standard" org)
  // except the Minion, an intentional outlier. Takes the MEDIAN of that ratio
  // across all orgs so the Minion cannot skew it.
  function standardEvPerHeroLevel(orgTemplates) {
    var ratios = [];
    var list = orgTemplates || [];
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var hpc = heroesPerCreature(o && o.hero_ratio);
      if (hpc === null || hpc <= 0) continue;
      var mult = Number(o.ev_multiplier);
      if (!isFinite(mult)) continue;
      ratios.push(mult / hpc);
    }
    if (!ratios.length) return null;
    ratios.sort(function (a, b) { return a - b; });
    var mid = Math.floor(ratios.length / 2);
    return ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
  }

  // The party's PUBLISHED encounter strength: the sum over heroes of
  // 4 + (2 x hero level) (data/encounter-building.json, "encounter-strength").
  // Also the floor of the published standard difficulty band, whose ceiling is
  // one more hero's worth of strength — encounterBands() returns the whole
  // ladder. `orgTemplates` is accepted for call-site compatibility and no
  // longer read — the published formula depends only on the party.
  function encounterBudget(partySize, partyLevel, orgTemplates) {   // eslint-disable-line no-unused-vars
    var F = formulas();
    if (!F) return 0;
    var es = F.partyEncounterStrength(partySize, partyLevel);
    return es.value === null ? 0 : es.value;
  }

  // encounterBands returns the published difficulty ladder for a party, so the
  // UI can name what a given spend actually is (trivial/easy/standard/hard/
  // extreme) instead of asserting that some number is "balanced". Returns null
  // when the party cannot be read.
  function encounterBands(partySize, partyLevel) {
    var F = formulas();
    if (!F) return null;
    var party = F.partyEncounterStrength(partySize, partyLevel);
    var perHero = F.heroEncounterStrength(partyLevel);
    if (party.value === null || perHero.value === null) return null;
    var bands = F.budgetBands(party.value, perHero.value);
    return bands.value === null ? null : { partyEs: party.value, perHeroEs: perHero.value, bands: bands.value };
  }

  // A single creature's PUBLISHED encounter value:
  //   ((2 x level) + 4) x organization modifier, rounded up.
  // Returns 0 — "cannot be priced" — for an organization the published rules
  // do not define, which is how Swarm (original to this package) drops out of
  // the automatic picks rather than being quietly costed with invented math.
  function creatureEV(level, org) {
    var F = formulas();
    if (!F) return 0;
    var ev = F.encounterValue(level, org);
    return ev.value === null ? 0 : ev.value;
  }

  // Reads the data-driven villain-action requirement for an org template
  // (leaders/solos = 3, all others = 0).
  function villainActionCount(org) {
    if (!org || typeof org.villain_action_count !== 'number') return 0;
    return org.villain_action_count;
  }

  // evMeter summarizes one creature's spend against the party's encounter
  // strength for the live "spent X / budget Y" meter. `copies` is arithmetic —
  // how many of this creature spend that strength (>= 1) — and is NOT a balance
  // verdict: the published spending limits (creatures per hero, the
  // six-stat-block cap, minions in fours, star-of-the-show) are not checked
  // here. widgets/encounter-budget.js checks them for a whole encounter.
  function evMeter(creatureEv, budget) {
    var ev = Number(creatureEv);
    var b = Number(budget);
    var safeEv = (isFinite(ev) && ev > 0) ? ev : 0;
    var safeB = (isFinite(b) && b > 0) ? b : 0;
    if (!safeEv || !safeB) {
      return { spent: safeEv, budget: safeB, copies: 1, ratio: 0 };
    }
    return { spent: safeEv, budget: safeB, copies: Math.max(1, Math.round(safeB / safeEv)), ratio: safeEv / safeB };
  }

  // difficultyPhrase says which published band a spend lands in, so the
  // reason never calls an easy fight standard; the band is measured, not assumed.
  function difficultyPhrase(spent, partySize, level) {
    var F = formulas(), eb = encounterBands(partySize, level);
    var d = (F && eb) ? F.difficultyOf(spent, eb.partyEs, eb.perHeroEs) : null;
    if (!d || d.value === null) return 'a spend whose published difficulty band could not be worked out.';
    return (d.value === 'easy' || d.value === 'extreme' ? 'an ' : 'a ') + d.value + '-difficulty encounter.';
  }

  // ── The suggestion engine ─────────────────────────────────────────────────
  //
  // suggest(partyProfile, intent, data) turns the derived PartyProfile into a
  // fully pre-filled, fully-overridable monster suggestion. Every filled field
  // carries a mandatory `rationale` string. Potency and intent-scaling are out
  // of scope — no invented Draw Steel math.

  // Upper-cases the first letter of a stat/name for chip display.
  function titleCase(s) {
    if (!s || typeof s !== 'string') return '';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // roundTo rounds to `dp` decimal places (for readable averages in chips).
  function roundTo(n, dp) {
    var f = Math.pow(10, dp || 0);
    return Math.round(Number(n) * f) / f;
  }

  // Coerces the intent selector value to one of the four known difficulties,
  // defaulting to 'standard'. Intent is recorded only — it never scales any number.
  function normalizeIntent(intent) {
    var allowed = { trivial: 1, standard: 1, hard: 1, boss: 1 };
    var v = (typeof intent === 'string') ? intent.toLowerCase() : '';
    return allowed[v] ? v : 'standard';
  }

  // findRoleByStat returns the first role whose primary_stat equals `stat`
  // (data order breaks ties among roles that share a primary_stat), or null.
  function findRoleByStat(roleTemplates, stat) {
    var list = roleTemplates || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].primary_stat === stat) return list[i];
    }
    return null;
  }

  // orderedDefenses returns the party's present defenses as [{stat,value}]
  // sorted weakest-first (null defenses — a stat no hero carries — are skipped).
  function orderedDefenses(defenses) {
    var out = [];
    if (defenses) {
      for (var k in defenses) {
        if (defenses.hasOwnProperty(k) && defenses[k] !== null && isFinite(defenses[k])) {
          out.push({ stat: k, value: defenses[k] });
        }
      }
    }
    out.sort(function (a, b) { return a.value - b.value; });
    return out;
  }

  // Role fallback chain:
  //   1. the role whose primary_stat === the party's weakest defense;
  //   2. else walk to the next-weakest defense that HAS a matching role
  //      (substituted = true), naming the substitution;
  //   3. else null (degrade to budget/org-only).
  // The power-roll TARGET is decided separately (always the true weakest).
  function pickRole(partyProfile, roleTemplates) {
    var weakest = partyProfile.weakestDefense;
    if (weakest) {
      var direct = findRoleByStat(roleTemplates, weakest);
      if (direct) return { role: direct, targetedDefense: weakest, substituted: false };
    }
    var ordered = orderedDefenses(partyProfile.defenses);
    for (var i = 0; i < ordered.length; i++) {
      var stat = ordered[i].stat;
      if (stat === weakest) continue; // weakest already tried above
      var r = findRoleByStat(roleTemplates, stat);
      if (r) return { role: r, targetedDefense: stat, substituted: true };
    }
    return { role: null, targetedDefense: null, substituted: false };
  }

  // Chooses the single creature that best challenges the party: the org with
  // the largest creature-EV that still fits the total budget. Ties break
  // toward more villain actions, then data order. If nothing fits (a
  // tiny/low party), the lightest org is used instead.
  function pickOrganization(budget, level, orgTemplates) {
    var list = orgTemplates || [];
    var best = null, bestEV = -1, bestVA = -1;
    var smallest = null, smallestEV = Infinity;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var ev = creatureEV(level, o);
      if (!isFinite(ev) || ev <= 0) continue;
      if (ev < smallestEV) { smallestEV = ev; smallest = o; }
      if (ev <= budget) {
        var va = villainActionCount(o);
        if (ev > bestEV || (ev === bestEV && va > bestVA)) {
          best = o; bestEV = ev; bestVA = va;
        }
      }
    }
    if (best) return { org: best, ev: bestEV, copies: evMeter(bestEV, budget).copies };
    if (smallest) return { org: smallest, ev: smallestEV, copies: 1, overBudget: true };
    return null;
  }

  // Prefers the party's shared weaknesses and never returns a type in the
  // party's immunity union. Empty when there is no exploitable weakness — the
  // engine leaves damage untyped rather than invent one.
  function pickDamageTypes(partyProfile) {
    var weaknesses = partyProfile.weaknesses || [];
    var immunities = partyProfile.immunities || [];
    var immuneSet = {};
    for (var i = 0; i < immunities.length; i++) {
      immuneSet[String(immunities[i]).toLowerCase()] = 1;
    }
    var types = [];
    for (var j = 0; j < weaknesses.length; j++) {
      if (!immuneSet[String(weaknesses[j]).toLowerCase()]) types.push(weaknesses[j]);
    }
    var rationale;
    if (types.length) {
      rationale = 'Damage: ' + types.join(', ') + ' — the party is weak to ' +
        (types.length > 1 ? 'these' : 'this') + '; never a type they resist.';
    } else if (weaknesses.length) {
      rationale = 'Damage left untyped — the party’s only weaknesses are also immunities; no safe weakness to lean on.';
    } else {
      rationale = 'Damage left untyped — the party shares no damage weakness to exploit.';
    }
    return { types: types, rationale: rationale };
  }

  // addFlat returns a copy of a tier triple with `n` added to every tier — the
  // published "if the ability is a strike, add the monster's highest
  // characteristic" adjustment, kept separate from the baseline so a caller can
  // show both and say which is which.
  function addFlat(tiers, n) {
    if (!tiers) return null;
    return { tier1: tiers.tier1 + n, tier2: tiers.tier2 + n, tier3: tiers.tier3 + n };
  }

  // suggest is the pure entry point. `data` carries { orgTemplates, roleTemplates }.
  // Returns a MonsterSuggestion; degrades (never guesses) when the party's
  // defenses or levels can't be read.
  function suggest(partyProfile, intent, data) {
    var d = data || {};
    var orgTemplates = d.orgTemplates || [];
    var roleTemplates = d.roleTemplates || [];
    var chosenIntent = normalizeIntent(intent);
    var notes = [];

    if (!partyProfile) {
      return {
        level: null, organization: null, copies: 1, budget: 0, role: null,
        powerRollAttack: null, powerRollTarget: null, damageTypes: [], tiers: null,
        strikeTiers: null, tiersSourced: false, tierNotes: [],
        intent: chosenIntent, immunities: [], rationale: {},
        notes: ['No party profile — nothing to complement (manual build).']
      };
    }

    // Level band ← round(levelAvg); intent does NOT scale it.
    var level, levelRationale;
    if (partyProfile.levelAvg !== null && partyProfile.levelAvg !== undefined && isFinite(partyProfile.levelAvg)) {
      level = Math.round(partyProfile.levelAvg);
      if (level < 1) level = 1;
      levelRationale = 'Level ' + level + ' — the party’s mean level (' + roundTo(partyProfile.levelAvg, 1) + ').';
    } else {
      level = 1;
      levelRationale = 'Level 1 — no hero levels found in the party; defaulted.';
      notes.push('No hero levels available; level defaulted to 1.');
    }

    // Budget = the party's PUBLISHED encounter strength, which is also the floor
    // of the published standard difficulty band. Then organization: the biggest
    // single creature that fits. NOTE the honest limit of that second step —
    // "biggest single creature that fits" is the widget's own heuristic, not a
    // published selection rule, so the rationale describes what it did and does
    // not call the result balanced.
    var budget = encounterBudget(partyProfile.size, level, orgTemplates);
    var orgPick = pickOrganization(budget, level, orgTemplates);
    var organization = null, orgRationale = '', copies = 1, orgObj = null;
    if (orgPick && orgPick.org) {
      orgObj = orgPick.org;
      organization = orgPick.org.slug;
      copies = orgPick.copies;
      var va = villainActionCount(orgPick.org);
      if (orgPick.overBudget) {
        orgRationale = titleCase(orgPick.org.name) + ' — the lightest organization; the party’s encounter strength is below even one creature of this level.';
        notes.push('Encounter strength ' + budget + ' is below the lightest creature’s EV; suggested the lightest org.');
      } else {
        orgRationale = titleCase(orgPick.org.name) + ' — the largest single creature that fits the party’s published encounter strength of ' + budget +
          ' (hero ratio ' + (orgPick.org.hero_ratio || '?') + (va > 0 ? ', ' + va + ' villain actions' : '') + '); ' + copies +
          ' of them spend ' + (orgPick.ev * copies) + ', which is ' + difficultyPhrase(orgPick.ev * copies, partyProfile.size, level) +
          ' Creature-count and star-of-the-show limits are not checked here.';
      }
    } else {
      orgRationale = 'No organization could be fit to the party’s encounter strength — choose one manually.';
      notes.push('Could not fit an organization to the party’s encounter strength.');
    }

    // Role ← primary_stat === weakest defense, with the fallback chain above.
    var roleResult = pickRole(partyProfile, roleTemplates);
    var role = roleResult.role ? roleResult.role.slug : null;
    var roleRationale;
    if (roleResult.role) {
      if (roleResult.substituted) {
        roleRationale = titleCase(roleResult.role.name) + ' — the party’s weakest defense (' + titleCase(partyProfile.weakestDefense) +
          ') has no matching monster role; substituting ' + titleCase(roleResult.targetedDefense) + ', the next-weakest defense a role can target.';
        notes.push('Role substitution: no role targets ' + titleCase(partyProfile.weakestDefense) + '; used ' + titleCase(roleResult.targetedDefense) + '.');
      } else {
        roleRationale = titleCase(roleResult.role.name) + ' — its primary characteristic (' + titleCase(roleResult.targetedDefense) + ') matches the party’s weakest defense.';
      }
    } else {
      roleRationale = 'No role could be matched — choose one manually.';
      if (partyProfile.weakestDefense === null) {
        notes.push('Party defenses unknown (no hero characteristics) — budget/organization/tiers only; pick a role and target manually.');
      } else {
        notes.push('No role matches the party’s defenses; role left for manual choice.');
      }
    }

    // Power-roll TARGET ← always the party's true weakest defense (independent
    // of the role substitution). ATTACK ← the chosen role's primary_stat.
    var powerRollTarget = partyProfile.weakestDefense;
    var powerRollAttack = roleResult.role ? roleResult.role.primary_stat : null;
    var targetRationale;
    if (powerRollTarget) {
      targetRationale = 'Power-roll target: ' + titleCase(powerRollTarget) + ' — the party’s true weakest defense' +
        (isFinite(partyProfile.weakestDefenseValue) ? ' (avg ' + roundTo(partyProfile.weakestDefenseValue, 1) + ')' : '') + '.';
    } else {
      targetRationale = 'Power-roll target unknown — the party’s defenses could not be read.';
    }

    // Damage types ← party weaknesses, never an immunity.
    var dmg = pickDamageTypes(partyProfile);

    // Ability tiers ← the PUBLISHED damage formula (4 + level + damage modifier)
    // x tier modifier, halved for horde/minion. The suggested ability is
    // authored as a melee strike, so the published "add the highest
    // characteristic" adjustment applies; it is returned as `strikeTiers`
    // ALONGSIDE the baseline rather than folded in, so the UI can show which
    // number is the formula and which is the formula plus an adjustment.
    var F = formulas();
    var tiers = null, strikeTiers = null, tiersSourced = false, tierNotes = [], tiersRationale;
    var published = (F && organization) ? F.damageTiers(level, orgObj, roleResult.role) : null;
    if (published && published.value) {
      tiers = published.value;
      tiersSourced = true;
      tierNotes = published.notes;
      var hc = F.highestCharacteristic(level, orgObj);
      strikeTiers = (hc.value === null) ? null : addFlat(tiers, hc.value);
      tiersRationale = 'Ability damage tiers ' + tiers.tier1 + ' / ' + tiers.tier2 + ' / ' + tiers.tier3 +
        ' — the published formula (4 + level + damage modifier) × tier modifier at level ' + level +
        (strikeTiers ? ('; as a strike, add the highest characteristic (+' + hc.value + ') for ' +
          strikeTiers.tier1 + ' / ' + strikeTiers.tier2 + ' / ' + strikeTiers.tier3) : '') + '.';
    } else {
      tiersRationale = 'No damage tiers could be computed for the chosen organization — left blank.';
      if (organization) notes.push('No damage tiers could be computed for organization ' + organization + '.');
    }

    // Intent ← recorded only; it changes nothing here.
    var intentRationale = 'Intent recorded: ' + titleCase(chosenIntent) +
      '. Difficulty scaling is pending sourced rules — it does not change these numbers yet.';

    return {
      level: level,
      organization: organization,
      copies: copies,
      budget: budget,
      role: role,
      powerRollAttack: powerRollAttack,
      powerRollTarget: powerRollTarget,
      damageTypes: dmg.types,
      tiers: tiers,
      strikeTiers: strikeTiers,
      tiersSourced: tiersSourced,
      tierNotes: tierNotes,
      intent: chosenIntent,
      immunities: partyProfile.immunities || [],
      rationale: {
        level: levelRationale,
        organization: orgRationale,
        role: roleRationale,
        target: targetRationale,
        damage: dmg.rationale,
        tiers: tiersRationale,
        intent: intentRationale
      },
      notes: notes
    };
  }

  return {
    heroesPerCreature: heroesPerCreature,
    standardEvPerHeroLevel: standardEvPerHeroLevel,
    encounterBudget: encounterBudget,
    encounterBands: encounterBands,
    creatureEV: creatureEV,
    villainActionCount: villainActionCount,
    evMeter: evMeter,
    suggest: suggest
  };
})();



/* ===========================================================================
 * SECTION: DrawSteelFormulas — the PUBLISHED math
 * ---------------------------------------------------------------------------
 * THIS SECTION IS NOT PART OF THE ENGINE AND MUST SURVIVE ITS REWRITE.
 *
 * Lives here (not its own file) because Chronicle's manifest validator caps
 * text_renderers at 5. `DrawSteelFormulas` is its own global with its own
 * API and tests — the honest-math layer the builder/engine are measured
 * against. Lift it out whole when the builder/engine rewrite lands; it is
 * deliberately free of engine state.
 * =========================================================================== */
/**
 * Draw Steel published monster/encounter formulas — the SOURCED math.
 *
 * The single place the published formulas (data/monster-building.json /
 * data/encounter-building.json) are evaluated, deliberately separate from
 * the monster engine, which must not invent numbers.
 *
 * Every return carries its own provenance: { value, sourced, source, notes }.
 * `sourced === false` means the published data does not cover this input
 * (e.g. Swarm, an organization original to this package). A caller rendering
 * such a value MUST say so in the UI — nothing here guesses; an uncovered
 * input returns a null value.
 *
 * Loading: attaches the `DrawSteelFormulas` global via the manifest
 * `text_renderers` section (same seam as MonsterEngine); in Node it exports
 * the same object for `node --test`.
 */
var DrawSteelFormulas = (function () {
  'use strict';

  // The one citation every sourced result carries. It names the published
  // chapter these formulas are transcribed from, so a director can check them.
  var SOURCE = 'Draw Steel Monsters Book, ch. 1 (Monster Basics), via Steel Compendium';
  var ENCOUNTER_SOURCE = 'Draw Steel Monsters Book, ch. 8 (Building Encounters), via Steel Compendium';

  // ORG_ROLE_ROW encodes the three organizations that appear in the published
  // Role and Damage Modifier table. Leader and solo "have no additional role, so
  // they appear in this table in place of one" — their row REPLACES the role's.
  // Elite is an organization rather than a role and its +1 damage modifier
  // STACKS with a role that also has +1, for a total of +2.
  var ORG_ROLE_ROW = {
    leader: { role_modifier: 30, damage_modifier: 1, replaces_role: true },
    solo: { role_modifier: 30, damage_modifier: 2, replaces_role: true },
    elite: { role_modifier: 0, damage_modifier: 1, replaces_role: false }
  };

  // Published tier multipliers for the damage formula.
  var TIER_MODIFIER = { tier1: 0.6, tier2: 1.1, tier3: 1.4 };

  // Organizations whose ability damage is halved (published adjustment).
  var HALF_DAMAGE_ORGS = { horde: 1, minion: 1 };

  function slugOf(x) {
    if (!x) return null;
    return (typeof x === 'object') ? (x.slug || null) : String(x);
  }

  function finiteNum(v) {
    var n = Number(v);
    return (v === null || v === undefined || v === '' || !isFinite(n)) ? null : n;
  }

  function result(value, sourced, source, notes) {
    return { value: value, sourced: !!sourced, source: sourced ? source : null, notes: notes || [] };
  }

  // ── Role and damage modifiers ─────────────────────────────────────────────

  // roleModifier resolves the published role modifier that feeds the Stamina
  // formula. Leader/solo supply their own in place of a role's; every other
  // organization takes the chosen role's. With no role chosen and no replacing
  // organization the answer is genuinely unknown (published roles span 10-30),
  // so it is null — NOT a midpoint.
  function roleModifier(org, role) {
    var oslug = slugOf(org);
    var row = ORG_ROLE_ROW[oslug];
    if (row && row.replaces_role) {
      return result(row.role_modifier, true, SOURCE,
        [oslug + ' creatures have no additional role; the published table supplies their role modifier of ' + row.role_modifier + '.']);
    }
    var rm = role && typeof role === 'object' ? finiteNum(role.role_modifier) : null;
    if (rm === null) {
      return result(null, false, null, ['No role chosen, so the published role modifier is unknown (published roles range from 10 to 30).']);
    }
    return result(rm, true, SOURCE, []);
  }

  // damageModifier resolves the published damage modifier that feeds the damage
  // formula, including the elite stack.
  function damageModifier(org, role) {
    var oslug = slugOf(org);
    var row = ORG_ROLE_ROW[oslug];
    if (row && row.replaces_role) {
      return result(row.damage_modifier, true, SOURCE,
        [oslug + ' supplies its own damage modifier of +' + row.damage_modifier + ' in place of a role.']);
    }
    var dm = role && typeof role === 'object' ? finiteNum(role.damage_modifier) : null;
    if (dm === null) {
      return result(null, false, null, ['No role chosen, so the published damage modifier is unknown (published roles are +0 or +1).']);
    }
    if (row) {
      return result(dm + row.damage_modifier, true, SOURCE,
        ['Elite adds +' + row.damage_modifier + ' on top of the role’s +' + dm + '.']);
    }
    return result(dm, true, SOURCE, []);
  }

  // ── Encounter value ───────────────────────────────────────────────────────

  // encounterValue evaluates the published formula
  //   EV = ((2 x level) + 4) x organization modifier, rounded up.
  // The organization modifier is read from the org template's
  // `organization_modifier`; an organization the published rules do not define
  // (Swarm, original to this package) carries null there and is NOT sourced.
  function encounterValue(level, org) {
    var lvl = finiteNum(level);
    var mod = (org && typeof org === 'object') ? finiteNum(org.organization_modifier) : finiteNum(org);
    if (lvl === null || lvl <= 0) {
      return result(null, false, null, ['A level is required to compute encounter value.']);
    }
    if (mod === null) {
      return result(null, false, null,
        ['“' + (slugOf(org) || 'this organization') + '” has no published organization modifier, so its encounter value cannot be computed from the published formula.']);
    }
    var notes = [];
    if (slugOf(org) === 'minion') {
      notes.push('The published EV for minions represents four minions together, not one.');
    }
    return result(Math.ceil(((2 * lvl) + 4) * mod), true, SOURCE, notes);
  }

  // ── Stamina ───────────────────────────────────────────────────────────────

  // stamina evaluates the published formula
  //   Stamina = ((10 x level) + role modifier) x Stamina organization modifier,
  // rounded up. The Stamina-only organization modifier (minion 0.125, solo 5)
  // differs from the EV one, so it is read from `stamina_organization_modifier`.
  function stamina(level, org, role) {
    var lvl = finiteNum(level);
    var som = (org && typeof org === 'object') ? finiteNum(org.stamina_organization_modifier) : null;
    if (lvl === null || lvl <= 0) {
      return result(null, false, null, ['A level is required to compute Stamina.']);
    }
    if (som === null) {
      return result(null, false, null,
        ['“' + (slugOf(org) || 'this organization') + '” has no published Stamina organization modifier, so its Stamina cannot be computed from the published formula.']);
    }
    var rm = roleModifier(org, role);
    if (rm.value === null) {
      return result(null, false, null, rm.notes);
    }
    return result(Math.ceil(((10 * lvl) + rm.value) * som), true, SOURCE, rm.notes.slice());
  }

  // Published "if you want more Stamina" top-up: (3 x level) + 3, for any
  // non-minion monster. Returned separately so the baseline is never silently
  // inflated by it.
  function staminaOptionalBonus(level, org) {
    var lvl = finiteNum(level);
    if (lvl === null || lvl <= 0) return result(null, false, null, []);
    if (slugOf(org) === 'minion') {
      return result(null, false, null, ['The optional Stamina bonus does not apply to minions.']);
    }
    return result((3 * lvl) + 3, true, SOURCE, []);
  }

  // ── Damage tiers ──────────────────────────────────────────────────────────

  // Published baseline: (4 + level + damage modifier) x tier modifier, rounded
  // up, then halved for horde/minion. The strike bonus (add highest
  // characteristic) and target-count adjustment (x0.8/0.5/1.2) depend on facts
  // this function isn't given, so they are returned as notes instead of applied.
  function damageTiers(level, org, role) {
    var lvl = finiteNum(level);
    if (lvl === null || lvl <= 0) {
      return { value: null, sourced: false, source: null, notes: ['A level is required to compute damage tiers.'] };
    }
    var dm = damageModifier(org, role);
    if (dm.value === null) {
      return { value: null, sourced: false, source: null, notes: dm.notes };
    }
    // An organization the published rules never defined (swarm) has no way to
    // know whether horde and minion halving applies, so no damage is sourced.
    if (org && typeof org === 'object' && org.organization_modifier === null) {
      return { value: null, sourced: false, source: null, notes: dm.notes.concat(['“' + (org.name || slugOf(org)) + '” is not a published Draw Steel organization, so no published damage covers it. Set the damage yourself.']) };
    }
    var base = 4 + lvl + dm.value;
    var oslug = slugOf(org);
    var halve = !!HALF_DAMAGE_ORGS[oslug];
    var tiers = {};
    var keys = ['tier1', 'tier2', 'tier3'];
    for (var i = 0; i < keys.length; i++) {
      var raw = Math.ceil(base * TIER_MODIFIER[keys[i]]);
      // The published text rounds the formula up and THEN says horde and minion
      // monsters "divide the result by 2" — so the halving applies to the
      // rounded baseline, and the halved figure is rounded up in turn to stay a
      // whole number of damage.
      tiers[keys[i]] = halve ? Math.ceil(raw / 2) : raw;
    }
    var notes = dm.notes.slice();
    if (halve) notes.push('Halved: the published rules divide horde and minion ability damage by 2.');
    notes.push('If this ability is a strike, add the creature’s highest characteristic to every tier.');
    notes.push('Adjust for target count if the ability does not hit the expected number of targets (x0.8 for one more, x0.5 for two or more, x1.2 for one fewer).');
    return { value: tiers, sourced: true, source: SOURCE, notes: notes };
  }

  // freeStrike is the published "a monster's free strike damage equals the
  // damage calculated for a tier 1 outcome": the tier 1 baseline, carrying the
  // same provenance as damageTiers.
  function freeStrike(level, org, role) {
    var d = damageTiers(level, org, role);
    if (!d.value) return result(null, false, null, d.notes);
    return result(d.value.tier1, d.sourced, d.source, ['Free strike damage is the tier 1 result of the damage formula.']);
  }

  // echelon is 1 for levels 1-3, 2 for 4-6, 3 for 7-9 and 4 for 10+, as
  // published; a level below 1 has none.
  function echelon(level) {
    var lvl = finiteNum(level);
    if (lvl === null || lvl < 1) return null;
    if (lvl <= 3) return 1;
    if (lvl <= 6) return 2;
    if (lvl <= 9) return 3;
    return 4;
  }

  // highestCharacteristic is the published "1 + echelon", with +1 for a leader
  // or solo, capped at +5.
  function highestCharacteristic(level, org) {
    var e = echelon(level);
    if (e === null) return result(null, false, null, ['A level of 1 or more is required.']);
    var oslug = slugOf(org);
    var bonus = (oslug === 'leader' || oslug === 'solo') ? 1 : 0;
    return result(Math.min(5, 1 + e + bonus), true, SOURCE, []);
  }

  // ── Encounter strength and budget ─────────────────────────────────────────

  // Published per-hero encounter strength: 4 + (2 x hero level). Retainers
  // count as heroes.
  function heroEncounterStrength(level) {
    var lvl = finiteNum(level);
    if (lvl === null || lvl < 1) return result(null, false, null, ['A hero level of 1 or more is required.']);
    return result(4 + (2 * lvl), true, ENCOUNTER_SOURCE, []);
  }

  // partyEncounterStrength sums every hero's encounter strength. Pass either an
  // array of hero levels (exact) or a (size, level) pair for a uniform party.
  function partyEncounterStrength(levelsOrSize, uniformLevel) {
    if (Object.prototype.toString.call(levelsOrSize) === '[object Array]') {
      var total = 0;
      for (var i = 0; i < levelsOrSize.length; i++) {
        var one = heroEncounterStrength(levelsOrSize[i]);
        if (one.value === null) return result(null, false, null, ['A hero level could not be read.']);
        total += one.value;
      }
      if (!levelsOrSize.length) return result(null, false, null, ['An empty party has no encounter strength.']);
      return result(total, true, ENCOUNTER_SOURCE, []);
    }
    var size = finiteNum(levelsOrSize);
    var per = heroEncounterStrength(uniformLevel);
    if (size === null || size < 1 || per.value === null) {
      return result(null, false, null, ['A party size and hero level of 1 or more are required.']);
    }
    return result(size * per.value, true, ENCOUNTER_SOURCE, []);
  }

  // Published Victories adjustment: every 2 Victories the heroes have on
  // average count as one more hero of the party's level. A part-way average
  // adds nothing ("2 or 3 Victories each" is one hero, "6" is three).
  var VICTORIES_PER_EXTRA_HERO = 2;
  function victoriesExtraHeroes(averageVictories) {
    var v = finiteNum(averageVictories);
    if (v === null || v < 0) return result(null, false, null, ['An average of 0 or more Victories is required.']);
    return result(Math.floor(v / VICTORIES_PER_EXTRA_HERO), true, ENCOUNTER_SOURCE, []);
  }

  // Published difficulty bands expressed in EV, given a party's encounter
  // strength and one hero's. `upper: null` means unbounded. Mirrors
  // data/encounter-building.json's difficulty entries; pinned by
  // tools/test-monster-formulas.mjs.
  function budgetBands(partyEs, oneHeroEs) {
    var p = finiteNum(partyEs);
    var h = finiteNum(oneHeroEs);
    if (p === null || h === null) return result(null, false, null, ['Party and per-hero encounter strength are required.']);
    return result({
      trivial: { lower: null, upper: p - h, upper_inclusive: false },
      easy: { lower: p - h, upper: p, upper_inclusive: false },
      standard: { lower: p, upper: p + h, upper_inclusive: true },
      hard: { lower: p + h, upper: p + (3 * h), upper_inclusive: true },
      extreme: { lower: p + (3 * h), upper: null, upper_inclusive: false }
    }, true, ENCOUNTER_SOURCE, []);
  }

  // Names the published band a given spend falls into, so the UI can report
  // what was actually built instead of asserting some number is "balanced".
  function difficultyOf(spent, partyEs, oneHeroEs) {
    var bands = budgetBands(partyEs, oneHeroEs);
    var s = finiteNum(spent);
    if (bands.value === null || s === null) return result(null, false, null, bands.notes);
    var b = bands.value;
    var name;
    if (s < b.easy.lower) name = 'trivial';
    else if (s < b.standard.lower) name = 'easy';
    else if (s <= b.standard.upper) name = 'standard';
    else if (s <= b.hard.upper) name = 'hard';
    else name = 'extreme';
    return result(name, true, ENCOUNTER_SOURCE, []);
  }

  return {
    SOURCE: SOURCE,
    ENCOUNTER_SOURCE: ENCOUNTER_SOURCE,
    TIER_MODIFIER: TIER_MODIFIER,
    roleModifier: roleModifier,
    damageModifier: damageModifier,
    encounterValue: encounterValue,
    stamina: stamina,
    staminaOptionalBonus: staminaOptionalBonus,
    damageTiers: damageTiers,
    freeStrike: freeStrike,
    echelon: echelon,
    highestCharacteristic: highestCharacteristic,
    heroEncounterStrength: heroEncounterStrength,
    partyEncounterStrength: partyEncounterStrength,
    VICTORIES_PER_EXTRA_HERO: VICTORIES_PER_EXTRA_HERO,
    victoriesExtraHeroes: victoriesExtraHeroes,
    budgetBands: budgetBands,
    difficultyOf: difficultyOf
  };
})();

/**
 * Draw Steel Monster Party — pure party read + profile derivation.
 *
 * Turns the campaign's live hero entities (drawsteel-character) into a
 * PartyProfile the monster builder reasons about. Two parts:
 *   - fetchParty(cid[, apiFetch]) — two-step syncapi read (resolve the hero
 *     type id, then page through the entities carrying fields_data inline).
 *   - deriveParty(heroes) — pure: reduce fields_data to a PartyProfile.
 *
 * Heroes missing a stat are skipped per-stat, and the profile carries an
 * honest `coverage` map — never average nulls as zeros, which would poison
 * weakest-defense targeting. No heroes -> null (manual mode).
 *
 * Loading mirrors DrawSteelRefRenderer: browser attaches the `MonsterParty`
 * global (served with this file, loaded before the widget); Node
 * exports the same object as `Party` for off-DOM tests.
 */
var MonsterParty = (function () {
  'use strict';

  // The five Draw Steel characteristics; also the party's defenses (a power
  // roll targets one of these), so the lowest average is the "weakest defense".
  var STAT_KEYS = ['might', 'agility', 'reason', 'intuition', 'presence'];

  // fieldsOf accepts either a syncapi entity ({fields_data:{...}}) or a bare
  // fields map, so tests can pass fixtures in either shape.
  function fieldsOf(hero) {
    if (hero && hero.fields_data && typeof hero.fields_data === 'object') return hero.fields_data;
    return hero || {};
  }

  // num coerces a stored field value to a finite number, or null if absent /
  // blank / non-numeric (fields_data often stores numbers as strings). null is
  // the "this hero doesn't have this stat" signal that drives coverage honesty.
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = (typeof v === 'number') ? v : Number(v);
    return isFinite(n) ? n : null;
  }

  function mean(arr) {
    if (!arr || !arr.length) return null;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  // collectNumbers gathers the present, numeric values of one field across the
  // party (skipping heroes that lack it) plus a coverage string "have of total".
  function collectNumbers(heroes, key) {
    var vals = [];
    for (var i = 0; i < heroes.length; i++) {
      var n = num(fieldsOf(heroes[i])[key]);
      if (n !== null) vals.push(n);
    }
    return { values: vals, coverage: vals.length + ' of ' + heroes.length };
  }

  // parseDamageList splits a free-text immunities/weaknesses field ("Fire 5,
  // Cold; psychic") into distinct damage-type tokens: strip magnitudes, trim,
  // de-dupe case-insensitively while preserving the first-seen display form.
  function parseDamageList(str) {
    if (!str || typeof str !== 'string') return [];
    var parts = str.split(/[,;\n/]+/);
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i].replace(/[0-9]+/g, '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      var k = t.toLowerCase();
      if (!seen[k]) { seen[k] = 1; out.push(t); }
    }
    return out;
  }

  // deriveParty reduces the party's fields_data to a PartyProfile.
  // Returns null for an empty/absent party so the builder shows manual mode.
  function deriveParty(heroes) {
    if (!heroes || !heroes.length) return null;
    var total = heroes.length;
    var coverage = {};

    var levelC = collectNumbers(heroes, 'level');
    coverage.level = levelC.coverage;
    var levelAvg = mean(levelC.values);
    var levelSpread = levelC.values.length
      ? [Math.min.apply(null, levelC.values), Math.max.apply(null, levelC.values)]
      : null;

    var defenses = {};
    var weakestDefense = null;
    var weakestValue = null;
    for (var s = 0; s < STAT_KEYS.length; s++) {
      var key = STAT_KEYS[s];
      var c = collectNumbers(heroes, key);
      coverage[key] = c.coverage;
      var m = mean(c.values);
      defenses[key] = m; // null when no hero carries it — never coerced to 0
      if (m !== null && (weakestValue === null || m < weakestValue)) {
        weakestValue = m;
        weakestDefense = key;
      }
    }

    var staminaC = collectNumbers(heroes, 'stamina_max');
    coverage.stamina_max = staminaC.coverage;
    var speedC = collectNumbers(heroes, 'speed');
    coverage.speed = speedC.coverage;

    var immunities = [];
    var weaknesses = [];
    var immSeen = {};
    var wkSeen = {};
    var sizes = [];
    var sizeSeen = {};
    for (var i = 0; i < heroes.length; i++) {
      var f = fieldsOf(heroes[i]);
      var il = parseDamageList(f.immunities);
      for (var a = 0; a < il.length; a++) {
        var ik = il[a].toLowerCase();
        if (!immSeen[ik]) { immSeen[ik] = 1; immunities.push(il[a]); }
      }
      var wl = parseDamageList(f.weaknesses);
      for (var b = 0; b < wl.length; b++) {
        var wk = wl[b].toLowerCase();
        if (!wkSeen[wk]) { wkSeen[wk] = 1; weaknesses.push(wl[b]); }
      }
      var sz = f.size;
      if (sz && !sizeSeen[String(sz)]) { sizeSeen[String(sz)] = 1; sizes.push(String(sz)); }
    }

    return {
      size: total,
      levelAvg: levelAvg,
      levelSpread: levelSpread,
      defenses: defenses,
      weakestDefense: weakestDefense,
      weakestDefenseValue: weakestValue,
      staminaAvg: mean(staminaC.values),
      speedRange: speedC.values.length
        ? [Math.min.apply(null, speedC.values), Math.max.apply(null, speedC.values)]
        : null,
      immunities: immunities,
      weaknesses: weaknesses,
      sizeSpread: sizes,
      coverage: coverage
    };
  }

  // fetchParty performs the two-step syncapi read as the logged-in director
  // (session cookie via Chronicle.apiFetch, which returns a Response). Resolves
  // to the hero entities (with fields_data). `apiFetch` is injectable for tests;
  // it defaults to Chronicle.apiFetch. Any failure resolves to [] (manual mode).
  function fetchParty(cid, apiFetch) {
    var af = apiFetch || (typeof Chronicle !== 'undefined' ? Chronicle.apiFetch : null);
    if (!cid || typeof af !== 'function') return Promise.resolve([]);
    var base = '/api/v1/campaigns/' + cid;
    return af(base + '/entity-types')
      .then(function (res) { return res.json(); })
      .then(function (env) {
        var types = (env && env.data) || [];
        var typeId = null;
        var i;
        // Prefer the bespoke drawsteel-character slug; fall back to any type
        // whose preset_category is 'character' (adopted hero types).
        for (i = 0; i < types.length; i++) {
          if (types[i] && types[i].slug === 'drawsteel-character') { typeId = types[i].id; break; }
        }
        if (typeId === null || typeId === undefined) {
          for (i = 0; i < types.length; i++) {
            if (types[i] && types[i].preset_category === 'character') { typeId = types[i].id; break; }
          }
        }
        if (typeId === null || typeId === undefined) return [];
        return fetchAllPages(af, base, typeId);
      })
      .catch(function () { return []; });
  }

  // fetchAllPages walks the entities list at per_page=100 (values above 100
  // silently reset to 20 server-side, so we pin 100 and iterate `page` while the
  // envelope's total exceeds what we've collected).
  function fetchAllPages(af, base, typeId) {
    var all = [];
    function page(p) {
      var url = base + '/entities?type_id=' + encodeURIComponent(typeId) + '&per_page=100&page=' + p;
      return af(url)
        .then(function (res) { return res.json(); })
        .then(function (env) {
          var items = (env && env.data) || [];
          all = all.concat(items);
          var total = (env && typeof env.total === 'number') ? env.total : all.length;
          if (items.length > 0 && all.length < total && p < 100) return page(p + 1);
          return all;
        });
    }
    return page(1);
  }

  return {
    STAT_KEYS: STAT_KEYS,
    parseDamageList: parseDamageList,
    deriveParty: deriveParty,
    fetchParty: fetchParty
  };
})();

// Test seam: expose the APIs for Node unit tests. Inert in a browser (no
// CommonJS `module`). DrawSteelFormulas is re-exported under its own key so
// `require('./monster-engine.js').Formulas` reaches the published math
// without importing engine state.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof MonsterEngine !== 'undefined') ? MonsterEngine : {};
  if (typeof DrawSteelFormulas !== 'undefined') {
    module.exports.Formulas = DrawSteelFormulas;
  }
  module.exports.Party = MonsterParty;
}
