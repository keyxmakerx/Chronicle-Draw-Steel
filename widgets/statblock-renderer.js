/**
 * Draw Steel creature stat block.
 *
 * Two things live here:
 *
 *   DrawSteelStatblock — the one stat block renderer. Pure functions that turn
 *   a creature (an entity's fields_data or a bestiary publication's statblock)
 *   into escaped HTML, plus the provenance of its figures against the published
 *   formulas. The page panel below, the monster builder and the bestiary
 *   browser all draw creatures with it, so a creature looks the same wherever
 *   it appears. Other widgets reach it as a global at use time, never at load,
 *   because widget scripts load in manifest order.
 *
 *   'statblock-renderer' — the panel Chronicle mounts under the title of every
 *   Creature and NPC page (manifest entity_panels). Players see it once the page
 *   has a stat block. The director also gets a quiet "Build its stat block" on a
 *   page without one, plus Edit stat block and Publish. On a computer the
 *   editor docks beside the page and the stat block follows each change; on a
 *   phone it grows out of the panel into a full-screen sheet.
 */
var DrawSteelStatblock = (function () {
  'use strict';

  var CHARS = ['might', 'agility', 'reason', 'intuition', 'presence'];
  var TIERS = [['tier1', '≤ 11'], ['tier2', '12–16'], ['tier3', '17 +']];
  var KIND = {
    signature: 'Signature', action: 'Main action', maneuver: 'Maneuver',
    triggered: 'Triggered action', villain: 'Villain action', free: 'Free action'
  };
  var VA_ORDER = { opener: 'Opener', 'crowd-control': 'Crowd control', ultimate: 'Ultimate' };
  // Legacy single-letter sizes saved by earlier builders, mapped to the
  // multi-hex notation docs/DATA-SCHEMA.md uses.
  var LEGACY_SIZE = { T: '1T', S: '1S', M: '1M', L: '1L', H: '2', G: '3' };
  var MAX_LIST = 50;

  // Escapes for element content AND attribute values, so one helper is safe in
  // both places and the module works without the Chronicle global (Node tests).
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // byteLength is a string's size as Chronicle counts it, in UTF-8 bytes.
  function byteLength(str) {
    var t = String(str);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(t).length;
    return unescape(encodeURIComponent(t)).length;
  }

  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function parseJSON(v, fallback) {
    if (v === null || v === undefined || v === '') return fallback;
    if (typeof v !== 'string') return v;
    try { var p = JSON.parse(v); return p === null ? fallback : p; } catch (e) { return fallback; }
  }

  // A stored list may be a real array, a JSON-encoded array, or comma text —
  // and an empty string must come back as [] (the old builder crashed on '').
  function parseList(v) {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    var p = parseJSON(v, null);
    if (Array.isArray(p)) return p.map(String).filter(Boolean);
    if (typeof v !== 'string') return [];
    return v.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  // Lists of objects: anything not an array, and any non-object entry, is
  // dropped so dotted access never meets a null; capped like the server does.
  function parseObjects(v) {
    var p = parseJSON(v, []);
    if (!Array.isArray(p)) return [];
    return p.filter(function (x) { return x !== null && typeof x === 'object'; }).slice(0, MAX_LIST);
  }

  // Traits are a JSON list when the builder wrote them, but plain prose
  // ("Undead: Immune to poison…") in the bundled examples and older pages; prose
  // becomes one trait, split at its first colon when that reads as a name.
  function parseTraits(v) {
    if (typeof v === 'string' && v.trim() && !/^\s*\[/.test(v)) {
      var m = /^([^:.]{1,60}):\s*([\s\S]+)$/.exec(v.trim());
      return [m ? { name: m[1].trim(), description: m[2].trim() } : { name: '', description: v.trim() }];
    }
    return parseObjects(v);
  }

  function slug(v) { return String(v || '').trim().toLowerCase(); }
  // bookWord reads the book's own organizations and roles in any case; a
  // campaign's own word keeps the capitals it was written with.
  var BOOK_WORDS = ['minion', 'horde', 'platoon', 'elite', 'leader', 'solo', 'swarm',
    'ambusher', 'artillery', 'brute', 'controller', 'defender', 'harrier', 'hexer', 'mount', 'support'];
  function bookWord(v) { var s = slug(v); return BOOK_WORDS.indexOf(s) >= 0 ? s : String(v || '').trim(); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  // normalize reads either shape a creature arrives in: an entity's fields_data
  // (lists stored as JSON strings: abilities_json, villain_actions_json, traits)
  // or a bestiary statblock (real arrays: abilities, villain_actions, traits).
  // Figures stay null when absent so "not set" never renders as 0.
  function normalize(src) {
    var f = (src && typeof src === 'object') ? src : {};
    var size = String(f.size || '').trim();
    var c = {
      name: f.name ? String(f.name) : '',
      level: num(f.level),
      organization: bookWord(f.organization),
      role: bookWord(f.role),
      ev: num(f.ev),
      stamina: num(f.stamina),
      winded: num(f.winded),
      size: LEGACY_SIZE[size] || size || '1M',
      speed: num(f.speed),
      stability: num(f.stability),
      keywords: parseList(f.keywords),
      faction: f.faction ? String(f.faction) : '',
      immunities: parseList(f.immunities),
      weaknesses: parseList(f.weaknesses),
      movement: parseList(f.movement),
      with_captain: f.with_captain == null ? '' : String(f.with_captain),
      ev_note: f.ev_note == null ? '' : String(f.ev_note).slice(0, 80),
      free_strike: f.free_strike == null ? '' : String(f.free_strike),
      traits: parseTraits(f.traits),
      abilities: parseObjects(f.abilities_json !== undefined ? f.abilities_json : f.abilities),
      villain_actions: parseObjects(f.villain_actions_json !== undefined ? f.villain_actions_json : f.villain_actions)
        .filter(function (v) { return v.name && String(v.name).trim() !== ''; })
    };
    CHARS.forEach(function (k) { c[k] = num(f[k]); });
    c._normalized = true;
    return c;
  }

  // hasStatblock says whether a page's fields hold a stat block at all, for pages
  // whose type alone can't tell (an NPC type that carries creature fields).
  function hasStatblock(fields) {
    var f = fields || {};
    return num(f.level) !== null && !!slug(f.organization);
  }

  function formulas() {
    if (typeof DrawSteelFormulas !== 'undefined' && DrawSteelFormulas) return DrawSteelFormulas;
    return null;
  }

  function findBySlug(list, s) {
    if (!Array.isArray(list) || !s) return null;
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].slug === s) return list[i];
    return null;
  }

  // freeStrikeNumber reads the number out of free_strike text ("5 damage").
  function freeStrikeNumber(text) {
    var m = /-?\d+/.exec(String(text || ''));
    return m ? Number(m[0]) : null;
  }

  // provenance measures each stored figure against the published formula.
  //   state 'formula' — the formula covers this creature and the figure matches.
  //   state 'changed' — the formula covers it, and the director set another number.
  //   state 'own'     — no published formula covers it (Swarm, no role), so the
  //                     director set it.
  // With no formula module or no templates there is nothing to measure against,
  // and every state is null: the stat block then shows no marks rather than
  // implying a check that never ran.
  //   state 'book'    — the page was copied from the Monsters book and the
  //                     figure is still the book's, whatever the formula gives.
  function provenance(c, refs, book) {
    var F = formulas();
    var r = refs || {};
    var org = findBySlug(r.orgs, c.organization);
    var role = findBySlug(r.roles, c.role);
    var out = { org: org, role: role, ev: null, stamina: null, free_strike: null, damage: null, hc: null };
    if (!F || !org || c.level === null) return out;
    function measure(result, stored) {
      var st = !result.sourced || result.value === null ? 'own'
        : (stored === null || stored === undefined) ? null
        : (stored === result.value ? 'formula' : 'changed');
      return { state: st, value: result.value, sourced: result.sourced, source: result.source, notes: result.notes || [] };
    }
    out.ev = measure(F.encounterValue(c.level, org), c.ev);
    out.stamina = measure(F.stamina(c.level, org, role), c.stamina);
    out.free_strike = measure(F.freeStrike(c.level, org, role), freeStrikeNumber(c.free_strike));
    if (book) {
      var b = normalize(book);
      [['ev', b.ev, c.ev], ['stamina', b.stamina, c.stamina], ['free_strike', freeStrikeNumber(b.free_strike), freeStrikeNumber(c.free_strike)]].forEach(function (x) {
        if (x[1] !== null && x[1] === x[2] && out[x[0]].state !== 'formula') { out[x[0]].state = 'book'; out[x[0]].book = x[1]; }
      });
    }
    out.damage = F.damageTiers(c.level, org, role);
    out.hc = F.highestCharacteristic(c.level, org);
    return out;
  }

  // An ability's tier text that opens with its damage ("3 damage", "3 fire
  // damage"); the builder treats such an ability as formula damage.
  var DAMAGE_TIER = /^\s*\d+(?:\s+[a-z]+)?\s+damage/i;
  var FREE_STRIKE = /^\s*\d+(?:\s+[a-z]+)?\s+damage\s*$|^\s*\d+\s*$/i;
  var REVIEW_TIERS = ['tier1', 'tier2', 'tier3'];

  // formulaAbility says whether an ability's damage is the formula's: every
  // tier it has opens with a number of damage, as the builder reads it.
  function formulaAbility(a) {
    var have = REVIEW_TIERS.filter(function (k) { return a[k]; });
    return have.length > 0 && have.every(function (k) { return DAMAGE_TIER.test(String(a[k])); });
  }

  function isStrike(a) {
    return parseList(a.keywords).some(function (k) { return String(k).toLowerCase() === 'strike'; });
  }

  // withDamage puts n in place of the damage a tier text opens with, keeping
  // the damage type and the rest of the text.
  function withDamage(text, n) {
    return String(text).replace(/^(\s*)\d+/, '$1' + n);
  }

  // reviewCheck is the AI Import review's check of a creature the campaign's
  // AI wrote (Chronicle.sheetChecks.creature): each figure the AI wrote that
  // a published formula covers, beside what the formula gives, and a patch
  // that takes the formula's figure for the ones the director picks. Winded
  // is half the formula's Stamina, rounded down. Figures no formula covers
  // are never offered, and with no formulas or templates there is no check at
  // all, so the review never implies one that didn't run.
  //
  // The AI is told to leave EV, Stamina, Winded and free strike out, so a
  // figure it did not write gets a tile too, by whose it is:
  //   blank                          the formula's figure starts taken, since
  //                                  nothing is overwritten;
  //   stored, and equal to the formula as it was under the page's old level,
  //   organization and role          it followed the formula, so it moves
  //                                  with the new one and starts taken;
  //   stored, any other figure       the director's (or the book's); it stays
  //                                  unless they press, and the tile says so.
  // `stored` is the page's fields before the change (an update only); without
  // it no stored figure is touched. All the arithmetic is DrawSteelFormulas'.
  var FIGURE_ORDER = ['encounter value', 'Stamina', 'Winded', 'free strike'];
  // listWords joins names as "a, b and c".
  function listWords(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function wasWritten(written, key) {
    return Array.isArray(written) && written.some(function (k) { return String(k).toLowerCase() === key; });
  }
  function reviewCheck(fields, refs, written, stored) {
    var f = (fields && typeof fields === 'object') ? fields : {};
    var c = normalize(f);
    var pr = provenance(c, refs);
    // Levels are the whole numbers 1 to 20, as the editor allows.
    if (!formulas() || !pr.org || c.level === null || c.level % 1 !== 0 || c.level < 1) return null;
    if (c.level > 20) {
      // Nothing is checked, but a figure left blank should not stay blank in silence.
      var blanks = [['ev', c.ev === null, 'encounter value'], ['stamina', c.stamina === null, 'Stamina'], ['winded', c.winded === null, 'Winded'],
        ['free_strike', String(c.free_strike).trim() === '', 'free strike']].filter(function (b) { return b[1] && !wasWritten(written, b[0]); });
      if (!blanks.length) return null;
      return { note: 'Level ' + c.level, items: [{ id: 'uncovered', said: 'The published formulas stop at level 20, so this creature’s ' + listWords(blanks.map(function (b) { return b[2]; })) + (blanks.length === 1 ? ' stays' : ' stay') + ' blank for you to set in Edit stat block.' }] };
    }
    var before = stored && typeof stored === 'object' ? normalize(stored) : null;
    var old = before ? provenance(before, refs) : null;
    var wrote = {};
    (Array.isArray(written) ? written : Object.keys(f)).forEach(function (k) { wrote[String(k).toLowerCase()] = true; });
    var items = [], set = {}, uncovered = [];
    function covered(p) { return p && p.sourced && p.value !== null && p.value !== undefined; }
    // oldWhere names what the figure followed: the level, or the organization
    // or role, that changed under it.
    function oldWhere() {
      var parts = [];
      if (before.level !== c.level && before.level !== null) parts.push('level ' + before.level);
      if (before.organization !== c.organization && old.org) parts.push(String(old.org.name || cap(before.organization)));
      if (before.role !== c.role && old.role) parts.push(String(old.role.name || cap(before.role)));
      return parts.length ? 'as at ' + parts.join(', ') : 'as before';
    }
    // open adds the tile for a figure the AI did not write. isBlank: nothing
    // is there. followed: the stored figure matched the old formula. shown is
    // the stored figure as text; prefix words the "followed" line.
    function open(id, key, label, isBlank, value, shown, followed, prefix, patchValue) {
      var pv = patchValue === undefined ? value : patchValue;
      if (isBlank) {
        items.push({ id: id, label: label, ai: '', formula: String(value), start: 'used', blank: true });
      } else if (!before || shown === String(value) && followed) {
        return;
      } else if (followed) {
        items.push({ id: id, label: label, ai: shown, formula: String(value), start: 'used', from: 'stored', taken: prefix + ' (was ' + shown + ')' });
      } else if (shown !== String(value)) {
        items.push({ id: id, label: label, ai: shown, formula: String(value), from: 'stored', kept: 'Yours, kept. Formula gives ' + value });
      } else {
        return;
      }
      set[id] = function (out) { out[key] = pv; };
    }
    function isFollowed(oldMeasure, storedValue) { return !!oldMeasure && oldMeasure.state === 'formula' && oldMeasure.value === storedValue; }
    function figure(id, key, label, stored, value, patchValue) {
      if (!wrote[key] || stored === null) return;
      items.push({ id: id, label: label, ai: String(stored), formula: String(value), matches: stored === value });
      set[id] = function (out) { out[key] = patchValue === undefined ? value : patchValue; };
    }
    if (covered(pr.ev)) {
      figure('ev', 'ev', 'Encounter value', c.ev, pr.ev.value);
      if (!wrote.ev) open('ev', 'ev', 'Encounter value', c.ev === null, pr.ev.value, String(c.ev), isFollowed(old && old.ev, c.ev), 'Follows the formula, ' + (before ? oldWhere() : ''));
    } else if (!wrote.ev && c.ev === null) uncovered.push('encounter value');
    if (covered(pr.stamina)) {
      var half = Math.floor(pr.stamina.value / 2);
      figure('stamina', 'stamina', 'Stamina', c.stamina, pr.stamina.value);
      figure('winded', 'winded', 'Winded', c.winded, half);
      if (!wrote.stamina) open('stamina', 'stamina', 'Stamina', c.stamina === null, pr.stamina.value, String(c.stamina), isFollowed(old && old.stamina, c.stamina), 'Follows the formula, ' + (before ? oldWhere() : ''));
      // Winded followed if it was half the formula's old Stamina.
      if (!wrote.winded) open('winded', 'winded', 'Winded', c.winded === null, half, String(c.winded),
        !!old && !!old.stamina && old.stamina.state === 'formula' && c.winded === Math.floor(old.stamina.value / 2), 'Half the Stamina, as before');
      // Winded is half of Stamina, so taking one without the other would leave them disagreeing.
      if (set.stamina && wrote.winded) {
        var takeStamina = set.stamina;
        set.stamina = function (out) { takeStamina(out); out.winded = Math.floor(pr.stamina.value / 2); };
      }
    }
    if (covered(pr.free_strike) && wrote.free_strike && c.free_strike !== null && c.free_strike !== undefined && String(c.free_strike).trim() !== '') {
      // Only a bare number or "N damage" is a figure the formula can be
      // read against; any other wording is not a match, and the fix writes
      // the whole value so no stray number is left beside it.
      var fsRaw = String(c.free_strike), fsWant = pr.free_strike.value, plainFs = FREE_STRIKE.test(fsRaw);
      items.push({ id: 'free_strike', label: 'Free strike', ai: plainFs ? String(freeStrikeNumber(fsRaw)) : fsRaw.slice(0, 60), formula: String(fsWant), matches: plainFs && freeStrikeNumber(fsRaw) === fsWant });
      set.free_strike = function (out) { out.free_strike = plainFs && /\s/.test(fsRaw.trim()) ? withDamage(fsRaw, fsWant) : fsWant + ' damage'; };
    }
    if (!wrote.free_strike) {
      var fsBlank = String(c.free_strike).trim() === '';
      if (covered(pr.free_strike)) {
        var fsNow = pr.free_strike.value, fsOld = before ? freeStrikeNumber(before.free_strike) : null;
        var plain = FREE_STRIKE.test(String(c.free_strike));
        open('free_strike', 'free_strike', 'Free strike', fsBlank, fsNow, plain ? String(freeStrikeNumber(c.free_strike)) : String(c.free_strike).slice(0, 60),
          !fsBlank && plain && isFollowed(old && old.free_strike, fsOld), 'Follows the formula, ' + (before ? oldWhere() : ''), fsNow + ' damage');
      } else if (fsBlank) uncovered.push('free strike');
    }
    if (!wrote.stamina && c.stamina === null && !covered(pr.stamina)) uncovered.push('Stamina');
    if (!wrote.winded && c.winded === null && !covered(pr.stamina)) uncovered.push('Winded');

    var raw = parseJSON(f.abilities_json, null);
    var d = pr.damage && pr.damage.sourced ? pr.damage.value : null;
    var hc = pr.hc && pr.hc.value !== null && pr.hc.value !== undefined ? pr.hc.value : null;
    var picks = {}, unread = [];
    if (wrote.abilities_json && d && Array.isArray(raw)) {
      raw.slice(0, MAX_LIST).forEach(function (a, i) {
        if (!a || typeof a !== 'object') return;
        if (!formulaAbility(a)) {
          // Damage worded another way can't be set against the formula; say so rather than imply it was checked.
          if (REVIEW_TIERS.some(function (k) { return /damage/i.test(String(a[k] || '')); })) unread.push(a.name ? String(a.name) : 'Ability ' + (i + 1));
          return;
        }
        var add = isStrike(a) ? hc : 0;
        if (add === null) return;
        var ai = [], want = [], same = true;
        REVIEW_TIERS.forEach(function (k) {
          if (!a[k]) { ai.push('—'); want.push('—'); return; }
          var have = Number(/\d+/.exec(String(a[k]))[0]), n = d[k] + add;
          ai.push(String(have));
          want.push(String(n));
          if (have !== n) same = false;
        });
        var id = 'ability-' + i;
        items.push({ id: id, label: a.name ? String(a.name) : 'Ability ' + (i + 1), ai: ai.join(' / '), formula: want.join(' / '), matches: same });
        picks[id] = function (list) {
          REVIEW_TIERS.forEach(function (k) { if (list[i][k]) list[i][k] = withDamage(list[i][k], d[k] + add); });
        };
      });
    }
    var said = uncovered.length ? 'No published formula covers this creature’s ' + listWords(FIGURE_ORDER.filter(function (n) { return uncovered.indexOf(n) >= 0; })) + ', so ' + (uncovered.length === 1 ? 'it stays' : 'they stay') + ' blank for you to set in Edit stat block.' : '';
    if (!items.length && !unread.length && !said) return null;
    if (said) items.push({ id: 'uncovered', said: said });

    var who = 'Level ' + c.level + ' ' + (pr.org.name || cap(c.organization)) + (pr.role ? ' ' + (pr.role.name || cap(c.role)) : '');
    if (unread.length) who += '. Not checked, because its damage is worded in a way the check can’t read: ' + unread.slice(0, 8).join(', ') + (unread.length > 8 ? ' and ' + (unread.length - 8) + ' more' : '');
    return {
      note: who,
      items: items,
      patch: function (ids) {
        var out = {}, list = null;
        (ids || []).forEach(function (id) {
          if (set[id]) set[id](out);
          if (picks[id]) {
            list = list || JSON.parse(JSON.stringify(raw));
            picks[id](list);
          }
        });
        if (list) out.abilities_json = JSON.stringify(list);
        // Winded is half the Stamina, so with Stamina left blank it would be
        // saved as half of a figure that isn't there.
        if ('winded' in out && c.stamina === null && (ids || []).indexOf('stamina') < 0) delete out.winded;
        return out;
      }
    };
  }

  // tierOdds returns [T1%, T2%, T3%] for a 2d10 + mod power roll, with a
  // natural 19-20 always tier 3. Same rule and enumeration as the character
  // sheet's; tools/test-statblock-renderer.mjs pins the two together.
  function tierOdds(mod) {
    var t = [0, 0, 0];
    for (var d1 = 1; d1 <= 10; d1++) {
      for (var d2 = 1; d2 <= 10; d2++) {
        var nat = d1 + d2, tot = nat + mod;
        var tier = nat >= 19 ? 3 : (tot <= 11 ? 1 : (tot <= 16 ? 2 : 3));
        t[tier - 1]++;
      }
    }
    return t;
  }

  // rollBonus reads the flat bonus from a power roll ("2d10 + 3", "+3", "3").
  // Text naming characteristics instead ("Might vs. Agility") has no number.
  function rollBonus(text) {
    var s = String(text == null ? '' : text).replace(/2d10/i, '').replace(/\s+/g, '');
    var m = /^([+\-−]?)(\d+)$/.exec(s);
    if (!m) return null;
    var n = Number(m[2]);
    return (m[1] === '-' || m[1] === '−') ? -n : n;
  }

  function signed(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
  }

  // text renders authored prose: escape, resolve {@term} markup, then mark bare
  // condition names, the same order the character sheet uses for synced prose.
  function text(s, ref) {
    var e = esc(s);
    if (!ref) return e;
    // Marked-up text resolves its {@…} terms only: scanning it afterwards would
    // match a term inside a tooltip's attribute and break the markup. Plain
    // text (bestiary and hand-typed) gets bare condition names lit instead.
    if (/\{@/.test(String(s == null ? '' : s))) return ref.renderText ? ref.renderText(e) : e;
    return ref.scanText ? ref.scanText(e) : e;
  }

  // mark is the small sign after a figure's number: a tick when it matches the
  // published formula, a pen when the director set it, a book when it is the
  // Monsters book's. Its title says which.
  function mark(p, what) {
    if (!p || !p.state) return '';
    if (p.state === 'book') {
      var bw = what + ' is the Monsters book’s' + (p.sourced && p.value !== null && p.value !== p.book ? ' (the published formula gives ' + p.value + ')' : '') + '.';
      return '<span class="sbx-mark is-book" title="' + esc(bw) + '">' +
        '<i class="fa-solid fa-book" aria-hidden="true"></i><span class="sbx-sr">' + esc(bw) + '</span></span>';
    }
    if (p.state === 'formula') {
      return '<span class="sbx-mark is-formula" title="' + esc(what + ' matches the published formula') + '">' +
        '<i class="fa-solid fa-check" aria-hidden="true"></i><span class="sbx-sr">matches the published formula</span></span>';
    }
    var why = p.state === 'changed'
      ? what + ' was set by the director. The published formula gives ' + p.value + '.'
      : 'No published ' + what.toLowerCase() + ' covers this creature. The director set it.';
    return '<span class="sbx-mark is-own" title="' + esc(why) + '">' +
      '<i class="fa-solid fa-pen-nib" aria-hidden="true"></i><span class="sbx-sr">' + esc(why) + '</span></span>';
  }

  // note is the form's caption under a figure ("Changed in this form").
  function cell(label, value, note) {
    return '<div class="sbx-cell"><span class="sbx-v">' + value + '</span><span class="sbx-l">' + label + '</span>' + (note || '') + '</div>';
  }

  // KEY is what each mark means, in the words of the key at the block's foot.
  var KEY = [['formula', 'fa-check', 'matches the published formula'], ['own', 'fa-pen-nib', 'set by you'], ['book', 'fa-book', 'from the Monsters book']];

  // keyHtml explains the marks a stat block drew, for the director only: a
  // player's block has no marks. Its icons are not marks themselves.
  function keyHtml(seen) {
    var bits = KEY.filter(function (k) { return seen[k[0]]; }).map(function (k) {
      return '<span><i class="fa-solid ' + k[1] + '" aria-hidden="true"></i>' + k[2] + '</span>';
    });
    if (!bits.length) return '';
    return '<p class="sbx-key">' + bits.join('') + '<span>Players never see these marks.</span></p>';
  }

  function figure(v) { return v === null || v === undefined || v === '' ? '—' : esc(v); }

  // keywordHtml shows an ability keyword with its rule card when the glossary
  // (or the ability keyword list it loads) knows the word.
  function keywordHtml(k, ref) {
    return term(ref, k, k);
  }

  // ── Rule words on the stat block ──────────────────────────────────────────

  // term is a word with the glossary's rule card when the glossary knows the
  // rule, else the plain word. say replaces the card's one line for this use.
  function term(ref, slug, label, say) {
    var en = (ref && ref.getEntry) ? ref.getEntry(slug) : null;
    if (!en) return esc(label);
    return '<span class="ds-ref ds-ref--combat" tabindex="0" role="button" data-ref-id="' + esc(String(en.slug || slug).toLowerCase()) + '"' +
      (say ? ' data-ref-say="' + esc(say) + '"' : '') + ' data-ref-tip="' + esc(en.description || en.summary || '') + '">' + esc(label) + '</span>';
  }

  var CHAR_NAME = { M: 'Might', A: 'Agility', R: 'Reason', I: 'Intuition', P: 'Presence' };
  // The kind of action an ability is, as the glossary names the rule.
  var KIND_RULE = { signature: 'signature-ability', action: 'main-action', maneuver: 'maneuver', triggered: 'triggered-action', free: 'free-triggered-action' };
  var MOVE_RULE = { fly: 'fly', burrow: 'burrow', climb: 'climb-or-swim', swim: 'climb-or-swim', hover: 'hover', teleport: 'teleport' };
  var SHAPE_RE = /\b(aura|burst|cube|line|wall)\b/i;
  var TAG_SPLIT = /(<[^>"]*(?:"[^"]*"[^>"]*)*>)/;

  // marks lights the rule words a stat block writes in its own shorthand: a
  // potency ("M &lt; 2") and a Malice cost ("1 Malice"). It works on rendered
  // HTML, on the text between tags only and never inside another rule word.
  // Rules a stat block names in plain prose that the condition scan misses.
  var PROSE_RULES = [
    [/\b(Escape Grab)\b/i, 'escape-grab'], [/\b(Knockback)\b/i, 'knockback'], [/\b(line of effect)\b/i, 'line-of-effect'],
    [/\b(high ground)\b/i, 'high-ground'], [/\b(unconscious)\b/i, 'unconscious'], [/\b(concealment)\b/i, 'concealment'],
    [/\b(opportunity attacks?)\b/i, 'opportunity-attack'], [/\b(push(?:es|ed)?)\b/i, 'push'], [/\b(pull(?:s|ed)?)\b/i, 'pull'],
    [/\b(slides?)\b/i, 'slide'], [/\b(shifts?)\b/i, 'shift'], [/\b(teleports?)\b/i, 'teleport'], [/\b(save ends)\b/i, 'save-ends']
  ];

  function marks(html, ref) {
    if (!ref || !ref.getEntry || !html) return html;
    var parts = String(html).split(TAG_SPLIT), depth = 0, done = {};
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (i % 2 === 1) {
        if (depth > 0 && /^<span\b/i.test(p)) depth++;
        else if (/^<span\b[^>]*\bds-ref\b/i.test(p)) depth = 1;
        else if (depth > 0 && /^<\/span/i.test(p)) depth--;
        continue;
      }
      if (depth > 0) continue;
      parts[i] = p.replace(/\b([MARIP]) ?&lt; ?(\d+)\b/g, function (m, c, v) {
        return term(ref, 'potency', c + ' < ' + v, 'Lands only if the target’s ' + CHAR_NAME[c] + ' is below ' + v + '.');
      }).replace(/\b(\d+) Malice\b/g, function (m, n) {
        return term(ref, 'malice', n + ' Malice', 'Costs the Director ' + n + ' Malice.');
      });
      // Each prose rule once per passage, and only in text no rule word holds:
      // the split is redone per rule so a word just lit is never lit again.
      PROSE_RULES.forEach(function (r) {
        if (done[r[1]] || !ref.getEntry(r[1])) return;
        var bits = parts[i].split(TAG_SPLIT), d = 0;
        for (var j = 0; j < bits.length; j += 1) {
          if (j % 2 === 1) { if (/^<span\b/i.test(bits[j])) d++; else if (/^<\/span/i.test(bits[j])) d--; continue; }
          if (d === 0 && r[0].test(bits[j])) {
            bits[j] = bits[j].replace(r[0], function (m, w) { return term(ref, r[1], w); });
            done[r[1]] = true;
            break;
          }
        }
        parts[i] = bits.join('');
      });
    }
    return parts.join('');
  }

  // distanceHtml lights a distance's reach (Melee, Ranged) and area shape.
  function distanceHtml(d, ref) {
    var s = String(d == null ? '' : d);
    if (!ref) return esc(s);
    var m = /^(Melee|Ranged)\b/i.exec(s);
    var head = m ? term(ref, m[1].toLowerCase(), m[1]) : '';
    var rest = m ? s.slice(m[1].length) : s;
    var shape = SHAPE_RE.exec(rest);
    if (!shape) return head + esc(rest);
    return head + esc(rest.slice(0, shape.index)) + term(ref, shape[1].toLowerCase(), shape[1]) + esc(rest.slice(shape.index + shape[1].length));
  }

  // movementHtml lights each movement type a creature lists.
  function movementHtml(list, ref) {
    return list.map(function (w) {
      var k = String(w).trim().toLowerCase().split(/\s+/)[0];
      return MOVE_RULE[k] ? term(ref, MOVE_RULE[k], w) : esc(w);
    }).join(', ');
  }

  // rulesAtHand lists the rules a drawn stat block uses, in the order it uses
  // them, once each (a potency or a cost once per value). Reads the HTML so it
  // can never list a rule the block does not show.
  function rulesAtHand(html, ref) {
    var out = [], seen = {};
    if (!ref || !ref.getEntry) return out;
    var re = /<span\b((?:[^>"]|"[^"]*")*)>([^<]*)<\/span>/g, m;
    while ((m = re.exec(String(html || '')))) {
      var attrs = m[1];
      if (!/\bds-ref\b/.test(attrs)) continue;
      var id = (/\bdata-ref-id="([^"]+)"/.exec(attrs) || [])[1];
      if (!id) continue;
      var say = (/\bdata-ref-say="([^"]*)"/.exec(attrs) || [])[1] || '';
      var key = id + (say ? '|' + say : '');
      if (seen[key] || RAH_SKIP[id]) continue;
      var en = ref.getEntry(id);
      if (!en) continue;
      seen[key] = true;
      var cat = (en.properties && en.properties.category) || en.category || '';
      out.push({
        id: id,
        // A potency or a cost is named as the block writes it ("M < 2").
        name: say ? unesc(m[2]) : (en.name || id),
        kind: id === 'malice' ? 'Director’s resource' : (KIND_WORD[cat] || cat),
        line: say ? unesc(say) : (ref.shortOf ? ref.shortOf(en) : String(en.summary || '')),
        full: ref.fullOf ? ref.fullOf(en) : String(en.description || '')
      });
    }
    return out;
  }
  var KIND_WORD = { combat: 'rule', resource: 'resource', action: 'action', keyword: 'keyword', condition: 'condition', movement: 'movement', duration: 'duration' };
  // Rules every creature has (its figures, how far it reaches, the everyday
  // keywords) keep their cards on the block but stay out of the drawer, which
  // is for what this creature does differently.
  var RAH_SKIP = { size: 1, speed: 1, stability: 1, 'free-strike': 1, distance: 1, melee: 1, ranged: 1, strike: 1, weapon: 1, winded: 1 };

  function unesc(s) {
    return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }

  // rahHtml is the Rules at hand tab and its drawer. open: the drawer shows;
  // unfolded: ids whose whole rule is shown.
  function rahHtml(items, who, open, unfolded, uid) {
    if (!items.length) return '';
    var id = 'sbx-rah-' + esc(uid || 'x');
    var u = unfolded || {};
    var rows = items.map(function (it, i) {
      var isOpen = !!u[it.id + '|' + it.name];
      var full = isOpen && it.full && it.full !== it.line
        ? it.full.split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join('') : '';
      return '<li class="sbx-rah-row' + (isOpen ? ' is-open' : '') + '">' +
        '<button type="button" class="sbx-rah-b" data-sbx-rah-row="' + esc(it.id + '|' + it.name) + '" aria-expanded="' + isOpen + '"' + (it.full && it.full !== it.line ? '' : ' disabled') + '>' +
        '<span class="sbx-rah-t"><b>' + esc(it.name) + '</b><small>' + esc(it.kind) + '</small></span>' +
        '<span class="sbx-rah-l">' + esc(it.line) + '</span></button>' +
        (full ? '<div class="sbx-rah-full">' + full + '</div>' : '') + '</li>';
    }).join('');
    return '<div class="sbx-rah-side' + (open ? ' is-open' : '') + '">' +
      '<button type="button" class="sbx-rah-tab" data-sbx-act="rah" aria-expanded="' + !!open + '" aria-controls="' + id + '">Rules at hand</button>' +
      '<aside class="sbx-rah" id="' + id + '" aria-label="Rules at hand"' + (open ? '' : ' hidden') + '>' +
      '<p class="sbx-rah-cap">Rules at hand · ' + esc(who) + '’s turn</p><ul class="sbx-rah-list">' + rows + '</ul>' +
      '<p class="sbx-rah-hint">Only the rules this creature uses, one line each. Press a line for the whole rule.</p></aside></div>';
  }

  // oddsHtml is the director's at-a-glance chance of each tier for this roll.
  function oddsHtml(bonus) {
    if (bonus === null) return '';
    var o = tierOdds(bonus);
    return '<span class="sbx-odds" title="Chance of each tier on 2d10 ' + esc(signed(bonus)) + ', with a natural 19 or 20 always tier 3">' +
      'T1 ' + o[0] + '% · T2 ' + o[1] + '% · T3 ' + o[2] + '%</span>';
  }

  // rollButtonHtml is the button a live stat block puts on a power roll; the
  // viewer finds the ability again by its key and rolls it.
  function rollButtonHtml(key, bonus, name) {
    var label = '2d10 ' + (bonus < 0 ? '− ' : '+ ') + Math.abs(bonus);
    return '<button type="button" class="sbx-rollb" data-sbx-roll="' + esc(key) + '" aria-label="' + esc('Roll ' + (name || 'this ability') + ', ' + label) + '">' + esc(label) + '</button>';
  }

  // abilityHtml draws one ability, trait or villain action. `a.label` overrides
  // the kind shown on the right (villain actions use their order). With
  // opts.live and a `key`, the name opens the ability's hover card and the power
  // roll gets a roll button; opts.roll gives the roll button alone.
  function abilityHtml(a, opts, key) {
    var o = opts || {};
    var ref = o.ref || null;
    var live = !!(o.live && key);
    var rollable = !!((o.live || o.roll) && key);
    var type = slug(a.type);
    var kind = a.label || KIND[type] || cap(type);
    var name = marks(esc(a.name || 'Untitled'), ref);
    if (live) name = '<span class="sbx-term" tabindex="0" data-sbx-ab="' + esc(key) + '">' + name + '</span>';
    var tag = (o.tag && key) ? o.tag('item', key) : '';
    var h = '<section class="sbx-ab"' + (live ? ' data-sbx-key="' + esc(key) + '"' : '') + '><div class="sbx-ab-top"><h4 class="sbx-ab-name">' + name + '</h4>' + tag + (kind ? '<span class="sbx-kind">' + (KIND_RULE[type] && !a.label ? term(ref, KIND_RULE[type], kind) : esc(kind)) + '</span>' : '') + '</div>';
    var kws = parseList(a.keywords).filter(function (k) { return k !== 'Attack'; });
    if (kws.length || a.distance || a.target) {
      h += '<dl class="sbx-meta">' +
        (kws.length ? '<div><dt>Keywords</dt><dd>' + kws.map(function (k) { return keywordHtml(k, ref); }).join(', ') + '</dd></div>' : '') +
        (a.distance ? '<div><dt>' + term(ref, 'distance', 'Distance') + '</dt><dd>' + distanceHtml(a.distance, ref) + '</dd></div>' : '') +
        (a.target ? '<div><dt>Target</dt><dd>' + esc(a.target) + '</dd></div>' : '') + '</dl>';
    }
    if (a.trigger) h += '<p class="sbx-eff"><b>Trigger</b> ' + marks(text(a.trigger, ref), ref) + '</p>';
    if (a.tier1 || a.tier2 || a.tier3) {
      var bonus = rollBonus(a.power_roll);
      var roll = bonus !== null ? 'Power roll ' + signed(bonus) : (a.power_roll ? 'Power roll ' + String(a.power_roll) : 'Power roll');
      h += '<p class="sbx-roll"><span>' + esc(roll) + '</span>' + (rollable && bonus !== null ? rollButtonHtml(key, bonus, a.name) : '') + oddsHtml(bonus) + '</p><ul class="sbx-tiers">' +
        TIERS.map(function (t) {
          return a[t[0]] ? '<li><span class="sbx-t">' + t[1] + '</span><span>' + marks(text(a[t[0]], ref), ref) + '</span></li>' : '';
        }).join('') + '</ul>';
    }
    var eff = a.effect || a.description;
    if (eff) h += '<p class="sbx-eff">' + (type === 'trait' ? '' : '<b>Effect</b> ') + marks(text(eff, ref), ref) + '</p>';
    var vp = num(a.spend_vp);
    if (vp !== null && vp > 0) h += '<p class="sbx-eff"><b>Spend ' + term(ref, 'malice', vp + ' Malice', 'Costs the Director ' + vp + ' Malice.') + '</b> ' + marks(text(a.spend_effect || 'Enhanced effect', ref), ref) + '</p>';
    return h + '</section>';
  }

  // villainAbility is a villain action in the shape abilityHtml draws.
  function villainAbility(v, i) {
    return {
      name: v.name, type: 'villain', label: (i + 1) + (VA_ORDER[v.order] ? ' · ' + VA_ORDER[v.order] : ''),
      keywords: v.keywords, distance: v.distance, target: v.target,
      power_roll: v.power_roll, tier1: v.tier1, tier2: v.tier2, tier3: v.tier3, effect: v.effect || v.description
    };
  }

  // abilityByKey finds what a live block's key names: 'a3' an ability, 'v0' a
  // villain action, 't1' a trait, each in the shape abilityHtml draws.
  function abilityByKey(c, key) {
    var m = /^([atv])(\d+)$/.exec(String(key || ''));
    if (!m) return null;
    var i = Number(m[2]);
    if (m[1] === 'a') return c.abilities[i] || null;
    if (m[1] === 'v') return c.villain_actions[i] ? villainAbility(c.villain_actions[i], i) : null;
    var t = c.traits[i];
    return t ? { name: t.name, type: 'trait', label: 'Trait', description: t.description } : null;
  }

  // isMainAction says whether an ability is used as a main action, the only
  // kind of ability roll that can be a critical hit. Signature abilities and
  // plain main actions (Malice-cost ones included) are; maneuvers, triggered,
  // free and villain actions are not.
  function isMainAction(a) {
    var t = slug(a && a.type);
    return t === 'signature' || t === 'action';
  }

  // rollTier is the tier a power roll lands: a natural 19 or 20 is always tier
  // 3, otherwise 11 or less is tier 1, 12 to 16 tier 2, 17 or more tier 3.
  function rollTier(d1, d2, bonus) {
    var nat = d1 + d2, total = nat + (Number(bonus) || 0);
    return nat >= 19 ? 3 : total <= 11 ? 1 : total <= 16 ? 2 : 3;
  }

  // html draws the whole stat block. opts: { ref (glossary renderer), refs
  // ({orgs, roles} templates, for the provenance marks), compact (header, figures and the
  // signature ability's name, for a hover card), live (hover-card hooks and roll
  // buttons, for the bestiary viewer), roll (roll buttons alone, for a page its
  // player plays from), key (end with what the marks drawn mean) }.
  function html(name, src, opts) {
    var o = opts || {};
    var c = (src && src._normalized) ? src : normalize(src);
    var title = name || c.name || 'Unnamed creature';
    var pr = provenance(c, o.refs, o.book);
    var noRole = c.organization === 'leader' || c.organization === 'solo';
    var live = !!o.live;
    var seen = {};
    function mk(p, what) {
      var m = mark(p, what);
      if (m) seen[p.state === 'book' || p.state === 'formula' ? p.state : 'own'] = true;
      return m;
    }
    // A live block's organization and role open their hover cards.
    function hook(attr, v) { return live ? '<span class="sbx-term" tabindex="0" ' + attr + '="' + esc(v) + '">' + esc(cap(v)) + '</span>' : esc(cap(v)); }
    var rank = (c.level !== null ? 'Level ' + esc(c.level) : '') +
      (c.organization ? ' ' + hook('data-sbx-org', c.organization) : '') + (c.role && !noRole ? ' ' + hook('data-sbx-role', c.role) : '');
    var h = '<article class="sbx' + (o.compact ? ' sbx--compact' : '') + '" aria-label="' + esc(title) + ' stat block">';
    // A page's stat block leads with the creature's picture; the bestiary
    // passes none and keeps its rows compact.
    var pic = o.picture ? picHtml(o.picture.page, title, !o.picture.art) : '';
    h += '<header class="sbx-head' + (pic ? ' has-pic' : '') + '">' + pic + '<div class="sbx-title"><h3 class="sbx-name">' + esc(title) + '</h3>';
    if (c.keywords.length || c.faction) {
      h += '<p class="sbx-kw">' + esc(c.keywords.join(', ')) + (c.keywords.length && c.faction ? ' <span class="sbx-dot">·</span> ' : '') + esc(c.faction) + '</p>';
    }
    // A minion's encounter value buys four of them, as the book prints it.
    h += '</div><div class="sbx-rank"><span class="sbx-lvl">' + rank.trim() + '</span>' +
      '<span class="sbx-ev">EV ' + figure(c.ev) + (c.ev !== null && c.organization === 'minion' ? ' <span class="sbx-ev-n">' + esc(c.ev_note ? String(c.ev_note).replace(/\s*minions?$/i, '') : 'for four') + '</span>' : '') +
      mk(pr.ev, 'Encounter value') + '</span></div></header>';
    // A form's view captions each figure with where it comes from.
    function tg(k) { return o.tag ? o.tag('fig', k) : ''; }
    // The full block's figure names open their rules; a hover card's do not.
    var lab = function (slug, l) { return o.compact ? l : term(o.ref, slug, l); };
    h += '<div class="sbx-strip">' + cell(lab('size', 'Size'), esc(c.size), tg('size')) + cell(lab('speed', 'Speed'), figure(c.speed), tg('speed')) +
      cell('Stamina', figure(c.stamina) + mk(pr.stamina, 'Stamina'), tg('stamina')) + cell(lab('stability', 'Stability'), figure(c.stability), tg('stability')) +
      cell(lab('free-strike', 'Free strike'), figure(freeStrikeNumber(c.free_strike) !== null ? freeStrikeNumber(c.free_strike) : c.free_strike) + mk(pr.free_strike, 'Free strike'), tg('free_strike')) + '</div>';
    h += '<div class="sbx-strip sbx-chars">' + CHARS.map(function (k) { return cell(cap(k), signed(c[k]), tg(k)); }).join('') + '</div>';
    if (o.compact) {
      // A hover card names the creature's signature ability; the shared card's
      // looks restyle .sbx-sig from outside, so it carries no colour here.
      var sig = c.abilities.filter(function (a) { return a.type === 'signature'; })[0] || c.abilities[0];
      if (sig && sig.name) h += '<p class="sbx-sig"><span class="sbx-sig-k">Signature</span> ' + esc(sig.name) + '</p>';
      return h + '</article>';
    }
    var lines = [], R = o.ref;
    if (c.immunities.length) lines.push('<b>' + term(R, 'damage-immunity', 'Immunities') + '</b> ' + text(c.immunities.join(', '), R));
    if (c.weaknesses.length) lines.push('<b>' + term(R, 'damage-weakness', 'Weaknesses') + '</b> ' + text(c.weaknesses.join(', '), R));
    if (c.winded !== null) lines.push('<b>' + term(R, 'winded', 'Winded') + '</b> at ' + esc(c.winded) + ' Stamina');
    if (c.movement.length) lines.push('<b>Movement</b> ' + movementHtml(c.movement, R));
    if (c.with_captain) lines.push('<b>' + term(R, 'captain', 'With a captain') + '</b> ' + marks(text(c.with_captain, R), R));
    if (lines.length) h += '<p class="sbx-line">' + lines.join(' <span class="sbx-dot">·</span> ') + '</p>';
    c.traits.forEach(function (t, i) {
      h += abilityHtml({ name: t.name, type: 'trait', label: 'Trait', description: t.description }, o, 't' + i);
    });
    c.abilities.forEach(function (a, i) { h += abilityHtml(a, o, 'a' + i); });
    if (c.villain_actions.length) {
      h += '<h4 class="sbx-sec">Villain actions</h4>';
      c.villain_actions.forEach(function (v, i) {
        h += abilityHtml(villainAbility(v, i), o, 'v' + i);
      });
    }
    if (!c.traits.length && !c.abilities.length) {
      h += '<p class="sbx-empty">No abilities yet.</p>';
    }
    return h + (o.key ? keyHtml(seen) : '') + '</article>';
  }

  // monsterWhere is where Foundry keeps a matched monster, with the few
  // numbers it reported, for the match line.
  function monsterWhere(m) {
    var bits = [m.pack ? m.pack + ' compendium' : 'An actor in the world'];
    if (m.level) bits.push('Level ' + m.level);
    if (m.organization) bits.push(m.organization);
    if (m.role) bits.push(m.role);
    if (m.ev) bits.push('EV ' + m.ev);
    return bits.join(' \u00b7 ');
  }

  // matchSearchHtml is "Match another": a search of Foundry's monsters.
  function matchSearchHtml(sr) {
    var h = '<div class="sbx-fvtt-search">' +
      '<label class="sbx-fvtt-hint" for="sbx-fvtt-q">Find a monster in Foundry</label>' +
      '<input id="sbx-fvtt-q" type="search" class="sbx-fvtt-q" data-sbx-match-q value="' + esc(sr.q || '') + '" autocomplete="off" placeholder="Part of its name">';
    if (sr.loading) h += '<p class="sbx-fvtt-hint" role="status">Searching&hellip;</p>';
    else if (sr.error) h += '<p class="sbx-msg is-error" role="alert">' + esc(sr.error) + '</p>';
    else if (sr.results && !sr.results.length) h += '<p class="sbx-fvtt-hint" role="status">No monster in Foundry has that in its name.</p>';
    else if (sr.results) {
      h += '<ul class="sbx-fvtt-hits">';
      sr.results.forEach(function (m, i) {
        h += '<li><button type="button" class="btn-ghost btn-sm sbx-fvtt-hit" data-sbx-match="pick" data-sbx-i="' + i + '">' + esc(m.name) +
          '<span class="sbx-fvtt-hint">' + esc(monsterWhere(m)) + '</span></button></li>';
      });
      h += '</ul>';
    }
    return h + '<button type="button" class="sbx-link" data-sbx-match="close">Cancel</button></div>';
  }

  // matchHtml is which monster in Foundry this page is (Chronicle matches
  // each creature page to Foundry's monster of the same name) and whose
  // numbers play. mt.data is the page's match from Chronicle, null while it
  // loads or when Chronicle has no matching.
  function matchHtml(mt) {
    var m = mt && mt.data;
    if (!m) return mt && mt.error ? '<p class="sbx-msg is-error" role="alert">' + esc(mt.error) + '</p>' : '';
    var mon = m.monster || {};
    var busy = mt.saving ? ' disabled' : '';
    var other = '<button type="button" class="sbx-link" data-sbx-match="search"' + busy + '>Match another</button>';
    var h = '<div class="sbx-fvtt-match" data-sbx-match-state="' + esc(m.state) + '">';
    if (m.state === 'not_reported') {
      h += '<p class="sbx-fvtt-hint">Foundry hasn&rsquo;t sent its monster list yet, so this page plays with its own numbers.</p>';
    } else if (m.state === 'none') {
      h += '<p class="sbx-fvtt-hint">No monster in Foundry has this name, so Foundry makes this creature from this page.</p>' +
        '<p class="sbx-fvtt-links"><button type="button" class="sbx-link" data-sbx-match="search"' + busy + '>Match a monster in Foundry</button></p>';
    } else if (m.state === 'suggested') {
      h += '<p class="sbx-fvtt-line"><span class="sbx-chip is-maybe">Looks like Foundry&rsquo;s ' + esc(mon.name) + '</span></p>' +
        '<p class="sbx-fvtt-hint">' + esc(monsterWhere(mon)) + '</p>' +
        '<p class="sbx-fvtt-links"><button type="button" class="btn-primary btn-sm" data-sbx-match="confirm"' + busy + '>Match</button>' +
        '<button type="button" class="btn-secondary btn-sm" data-sbx-match="notsame"' + busy + '>Not the same</button></p>';
    } else {
      var missing = m.state === 'missing';
      h += '<p class="sbx-fvtt-line"><span class="sbx-chip ' + (missing ? 'is-maybe">Foundry no longer has ' : 'is-ok">Matched to Foundry&rsquo;s ') + esc(mon.name) + '</span></p>' +
        (missing ? '<p class="sbx-fvtt-hint">Until it is back, this page plays with its own numbers.</p>' : '<p class="sbx-fvtt-hint">' + esc(monsterWhere(mon)) + '</p>') +
        '<fieldset class="sbx-fvtt-use"><legend>In play, use</legend>' +
        '<label><input type="radio" name="sbx-fvtt-use" value="foundry" data-sbx-match-use' + (m.use === 'foundry' ? ' checked' : '') + busy + '> Foundry&rsquo;s numbers</label>' +
        '<label><input type="radio" name="sbx-fvtt-use" value="page" data-sbx-match-use' + (m.use === 'page' ? ' checked' : '') + busy + '> This page&rsquo;s numbers (for a house-ruled ' + esc(mon.name) + ')</label>' +
        '</fieldset>' +
        (!m.useChosen && m.inPlay ? '<p class="sbx-fvtt-hint">Foundry already has this creature from this page, so the page&rsquo;s numbers keep playing until you switch.</p>' : '') +
        '<p class="sbx-fvtt-links"><button type="button" class="sbx-link" data-sbx-match="notsame"' + busy + '>Not the same monster</button>' + other + '</p>';
    }
    if (mt.search && mt.search.open) h += matchSearchHtml(mt.search);
    if (mt.error) h += '<p class="sbx-msg is-error" role="alert">' + esc(mt.error) + '</p>';
    return h + '</div>';
  }

  // playsFoundry says the page is matched and Foundry's numbers play, so
  // nothing on it is sent to or from Foundry.
  function playsFoundry(mt) {
    var m = mt && mt.data;
    return !!(m && m.state === 'matched' && m.use === 'foundry');
  }

  // foundryHtml is the director's "In Foundry" box: what Foundry sent back and
  // whether it may. Chronicle owns the stat block; Foundry owns only current
  // Stamina and conditions, and sends them only while the toggle is on (the
  // page's `foundry` system state, read by the Chronicle Sync module).
  // state.sendBack is true, false, or null while unknown (toggle disabled).
  function foundryHtml(f, state) {
    var st = state || {};
    var max = num(f.stamina);
    var cur = num(f.stamina_current);
    var conds = parseJSON(f.conditions_json, []);
    if (!Array.isArray(conds)) conds = [];
    conds = conds.filter(function (c) { return typeof c === 'string' && c; }).map(function (c) {
      return cap(c.replace(/[-_]+/g, ' '));
    });
    var stamina = cur === null ? 'Not sent from Foundry yet' : (cur + (max !== null ? ' / ' + max : ''));
    var on = st.sendBack === true;
    if (playsFoundry(st.match)) {
      return '<section class="sbx-fvtt" aria-label="In Foundry">' +
        '<p class="sbx-sec">In Foundry</p>' + matchHtml(st.match) +
        '<p class="sbx-fvtt-hint">Foundry places its own ' + esc(st.match.data.monster.name) + ' with its own numbers; this page keeps the lore. Nothing on it is sent to Foundry.</p>' +
        (st.error ? '<p class="sbx-msg is-error" role="alert">' + esc(st.error) + '</p>' : '') +
      '</section>';
    }
    return '<section class="sbx-fvtt" aria-label="In Foundry">' +
      '<p class="sbx-sec">In Foundry</p>' + matchHtml(st.match) +
      '<dl class="sbx-fvtt-rows">' +
        '<div><dt>Stamina at the table</dt><dd>' + esc(stamina) + '</dd></div>' +
        '<div><dt>Conditions</dt><dd>' + esc(conds.length ? conds.join(', ') : 'None') + '</dd></div>' +
      '</dl>' +
      '<label class="sbx-fvtt-toggle"><input type="checkbox" data-sbx-fvtt="sendback"' + (on ? ' checked' : '') +
        (st.sendBack === null || st.sendBack === undefined || st.saving ? ' disabled' : '') + '>' +
        '<span><b>Let Foundry send back Stamina and conditions</b>' +
        '<span class="sbx-fvtt-hint">Chronicle owns the stat block. Edits to abilities in Foundry are not sent back. Off until you turn it on.</span></span></label>' +
      '<p class="sbx-fvtt-hint">Foundry makes this creature an NPC actor in its &ldquo;Chronicle: Creatures&rdquo; folder when Sync Creatures is on in the Chronicle Sync module&rsquo;s settings.</p>' +
      (st.error ? '<p class="sbx-msg is-error" role="alert">' + esc(st.error) + '</p>' : '') +
    '</section>';
  }

  // ── Pictures ──────────────────────────────────────────────────────────────

  // A creature's art is its page picture (image_path); its token is the
  // token_image field. Both hold a bare media id: an uploader's link is signed
  // for that one session and expires, while /media/<id> serves any member.
  // Older pages hold a dated path ("2026/03/<id>.jpg"), read the same way.
  var TOKEN_KEY = 'token_image';
  var MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function mediaId(v) {
    var s = String(v == null ? '' : v).split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    return MEDIA_ID.test(s) ? s.toLowerCase() : '';
  }
  function mediaSrc(v) { var id = mediaId(v); return id ? '/media/' + id : ''; }

  // The generic monster token stands in wherever a creature has neither picture.
  var GENERIC_TOKEN = '<svg class="sbx-generic" viewBox="0 0 120 120" role="img" aria-label="Generic monster token">' +
    '<circle cx="60" cy="60" r="58" fill="#3f3a36"/><circle cx="60" cy="60" r="51" fill="#c9b79c"/>' +
    '<circle cx="60" cy="60" r="51" fill="none" stroke="#3f3a36" stroke-width="2" stroke-dasharray="3 5"/>' +
    '<path fill="#3f3a36" d="M36 40 L46 52 L50 36 L56 50 L60 32 L64 50 L70 36 L74 52 L84 40 L80 70 C78 86 70 94 60 94 C50 94 42 86 40 70 Z"/>' +
    '<path fill="#c9b79c" d="M49 64 l9 4 l-9 3z M71 64 l-9 4 l9 3z M52 80 l3 5 l3 -5 l2 5 l2 -5 l3 5 l3 -5z"/></svg>';

  // pictures says what a creature shows where: the page and stat block prefer
  // the art, a token prefers the token, and either falls back to the other,
  // then to the generic token.
  function pictures(entity) {
    var e = entity || {}, f = e.fields_data || e.custom_fields || {};
    var art = mediaId(e.image_path), token = mediaId(f[TOKEN_KEY]);
    return { art: art, token: token, page: art || token, tokenShown: token || art };
  }

  function picHtml(id, label, round) {
    return '<span class="sbx-pic' + (round ? ' is-round' : '') + '">' +
      (id ? '<img src="' + esc(mediaSrc(id)) + '" alt="' + esc(label) + '" loading="lazy">' : GENERIC_TOKEN) + '</span>';
  }

  // ── Compare with the book ─────────────────────────────────────────────────

  // A page copied from the Monsters book keeps the entry's slug here. The field
  // is director-only and has no Foundry path, so it never leaves Chronicle.
  var SOURCE_KEY = 'book_source';
  var CMP_FIELDS = [['level', 'Level'], ['organization', 'Organization'], ['role', 'Role'], ['ev', 'EV'], ['size', 'Size'],
    ['keywords', 'Keywords'], ['stamina', 'Stamina'], ['winded', 'Winded'], ['speed', 'Speed'], ['movement', 'Movement'],
    ['stability', 'Stability'], ['might', 'Might'], ['agility', 'Agility'], ['reason', 'Reason'], ['intuition', 'Intuition'],
    ['presence', 'Presence'], ['free_strike', 'Free strike'], ['immunities', 'Immunities'], ['weaknesses', 'Weaknesses'],
    ['with_captain', 'With a captain']];
  // [normalized key, row label, saved field]
  var CMP_LISTS = [['traits', 'Trait', 'traits'], ['abilities', 'Ability', 'abilities_json'], ['villain_actions', 'Villain action', 'villain_actions_json']];

  function bookSource(fields) {
    var s = fields && fields[SOURCE_KEY];
    return typeof s === 'string' ? s.trim() : '';
  }

  // ── Fights as ─────────────────────────────────────────────────────────────

  // An NPC's page may name the monster the NPC fights as, kept in the page's
  // system state under FIGHTS_AS_KEY, gm half only, so players never learn it:
  // a book monster {from:'book', id, name, stats} with its fields as saved, a
  // creature page {from:'page', id, name}, or a monster in Foundry {from:
  // 'foundry', name, pack} (pack is a compendium label, '' for a world actor).
  // level, organization, role and ev may ride along for the summary line. The
  // Foundry module reads the same state and gives the NPC that stat block.
  var FIGHTS_AS_KEY = 'fights_as';
  var FIGHTS_AS_FROM = { book: 'from the Draw Steel book', page: 'a creature in this campaign', foundry: 'a monster in Foundry' };

  function fightsAs(raw) {
    var v = raw;
    if (typeof v === 'string') {
      try { v = JSON.parse(v); } catch (e) { return null; }
    }
    if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.prototype.hasOwnProperty.call(FIGHTS_AS_FROM, v.from)) return null;
    var name = typeof v.name === 'string' ? v.name.trim().slice(0, 200) : '';
    var id = typeof v.id === 'string' ? v.id.trim() : '';
    if (!name || (v.from !== 'foundry' && !id)) return null;
    var out = { from: v.from, name: name, id: id, pack: typeof v.pack === 'string' ? v.pack.trim() : '' };
    if (v.from === 'book' && v.stats && typeof v.stats === 'object' && !Array.isArray(v.stats)) out.stats = v.stats;
    ['level', 'ev'].forEach(function (k) { if (num(v[k]) !== null) out[k] = num(v[k]); });
    ['organization', 'role'].forEach(function (k) { if (typeof v[k] === 'string' && v[k].trim()) out[k] = v[k].trim(); });
    return out;
  }

  // fightsAsSummary is the short line a picker row and a Foundry choice show:
  // "Level 1 Platoon Brute · EV 6". Leaders and solos have no role.
  function fightsAsSummary(x) {
    var o = x || {}, org = slug(o.organization);
    var parts = [];
    if (num(o.level) !== null) parts.push('Level ' + num(o.level));
    if (org) parts.push(cap(org));
    if (o.role && !/^(leader|solo)$/.test(org)) parts.push(cap(slug(o.role)));
    var s = parts.join(' ');
    return num(o.ev) !== null ? (s ? s + ' · ' : '') + 'EV ' + num(o.ev) : s;
  }

  function shown(v) {
    if (Array.isArray(v)) return v.join(', ');
    return v === null || v === undefined ? '' : String(v);
  }

  // canon makes two items comparable however they were saved: keys sorted,
  // empty values dropped, so the editor's key order or an empty effect never
  // reads as a change.
  function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      var out = {};
      Object.keys(v).sort().forEach(function (k) {
        var x = v[k];
        if (x === '' || x === null || x === undefined || (Array.isArray(x) && !x.length)) return;
        out[k] = canon(x);
      });
      return out;
    }
    return v;
  }

  // sameItem compares a page's item with the book's. What the editor adds to
  // one is no difference: its marks for what follows the formula, and the power
  // roll it fills in where the book's entry has none.
  function sameItem(a, b) {
    function bare(x) { var y = canon(x); delete y.auto_damage; delete y.auto_roll; if (!b.power_roll) delete y.power_roll; return JSON.stringify(y); }
    return bare(a) === bare(b);
  }

  function itemText(a) {
    var bits = [];
    if (a.type && KIND[a.type]) bits.push(KIND[a.type]);
    if (a.distance) bits.push(String(a.distance));
    if (a.tier1 || a.tier2 || a.tier3) bits.push([a.tier1, a.tier2, a.tier3].map(shown).join(' / '));
    var words = a.effect || a.description || a.trigger || '';
    if (words) bits.push(String(words));
    return { name: String(a.name || ''), text: bits.join(' · ') };
  }

  // bookDiffs lists every field where the page and the book entry disagree.
  // List items pair by position, so a renamed ability reads as changed, not as
  // one removed and one added.
  function bookDiffs(fields, book) {
    var p = normalize(fields), b = normalize(book), out = [];
    CMP_FIELDS.forEach(function (f) {
      var x = shown(p[f[0]]), y = shown(b[f[0]]);
      if (x !== y) out.push({ id: f[0], label: f[1], mine: x, book: y });
    });
    CMP_LISTS.forEach(function (l) {
      var mine = p[l[0]] || [], theirs = b[l[0]] || [], n = Math.max(mine.length, theirs.length);
      for (var i = 0; i < n; i++) {
        var a = mine[i], c = theirs[i];
        if (a && c && sameItem(a, c)) continue;
        out.push({ id: l[0] + ':' + i, label: l[1] + ' ' + (i + 1), mine: a ? itemText(a) : null, book: c ? itemText(c) : null, list: l[0], i: i });
      }
    });
    return out;
  }

  // takeBook is the saved-field patch that makes the page match the book for
  // the given differences. Taking a whole list's items replaces that list.
  function takeBook(fields, book, diffs) {
    var p = normalize(fields), b = normalize(book), bf = toFields(b), patch = {}, lists = {};
    diffs.forEach(function (d) {
      if (!d.list) { patch[d.id] = bf[d.id]; return; }
      (lists[d.list] = lists[d.list] || []).push(d.i);
    });
    CMP_LISTS.forEach(function (l) {
      var idx = lists[l[0]];
      if (!idx) return;
      var mine = (p[l[0]] || []).slice(), theirs = b[l[0]] || [];
      // Highest first, so removing one doesn't shift the next.
      idx.sort(function (x, y) { return y - x; }).forEach(function (i) {
        if (theirs[i]) mine[i] = theirs[i]; else mine.splice(i, 1);
      });
      patch[l[2]] = JSON.stringify(mine.filter(Boolean).slice(0, MAX_LIST));
    });
    return patch;
  }

  function cmpCell(v) {
    if (v === null || v === undefined || v === '') return '<span class="sbx-cmp-none">none</span>';
    if (typeof v === 'object') return '<b>' + esc(v.name) + '</b>' + (v.text ? '<br>' + esc(v.text) : '');
    return esc(v);
  }

  // compareHtml is the fold under the banner. state: {book, missing, error,
  // loading, saving, msg, undo}; msg is the widget's own words, never a server's.
  function compareHtml(fields, st) {
    if (st.loading) return '<p class="sbx-cmp-f">Reading the book…</p>';
    if (st.error) return '<p class="sbx-cmp-f is-error" role="alert">Could not read the Draw Steel book. Close this and try again.</p>';
    if (st.missing || !st.book) return '<p class="sbx-cmp-f">This creature is not in the Draw Steel package installed here, so there is nothing to compare.</p>';
    var ds = bookDiffs(fields, st.book.properties || {}), dis = st.saving ? ' disabled' : '';
    var group = st.book.properties && st.book.properties.group;
    var h = '<div class="sbx-cmp-h"><h4 tabindex="-1">' + (ds.length ? ds.length + ' difference' + (ds.length === 1 ? '' : 's') + ' from the book' : 'Same as the book') + '</h4>' +
      '<span class="sbx-cmp-src">' + esc(st.book.name || '') + ', Monsters book' + (group ? ' · ' + esc(group) : '') + '</span><span class="sbx-cmp-sp"></span>' +
      (ds.length > 1 ? '<button type="button" class="btn-secondary btn-sm" data-sbx-cmp="all"' + dis + '>Use the book’s for all</button>' : '') +
      '<button type="button" class="btn-ghost btn-sm" data-sbx-act="compare">Close</button></div>';
    if (ds.length) {
      h += '<div class="sbx-cmp-w"><table class="sbx-cmp-t"><thead><tr><th scope="col">Field</th><th scope="col">This page</th><th scope="col">The book</th><th scope="col"><span class="sbx-sr">Take</span></th></tr></thead><tbody>' +
        ds.map(function (d, n) {
          return '<tr><td class="sbx-cmp-k">' + esc(d.label) + '</td><td class="sbx-cmp-mine">' + cmpCell(d.mine) + '</td><td>' + cmpCell(d.book) + '</td>' +
            '<td class="sbx-cmp-act"><button type="button" class="btn-secondary btn-sm" data-sbx-cmp="' + n + '"' + dis + '>Use the book’s</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      h += '<p class="sbx-cmp-f">Every field matches the book entry.</p>';
    }
    return h + '<p class="sbx-cmp-f' + (st.msgKind === 'error' ? ' is-error' : '') + '" role="status" aria-live="polite">' +
      esc(st.msg || '“Use the book’s” saves that one field to this page straight away. Undo puts it back.') +
      (st.undo && !st.saving ? ' <button type="button" class="btn-ghost btn-sm" data-sbx-cmp="undo">Undo</button>' : '') + '</p>';
  }

  // CSS uses Chronicle's colour tokens, so light and dark follow the site, and
  // stays under .sbx so a hover-card style can restyle it from outside.
  var CSS = [
    '.sbx{--sbx-own:#b45309;background:none;border:0;border-radius:0;padding:0;min-width:0;display:flex;flex-direction:column;gap:12px;color:var(--color-text-body,#374151);font-size:14px;line-height:1.5}',
    '.dark .sbx{--sbx-own:#fbbf24}',
    '.sbx-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '.sbx-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;align-items:flex-start}',
    '.sbx-title{min-width:0}',
    '.sbx-name{margin:0;font-family:var(--annals-head,var(--font-heading,inherit));font-size:20px;font-weight:600;line-height:1.2;color:var(--color-text-primary,#111827);overflow-wrap:anywhere}',
    '.sbx-kw{margin:2px 0 0;font-size:14px;font-style:italic;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-dot{font-style:normal}',
    '.sbx-rank{display:flex;flex-direction:column;align-items:flex-end;text-align:right;font-size:14px;font-weight:600;color:var(--color-text-primary,#111827);font-variant-numeric:tabular-nums}',
    '.sbx-ev{display:block}',
    '.sbx-strip{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px 24px;padding-top:12px;border-top:var(--shape-rule,1px) solid var(--color-border,#e5e7eb)}',
    '.sbx-strip.sbx-chars{padding-top:0;border-top:0}',
    '.sbx-cell{display:flex;flex-direction:column;align-items:flex-start;min-width:0}',
    '.sbx-v{font-size:18px;line-height:1.2;font-weight:700;color:var(--color-text-primary,#111827);font-variant-numeric:tabular-nums;text-align:left;overflow-wrap:anywhere}',
    '.sbx-l{font-size:11px;line-height:1.4;text-transform:uppercase;letter-spacing:.08em;color:var(--color-text-muted,#646b78)}',
    '.sbx-mark{margin-left:.3em;font-size:.72em;font-weight:400;vertical-align:.08em;color:var(--color-text-muted,#646b78);cursor:help}',
    '.sbx-key{margin:0;display:flex;flex-wrap:wrap;gap:4px 16px;padding-top:8px;border-top:var(--shape-rule,1px) solid var(--color-border,#e5e7eb);font-size:12.5px;color:var(--color-text-muted,#646b78)}',
    '.sbx-key i{font-size:.8em;margin-right:.45em}',
    '.sbx-line,.sbx-eff,.sbx-empty{margin:0}',
    '.sbx-line b,.sbx-eff b{font-weight:600;color:var(--color-text-primary,#111827)}',
    '.sbx-empty{color:var(--color-text-secondary,#4b5563)}',
    '.sbx-sec{margin:8px 0 0;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--color-accent-link,var(--color-accent,#6366f1))}',
    '.sbx-ab{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:var(--shape-rule,1px) solid var(--color-border,#e5e7eb)}',
    '.sbx-ab-top{display:flex;gap:4px 12px;align-items:baseline;flex-wrap:wrap}',
    '.sbx-ab-name{margin:0;font-size:16px;font-weight:600;line-height:1.3;color:var(--color-text-primary,#111827)}',
    '.sbx-kind{margin-left:auto;font-size:12.5px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-meta{margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 16px;font-size:14px}',
    '.sbx-meta dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--color-text-muted,#646b78)}',
    '.sbx-meta dd{margin:0}',
    '.sbx-roll{margin:2px 0 0;font-weight:600;color:var(--color-text-primary,#111827);display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}',
    '.sbx-odds{font-size:12.5px;font-weight:400;color:var(--color-text-secondary,#4b5563);font-variant-numeric:tabular-nums;cursor:help}',
    '.sbx-tiers{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}',
    '.sbx-tiers li{display:grid;grid-template-columns:56px 1fr;gap:8px;align-items:baseline}',
    '.sbx-t{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--color-text-secondary,#4b5563);background:var(--color-bg-tertiary,#f3f4f6);border-radius:var(--shape-r-tag,4px);text-align:center;padding:1px 0}',
    '.sbx--compact{padding:12px 14px;gap:8px}',
    '.sbx--compact .sbx-name{font-size:17px}',
    '.sbx--compact .sbx-strip{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 12px}',
    '.sbx--compact .sbx-rank{flex-basis:100%;align-items:flex-start;text-align:left}',
    '.sbx--compact .sbx-strip:not(.sbx-chars){padding-top:8px}',
    '.sbx--compact .sbx-v{font-size:16px}',
    '.sbx-ev-n{font-weight:400;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-term{text-decoration:underline dotted;text-underline-offset:3px;cursor:help;border-radius:var(--shape-r-tag,4px)}',
    '.sbx-term:hover,.sbx-term:focus-visible{background:rgb(var(--color-accent-rgb, 99 102 241) / .12)}',
    '.sbx-rollb{display:inline-flex;gap:4px;align-items:center;border:var(--shape-edge,1px) solid rgb(var(--color-accent-rgb, 99 102 241) / .4);background:rgb(var(--color-accent-rgb, 99 102 241) / .1);color:var(--color-accent-link,var(--color-accent,#6366f1));border-radius:var(--shape-r-small,6px);padding:1px 8px;font:inherit;font-size:12px;font-weight:600;line-height:1.6;font-variant-numeric:tabular-nums;cursor:pointer;transition:background-color var(--dur-micro,120ms)}',
    '.sbx-rollb::before{content:"⚂";font-family:system-ui,sans-serif;font-size:13px}',
    '.sbx-rollb:hover{background:rgb(var(--color-accent-rgb, 99 102 241) / .2)}',
    '.sbx-rollb:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px}',
    '.ds-statblock-panel{margin-top:12px}',
    '.sbx-wrap{display:flex;flex-direction:column;gap:12px}',
    '.sbx-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between}',
    '.sbx-bar-l{font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-bar-r,.sbx-pub-acts{display:inline-flex;gap:4px;flex-wrap:wrap;margin:0}',
    '.sbx-bar-r{gap:4px 14px;align-items:center}',
    // While the docked editor is open, the bar says the stat block is being edited.
    '.sbx-live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-live::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--color-accent,#6366f1)}',
    '.sbx-soon{margin-top:8px;font-size:14px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-word{display:inline-flex;align-items:center;min-height:32px;border:0;background:none;box-shadow:none;padding:0;font:inherit;font-size:14px;font-weight:500;color:var(--color-accent-link,var(--color-accent,#6366f1));cursor:pointer;text-decoration:underline;text-decoration-color:transparent;text-underline-offset:3px;transition:text-decoration-color var(--dur-micro,120ms)}',
    '.sbx-word:hover,.sbx-word:focus-visible{text-decoration-color:currentColor}',
    '.sbx-word:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px;border-radius:var(--shape-r-tag,4px)}',
    '@media (pointer:coarse){.sbx-word{min-height:44px}}',
    '@keyframes sbx-arrive{from{opacity:0}to{opacity:1}}',
    '.ds-statblock-panel.is-arriving{animation:sbx-arrive var(--dur-standard,200ms) var(--ease-out,cubic-bezier(.16,1,.3,1)) both}',
    'html[data-motion="off"] .ds-statblock-panel.is-arriving,html[data-motion="calm"] .ds-statblock-panel.is-arriving,html[data-cz-reduce] .ds-statblock-panel.is-arriving,html[data-view-motion="calm"] .ds-statblock-panel.is-arriving{animation:none}',
    '@media (prefers-reduced-motion:reduce){.ds-statblock-panel.is-arriving{animation:none}}',
    '.sbx-mal{margin-top:12px}',
    '.sbx-mal-body{display:grid;grid-template-rows:0fr;transition:grid-template-rows var(--dur-standard,200ms) var(--ease-out,cubic-bezier(.16,1,.3,1))}',
    '.sbx-mal-body.is-open{grid-template-rows:1fr}',
    '.sbx-mal-in{min-height:0;overflow:hidden;visibility:hidden;transition:visibility 0s linear var(--dur-standard,200ms)}',
    '.sbx-mal-body.is-open .sbx-mal-in{visibility:visible;transition-delay:0s}',
    '.sbx-mal-h{margin:12px 0 4px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--color-text-secondary,#4b5563)}',
    '@media (prefers-reduced-motion:reduce){.sbx-mal-body,.sbx-mal-in{transition:none}}',
    'html[data-motion="off"] .sbx-mal-body,html[data-motion="calm"] .sbx-mal-body,html[data-cz-reduce] .sbx-mal-body,html[data-view-motion="calm"] .sbx-mal-body,html[data-motion="off"] .sbx-mal-in,html[data-motion="calm"] .sbx-mal-in,html[data-cz-reduce] .sbx-mal-in,html[data-view-motion="calm"] .sbx-mal-in{transition:none}',
    '.sbx-pub{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);background:var(--color-bg-tertiary,#f3f4f6);font-size:14px}',
    '.sbx-msg{font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-msg:empty{display:none}',
    // A practice roll's line stays in view however far down the press was,
    // flush across the host's block in its colour; the host names both.
    '.sbx-practice>.sbx-msg.sbx-msg{position:sticky;bottom:0;z-index:1;margin:0 calc(-1 * var(--cf-pad-x,0px));padding:8px var(--cf-pad-x,0px);font-weight:600;color:var(--color-text-primary,#111827);background:var(--cf-bg,var(--color-bg-primary,#f9fafb));border-top:1px solid color-mix(in srgb,var(--color-text-primary,#111827) 16%,transparent)}',
    '.sbx-prac-note{font-size:12px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-strip.sbx-strip-hero{grid-template-columns:repeat(2,minmax(0,1fr))}',
    // Variants are rows on the page under a tab, not a box: hairlines, quiet
    // words and the theme tokens only, so a style kit and the campaign's
    // colour restyle them like the rest of the page.
    '.sbx-var{margin-top:16px;display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--color-text-body,#374151)}',
    '.sbx-var-tab{margin:0;align-self:flex-start;font-size:12px;font-weight:600;font-variant:small-caps;letter-spacing:.06em;text-transform:lowercase;color:var(--color-text-secondary,#4b5563);padding:0 8px 2px 0;border-bottom:1px solid var(--color-border,#e5e7eb);border-right:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-var-line{margin:0}',
    '.sbx-var a,.sbx-quiet{color:var(--color-accent-link,var(--color-accent,#6366f1))}',
    '.sbx-quiet{background:none;border:0;padding:0 2px;font:inherit;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px}',
    '.sbx-quiet:hover{text-decoration-style:solid}',
    '.sbx-quiet:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px}',
    '.sbx-var-acts{margin:0;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center}',
    '.sbx-var-fold{border-top:1px solid var(--color-border,#e5e7eb);padding-top:8px;display:flex;flex-direction:column;gap:8px}',
    '.sbx-var-q{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center}',
    '.sbx-var-q legend{float:left;margin-right:10px;font-size:12px;font-variant:small-caps;letter-spacing:.06em;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-var-q input[type=radio],.sbx-var-q input[type=checkbox]{accent-color:var(--color-accent,#6366f1)}',
    '.sbx-var-field{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}',
    '.sbx-var input[type=text]{font:inherit;color:inherit;background:transparent;border:0;border-bottom:1px solid var(--color-border,#e5e7eb);padding:2px 0;min-width:10em}',
    '.sbx-var input[type=text]:focus{outline:none;border-bottom-color:var(--color-accent,#6366f1)}',
    '.sbx-var-row{display:grid;grid-template-columns:minmax(7em,auto) auto 1fr;gap:10px;align-items:baseline;padding:4px 0;border-top:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-var-src .sbx-var-row:first-child{border-top:0}',
    '.sbx-var-s{color:var(--color-text-secondary,#4b5563);font-size:12px;display:flex;flex-wrap:wrap;gap:4px 10px}',
    '.sbx-var-s.is-recipe{color:var(--color-accent-link,var(--color-accent,#6366f1))}',
    '.sbx-var-msg{margin:0;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-var-msg:empty{display:none}',
    '.sbx-var-msg.is-error{color:var(--color-danger,#dc2626)}',
    '@media (max-width:640px){.sbx-var-row{grid-template-columns:1fr auto}.sbx-var-row .sbx-var-s{grid-column:1 / -1}}',
    '.sbx-msg.is-ok{color:#15803d}.sbx-msg.is-error{color:#b91c1c}',
    '.dark .sbx-msg.is-ok{color:#4ade80}.dark .sbx-msg.is-error{color:#f87171}',
    // After the dark colours: a practice roll line reads in the ink.
    '.sbx-practice>.sbx-msg.sbx-msg{color:var(--color-text-primary,#111827)}',
    '.sbx-start{gap:8px}',
    'p.sbx-quiet{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px;color:var(--color-text-secondary,#4b5563);text-decoration:none;cursor:auto}',
    'p.sbx-quiet b{color:var(--color-text-body,#374151);font-weight:600}',
    '.sbx-fa-undo{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px}',
    '.sbx-fa{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:15px;color:var(--color-text-body,#374151)}',
    '.sbx-fa b{font-weight:600;color:var(--color-text-primary,#111827)}',
    '.sbx-fa-src{color:var(--color-text-secondary,#4b5563)}',
    '.sbx-fa-acts{display:inline-flex;flex-wrap:wrap;gap:4px 14px;margin-left:8px}',
    '.sbx-fa-note{margin:0;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-fa-note b{font-weight:600;color:var(--color-text-body,#374151)}',
    '.sbx-pick{display:flex;flex-direction:column;gap:12px;padding:20px 4px 4px}',
    '.sbx-pick-top{display:flex;align-items:center;justify-content:space-between;gap:12px}',
    '.sbx-pick-h{margin:0;font-size:18px;font-weight:600;color:var(--color-text-primary,#111827)}',
    '.sbx-pick-tabs{display:flex;flex-wrap:wrap;gap:2px;border-bottom:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-pick-tab{font-size:12px;letter-spacing:.08em;text-transform:uppercase}',
    '.sbx-pick-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}',
    '.sbx-pick-row{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;min-height:44px;padding:10px 12px;border:0;border-bottom:1px solid var(--color-border,#e5e7eb);border-left:3px solid transparent;background:none;text-align:left;font:inherit;font-size:15px;color:var(--color-text-primary,#111827);cursor:pointer;transition:background-color var(--dur-micro,120ms)}',
    '.sbx-pick-row b{font-weight:500}',
    '.sbx-pick-row span{font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-pick-row:hover{background:var(--color-bg-tertiary,#f3f4f6)}',
    '.sbx-pick-row.is-on{border-left-color:var(--color-accent,#6366f1);background:color-mix(in srgb,var(--color-accent,#6366f1) 10%,transparent)}',
    '.sbx-pick-row:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:-2px}',
    '.sbx-pick-li-note{padding:10px 12px;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-pick-note{margin:0;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-pick-msg{margin:0;font-size:13px;color:#b91c1c}.sbx-pick-msg:empty{display:none}.dark .sbx-pick-msg{color:#f87171}',
    'p.sbx-quiet .sbx-word{font-size:13px}',
    '.sbx-sig{margin:0;font-size:13px;font-weight:600}',
    '.sbx-sig-k{font-weight:400;text-transform:uppercase;letter-spacing:.06em;font-size:11px;opacity:.75;margin-right:4px}',
    '.sbx-fvtt{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);background:var(--color-card-bg,#fff);font-size:14px;color:var(--color-text-body,#374151)}',
    '.sbx-fvtt .sbx-sec{margin:0}',
    '.sbx-fvtt-rows{margin:0;display:flex;flex-direction:column;gap:2px}',
    '.sbx-fvtt-rows div{display:flex;justify-content:space-between;gap:12px;padding:4px 0;border-bottom:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-fvtt-rows dt{color:var(--color-text-secondary,#4b5563)}',
    '.sbx-fvtt-rows dd{margin:0;font-weight:600;color:var(--color-text-primary,#111827);font-variant-numeric:tabular-nums;text-align:right}',
    '.sbx-play{display:flex;flex-direction:column;gap:4px;padding:10px 14px;margin:0 0 10px;border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);background:var(--color-card-bg,#fff);font-size:14px;color:var(--color-text-body,#374151)}',
    '.sbx-play .sbx-sec{margin:0}',
    '.sbx-play-row{display:flex;align-items:center;gap:6px;min-height:36px}',
    '.sbx-play-k{flex:1;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-play-v{min-width:4.5em;text-align:center;font-weight:600;color:var(--color-text-primary,#111827);font-variant-numeric:tabular-nums}',
    '.sbx-play-b{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border:1px solid transparent;border-radius:var(--shape-r-ctl,8px);background:none;font:inherit;font-size:18px;line-height:1;color:var(--color-text-secondary,#4b5563);cursor:pointer}',
    '.sbx-play-b:hover,.sbx-play-b:focus-visible{border-color:var(--color-border,#e5e7eb);color:var(--color-text-primary,#111827)}',
    '.sbx-play-b:disabled{opacity:.4;cursor:default;border-color:transparent}',
    '.sbx-play-c{text-align:right;color:var(--color-text-primary,#111827)}',
    '.sbx-cond-pick{display:flex;flex-wrap:wrap;gap:6px;padding:4px 0 2px}',
    '.sbx-cond{border:var(--shape-edge,1px) solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-small,6px);background:none;padding:2px 10px;min-height:32px;font:inherit;font-size:13px;color:var(--color-text-secondary,#4b5563);cursor:pointer;transition:background-color var(--dur-micro,120ms),border-color var(--dur-micro,120ms)}',
    '.sbx-cond:hover{border-color:var(--color-text-muted,#9ca3af);color:var(--color-text-primary,#111827)}',
    '.sbx-cond[aria-pressed="true"]{border-color:var(--color-accent,#6366f1);background:rgb(var(--color-accent-rgb, 99 102 241) / .12);color:var(--color-accent-link,var(--color-accent,#6366f1));font-weight:600}',
    '.sbx-cond:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px}',
    '.sbx-cond:disabled{opacity:.6;cursor:default}',
    '.sbx-fvtt-toggle{display:flex;gap:10px;align-items:flex-start;cursor:pointer}',
    '.sbx-fvtt-toggle input{margin-top:3px;accent-color:var(--color-accent,#6366f1)}',
    '.sbx-fvtt-toggle b{color:var(--color-text-primary,#111827);font-weight:600;display:block}',
    '.sbx-fvtt-hint{display:block;margin:0;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-fvtt-match{display:flex;flex-direction:column;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-fvtt-line,.sbx-fvtt-links{margin:0;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}',
    '.sbx-fvtt .sbx-chip{display:inline-block;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600}',
    '.sbx-fvtt .sbx-chip.is-ok{background:rgba(16,185,129,.15);color:var(--color-success-text,#065f46)}',
    '.sbx-fvtt .sbx-chip.is-maybe{background:rgba(245,158,11,.18);color:var(--color-warning-text,#92400e)}',
    '.dark .sbx-fvtt .sbx-chip.is-ok{color:#6ee7b7}.dark .sbx-fvtt .sbx-chip.is-maybe{color:#fcd34d}',
    '.sbx-fvtt-use{margin:0;border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);padding:8px 12px;display:flex;flex-direction:column;gap:6px}',
    '.sbx-fvtt-use legend{font-size:13px;font-weight:600;padding:0 4px;color:var(--color-text-primary,#111827)}',
    '.sbx-fvtt-use label{display:flex;gap:8px;align-items:center;cursor:pointer}',
    '.sbx-fvtt-use input{accent-color:var(--color-accent,#6366f1)}',
    '.sbx-fvtt-search{display:flex;flex-direction:column;gap:6px}',
    '.sbx-fvtt-q{font:inherit;padding:6px 10px;border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);background:var(--color-input-bg,var(--color-card-bg,#fff));color:var(--color-text-primary,#111827)}',
    '.sbx-fvtt-hits{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:240px;overflow:auto}',
    '.sbx-fvtt-hit{width:100%;text-align:left;display:flex;flex-direction:column;align-items:flex-start;gap:2px}',
    '.sbx-head.has-pic{flex-wrap:nowrap;align-items:center}',
    '.sbx-head.has-pic .sbx-title{flex:1}',
    '.sbx-pic{flex:0 0 72px;width:72px;height:72px;border-radius:var(--shape-r-panel,12px);overflow:hidden;background:var(--color-bg-tertiary,#f3f4f6);box-shadow:0 0 0 1px var(--color-border,#e5e7eb)}',
    '.sbx-pic.is-round{border-radius:50%;box-shadow:none;background:none}',
    '.sbx-pic img,.sbx-pic svg{display:block;width:100%;height:100%;object-fit:cover}',
    '.sbx-src{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;padding:8px 12px;border-radius:var(--shape-r-ctl,8px);background:rgb(var(--color-accent-rgb, 99 102 241) / .08);font-size:13px}',
    '.sbx-src-t{flex:1 1 240px;min-width:0}',
    '.sbx-cmp{border:1px solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-ctl,8px);overflow:hidden;background:var(--color-card-bg,#fff);font-size:13px}',
    '.sbx-cmp-h{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 12px;background:var(--color-bg-tertiary,#f3f4f6)}',
    '.sbx-cmp-h h4{margin:0;font-size:14px;font-weight:600;color:var(--color-text-primary,#111827)}',
    '.sbx-cmp-src{font-size:12px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-cmp-sp{flex:1}',
    '.sbx-cmp-w{overflow-x:auto}',
    '.sbx-cmp-t{width:100%;border-collapse:collapse}',
    '.sbx-cmp-t th,.sbx-cmp-t td{text-align:left;vertical-align:top;padding:6px 10px;border-top:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-cmp-t th{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-cmp-k{font-weight:600;white-space:nowrap;color:var(--color-text-primary,#111827)}',
    '.sbx-cmp-mine{background:rgba(245,158,11,.10)}',
    '.sbx-cmp-act{text-align:right;white-space:nowrap}',
    '.sbx-cmp-none{font-style:italic;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-cmp-f{margin:0;padding:8px 12px;border-top:1px solid var(--color-border,#e5e7eb);font-size:12.5px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-cmp-f.is-error{color:#b91c1c}.dark .sbx-cmp-f.is-error{color:#f87171}',
    '@media (max-width:640px){.sbx-cmp-t thead{display:none}.sbx-cmp-t tr{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--color-border,#e5e7eb)}.sbx-cmp-t td{border-top:0}.sbx-cmp-k,.sbx-cmp-act{grid-column:1/-1}.sbx-cmp-act{text-align:left}.sbx-cmp-mine::before{content:"This page";display:block;font-size:11px;color:var(--color-text-secondary,#4b5563)}.sbx-cmp-t td:nth-child(3)::before{content:"The book";display:block;font-size:11px;color:var(--color-text-secondary,#4b5563)}}',
    '.sbx-forms{display:flex;flex-wrap:wrap;gap:2px;align-items:flex-end;border-bottom:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-tab{display:inline-flex;gap:8px;align-items:center;border:0;border-bottom:2px solid transparent;background:none;padding:8px 12px 6px;min-height:36px;font-size:13px;font-weight:600;color:var(--color-text-secondary,#4b5563);cursor:pointer;white-space:nowrap}',
    '.sbx-tab:hover{color:var(--color-text-primary,#111827)}',
    '.sbx-tab{transition:color var(--dur-micro,120ms)}',
    '.sbx-tab[aria-selected="true"]{color:var(--color-text-primary,#111827);border-bottom-color:var(--color-accent,#6366f1)}',
    '.sbx-tab:focus-visible,.sbx-forms-add:focus-visible,.sbx-link:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px}',
    '.sbx-tab-n{font-size:11px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-tab-hid{font-size:11px;opacity:.7}',
    '.sbx-forms-add{border:1px dashed var(--color-border,#d1d5db);background:none;color:var(--color-text-secondary,#4b5563);border-radius:var(--shape-r-small,6px);padding:4px 10px;margin:0 0 4px 8px;min-height:32px;font-size:13px;cursor:pointer;white-space:nowrap}',
    '.sbx-forms-add:hover{color:var(--color-accent-link,var(--color-accent,#6366f1));border-color:var(--color-accent,#6366f1)}',
    '.sbx-formnote{display:flex;flex-direction:column;gap:6px;font-size:14px}',
    '.sbx-formnote-h{color:var(--color-text-secondary,#4b5563);font-size:13px}',
    '.sbx-formnote-acts{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:flex-end}',
    '.sbx-fstam{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-fstam select{min-width:200px}',
    '.sbx-dm{margin:0;font-size:13px;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-dm-t{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#b45309;margin-right:4px}',
    '.dark .sbx-dm-t{color:#fbbf24}',
    '.sbx-from{display:block;max-width:100%;margin-top:2px;font-size:11px;color:var(--color-text-muted,#646b78);text-align:left;white-space:normal;overflow-wrap:anywhere}',
    '.sbx-from.is-changed{color:var(--sbx-own);font-weight:600;white-space:normal}',
    '.sbx-chip{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--color-bg-tertiary,#f3f4f6);color:var(--color-text-secondary,#4b5563);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}',
    '.sbx-chip.is-changed{background:rgba(245,158,11,.14);color:var(--sbx-own)}',
    '.sbx-chip.is-new{background:rgb(var(--color-accent-rgb, 99 102 241) / .12);color:var(--color-accent-link,var(--color-accent,#6366f1))}',
    '.sbx-link{border:0;background:none;padding:0;font:inherit;color:var(--color-accent-link,var(--color-accent,#6366f1));text-decoration:underline;text-underline-offset:2px;cursor:pointer}',
    '.sbx-gone{display:flex;flex-direction:column;gap:6px;font-size:14px}',
    '.sbx-gone ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}',
    '.sbx-gone li{display:flex;justify-content:space-between;gap:8px;align-items:baseline;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-gone li>span{text-decoration:line-through;text-decoration-color:rgba(107,114,128,.5)}',
    '@media (max-width:640px){.sbx-head.has-pic{flex-wrap:wrap}.sbx-pic{flex-basis:56px;width:56px;height:56px}}',
    '@media (max-width:640px){.sbx-strip{grid-template-columns:repeat(3,minmax(0,1fr))}.sbx-rank{flex-basis:100%;align-items:flex-start;text-align:left}.sbx-meta{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    // Rules at hand: a tab (small capitals, a hairline under it and up one
    // side) with the drawer hanging from it. Narrow, the tab sits above the
    // block and the drawer drops under it; with room, the tab stands on the
    // block's edge and the drawer opens beside it.
    // A figure's name, a kind of action and a label are rule words too, but
    // quiet ones: their own colour, with only the dotted line to say so.
    '.sbx-l .ds-ref,.sbx-meta dt .ds-ref,.sbx-kind .ds-ref,.sbx-line b .ds-ref{color:inherit;font-weight:inherit}',
    '.sbx-withrah{container-type:inline-size;container-name:sbxrah;display:flex;flex-wrap:wrap;align-items:flex-start}',
    '.sbx-withrah-main{flex:1 1 100%;min-width:0}',
    '.sbx-rah-side{order:-1;flex:1 1 100%;display:flex;flex-direction:column;align-items:flex-end;margin:0 0 10px}',
    '.sbx-rah-tab{background:none;border:0;border-bottom:var(--shape-edge,1px) solid currentColor;border-left:var(--shape-edge,1px) solid currentColor;padding:6px 10px;font:inherit;font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--color-text-primary,#111827);cursor:pointer}',
    '.sbx-rah-tab:hover{color:var(--color-accent-link,var(--color-accent,#6366f1))}',
    '.sbx-rah-tab:focus-visible,.sbx-rah-b:focus-visible{outline:2px solid var(--color-accent,#6366f1);outline-offset:2px}',
    '.sbx-rah{align-self:stretch;margin-top:-1px;padding:12px 14px;border:var(--shape-edge,1px) solid var(--color-border,#e5e7eb);border-radius:var(--shape-r-panel,8px);background:var(--color-card-bg,#fff);display:flex;flex-direction:column;gap:2px}',
    '.sbx-rah[hidden]{display:none}',
    '.sbx-rah-side.is-open .sbx-rah{animation:sbx-rah-in var(--dur-standard,200ms) var(--ease-out,cubic-bezier(.16,1,.3,1)) both}',
    '@keyframes sbx-rah-in{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}',
    'html[data-motion="off"] .sbx-rah-side .sbx-rah,html[data-motion="calm"] .sbx-rah-side .sbx-rah,html[data-cz-reduce] .sbx-rah-side .sbx-rah{animation:none}',
    '@media (prefers-reduced-motion:reduce){.sbx-rah-side .sbx-rah{animation:none}}',
    '.sbx-rah-cap{margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--color-text-secondary,#4b5563)}',
    '.sbx-rah-list{list-style:none;margin:0;padding:0}',
    '.sbx-rah-row{border-bottom:1px solid var(--color-border,#e5e7eb)}',
    '.sbx-rah-row:last-child{border-bottom:0}',
    '.sbx-rah-b{display:block;width:100%;text-align:left;background:none;border:0;padding:8px 0;font:inherit;color:inherit;cursor:pointer}',
    '.sbx-rah-b:disabled{cursor:default;opacity:1}',
    '.sbx-rah-row.is-open .sbx-rah-b,.sbx-rah-b:hover:not(:disabled){color:var(--color-text-primary,#111827)}',
    '.sbx-rah-t{display:flex;gap:8px;align-items:baseline}',
    '.sbx-rah-t b{color:var(--color-text-primary,#111827);font-weight:600}',
    '.sbx-rah-t small{margin-left:auto;font-size:12px;color:var(--color-text-secondary,#4b5563);white-space:nowrap}',
    '.sbx-rah-l{display:block;margin-top:2px;font-size:13px}',
    '.sbx-rah-full{padding:0 0 8px;font-size:13px}',
    '.sbx-rah-full p{margin:0 0 6px}',
    '.sbx-rah-hint{margin:8px 0 0;font-size:12px;color:var(--color-text-secondary,#4b5563)}',
    '@media (pointer:coarse){.sbx-rah-tab,.sbx-rah-b{min-height:44px}}',
    '@container sbxrah (min-width:760px){' +
      '.sbx-withrah-main{flex:1 1 0}' +
      '.sbx-rah-side{order:0;flex:0 0 auto;flex-direction:row;align-items:flex-start;margin:0 0 0 14px}' +
      // Turned to read upward; the hairline then shows under it and up the side facing the drawer.
      '.sbx-rah-tab{writing-mode:vertical-rl;transform:rotate(180deg);border-bottom:0;border-left:0;border-top:var(--shape-edge,1px) solid currentColor;border-right:0;border-left:var(--shape-edge,1px) solid currentColor;padding:10px 7px;min-height:0}' +
      '.sbx-rah{width:300px;margin:0;border-radius:0;border-width:0 0 0 var(--shape-edge,1px)}' +
    '}'
  ].join('\n');

  // injectStyles puts the CSS in <head> once. It must never go inside a mount
  // element: a render that replaces the element's innerHTML would wipe it, which
  // is how the old renderer drew unstyled text.
  function injectStyles(doc) {
    var d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || !d.head || d.querySelector('style[data-ds-statblock]')) return;
    var s = d.createElement('style');
    s.setAttribute('data-ds-statblock', 'true');
    s.textContent = CSS;
    d.head.appendChild(s);
  }

  // ── Loading ──────────────────────────────────────────────────────────────

  // inFrame: Chronicle is showing this inside another app's window (Foundry).
  // Its saves there take only what changed and the page's time, and a script
  // tag can't show the grant it reads with.
  function inFrame() { return typeof Chronicle !== 'undefined' && !!Chronicle && !!Chronicle.embed; }
  // changedOnly keeps the keys of `next` whose value differs from the page's
  // own; an empty box and a missing field are the same.
  function changedOnly(now, next) {
    function flat(v) { return v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v); }
    var out = {};
    Object.keys(next).forEach(function (k) { if (flat((now || {})[k]) !== flat(next[k])) out[k] = next[k]; });
    return out;
  }

  function apiFetch(url, opts) {
    if (typeof Chronicle !== 'undefined' && Chronicle && Chronicle.apiFetch) return Chronicle.apiFetch(url, opts);
    return Promise.reject(new Error('Chronicle is not loaded'));
  }

  function getJSON(url) {
    return apiFetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ' -> ' + r.status);
      return r.json();
    });
  }

  // Templates are package data, served only at /campaigns/:id/systems/drawsteel/
  // data/<file> (Chronicle's SystemDataAPI). Cached per campaign for the page.
  var refCache = {};
  // Both files are director-only: Chronicle answers a player 404, so a player
  // gets none and the stat block draws without provenance marks.
  function loadRefs(campaignId, isGm) {
    if (!campaignId || isGm === false) return Promise.resolve({ orgs: [], roles: [] });
    var key = String(campaignId);
    if (!refCache[key]) {
      var base = '/campaigns/' + encodeURIComponent(key) + '/systems/drawsteel/data/';
      var one = function (f) { return getJSON(base + f).then(function (d) { return Array.isArray(d) ? d : []; }, function () { return []; }); };
      refCache[key] = Promise.all([one('organization-templates.json'), one('role-templates.json')])
        .then(function (r) { return { orgs: r[0], roles: r[1] }; });
    }
    return refCache[key];
  }

  // Lists are a bare array or {data:[…]}; unwrap both.
  function unwrap(d) {
    if (Array.isArray(d)) return d;
    return (d && (d.data || d.results)) || [];
  }

  // creatureType finds this campaign's Creature entity type: the preset category
  // first (what Chronicle records for a system preset), then the package's slug.
  function creatureType(campaignId) {
    return getJSON('/api/v1/campaigns/' + encodeURIComponent(String(campaignId)) + '/entity-types').then(function (d) {
      var types = unwrap(d), i;
      for (i = 0; i < types.length; i++) if (types[i] && types[i].preset_category === 'creature') return types[i];
      for (i = 0; i < types.length; i++) if (types[i] && types[i].slug === 'drawsteel-creature') return types[i];
      return null;
    });
  }

  // condOptions is the conditions a creature's player may put on and take off,
  // from the category's play block; none when the server has no such block.
  function condOptions(type) {
    var fields = (type && type.fields) || [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i], p = f && f.play;
      if (f && f.key === 'conditions_json' && p && p.edit === 'owner' && p.kind === 'conditions' && Array.isArray(p.options)) {
        return p.options.filter(function (o) { return typeof o === 'string' && o; });
      }
    }
    return [];
  }

  // toStatblock is the bestiary publication shape: real arrays, a top-level
  // name (the server rejects one without it), level/organization/role so the
  // bestiary can index it.
  function toStatblock(name, c) {
    var sb = { name: String(name || c.name || '').slice(0, 200) };
    ['level', 'organization', 'role', 'ev', 'size', 'faction', 'stamina', 'winded', 'speed', 'stability',
      'free_strike', 'keywords', 'immunities', 'weaknesses', 'movement', 'with_captain', 'traits', 'abilities', 'villain_actions'].forEach(function (k) { sb[k] = c[k]; });
    CHARS.forEach(function (k) { sb[k] = c[k]; });
    return sb;
  }

  // toFields is the entity shape: the creature preset's fields, so the
  // Attributes view, Foundry sync and older builders read it. Keywords,
  // immunities and movement are comma text, as the bundled creatures have them; traits,
  // abilities and villain actions are JSON text.
  function toFields(c) {
    var f = {
      level: c.level, organization: c.organization, role: c.role, ev: c.ev, size: c.size,
      keywords: (c.keywords || []).join(', '), faction: c.faction || '',
      stamina: c.stamina, winded: c.winded, speed: c.speed, stability: c.stability,
      immunities: (c.immunities || []).join(', '), free_strike: c.free_strike || '',
      weaknesses: (c.weaknesses || []).join(', '),
      movement: (c.movement || []).join(', '), with_captain: c.with_captain || '',
      traits: JSON.stringify((c.traits || []).slice(0, MAX_LIST)),
      abilities_json: JSON.stringify((c.abilities || []).slice(0, MAX_LIST)),
      villain_actions_json: JSON.stringify((c.villain_actions || []).slice(0, MAX_LIST))
    };
    // The book's EV note counts a group of minions; it goes with the organization.
    if (c.ev_note && c.organization === 'minion') f.ev_note = c.ev_note;
    CHARS.forEach(function (k) { f[k] = c[k]; });
    return f;
  }

  // ── Malice features on a creature page (Director only) ───────────────────

  // maliceForms are the plural spellings a keyword can take in a group's name:
  // "Goblin" is "Goblins", "Dwarf" is "Dwarves", "Fey" stays itself.
  function maliceForms(k) {
    var w = slug(k), out = [w, w + 's', w + 'es'];
    if (/y$/.test(w)) out.push(w.slice(0, -1) + 'ies');
    if (/fe?$/.test(w)) out.push(w.replace(/fe?$/, 'ves'));
    return out;
  }

  // maliceGroup names the monster group whose Malice features a page gets: the
  // book entry's group when the page was copied from it, else the first
  // keyword that spells a group the features file has. '' when neither.
  function maliceGroup(fields, monsters, features) {
    var src = bookSource(fields);
    if (src) {
      var m = findBySlug(unwrap(monsters), src);
      var g = m && m.properties && m.properties.group;
      if (g) return String(g);
    }
    var groups = {}, order = [];
    unwrap(features).forEach(function (x) {
      var n = x && x.properties && x.properties.group;
      if (n && !groups[slug(n)]) { groups[slug(n)] = String(n); order.push(slug(n)); }
    });
    var kws = parseList(fields && fields.keywords);
    for (var i = 0; i < kws.length; i++) {
      var forms = maliceForms(kws[i]);
      for (var j = 0; j < forms.length; j++) if (groups[forms[j]]) return groups[forms[j]];
    }
    return '';
  }

  // maliceFeatures splits the features file into the group's own and the two
  // basic ones every monster has (group "").
  function maliceFeatures(features, group) {
    var own = [], basic = [];
    unwrap(features).forEach(function (x) {
      var g = x && x.properties ? String(x.properties.group || '') : null;
      if (g === null) return;
      if (g === '') basic.push(x);
      else if (group && slug(g) === slug(group)) own.push(x);
    });
    return { own: own, basic: basic };
  }

  // maliceAbility shapes one feature for abilityHtml: the cost, action type
  // and who it is for sit where an ability's kind sits.
  function maliceAbility(x) {
    var p = x.properties || {}, bits = [];
    bits.push(p.cost_text ? String(p.cost_text) : (num(p.cost) !== null ? p.cost + ' Malice' : ''));
    if (p.action_type) bits.push(String(p.action_type));
    if (num(p.min_level) !== null) bits.push('Level ' + p.min_level + '+');
    if (p.applies_to) bits.push(String(p.applies_to));
    return {
      name: x.name, type: 'malice', label: bits.filter(Boolean).join(' · '),
      keywords: p.keywords, distance: p.distance, target: p.target, trigger: p.trigger,
      power_roll: p.power_roll, tier1: p.tier1, tier2: p.tier2, tier3: p.tier3,
      effect: p.effect || x.description || x.summary
    };
  }

  // maliceBodyHtml is the folded content: the group's features, then the basic
  // two under their own small heading. '' when there is nothing to show.
  function maliceBodyHtml(set, group, ref) {
    if (!set || !set.own.length) return '';
    var draw = function (list) { return list.map(function (x) { return abilityHtml(maliceAbility(x), { ref: ref }); }).join(''); };
    return '<h4 class="sbx-mal-h">' + esc(group) + '</h4>' + draw(set.own) +
      (set.basic.length ? '<h4 class="sbx-mal-h">Basic Malice features</h4>' + draw(set.basic) : '');
  }

  return {
    apiFetch: apiFetch, inFrame: inFrame, changedOnly: changedOnly,
    getJSON: getJSON,
    loadRefs: loadRefs,
    reviewCheck: reviewCheck,
    unwrap: unwrap,
    creatureType: creatureType,
    condOptions: condOptions,
    toStatblock: toStatblock,
    toFields: toFields,
    html: html,
    foundryHtml: foundryHtml,
    matchHtml: matchHtml,
    SOURCE_KEY: SOURCE_KEY,
    TOKEN_KEY: TOKEN_KEY,
    GENERIC_TOKEN: GENERIC_TOKEN,
    mediaId: mediaId,
    mediaSrc: mediaSrc,
    pictures: pictures,
    picHtml: picHtml,
    bookSource: bookSource,
    FIGHTS_AS_KEY: FIGHTS_AS_KEY,
    FIGHTS_AS_FROM: FIGHTS_AS_FROM,
    fightsAs: fightsAs,
    fightsAsSummary: fightsAsSummary,
    bookDiffs: bookDiffs,
    takeBook: takeBook,
    compareHtml: compareHtml,
    abilityHtml: abilityHtml,
    abilityByKey: abilityByKey,
    isMainAction: isMainAction,
    maliceGroup: maliceGroup,
    maliceFeatures: maliceFeatures,
    maliceBodyHtml: maliceBodyHtml,
    rollTier: rollTier,
    rollButtonHtml: rollButtonHtml,
    mark: mark,
    CSS: CSS,
    injectStyles: injectStyles,
    CHARS: CHARS,
    esc: esc,
    byteLength: byteLength,
    num: num,
    parseList: parseList,
    parseJSON: parseJSON,
    parseObjects: parseObjects,
    normalize: normalize,
    hasStatblock: hasStatblock,
    findBySlug: findBySlug,
    freeStrikeNumber: freeStrikeNumber,
    provenance: provenance,
    tierOdds: tierOdds,
    rollBonus: rollBonus,
    signed: signed,
    text: text,
    term: term,
    marks: marks,
    rulesAtHand: rulesAtHand,
    rahHtml: rahHtml,
    cap: cap,
    KIND: KIND,
    VA_ORDER: VA_ORDER,
    TIERS: TIERS
  };
})();

// ── Forms ───────────────────────────────────────────────────────────────────

// DrawSteelForms is a creature's other forms, kept apart from its page so a
// player never receives one before the director shows it. The page's fields
// are the first form. Every other form is a list of changes to them, stored as
// the page's system state: `forms` holds the order (gm half) and which forms
// players have been shown and which one is current (public half); each
// `form-<id>` holds one form in its gm half, and the same form in its public
// half once it has been shown. A form a director changes later borrows any
// change made to the first form, because it stores only what differs.
var DrawSteelForms = (function () {
  'use strict';
  var S = DrawSteelStatblock;

  var INDEX_KEY = 'forms';
  var ID = /^[a-z0-9]{1,24}$/;
  var MAX_FORMS = 12;
  var NAME_MAX = 80;
  // Chronicle allows 16 KiB of system state per copy (the director's and the
  // players'); each copy is measured on its own, in bytes.
  var MAX_COPY_BYTES = 15 * 1024;
  // The figures a form may change: every scalar the editor writes.
  var FIGURES = ['level', 'organization', 'role', 'ev', 'size', 'keywords', 'faction', 'stamina', 'winded', 'speed',
    'stability', 'immunities', 'weaknesses', 'movement', 'with_captain', 'free_strike'].concat(S.CHARS);
  var LABELS = { ev: 'EV', free_strike: 'Free strike', with_captain: 'With a captain' };
  // Lists a form changes item by item, matched by name.
  var LISTS = [['traits', 't'], ['abilities_json', 'a'], ['villain_actions_json', 'v']];
  var STAMINA = { carry: 'Damage carries over', fresh: 'Starts at full Stamina' };

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function label(k) { return LABELS[k] || S.cap(k); }
  function formKey(id) { return 'form-' + id; }

  function scalar(v) {
    return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
  }

  // listOf reads a list field the way the stat block does.
  function listOf(fields, key) {
    var v = fields ? fields[key] : undefined;
    if (key === 'traits') {
      if (typeof v === 'string' && v.trim() && !/^\s*\[/.test(v)) return S.normalize({ traits: v }).traits;
    }
    return S.parseObjects(v);
  }

  // canon compares two items by content: key order and the editor's own
  // review marks never count as a change.
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).filter(function (k) { return k !== 'from_ai' && k !== 'from_book' && v[k] !== undefined; }).sort()
        .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  function itemName(x) { return String((x && x.name) || '').trim(); }

  // clean reads a stored form defensively; anything malformed is dropped, and
  // a form without a valid id is no form at all.
  function clean(raw) {
    var r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : null;
    if (!r || !ID.test(String(r.id || ''))) return null;
    var f = { id: String(r.id), name: String(r.name || '').trim().slice(0, NAME_MAX) || 'Unnamed form',
      stamina: r.stamina === 'fresh' ? 'fresh' : 'carry', changes: {}, lists: {}, art: S.mediaId(r.art), token: S.mediaId(r.token) };
    var ch = (r.changes && typeof r.changes === 'object') ? r.changes : {};
    FIGURES.forEach(function (k) { if (own(ch, k) && scalar(ch[k])) f.changes[k] = ch[k]; });
    var ls = (r.lists && typeof r.lists === 'object') ? r.lists : {};
    LISTS.forEach(function (l) {
      var d = ls[l[0]];
      if (!d || typeof d !== 'object') return;
      var drop = Array.isArray(d.drop) ? d.drop.map(String).filter(Boolean).slice(0, 50) : [];
      var add = S.parseObjects(d.add);
      if (drop.length || add.length) f.lists[l[0]] = { drop: drop, add: add };
    });
    return f;
  }

  // mergeList lays a form's change to one list over the first form's: a
  // dropped name with an added item of the same name is changed in place,
  // other drops are gone, other adds come last. states runs parallel to items.
  function mergeList(base, d) {
    var drop = (d && d.drop) ? d.drop.slice() : [], add = (d && d.add) ? d.add.slice() : [];
    var items = [], states = [], gone = [];
    base.forEach(function (b) {
      var i = drop.indexOf(itemName(b));
      if (i === -1) { items.push(b); states.push('base'); return; }
      drop.splice(i, 1);
      var j = -1;
      add.forEach(function (a, n) { if (j === -1 && itemName(a) === itemName(b)) j = n; });
      if (j === -1) { gone.push(b); return; }
      items.push(add.splice(j, 1)[0]); states.push('changed');
    });
    add.forEach(function (a) { items.push(a); states.push('new'); });
    return { items: items, states: states, gone: gone };
  }

  // view is a form as the page draws it: the first form's fields with this
  // form's changes laid over, its pictures, and where each figure and item
  // comes from. A form without its own picture borrows the first form's; a
  // form with art but no token lets Foundry crop the art, as a page does.
  function view(fields, picture, form) {
    var base = fields || {}, out = {}, k;
    for (k in base) if (own(base, k)) out[k] = base[k];
    var pic = picture || {};
    if (!form) return { fields: out, art: pic.art || '', token: pic.token || '', changed: {}, states: {}, gone: {} };
    var changed = {};
    for (k in form.changes) if (own(form.changes, k)) { out[k] = form.changes[k]; changed[k] = true; }
    var states = {}, gone = {};
    LISTS.forEach(function (l) {
      var m = mergeList(listOf(base, l[0]), form.lists[l[0]]);
      states[l[1]] = m.states; gone[l[1]] = m.gone;
      if (form.lists[l[0]]) out[l[0]] = JSON.stringify(m.items);
    });
    var art = form.art || pic.art || '';
    var token = form.token || (form.art ? '' : (pic.token || ''));
    out[S.TOKEN_KEY] = token;
    return { fields: out, art: art, token: token, changed: changed, states: states, gone: gone };
  }

  // diffList is the change from one list to another, by name.
  function diffList(base, now) {
    var left = base.slice(), drop = [], add = [];
    now.forEach(function (e) {
      var i = -1;
      left.forEach(function (b, n) { if (i === -1 && itemName(b) === itemName(e)) i = n; });
      if (i === -1) { add.push(e); return; }
      var b = left.splice(i, 1)[0];
      if (canon(b) !== canon(e)) { drop.push(itemName(b)); add.push(e); }
    });
    left.forEach(function (b) { drop.push(itemName(b)); });
    return (drop.length || add.length) ? { drop: drop, add: add } : null;
  }

  // diff is a form saved from the editor: only what differs from the first
  // form's fields, so later changes to the first form still reach it.
  function diff(base, edited) {
    var b = base || {}, e = edited || {}, out = { changes: {}, lists: {} };
    FIGURES.forEach(function (k) {
      if (!own(e, k) || !scalar(e[k])) return;
      if (canon(e[k]) !== canon(own(b, k) ? b[k] : null) && !(e[k] === '' && !own(b, k))) out.changes[k] = e[k];
    });
    LISTS.forEach(function (l) {
      var d = diffList(listOf(b, l[0]), listOf(e, l[0]));
      if (d) out.lists[l[0]] = d;
    });
    return out;
  }

  // summary says what a form changes, in a phrase: "4 figures, its art and its abilities".
  function summary(form) {
    var parts = [], n = Object.keys(form.changes).length;
    if (n) parts.push(n + ' figure' + (n === 1 ? '' : 's'));
    if (form.art) parts.push('its art');
    if (form.token) parts.push('its token');
    if (form.lists.traits) parts.push('its traits');
    if (form.lists.abilities_json) parts.push('its abilities');
    if (form.lists.villain_actions_json) parts.push('its villain actions');
    if (!parts.length) return 'nothing yet';
    return parts.length === 1 ? parts[0] : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  }

  function newId(rand) {
    var r = typeof rand === 'function' ? rand : Math.random;
    var id = '';
    while (id.length < 10) id += Math.floor(r() * 36).toString(36);
    return id;
  }

  // index reads the `forms` document: the ids a director has, in order, and
  // the ids players have been shown and the current one.
  function index(doc) {
    var d = doc || {};
    function ids(v) {
      var seen = {};
      return (Array.isArray(v) ? v : []).filter(function (x) {
        if (typeof x !== 'string' || !ID.test(x) || seen[x]) return false;
        seen[x] = true; return true;
      }).slice(0, MAX_FORMS);
    }
    var pub = (d.public && typeof d.public === 'object') ? d.public : {};
    var gm = (d.gm && typeof d.gm === 'object') ? d.gm : null;
    var current = ID.test(String(pub.current || '')) ? String(pub.current) : '';
    return { order: gm ? ids(gm.order) : null, shown: ids(pub.shown), current: current, pub: pub };
  }

  // tooBig says whether one saved copy of a form passes Chronicle's limit.
  // The director's and the players' copies are the same form, so one
  // measure covers both.
  function tooBig(form) { return S.byteLength(JSON.stringify(form)) > MAX_COPY_BYTES; }

  return {
    tooBig: tooBig, MAX_COPY_BYTES: MAX_COPY_BYTES,
    INDEX_KEY: INDEX_KEY, MAX_FORMS: MAX_FORMS, NAME_MAX: NAME_MAX, FIGURES: FIGURES, LISTS: LISTS, STAMINA: STAMINA,
    formKey: formKey, label: label, clean: clean, view: view, diff: diff, mergeList: mergeList, diffList: diffList, canon: canon,
    summary: summary, newId: newId, index: index
  };
})();

DrawSteelStatblock.Forms = DrawSteelForms;

// ── Variants (a campaign's own homebrew recipes) ────────────────────────────

// DrawSteelVariants turns a creature into a linked variant by a recipe the
// director made, so no variant rule ships in this package. A recipe is a list
// of steps read off a sample creature the director edited; a variant keeps
// only its own changes, so later edits to the original still reach it.
//
// One system-state key, `variant`, gm half only (players never read it):
//   recipe page   {v, recipe: {name, part, label, sample, steps}}
//   variant page  {v, follow: {of, parts: [recipe page ids], base}}
//   any page      {v, children: [variant page ids]}
// `base` is the variant's fields as the original and recipe gave them last
// time, so whatever changed on the page since (the editor, Foundry, the AI
// page) is the director's own change and survives the next refresh.
var DrawSteelVariants = (function () {
  'use strict';
  var S = DrawSteelStatblock, F = DrawSteelForms;

  var KEY = 'variant';
  var ID = /^[A-Za-z0-9_-]{1,64}$/;
  var NAME_MAX = 60;
  var MAX_PARTS = 6;
  var MAX_CHILDREN = 100;
  // Figures the published formulas work out again after a recipe: a recipe
  // never carries them.
  var FORMULA = ['ev', 'stamina', 'free_strike', 'winded'];
  var NUMBERS = ['level', 'speed', 'stability'].concat(S.CHARS);
  var WORDS = ['keywords', 'immunities', 'weaknesses', 'movement'];
  // Organizations ranked by the published organization modifier; a leader
  // ranks with elite, so a leader one step down is a platoon.
  var ORG_LADDER = ['minion', 'horde', 'platoon', 'elite', 'solo'];
  var SIZE_LADDER = ['1T', '1S', '1M', '1L', '2', '3', '4', '5'];
  var LADDERS = { organization: ORG_LADDER, size: SIZE_LADDER };

  function own(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function obj(v) { return (v && typeof v === 'object' && !Array.isArray(v)) ? v : null; }
  function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || NAME_MAX); }
  function int(v) { var n = Number(v); return (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && isFinite(n) ? Math.round(n) : null; }
  function words(v) { return S.parseList(v).map(function (w) { return String(w).trim(); }).filter(Boolean); }
  function lower(a) { return a.map(function (w) { return w.toLowerCase(); }); }

  function rank(k, v) {
    var lad = LADDERS[k], s = String(v == null ? '' : v).toLowerCase();
    if (!lad) return -1;
    if (k === 'organization' && s === 'leader') s = 'elite';
    for (var i = 0; i < lad.length; i++) if (lad[i].toLowerCase() === s) return i;
    return -1;
  }

  // cleanStep keeps one step's own shape and drops anything else.
  function cleanStep(k, raw) {
    var r = obj(raw);
    if (!r) return null;
    if (r.mode === 'by' && NUMBERS.indexOf(k) !== -1 && int(r.by) !== null && int(r.by) !== 0) return { mode: 'by', by: int(r.by), to: int(r.to) };
    if (r.mode === 'step' && LADDERS[k] && int(r.by) !== null && int(r.by) !== 0) return { mode: 'step', by: int(r.by), to: str(r.to) };
    if (r.mode === 'words' && WORDS.indexOf(k) !== -1) {
      var add = Array.isArray(r.add) ? r.add.map(function (w) { return str(w); }).filter(Boolean).slice(0, 20) : [];
      var drop = Array.isArray(r.drop) ? r.drop.map(function (w) { return str(w); }).filter(Boolean).slice(0, 20) : [];
      return (add.length || drop.length) ? { mode: 'words', add: add, drop: drop } : null;
    }
    if (r.mode === 'set' && (r.to === null || typeof r.to === 'string' || typeof r.to === 'number' || typeof r.to === 'boolean')) {
      var out = { mode: 'set', to: typeof r.to === 'string' ? r.to.slice(0, 500) : r.to };
      var was = obj(r.was) && (r.was.mode === 'by' || r.was.mode === 'step') ? cleanStep(k, r.was) : null;
      if (was) out.was = was;
      return out;
    }
    return null;
  }

  function cleanSteps(raw) {
    var r = obj(raw) || {}, out = { changes: {}, lists: {} };
    var ch = obj(r.changes) || {};
    F.FIGURES.forEach(function (k) {
      if (FORMULA.indexOf(k) !== -1 || !own(ch, k)) return;
      var s = cleanStep(k, ch[k]);
      if (s) out.changes[k] = s;
    });
    var cleaned = F.clean({ id: 'recipe', lists: r.lists });
    out.lists = cleaned ? cleaned.lists : {};
    return out;
  }

  // read takes a stored `variant` document's gm half apart defensively.
  function read(gm) {
    var g = obj(gm) || {}, out = { recipe: null, follow: null, children: [] };
    var rc = obj(g.recipe);
    if (rc && str(rc.name)) {
      out.recipe = { name: str(rc.name), part: rc.part === 'addon' ? 'addon' : 'base', label: str(rc.label),
        sample: ID.test(String(rc.sample || '')) ? String(rc.sample) : '', steps: cleanSteps(rc.steps) };
      if (out.recipe.part === 'addon' && !out.recipe.label) out.recipe.part = 'base';
    }
    var fl = obj(g.follow);
    if (fl && ID.test(String(fl.of || ''))) {
      var seen = {};
      out.follow = { of: String(fl.of), base: obj(fl.base) || {},
        parts: (Array.isArray(fl.parts) ? fl.parts : []).filter(function (p) {
          if (typeof p !== 'string' || !ID.test(p) || seen[p]) return false;
          seen[p] = true; return true;
        }).slice(0, MAX_PARTS) };
    }
    var kids = {};
    out.children = (Array.isArray(g.children) ? g.children : []).filter(function (x) {
      if (typeof x !== 'string' || !ID.test(x) || kids[x]) return false;
      kids[x] = true; return true;
    }).slice(0, MAX_CHILDREN);
    return out;
  }

  // stepsFrom reads a recipe off a sample: what the director changed on it
  // becomes a step that works on any creature. A number moves by the same
  // amount, an organization or size by the same steps, a list of words adds
  // and drops the same words, anything else is set; formula figures are left
  // to the formulas.
  function stepsFrom(sample, edited) {
    var d = F.diff(sample, edited), out = { changes: {}, lists: d.lists };
    Object.keys(d.changes).forEach(function (k) {
      if (FORMULA.indexOf(k) !== -1) return;
      var was = own(sample, k) ? sample[k] : null, now = d.changes[k];
      if (NUMBERS.indexOf(k) !== -1 && int(was) !== null && int(now) !== null) {
        if (int(now) !== int(was)) out.changes[k] = { mode: 'by', by: int(now) - int(was), to: int(now) };
        return;
      }
      if (LADDERS[k] && rank(k, was) !== -1 && rank(k, now) !== -1 && rank(k, now) !== rank(k, was)) {
        out.changes[k] = { mode: 'step', by: rank(k, now) - rank(k, was), to: String(now) };
        return;
      }
      if (WORDS.indexOf(k) !== -1) {
        var a = words(was), b = words(now), la = lower(a), lb = lower(b);
        var add = b.filter(function (w) { return la.indexOf(w.toLowerCase()) === -1; });
        var drop = a.filter(function (w) { return lb.indexOf(w.toLowerCase()) === -1; });
        if (add.length || drop.length) out.changes[k] = { mode: 'words', add: add, drop: drop };
        return;
      }
      out.changes[k] = { mode: 'set', to: now };
    });
    return cleanSteps(out);
  }

  // fixed turns a relative step into "always set to" what the sample got.
  function fixed(step) {
    if (!step || (step.mode !== 'by' && step.mode !== 'step') || step.to === null || step.to === '') return null;
    return { mode: 'set', to: step.to, was: step };
  }

  // applyStep is one step on one creature's value; a relative step on a value
  // it can't move (no number, an organization off the ladder) leaves it.
  function applyStep(k, v, step) {
    if (step.mode === 'set') return step.to;
    if (step.mode === 'by') { var n = int(v); return n === null ? v : n + step.by; }
    if (step.mode === 'step') {
      var lad = LADDERS[k], i = rank(k, v);
      if (i === -1) return v;
      return lad[Math.max(0, Math.min(lad.length - 1, i + step.by))];
    }
    if (step.mode === 'words') {
      var list = words(v).filter(function (w) { return lower(step.drop).indexOf(w.toLowerCase()) === -1; });
      step.add.forEach(function (w) { if (lower(list).indexOf(w.toLowerCase()) === -1) list.push(w); });
      return list.join(', ');
    }
    return v;
  }

  // apply lays a recipe's steps over a creature's fields; only stat block
  // keys change, and a list step changes items by name as a form does.
  function apply(fields, steps) {
    var out = {}, k, st = steps || { changes: {}, lists: {} };
    for (k in fields) if (own(fields, k)) out[k] = fields[k];
    Object.keys(st.changes).forEach(function (key) { out[key] = applyStep(key, own(out, key) ? out[key] : null, st.changes[key]); });
    F.LISTS.forEach(function (l) {
      if (!st.lists[l[0]]) return;
      var m = F.mergeList(listOf(out, l[0]), st.lists[l[0]]);
      out[l[0]] = JSON.stringify(m.items);
    });
    return out;
  }

  function listOf(fields, key) {
    var v = fields ? fields[key] : undefined;
    if (key === 'traits' && typeof v === 'string' && v.trim() && !/^\s*\[/.test(v)) return S.normalize({ traits: v }).traits;
    return S.parseObjects(v);
  }

  // statKeys are the keys a variant's recipe and own changes may touch; the
  // page's other fields (its token, its book source, Stamina in a fight) are
  // its own and never come from the original.
  function statKeys() { return F.FIGURES.concat(F.LISTS.map(function (l) { return l[0]; })); }
  function pick(fields) {
    var out = {};
    statKeys().forEach(function (k) { if (own(fields, k)) out[k] = fields[k]; });
    return out;
  }

  // recompute has the editor work the formula figures out again. Figures the
  // director typed on the original stay typed; Ed is DrawSteelCreatureEditor.
  //
  // A variant follows its original: abilities are the original's own words
  // and numbers unless the recipe moved the level, organization or role, the
  // only things that change what the formulas give damage.
  function recompute(Ed, fields, refs, typed, original) {
    var st = Ed.newState('', fields, refs);
    var a = S.normalize(fields), o = S.normalize(original || fields);
    if (a.level !== o.level || a.organization !== o.organization || a.role !== o.role) Ed.startFrom(st, null, fields);
    st.own = {};
    Object.keys(typed || {}).forEach(function (k) { if (typed[k]) st.own[k] = true; });
    Ed.derive(st);
    return pick(Ed.toSave(st).fields);
  }

  function typedOn(Ed, fields, refs) {
    var st = Ed.newState('', fields, refs), out = {};
    Object.keys(st.own || {}).forEach(function (k) { if (st.own[k]) out[k] = true; });
    return out;
  }

  // base is the variant as the original and the recipe parts give it.
  function base(Ed, original, parts, refs) {
    var f = pick(original || {});
    (parts || []).forEach(function (p) { if (p && p.steps) f = apply(f, p.steps); });
    return recompute(Ed, f, refs, typedOn(Ed, pick(original || {}), refs), pick(original || {}));
  }

  function hash(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  // compact is a base as stored: figures as they are, list items only by
  // name and a hash of their content, so a long stat block still fits in the
  // page's state, and a changed item is still told from an untouched one.
  function compact(b) {
    var out = {};
    F.FIGURES.forEach(function (k) { if (own(b, k)) out[k] = b[k]; });
    F.LISTS.forEach(function (l) {
      out[l[0]] = listOf(b, l[0]).map(function (x) { return { n: String((x && x.name) || '').trim(), h: hash(F.canon(x)) }; });
    });
    return out;
  }

  // listChanges is one list's change from a compact base to the page, by name.
  function listChanges(was, now) {
    var left = (Array.isArray(was) ? was : []).filter(function (x) { return x && typeof x.n === 'string'; }).slice(), drop = [], add = [];
    now.forEach(function (e) {
      var name = String((e && e.name) || '').trim(), i = -1;
      left.forEach(function (b, n) { if (i === -1 && b.n === name) i = n; });
      if (i === -1) { add.push(e); return; }
      var b = left.splice(i, 1)[0];
      if (b.h !== hash(F.canon(e))) { drop.push(name); add.push(e); }
    });
    left.forEach(function (b) { drop.push(b.n); });
    return (drop.length || add.length) ? { drop: drop, add: add } : null;
  }

  // ownChanges is what the page holds that the last base did not. A formula
  // figure that still matches its formula is the formula's, not the
  // director's, so a level change on the variant keeps EV following.
  function ownChanges(lastBase, page, refs) {
    var figs = {}, lb = lastBase || {};
    F.FIGURES.forEach(function (k) { if (own(lb, k)) figs[k] = lb[k]; });
    var d = F.diff(figs, pick(page || {}));
    d.lists = {};
    F.LISTS.forEach(function (l) {
      var c = listChanges(lb[l[0]], listOf(page || {}, l[0]));
      if (c) d.lists[l[0]] = c;
    });
    var pr = S.provenance(S.normalize(page || {}), refs);
    FORMULA.forEach(function (k) {
      if (!own(d.changes, k)) return;
      if (k === 'winded') { var c = S.normalize(page || {}); if (c.stamina !== null && c.winded === Math.floor(c.stamina / 2)) delete d.changes[k]; return; }
      if (pr[k] && pr[k].state === 'formula') delete d.changes[k];
    });
    return d;
  }

  // materialize is the variant's stat block now: the base with the
  // director's own changes laid over, then formulas worked out again for
  // whatever those changes moved.
  function materialize(Ed, original, parts, page, lastBase, refs) {
    var mine = lastBase ? ownChanges(lastBase, page, refs) : { changes: {}, lists: {} };
    var b = base(Ed, original, parts, refs);
    var v = F.view(b, null, { changes: mine.changes, lists: mine.lists, art: '', token: '' }).fields;
    var typed = typedOn(Ed, pick(original || {}), refs);
    FORMULA.forEach(function (k) { if (own(mine.changes, k)) typed[k] = true; });
    var fields = recompute(Ed, pick(v), refs, typed, pick(original || {}));
    return { base: compact(b), full: b, fields: fields, mine: mine };
  }

  // stale says whether the page's stat block differs from what it should be.
  function stale(page, fields) {
    return statKeys().some(function (k) {
      var a = own(page, k) ? page[k] : null, b = own(fields, k) ? fields[k] : null;
      return JSON.stringify(a === undefined ? null : a) !== JSON.stringify(b === undefined ? null : b);
    });
  }

  // show writes one figure's value the way the stat block does.
  function show(k, v) {
    if (v === null || v === undefined || v === '') return 'empty';
    if (k === 'organization' || k === 'role') return S.cap(v);
    if (S.CHARS.indexOf(k) !== -1 && isFinite(Number(v))) return S.signed(Number(v));
    return String(v);
  }

  function nameFor(recipeName, originalName) {
    return (str(recipeName) + ' of ' + String(originalName || '').trim()).slice(0, 200);
  }

  function partLabel(r) { return r.part === 'addon' ? r.label : r.name; }

  // describe says each step in words, for the recipe page.
  function describe(steps) {
    var rows = [];
    Object.keys(steps.changes).forEach(function (k) {
      var s = steps.changes[k], what = F.label(k), text;
      if (s.mode === 'by') text = (s.by > 0 ? 'up ' : 'down ') + Math.abs(s.by);
      else if (s.mode === 'step') text = Math.abs(s.by) + ' step' + (Math.abs(s.by) === 1 ? '' : 's') + (s.by > 0 ? ' up' : ' down');
      else if (s.mode === 'words') text = [s.add.length ? 'adds ' + s.add.join(', ') : '', s.drop.length ? 'drops ' + s.drop.join(', ') : ''].filter(Boolean).join('; ');
      else text = 'becomes ' + show(k, s.to);
      rows.push({ key: k, what: what, text: text, mode: s.mode, canFix: !!fixed(s), canFree: s.mode === 'set' && !!s.was });
    });
    F.LISTS.forEach(function (l) {
      var d = steps.lists[l[0]];
      if (!d) return;
      var kind = l[0] === 'traits' ? 'trait' : l[0] === 'abilities_json' ? 'ability' : 'villain action';
      var added = d.add.map(function (a) { return a.name; }), changed = added.filter(function (n) { return d.drop.indexOf(n) !== -1; });
      d.add.forEach(function (a) {
        rows.push({ key: l[0], what: S.cap(kind), text: (changed.indexOf(a.name) !== -1 ? 'changes ' : 'adds ') + String(a.name || 'one with no name'), mode: 'list' });
      });
      d.drop.forEach(function (n) { if (added.indexOf(n) === -1) rows.push({ key: l[0], what: S.cap(kind), text: 'drops ' + n + ' if it has one', mode: 'list' }); });
    });
    return rows;
  }

  // sources says where each figure on a variant comes from, for the director.
  function sources(original, b, page, parts) {
    var rows = [], o = pick(original || {}), mine = ownChanges(b, page);
    var byRecipe = {};
    (parts || []).forEach(function (p) {
      if (!p || !p.steps) return;
      Object.keys(p.steps.changes).forEach(function (k) { byRecipe[k] = true; });
      F.LISTS.forEach(function (l) { if (p.steps.lists[l[0]]) byRecipe[l[0]] = true; });
    });
    F.FIGURES.forEach(function (k) {
      if (!own(page, k) && !own(b, k)) return;
      var v = own(page, k) ? page[k] : null;
      if (v === null || v === '' || v === undefined) return;
      var src;
      if (own(mine.changes, k)) src = 'yours';
      else if (byRecipe[k]) src = 'recipe';
      else if (FORMULA.indexOf(k) !== -1) src = 'formula';
      else if (JSON.stringify(o[k]) === JSON.stringify(b[k])) src = 'original';
      else src = 'formula';
      rows.push({ key: k, what: F.label(k), value: v, was: own(o, k) ? o[k] : null, src: src });
    });
    return rows;
  }

  return {
    MAX_BYTES: 15 * 1024, KEY: KEY, ORG_LADDER: ORG_LADDER, SIZE_LADDER: SIZE_LADDER, FORMULA: FORMULA, MAX_PARTS: MAX_PARTS, MAX_CHILDREN: MAX_CHILDREN,
    read: read, cleanSteps: cleanSteps, stepsFrom: stepsFrom, fixed: fixed, apply: apply, base: base, ownChanges: ownChanges,
    materialize: materialize, stale: stale, nameFor: nameFor, partLabel: partLabel, describe: describe, sources: sources,
    pick: pick, rank: rank, show: show, compact: compact
  };
})();

DrawSteelStatblock.Variants = DrawSteelVariants;

// ── A hero in a practice fight ──────────────────────────────────────────────

// DrawSteelPracticeHero reads a hero page into the little a practice line
// needs and draws it. The character sheet is not loaded on the fight screen,
// so its reading of abilities is repeated here;
// tools/test-statblock-practice.mjs pins the two together.
var DrawSteelPracticeHero = (function () {
  'use strict';

  var CHARS = ['might', 'agility', 'reason', 'intuition', 'presence'];
  var FILES = ['abilities', 'perks', 'titles', 'treasures', 'complications', 'ancestries'];
  var KIND = { main: 'Main action', maneuver: 'Maneuver', triggered: 'Triggered action', free: 'Free strike' };

  function isHero(type, f) {
    var t = type || {};
    if (t.preset_category === 'character' || t.slug === 'drawsteel-character') return true;
    // With the page type unknown, a class and no stat block says it.
    return !type && !!(f && f['class']) && !DrawSteelStatblock.hasStatblock(f);
  }

  // The campaign's own ancestries and complications join the pack's, first,
  // as on the character sheet, so a homemade one grants its abilities here too.
  var OWN = { ancestries: 'ancestry', complications: 'complication' };

  function loadRefs(cid) {
    var S = DrawSteelStatblock, base = '/campaigns/' + encodeURIComponent(cid) + '/systems/drawsteel/data/';
    var refs = {};
    return Promise.all(FILES.map(function (n) {
      return Promise.all([
        S.getJSON(base + n + '.json').then(S.unwrap).catch(function () { return []; }),
        OWN[n] ? loadOwn(cid, OWN[n]) : []
      ]).then(function (l) { refs[n] = l[1].concat(Array.isArray(l[0]) ? l[0] : []); });
    })).then(function () { return refs; });
  }

  // loadOwn reads the campaign's accepted entries for a field, as the
  // character sheet does; a refusal or failure gives none.
  function loadOwn(cid, field) {
    var url = '/campaigns/' + encodeURIComponent(cid) + '/system-entries?fieldKey=' + encodeURIComponent(field);
    return DrawSteelStatblock.getJSON(url).then(function (body) {
      var list = body && Array.isArray(body.entries) ? body.entries : [];
      return list.filter(function (e) { return e && e.name && (!e.status || e.status === 'accepted'); })
        .map(function (e) { return { slug: e.slug, name: e.name, properties: e.properties || {}, own: true }; });
    }).catch(function () { return []; });
  }

  // loadLayers reads the hero's transformations. With the add-on off, or any
  // failure, there are none and the page's own fields stand.
  function loadLayers(cid, eid) {
    var url = '/campaigns/' + encodeURIComponent(cid) + '/pages/' + encodeURIComponent(eid) + '/layers';
    return DrawSteelStatblock.getJSON(url).then(function (b) { return b && Array.isArray(b.layers) ? b.layers : []; })
      .catch(function () { return []; });
  }

  // layered is the hero's fields with every layer applied, oldest first, as
  // the character sheet's Layers.apply works them out (the test pins the
  // two together). The page's own fields are never changed.
  function layered(fields, layers) {
    var out = {};
    Object.keys(fields || {}).forEach(function (k) { out[k] = fields[k]; });
    function isObj(v) { return v != null && typeof v === 'object' && !Array.isArray(v); }
    function parse(v) {
      if (typeof v !== 'string') return v;
      var t = v.trim();
      if (t.charAt(0) !== '[' && t.charAt(0) !== '{') return v;
      try { return JSON.parse(t); } catch (e) { return v; }
    }
    function numberOf(v) {
      if (isObj(v) && v.value !== undefined) v = v.value;
      var n = typeof v === 'number' ? v : parseFloat(v);
      return isFinite(n) ? n : 0;
    }
    function copy(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
    function resolve(v) {
      if (typeof v === 'string' && /^@[a-z][a-z0-9_]*$/.test(v)) return numberOf(out[v.slice(1)]);
      if (isObj(v)) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = resolve(v[k]); }); return o; }
      return v;
    }
    function entryName(e) { return e == null ? '' : typeof e === 'string' ? e : e.name != null ? String(e.name) : ''; }
    (Array.isArray(layers) ? layers : []).forEach(function (layer) {
      (layer && Array.isArray(layer.changes) ? layer.changes : []).forEach(function (c) {
        if (!c || typeof c.field !== 'string' || !/^[a-z][a-z0-9_]*$/.test(c.field)) return;
        var k = c.field, list;
        if (c.op === 'set') {
          if (isObj(c.value)) {
            var base = parse(out[k]), merged = isObj(base) ? copy(base) : {}, val = resolve(c.value);
            Object.keys(val).forEach(function (x) { merged[x] = val[x]; });
            out[k] = merged;
          } else out[k] = resolve(c.value);
        } else if (c.op === 'add') {
          out[k] = numberOf(out[k]) + numberOf(c.value);
        } else if (c.op === 'append') {
          list = parse(out[k]);
          list = Array.isArray(list) ? list.slice() : [];
          list.push(copy(c.value));
          out[k] = list;
        } else if (c.op === 'remove') {
          list = parse(out[k]);
          if (!Array.isArray(list)) return;
          var low = String(c.value).trim().toLowerCase();
          var keep = list.filter(function (e) { return String(entryName(e)).trim().toLowerCase() !== low; });
          if (keep.length !== list.length) out[k] = keep;
        }
      });
    });
    return out;
  }

  // Foundry writes some numbers as { value, … }.
  function number(v) {
    if (v && typeof v === 'object') v = v.value;
    return DrawSteelStatblock.num(v);
  }
  function lower(v) { return String(v == null ? '' : v).trim().toLowerCase(); }
  function key(name) {
    return lower(name).replace(/\s*\([^)]*\)\s*$/, '').replace(/[\u2018\u2019']/g, '').replace(/\s+/g, ' ').trim();
  }
  function find(list, name) {
    var n = lower(name), i;
    if (!n || !Array.isArray(list)) return null;
    for (i = 0; i < list.length; i++) {
      var e = list[i];
      if (e && (lower(e.name) === n || lower(e.slug) === n)) return e;
    }
    return null;
  }
  // names reads a list of picks saved as strings, {name} objects or comma text.
  function names(v) {
    var S = DrawSteelStatblock, p = S.parseJSON(v, null);
    var list = Array.isArray(p) ? p : S.parseList(v);
    return list.map(function (x) { return String((x && typeof x === 'object' ? x.name : x) || '').trim(); }).filter(Boolean);
  }
  // A new hero's unfilled choice holds the slot's own name.
  function choice(f, k) {
    var v = String(f[k] || '').trim(), low = v.toLowerCase();
    return low === k || low === 'new ' + k ? '' : v;
  }

  // The characteristics a printed power roll may use.
  function rollChars(text) {
    var t = lower(text);
    return t.indexOf('highest characteristic') !== -1 ? CHARS : CHARS.filter(function (k) { return t.indexOf(k) !== -1; });
  }

  // A package entry as an ability of this hero's.
  function fromEntry(e, from) {
    var p = e.properties || {}, act = lower(p.action_type);
    var cost = Number(p.cost_amount) > 0 ? Number(p.cost_amount) : 0;
    return {
      name: String(e.name || '').replace(/\s*\([^)]*\)\s*$/, ''), from: from || '', cost: cost,
      type: act.indexOf('trigger') !== -1 ? 'triggered' : act.indexOf('maneuver') !== -1 ? 'maneuver' : act.indexOf('move') !== -1 ? 'move' : 'main',
      category: cost ? 'heroic' : p.type === 'signature' ? 'signature' : p.type === 'free-strike' ? 'freeStrike' : '',
      powerRollChars: rollChars(p.power_roll), distance: p.distance || '', target: p.target || '',
      printed: [p.tier1_display || p.tier1, p.tier2_display || p.tier2, p.tier3_display || p.tier3],
      effect: p.effect || ''
    };
  }

  // An ability picked in the hero builder is saved as its name alone; only such
  // a one takes the book's rules. Anything more is somebody's own version.
  var RULES = ['type', 'category', 'cost', 'keywords', 'distance', 'distanceType', 'target', 'targetType', 'targetCustom',
    'powerRollChars', 'tiers', 'trigger', 'effects', 'effectBefore', 'effectAfter', 'effect', 'description', 'story'];
  // plain drops {@category term|shown} markup to the words a reader sees.
  function plain(t) {
    return String(t == null ? '' : t).replace(/\{@\w+\s+([^}|]*)(?:\|([^}]*))?\}/g, function (m, term, shown) { return shown || term; });
  }

  // flat is an ability saved the way the stat block's lines are (power_roll,
  // tier1 to tier3, action_type): Chronicle-written and some synced heroes
  // keep this shape, so it reads as the same ability the sheet's shape would.
  function flat(a) {
    if (typeof a.power_roll !== 'string' && a.tier1 == null) return null;
    var act = lower(a.action_type || a.action), t = lower(a.type);
    var cost = Number(a.cost_amount || a.cost) > 0 ? Number(a.cost_amount || a.cost) : 0;
    return {
      name: String(a.name || '').replace(/\s*\([^)]*\)\s*$/, ''), from: a.from || '', cost: cost,
      type: act.indexOf('trigger') !== -1 ? 'triggered' : act.indexOf('maneuver') !== -1 ? 'maneuver' : act.indexOf('move') !== -1 ? 'move' : 'main',
      category: cost ? 'heroic' : t === 'signature' ? 'signature' : t === 'free-strike' ? 'freeStrike' : '',
      powerRollChars: rollChars(a.power_roll), distance: a.distance || '', target: a.target || '',
      printed: a.tier1 == null ? null : [plain(a.tier1), plain(a.tier2), plain(a.tier3)],
      effect: plain(a.effect || '')
    };
  }

  function own(a, refs, cls) {
    var fl = flat(a);
    if (fl) return fl;
    var bare = !RULES.some(function (k) { var v = a[k]; return Array.isArray(v) ? v.length > 0 : v != null && v !== ''; });
    if (!bare) return a;
    var list = (refs.abilities || []).filter(function (e) { return e && e.name && key(e.name) === key(a.name); });
    var e = list.filter(function (x) { return cls && lower((x.properties || {})['class']) === lower(cls); })[0] || list[0];
    if (!e || !e.properties) return a;
    var book = fromEntry(e);
    book.name = a.name;
    return book;
  }

  // granted are the abilities a perk, title, treasure, complication or
  // ancestry trait gives, which the page never saves.
  function granted(f, refs, have) {
    var out = [], seen = {}, bySlug = {};
    (refs.abilities || []).forEach(function (e) { if (e && e.slug) bySlug[e.slug] = e; });
    have.forEach(function (a) { seen[key(a.name)] = true; });
    function grant(from, slugs) {
      (Array.isArray(slugs) ? slugs : []).forEach(function (s) {
        var e = bySlug[s];
        if (!e || !e.properties) return;
        var a = fromEntry(e, from);
        if (seen[key(a.name)]) return;
        seen[key(a.name)] = true;
        out.push(a);
      });
    }
    function entry(e) { if (e && e.properties) grant(e.name, e.properties.grants_abilities); }
    [['perks_json', 'perks'], ['titles_json', 'titles'], ['treasures_json', 'treasures']].forEach(function (p) {
      names(f[p[0]]).forEach(function (n) { entry(find(refs[p[1]], n)); });
    });
    if (choice(f, 'complication')) entry(find(refs.complications, choice(f, 'complication')));
    var anc = find(refs.ancestries, f.ancestry);
    if (anc && anc.properties) {
      var via = {};
      (anc.properties.signature_traits || []).forEach(function (t) { if (t && t.name) via[lower(t.name)] = true; });
      names(f.ancestry_choices_json).forEach(function (n) { via[lower(n)] = true; });
      grant(anc.name, (anc.properties.grants_abilities || []).filter(function (s) {
        var e = bySlug[s], t = e && e.properties && e.properties.granted_via;
        return !!t && !!via[lower(t)];
      }));
    }
    return out;
  }

  // The hero's bonus is the highest of the ability's characteristics the page
  // holds, as the character sheet works it out.
  function bonusFor(a, f) {
    var best = null;
    (Array.isArray(a.powerRollChars) ? a.powerRollChars : []).forEach(function (k) {
      var v = number(f[lower(k)]);
      if (v !== null && (best === null || v > best)) best = v;
    });
    return best;
  }

  // tierText is one synced tier: the damage worked out for this hero and any
  // other words Foundry sent whole. Text still holding a placeholder is left
  // to the hero's page rather than shown with a hole in it.
  function tierText(a, n, bonus) {
    var k = 'tier' + n, bits = [], more = false;
    (Array.isArray(a.tiers) ? a.tiers : []).forEach(function (eff) {
      if (!eff || typeof eff !== 'object') return;
      var d = eff.damage && eff.damage[k];
      if (d) {
        var val = String(d.value == null ? '' : d.value).replace(/@chr/gi, bonus === null ? '@chr' : String(bonus));
        if (/^\s*\d+(\s*\+\s*-?\d+)*\s*$/.test(val)) val = String(val.split('+').reduce(function (s, x) { return s + Number(x); }, 0));
        if (val && val !== '0') bits.push(val + (Array.isArray(d.types) && d.types.length ? ' ' + d.types.join('/') : '') + ' damage');
        return;
      }
      var t = eff[k] || (eff.type && eff[eff.type] && typeof eff[eff.type] === 'object' ? eff[eff.type][k] : null);
      if (t && typeof t === 'object') t = t.display || t.text || t.description;
      if (typeof t !== 'string' || !t) return;
      if (/\{\{|\[\[/.test(t)) more = true; else bits.push(t.replace(/<[^>]*>/g, ''));
    });
    if (more) bits.push('more on the hero’s page');
    return bits.join('; ');
  }

  function shape(a, f) {
    var bonus = bonusFor(a, f), cat = lower(a.category), t = lower(a.type);
    var cost = Number(a.cost) > 0 ? Number(a.cost) : 0;
    var kind = cat === 'freestrike' ? 'free' : t.indexOf('trigger') !== -1 ? 'triggered'
      : (t === 'main' || t === 'action') ? 'main' : t ? 'maneuver'
      : (cat === 'signature' || cat === 'heroic' || cost || bonus !== null) ? 'main' : 'maneuver';
    var effect = String(a.effect || a.effectAfter || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      name: String(a.name || 'Ability'), from: a.from || '', kind: kind, main: kind === 'main', cost: cost,
      signature: cat === 'signature', bonus: bonus,
      tiers: a.printed || [1, 2, 3].map(function (n) { return tierText(a, n, bonus); }),
      effect: /\[\[/.test(effect) ? '' : effect
    };
  }

  function read(fields, refs) {
    var f = fields || {}, S = DrawSteelStatblock, cls = choice(f, 'class');
    var saved = S.parseJSON(f.abilities_json, []);
    var have = (Array.isArray(saved) ? saved : []).filter(function (a) { return a && typeof a === 'object'; })
      .map(function (a) { return own(a, refs || {}, cls); });
    var res = String(f.heroic_resource_name || '').trim();
    return {
      cls: cls, level: number(f.level),
      recoveries: number(f.recoveries), recoveriesMax: number(f.recoveries_max),
      resourceName: res ? S.cap(res) : 'Heroic resource', resource: number(f.heroic_resource_current) || 0,
      abilities: have.concat(granted(f, refs || {}, have)).map(function (a) { return shape(a, f); })
    };
  }

  function html(hero, name, ref) {
    var S = DrawSteelStatblock, esc = S.esc;
    var who = [hero.cls, hero.level !== null ? 'Level ' + hero.level : '',
      hero.changedBy && hero.changedBy.length ? 'Changed by ' + hero.changedBy.join(', ') : ''].filter(Boolean).join(' · ');
    var cell = function (label, value) { return '<div class="sbx-cell"><span class="sbx-v">' + value + '</span><span class="sbx-l">' + esc(label) + '</span></div>'; };
    // As on the sheet: the count is never clamped, and a maximum of 0 isn't shown.
    var rec = hero.recoveries === null ? '—' : esc(hero.recoveries + (hero.recoveriesMax ? ' / ' + hero.recoveriesMax : ''));
    var h = '<article class="sbx sbx-hero" aria-label="' + esc(name) + ' hero">' +
      '<header class="sbx-head"><div class="sbx-title"><h3 class="sbx-name">' + esc(name) + '</h3>' +
      (who ? '<p class="sbx-kw">' + esc(who) + '</p>' : '') + '</div></header>' +
      '<div class="sbx-strip sbx-strip-hero">' + cell('Recoveries', rec) + cell(hero.resourceName, esc(S.signed(hero.resource).replace('+', ''))) + '</div>';
    hero.abilities.forEach(function (a, i) {
      var kind = (a.signature ? 'Signature' : KIND[a.kind]) + (a.cost ? ' · ' + a.cost + ' ' + hero.resourceName : '');
      h += '<section class="sbx-ab"><div class="sbx-ab-top"><h4 class="sbx-ab-name">' + esc(a.name) + '</h4><span class="sbx-kind">' + esc(kind) + '</span></div>' +
        (a.from ? '<p class="sbx-eff">From ' + esc(a.from) + '</p>' : '');
      if (a.bonus !== null) {
        h += '<p class="sbx-roll"><span>Power roll ' + esc(S.signed(a.bonus)) + '</span>' + S.rollButtonHtml('h' + i, a.bonus, a.name) + '</p>';
      }
      if (a.tiers.some(Boolean)) {
        h += '<ul class="sbx-tiers">' + ['≤ 11', '12–16', '17 +'].map(function (band, n) {
          return a.tiers[n] ? '<li><span class="sbx-t">' + band + '</span><span>' + S.text(a.tiers[n], ref) + '</span></li>' : '';
        }).join('') + '</ul>';
      }
      if (a.effect) h += '<p class="sbx-eff"><b>Effect</b> ' + S.text(a.effect, ref) + '</p>';
      h += '</section>';
    });
    if (!hero.abilities.length) h += '<p class="sbx-empty">No abilities yet.</p>';
    return h + '</article>';
  }

  return { isHero: isHero, loadRefs: loadRefs, loadLayers: loadLayers, layered: layered, read: read, html: html };
})();

DrawSteelStatblock.PracticeHero = DrawSteelPracticeHero;

// ── The page panel ──────────────────────────────────────────────────────────

// StatblockPanel is one mounted panel. boot.js calls init with the registered
// object as `this` for every mount, so per-page state lives here, never on it.
function StatblockPanel(el, config) {
  this.el = el;
  this.config = config || {};
  this.cid = this.config.campaignId ? String(this.config.campaignId) : '';
  this.eid = this.config.entityId ? String(this.config.entityId) : '';
  this.isGM = this.config.isGm === true;
  // isOwner is the page's player, such as a companion's: the system lets
  // them move its current Stamina, and the server checks every write.
  this.isOwner = this.config.isOwner === true;
  this.play = { cur: null, saved: null, timer: null, saving: false, msg: '', condOpen: false, condSaving: false, rolling: false };
  this.condOptions = [];
  this.entity = null;
  this.refs = { orgs: [], roles: [] };
  this.ref = null;
  this.editor = null;
  this.fold = null;
  this.publishOpen = false;
  this.fvtt = { sendBack: null, gm: {}, saving: false, error: '', match: { data: null, saving: false, error: '', search: null } };
  this.cmp = null;
  // tab is the form on show: '' for the first form, else a form id.
  this.forms = { list: [], shown: [], current: '', loaded: false, error: false, saving: false, tab: '', msg: '', msgKind: '' };
  // vr is what this page is to variants: a recipe, a variant, an original.
  this.vr = { loaded: false, doc: null, kids: [], recipes: null, open: '', pick: '', msg: '', msgHtml: '', msgKind: '', saving: false };
  // mal is the Director's Malice features for this creature's group.
  this.mal = { open: false, set: null, group: '', tried: false };
  var rahOpen = false;
  try { rahOpen = window.localStorage.getItem(RAH_KEY) === '1'; } catch (e) { rahOpen = false; }
  this.rah = { open: rahOpen, items: [], who: '', unfolded: {} };
  // fa is the monster an NPC page fights as: the choice as saved (the gm half
  // of its state, director only), the creature page it borrows, once read,
  // and the last Stop, which Undo puts back.
  this.creaturePage = false;
  this.fa = { choice: null, unread: false, creature: null, creatureFor: '', loading: false, error: false, saving: false, undo: null, undoName: '', msg: '', msgKind: '', picker: null };
}

// Whether the Rules at hand drawer is open, kept per browser.
var RAH_KEY = 'ds-statblock-rules-at-hand';

StatblockPanel.prototype.start = function () {
  var self = this, S = DrawSteelStatblock;
  if (!this.cid || !this.eid) return Promise.resolve();
  // A practice fight's mounts neither claim the page nor yield to one that has:
  // the real panel and a practice of the same creature can sit side by side.
  if (this.readOnly()) return this.startPractice();
  // One stat block per page: a hand-placed copy defers to the host's panel.
  var doc = this.el.ownerDocument;
  var others = doc && doc.querySelectorAll ? doc.querySelectorAll('[data-ds-statblock-entity="' + this.eid.replace(/"/g, '') + '"]') : [];
  if (others && others.length) return Promise.resolve();
  this.el.setAttribute('data-ds-statblock-entity', this.eid);
  if (typeof DrawSteelRefRenderer !== 'undefined') this.ref = new DrawSteelRefRenderer('', this.cid);
  var entityUrl = '/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid);
  return Promise.all([
    S.getJSON(entityUrl),
    S.creatureType(this.cid).catch(function () { return null; })
  ]).then(function (r) {
    var entity = r[0], type = r[1];
    var fields = (entity && (entity.fields_data || entity.custom_fields)) || {};
    self.condOptions = S.condOptions(type);
    var creaturePage = !!(type && entity && entity.entity_type_id === type.id);
    // What an NPC fights as is the director's: a player sees the panel only
    // once the page has a stat block of its own. The director still gets the
    // quiet way to build one, or to borrow one.
    var isCreature = creaturePage || S.hasStatblock(fields);
    if (!entity || (!isCreature && !self.isGM)) { self.el.hidden = true; return null; }
    self.entity = entity;
    self.creaturePage = creaturePage;
    return Promise.all([S.loadRefs(self.cid, self.isGM), self.ref ? self.ref.load() : null,
      self.isGM && !creaturePage ? self.loadFightsAs() : null]).then(function (x) {
      self.refs = x[0];
      if (self.ref && self.ref.injectStyles) self.ref.injectStyles();
      self.render();
      if (self.isGM) { self.loadFoundry(); self.loadMatch(); }
      return Promise.all([self.loadForms(), self.isGM ? self.loadVariant() : null]);
    });
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not load this creature', err);
    self.el.hidden = true;
  });
};

StatblockPanel.prototype.fields = function () {
  return (this.entity && (this.entity.fields_data || this.entity.custom_fields)) || {};
};

StatblockPanel.prototype.render = function () {
  // The monster maker draws this panel while it edits here.
  if (this.maker) return;
  if (this.readOnly()) { this.renderPractice(); return; }
  var S = DrawSteelStatblock, esc = S.esc;
  S.injectStyles(this.el.ownerDocument);
  var f = this.fields();
  var name = (this.entity && this.entity.name) || '';
  this.el.hidden = false;
  if (!this.el.classList || !this.el.classList.contains('ds-statblock-panel')) this.el.className = 'ds-statblock-panel';
  if (this.isGM && this.vr.doc && this.vr.doc.recipe) {
    this.el.innerHTML = this.recipeHtml();
    this.bind();
    return;
  }
  // A page fighting as a monster is not a recipe, and shows that monster's stat block.
  var borrowed = this.isGM && !this.creaturePage && !S.hasStatblock(f) ? S.fightsAs(this.fa.choice) : null;
  if (borrowed) { this.renderBorrowed(borrowed); return; }
  // A recipe page has no stat block; wait to learn it is one before offering to build one.
  if (!S.hasStatblock(f) && this.isGM && !this.vr.loaded) { this.el.hidden = true; return; }
  if (!S.hasStatblock(f) && this.isGM && this.vr.error) {
    this.el.innerHTML = '<div class="sbx sbx-start"><p class="sbx-line">Could not read whether this page is a variant recipe. Reload to try again.</p></div>';
    return;
  }
  if (!S.hasStatblock(f)) {
    // A page with no stat block yet: the director gets a way to start one; a
    // player sees nothing rather than an empty card.
    if (!this.isGM) { this.el.hidden = true; return; }
    // One quiet line, not a card: most NPCs never fight. An NPC can fight as
    // a monster instead; a creature page always has its own.
    var fa = this.fa;
    this.el.innerHTML = '<p class="sbx-quiet"><b>' + esc(name) + '</b> has no stat block yet. ' +
      (this.creaturePage || fa.unread ? '' : '<button type="button" class="sbx-word" data-sbx-act="fa-open" aria-haspopup="dialog">Fights as…</button>') +
      '<button type="button" class="btn-ghost btn-sm" data-sbx-act="edit">Build its stat block</button>' +
      (fa.undo !== null ? '<span class="sbx-fa-undo" role="status">No longer fights as ' + esc(fa.undoName) + '. <button type="button" class="sbx-word" data-sbx-act="fa-undo">Undo</button></span>' : '') +
      (fa.msg ? '<span class="sbx-msg' + (fa.msgKind ? ' is-' + fa.msgKind : '') + '" role="status">' + esc(fa.msg) + '</span>' : '') + '</p>';
    this.bind();
    return;
  }
  var form = this.form();
  var bar = '<div class="sbx-bar"><span class="sbx-bar-l">Stat block</span>';
  if (this.isGM && form) {
    bar += '<span class="sbx-bar-r"><button type="button" class="btn-secondary btn-sm" data-sbx-act="form-edit">Edit form</button></span>';
  } else if (this.isGM) {
    bar += '<span class="sbx-bar-r"><button type="button" class="btn-secondary btn-sm" data-sbx-act="edit">Edit stat block</button>' +
      '<button type="button" class="sbx-word" data-sbx-act="publish" aria-expanded="' + (this.publishOpen ? 'true' : 'false') + '">Publish</button></span>';
  }
  bar += '</div>';
  var pub = (this.isGM && this.publishOpen && !form) ? this.publishHtml() : '';
  var body;
  if (form) {
    var v = DrawSteelForms.view(f, S.pictures(this.entity), form);
    this.shownFields = v.fields;
    body = this.formNoteHtml(form, v) + this.withRules(name, S.html(name, v.fields, { ref: this.ref, refs: this.refs, picture: { art: v.art, token: v.token, page: v.art || v.token }, tag: this.tagFor(v), key: this.isGM, roll: this.playShown() })) +
      this.goneHtml(v);
  } else {
    this.shownFields = f;
    body = this.sourceHtml() + this.withRules(name, S.html(name, f, { ref: this.ref, refs: this.refs, book: this.bookProps(), picture: S.pictures(this.entity), key: this.isGM, roll: this.playShown() }));
  }
  this.el.innerHTML = '<div class="sbx-wrap">' + bar + pub + this.tabsHtml() + '<div class="sbx-msg" role="status" aria-live="polite"></div>' + this.playHtml() + body +
    (!form ? this.maliceHtml() : '') +
    (this.isGM && !form ? '<div data-sbx-fvtt-box>' + S.foundryHtml(f, this.fvtt) + '</div>' + this.variantsHtml() : '') + '</div>';
  this.arrive();
  this.bind();
  if (this.ref && this.ref.bindCards && !this._unbindCards) this._unbindCards = this.ref.bindCards(this.el);
  if (!form) { this.loadBook(); this.loadMalice(); }
};

// maliceHtml is the Director's folded Malice features section; '' for a player
// and when the creature's group has none.
StatblockPanel.prototype.maliceHtml = function () {
  var S = DrawSteelStatblock, m = this.mal;
  if (!this.isGM || !m.set) return '';
  var body = S.maliceBodyHtml(m.set, m.group, this.ref);
  if (!body) return '';
  var id = 'sbx-mal-' + S.esc(this.eid);
  return '<div class="sbx-mal"><button type="button" class="sbx-word" data-sbx-act="malice" aria-expanded="' + (m.open ? 'true' : 'false') + '" aria-controls="' + id + '">Malice features</button>' +
    '<div class="sbx-mal-body' + (m.open ? ' is-open' : '') + '" id="' + id + '"><div class="sbx-mal-in">' + body + '</div></div></div>';
};

// loadMalice reads the features once, only for the Director, and quietly: a
// failed read leaves the section out and the stat block as it is.
StatblockPanel.prototype.loadMalice = function () {
  var self = this, S = DrawSteelStatblock, m = this.mal;
  if (!this.isGM || m.tried || !this.cid) return;
  m.tried = true;
  var base = '/campaigns/' + encodeURIComponent(this.cid) + '/systems/drawsteel/data/';
  var f = this.fields();
  var mon = S.bookSource(f) ? S.getJSON(base + 'monsters.json').catch(function () { return null; }) : Promise.resolve(null);
  Promise.all([mon, S.getJSON(base + 'malice-features.json')]).then(function (r) {
    var group = S.maliceGroup(f, r[0], r[1]);
    if (!group) return;
    m.group = group;
    m.set = S.maliceFeatures(r[1], group);
    if (!self.editor) self.render();
  }).catch(function () { /* no section, the stat block stands */ });
};

// toggleMalice opens or folds the section in place, so the height animates.
StatblockPanel.prototype.toggleMalice = function () {
  var m = this.mal;
  m.open = !m.open;
  var btn = this.el.querySelector('[data-sbx-act="malice"]'), body = this.el.querySelector('.sbx-mal-body');
  if (btn) btn.setAttribute('aria-expanded', String(m.open));
  if (body) body.classList.toggle('is-open', m.open);
};

// withRules sets the Rules at hand tab and drawer beside a drawn stat block.
// The drawer lists only the rules that block uses; whether it is open is
// remembered for this browser.
StatblockPanel.prototype.withRules = function (name, sbHtml) {
  var S = DrawSteelStatblock;
  var items = S.rulesAtHand(sbHtml, this.ref);
  this.rah.items = items;
  this.rah.who = name;
  if (!items.length) return sbHtml;
  return '<div class="sbx-withrah' + (this.rah.open ? ' is-open' : '') + '"><div class="sbx-withrah-main">' + sbHtml + '</div>' +
    S.rahHtml(items, name, this.rah.open, this.rah.unfolded, this.eid) + '</div>';
};

StatblockPanel.prototype.toggleRules = function () {
  var r = this.rah;
  r.open = !r.open;
  try { window.localStorage.setItem(RAH_KEY, r.open ? '1' : '0'); } catch (e) { /* not remembered, still works */ }
  var wrap = this.el.querySelector('.sbx-withrah');
  if (!wrap) return;
  wrap.classList.toggle('is-open', r.open);
  var side = wrap.querySelector('.sbx-rah-side'), tab = wrap.querySelector('.sbx-rah-tab'), box = wrap.querySelector('.sbx-rah');
  if (side) side.classList.toggle('is-open', r.open);
  if (tab) tab.setAttribute('aria-expanded', String(r.open));
  if (box) box.hidden = !r.open;
};

// unfoldRule shows or folds one rule's whole text in the drawer, redrawing the
// drawer alone so the page keeps its place and the row keeps focus.
StatblockPanel.prototype.unfoldRule = function (key) {
  var S = DrawSteelStatblock, r = this.rah;
  r.unfolded[key] = !r.unfolded[key];
  var side = this.el.querySelector('.sbx-rah-side');
  if (!side) return;
  var tmp = this.el.ownerDocument.createElement('div');
  tmp.innerHTML = S.rahHtml(r.items, r.who, r.open, r.unfolded, this.eid);
  if (tmp.firstChild) side.parentNode.replaceChild(tmp.firstChild, side);
  var rows = this.el.querySelectorAll('[data-sbx-rah-row]');
  for (var i = 0; i < rows.length; i++) if (rows[i].getAttribute('data-sbx-rah-row') === key) { rows[i].focus(); break; }
};

// arrive fades the panel in the first time it shows a stat block. The class
// goes on the mount, which outlives each redraw, so the reads that finish a
// moment later cannot cut the fade short or start it again.
StatblockPanel.prototype.arrive = function () {
  var el = this.el;
  if (this.arrived) return;
  this.arrived = true;
  if (!el.classList || !el.addEventListener) return;
  el.classList.add('is-arriving');
  var done = function (e) {
    if (e && e.target !== el) return;
    el.classList.remove('is-arriving');
    el.removeEventListener('animationend', done);
    el.removeEventListener('animationcancel', done);
  };
  el.addEventListener('animationend', done);
  el.addEventListener('animationcancel', done);
  // Under Calm, Off and a device asking for less motion nothing plays, so no
  // end is ever heard: the class comes off now.
  try {
    var view = el.ownerDocument && el.ownerDocument.defaultView;
    if (!view || view.getComputedStyle(el).animationName === 'none') done();
  } catch (e) { done(); }
};

// source is the comparison with the book entry this page names. It starts
// afresh when the page names another, as starting from a book monster makes it.
StatblockPanel.prototype.source = function () {
  var slug = DrawSteelStatblock.bookSource(this.fields());
  if (!this.cmp || this.cmp.slug !== slug) this.cmp = { slug: slug, open: false, book: null, missing: false, error: false, loading: false, saving: false, msg: '', msgKind: '', undo: null };
  return this.cmp;
};

// sourceHtml is the director's banner on a page copied from the book, with
// the comparison folded open under it. Players never see either.
StatblockPanel.prototype.sourceHtml = function () {
  var S = DrawSteelStatblock, f = this.fields();
  if (!this.isGM || !S.bookSource(f)) return '';
  var c = this.source(), group = c.book && c.book.properties && c.book.properties.group;
  return '<div class="sbx-src"><span class="sbx-src-t">Copied from the <b>Draw Steel book</b>' + (group ? ' (' + S.esc(group) + ')' : '') + '. Changes you make stay on this page.</span>' +
    '<button type="button" class="btn-secondary btn-sm" data-sbx-act="compare" aria-expanded="' + c.open + '" aria-controls="sbx-cmp-' + S.esc(this.eid) + '">Compare with the book</button></div>' +
    '<div class="sbx-cmp" id="sbx-cmp-' + S.esc(this.eid) + '"' + (c.open ? '' : ' hidden') + '>' + (c.open ? S.compareHtml(f, c) : '') + '</div>';
};

// bookProps are the book entry's fields for a page copied from it, once read:
// the marks and the editor tell the book's figures from the director's.
StatblockPanel.prototype.bookProps = function () {
  var c = this.source();
  return (this.isGM && c && c.book && c.book.properties) || null;
};

// loadBook reads the book entry once, quietly, for a page copied from the
// book, so its stat block can say which figures are the book's.
StatblockPanel.prototype.loadBook = function () {
  var self = this, S = DrawSteelStatblock, c = this.source();
  var slug = S.bookSource(this.fields());
  if (!this.isGM || !slug || c.book || c.missing || c.loading || c.tried) return;
  c.tried = true;
  S.getJSON('/campaigns/' + encodeURIComponent(this.cid) + '/systems/drawsteel/data/monsters.json').then(function (list) {
    c.book = S.findBySlug(S.unwrap(list), slug);
    c.missing = !c.book;
    if (c.book && !self.editor) self.render();
  }).catch(function () { /* the marks stay as the formula alone gives them */ });
};

// The book is the package's monsters.json, read once per page when the
// director first opens the comparison.
StatblockPanel.prototype.toggleCompare = function () {
  var self = this, S = DrawSteelStatblock, c = this.source();
  c.open = !c.open;
  if (!c.open) { c.msg = ''; c.undo = null; this.render(); this.focus('[data-sbx-act="compare"]'); return; }
  if (c.book || c.missing) { this.render(); this.focus('.sbx-cmp-h h4'); return; }
  c.loading = true; c.error = false;
  c.tried = true;
  this.render();
  var slug = S.bookSource(this.fields());
  S.getJSON('/campaigns/' + encodeURIComponent(this.cid) + '/systems/drawsteel/data/monsters.json').then(function (list) {
    c.book = S.findBySlug(S.unwrap(list), slug);
    c.missing = !c.book;
  }).catch(function () {
    c.error = true;
  }).then(function () {
    c.loading = false;
    self.render();
    self.focus('.sbx-cmp-h h4');
  });
};

StatblockPanel.prototype.focus = function (sel) {
  var x = this.el.querySelector && this.el.querySelector(sel);
  if (x && x.focus) x.focus();
};

// saveFields lays a patch over the page's current fields (read fresh, so values
// Foundry sent back survive) and saves; undefined removes a key.
StatblockPanel.prototype.saveFields = function (patch) {
  var self = this, S = DrawSteelStatblock;
  var url = '/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid);
  return S.getJSON(url).then(function (cur) {
    var merged = {}, k, now = (cur && cur.fields_data) || {};
    for (k in now) if (Object.prototype.hasOwnProperty.call(now, k)) merged[k] = now[k];
    for (k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) { if (patch[k] === undefined) delete merged[k]; else merged[k] = patch[k]; }
    var name = (cur && cur.name) || (self.entity && self.entity.name) || '';
    return S.apiFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, fields_data: merged }) })
      .then(function (res) {
        if (!res.ok) throw new Error('save ' + res.status);
        self.entity.fields_data = merged;
      });
  });
};

// take applies the book's value for one difference (n), all of them ('all'),
// or puts back what the last take replaced ('undo').
StatblockPanel.prototype.take = function (what) {
  var self = this, S = DrawSteelStatblock, c = this.source(), f = this.fields(), patch, prev, said;
  if (c.saving || !c.book) return;
  if (what === 'undo') {
    if (!c.undo) return;
    patch = c.undo; prev = null; said = 'Undone.';
  } else {
    var ds = S.bookDiffs(f, c.book.properties || {});
    var pick = what === 'all' ? ds : (ds[+what] ? [ds[+what]] : []);
    if (!pick.length) return;
    patch = S.takeBook(f, c.book.properties || {}, pick);
    prev = {};
    Object.keys(patch).forEach(function (k) { prev[k] = Object.prototype.hasOwnProperty.call(f, k) ? f[k] : undefined; });
    said = what === 'all' ? 'Took the book’s values for everything.' : 'Took the book’s ' + pick[0].label.toLowerCase() + '.';
  }
  c.saving = true; c.msg = 'Saving…'; c.msgKind = '';
  this.render();
  this.saveFields(patch).then(function () {
    c.undo = prev; c.msg = said;
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not take the book’s value', err);
    c.msg = 'Could not save that. Try again.'; c.msgKind = 'error';
  }).then(function () {
    c.saving = false;
    self.render();
    self.focus('.sbx-cmp-h h4');
  });
};

// ── Fights as ───────────────────────────────────────────────────────────────

// renderBorrowed shows the director the stat block an NPC page borrows: whose
// it is and where it comes from, then that monster's stat block, with Change,
// Copy to edit and Stop. Players never see it.
StatblockPanel.prototype.renderBorrowed = function (fa) {
  var S = DrawSteelStatblock, esc = S.esc, st = this.fa;
  var name = (this.entity && this.entity.name) || '';
  var opts = { ref: this.ref, refs: this.refs, picture: S.pictures(this.entity), key: true };
  var body = '', ready = false;
  if (fa.from === 'book') {
    ready = !!(fa.stats && S.hasStatblock(fa.stats));
    body = ready ? S.html(fa.name, fa.stats, opts)
      : '<p class="sbx-line">The book’s numbers weren’t saved with this choice. Choose <b>' + esc(fa.name) + '</b> again with Change.</p>';
  } else if (fa.from === 'page') {
    var cr = st.creatureFor === fa.id ? st.creature : null;
    if (st.creatureFor !== fa.id) this.loadBorrowed(fa);
    if (st.creatureFor !== fa.id || st.loading) body = '<p class="sbx-line sbx-soon">Loading the stat block…</p>';
    else if (st.error || !cr) body = '<p class="sbx-line">Could not open <b>' + esc(fa.name) + '</b>. The page may have been removed: choose another with Change, or Stop.</p>';
    else if (!S.hasStatblock(cr.fields_data || {})) body = '<p class="sbx-line"><b>' + esc(cr.name || fa.name) + '</b> has no stat block yet, so there are no numbers to borrow.</p>';
    else { ready = true; body = S.html(cr.name || fa.name, cr.fields_data, opts); }
  } else {
    var sum = S.fightsAsSummary(fa);
    body = '<p class="sbx-line">' + (sum ? esc(sum) + '. ' : '') + 'Its numbers and abilities are in Foundry' +
      (fa.pack ? ', in the ' + esc(fa.pack) + ' compendium' : '') + ', and this NPC’s sheet there shows them after the next sync.</p>';
  }
  this.el.hidden = false;
  var dis = st.saving ? ' disabled' : '';
  var line = '<p class="sbx-fa">Fights as <b>' + esc(fa.name) + '</b><span class="sbx-fa-src">· ' + esc(S.FIGHTS_AS_FROM[fa.from]) + '</span>' +
    '<span class="sbx-fa-acts"><button type="button" class="sbx-word" data-sbx-act="fa-change" aria-haspopup="dialog"' + dis + '>Change</button>' +
    (fa.from !== 'foundry' && ready ? '<button type="button" class="sbx-word" data-sbx-act="fa-own"' + dis + '>Copy to edit</button>' : '') +
    '<button type="button" class="sbx-word" data-sbx-act="fa-stop"' + dis + '>Stop</button></span></p>';
  var note = '<p class="sbx-fa-note">Borrowed, not copied. <b>' + esc(name) + '</b> keeps its own name, picture and page. Only you see this; players see no stat block until the page has its own.</p>';
  this.el.innerHTML = '<div class="sbx-wrap"><div class="sbx-bar"><span class="sbx-bar-l">Stat block</span></div>' + line +
    '<div class="sbx-msg' + (st.msgKind ? ' is-' + st.msgKind : '') + '" role="status" aria-live="polite">' + esc(st.msg) + '</div>' + body + note + '</div>';
  this.arrive();
  this.bind();
};

// loadBorrowed reads the creature page an NPC borrows, as it is now.
StatblockPanel.prototype.loadBorrowed = function (fa) {
  var self = this, st = this.fa;
  st.creatureFor = fa.id; st.creature = null; st.error = false; st.loading = true;
  DrawSteelStatblock.getJSON('/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(fa.id)).then(function (e) {
    if (st.creatureFor !== fa.id) return;
    st.creature = e || null;
    st.error = !e;
  }).catch(function () {
    if (st.creatureFor === fa.id) st.error = true;
  }).then(function () {
    if (st.creatureFor !== fa.id) return;
    st.loading = false;
    if (!self.editor) self.render();
  });
};

// loadFightsAs reads the choice. One that can't be read leaves the page as
// having none, and says so, rather than offering a choice over it.
StatblockPanel.prototype.loadFightsAs = function () {
  var st = this.fa;
  return DrawSteelStatblock.getJSON(this.formUrl(DrawSteelStatblock.FIGHTS_AS_KEY)).then(function (d) {
    st.choice = d && d.gm && typeof d.gm === 'object' ? d.gm : {};
  }, function () {
    st.choice = null; st.unread = true;
    st.msg = 'Could not read which monster this NPC fights as. Reload to try again.'; st.msgKind = 'error';
  });
};

// saveFightsAs saves the choice (an object, or {} for none) as the gm half of
// the page's state, and redraws. Resolves true once saved.
StatblockPanel.prototype.saveFightsAs = function (choice) {
  var S = DrawSteelStatblock, st = this.fa;
  if (st.saving) return Promise.resolve(false);
  st.saving = true; st.msg = ''; st.msgKind = '';
  return S.apiFetch(this.formUrl(S.FIGHTS_AS_KEY), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gm: choice })
  }).then(function (res) {
    if (!res.ok) throw new Error('save ' + res.status);
    st.choice = choice;
    st.creatureFor = ''; st.creature = null;
    return true;
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not save what this NPC fights as', err);
    st.msg = 'Could not save that. Try again.'; st.msgKind = 'error';
    return false;
  }).then(function (ok) {
    st.saving = false;
    return ok;
  });
};

// stopFightsAs takes the choice off the page; Undo puts it back. Foundry
// follows and the NPC there has no stat block again.
StatblockPanel.prototype.stopFightsAs = function () {
  var self = this, S = DrawSteelStatblock, st = this.fa;
  var prev = st.choice, fa = S.fightsAs(prev);
  this.saveFightsAs({}).then(function (ok) {
    if (ok) { st.undo = prev; st.undoName = fa ? fa.name : ''; }
    self.render();
    self.focus(ok ? '[data-sbx-act="fa-undo"]' : '[data-sbx-act="fa-stop"]');
  });
};

StatblockPanel.prototype.undoStop = function () {
  var self = this, st = this.fa, prev = st.undo;
  if (prev === null) return;
  this.saveFightsAs(prev).then(function (ok) {
    if (ok) st.undo = null;
    self.render();
    self.focus(ok ? '[data-sbx-act="fa-change"]' : '[data-sbx-act="fa-undo"]');
  });
};

// ownCopy is what Copy to edit writes on the NPC's page: the stat block's
// numbers and abilities that have a value, never the monster's faction, so
// nothing the NPC already says about itself is overwritten.
function ownCopy(src) {
  var S = DrawSteelStatblock, all = S.toFields(S.normalize(src)), out = {}, k, v;
  for (k in all) {
    if (!Object.prototype.hasOwnProperty.call(all, k) || k === 'faction') continue;
    v = all[k];
    if (v === undefined || v === null || v === '' || v === '[]') continue;
    out[k] = v;
  }
  return out;
}

// copyFightsAs turns the borrowed stat block into the page's own, to edit
// freely: a later change to the monster no longer reaches it. A book
// monster's copy remembers the entry, so Compare with the book still works.
// The numbers are saved first: a page with its own stat block wins over a
// choice, so a failed clear after them still leaves the copy in charge.
StatblockPanel.prototype.copyFightsAs = function () {
  var self = this, S = DrawSteelStatblock, st = this.fa, fa = S.fightsAs(st.choice);
  if (!fa || st.saving) return;
  var src = fa.from === 'book' ? fa.stats : (st.creatureFor === fa.id && st.creature ? st.creature.fields_data : null);
  if (!src || !S.hasStatblock(src)) return;
  var own = ownCopy(src);
  if (fa.from === 'book') own[S.SOURCE_KEY] = fa.id;
  st.saving = true; st.msg = ''; st.msgKind = '';
  this.saveFields(own).then(function () {
    st.saving = false;
    return self.saveFightsAs({}).then(function (cleared) { return cleared ? true : 'kept'; });
  }, function (err) {
    st.saving = false;
    if (typeof console !== 'undefined') console.warn('Stat block: could not copy the stat block', err);
    st.msg = 'Could not save that. Try again.'; st.msgKind = 'error';
    return false;
  }).then(function (ok) {
    st.undo = null;
    self.render();
    // The copy is the page's own and wins either way; a choice that could not
    // be cleared comes back only if these numbers are emptied, so say so.
    if (ok === 'kept') { st.msg = ''; self.say('A copy of ' + fa.name + '’s stat block. The page still names ' + fa.name + ' to fight as, and goes back to it if you clear these numbers.', ''); self.focus('[data-sbx-act="edit"]'); }
    else if (ok) { self.say('A copy of ' + fa.name + '’s stat block. Changes you make stay on this page.', 'ok'); self.focus('[data-sbx-act="edit"]'); }
    else self.focus('[data-sbx-act="fa-own"]');
  });
};

// The picker's three places, in order.
var FA_TABS = [['book', 'The book'], ['campaign', 'This campaign'], ['foundry', 'Foundry']];

// openFightsAs opens the picker beside the page (or as a sheet on a phone):
// a search, then The book, This campaign and Foundry. Picking a row saves it.
StatblockPanel.prototype.openFightsAs = function () {
  var self = this, S = DrawSteelStatblock, esc = S.esc, doc = this.el.ownerDocument;
  // Never offer a choice over one that could not be read.
  if (this.fa.picker || this.fa.unread || !doc) return;
  var name = (this.entity && this.entity.name) || '';
  // The fold-out pads its first child for the editor; the picker sits inside.
  var host = doc.createElement('div');
  host.innerHTML = '<div class="sbx-pick"><div class="sbx-pick-top"><h3 class="sbx-pick-h">' + esc(name || 'This NPC') + ' fights as…</h3>' +
    '<button type="button" class="sbx-word" data-fa-close>Close</button></div>' +
    '<input class="input sbx-pick-q" type="search" data-fa-q placeholder="Search monsters" autocomplete="off" aria-label="Search monsters">' +
    '<div class="sbx-pick-tabs" role="tablist" aria-label="Where to look">' + FA_TABS.map(function (t, i) {
      return '<button type="button" role="tab" class="sbx-tab sbx-pick-tab" data-fa-tab="' + t[0] + '" aria-selected="' + (i === 0) + '" tabindex="' + (i === 0 ? '0' : '-1') + '">' + t[1] + '</button>';
    }).join('') + '</div>' +
    '<ul class="sbx-pick-list" data-fa-list></ul>' +
    '<p class="sbx-pick-msg" role="status" aria-live="polite"></p>' +
    '<p class="sbx-pick-note">On the next sync ' + esc(name || 'this NPC') + '’s sheet in Foundry shows that stat block, and it can be placed in a fight.</p></div>';
  var pk = { tab: 'book', cache: {}, rows: [], seq: 0, timer: null, fold: null };
  this.fa.picker = pk;
  pk.fold = S.foldOut(this.el, host, {
    chronicle: (typeof Chronicle !== 'undefined') ? Chronicle : null,
    label: name ? name + ' fights as' : 'Fights as',
    leave: function () { self.closeFightsAs(); }
  });
  if (!pk.fold) { this.fa.picker = null; return; }
  var q = host.querySelector('[data-fa-q]');
  host.addEventListener('input', function (e) {
    if (e.target !== q) return;
    clearTimeout(pk.timer);
    // Foundry is searched on Chronicle; the other lists filter at once.
    if (pk.tab === 'foundry') pk.timer = setTimeout(function () { self.paintPicker(); }, 250);
    else self.paintPicker();
  });
  host.addEventListener('click', function (e) {
    var tb = e.target.closest && e.target.closest('[data-fa-tab]');
    if (tb) { self.pickerTab(tb.getAttribute('data-fa-tab'), false); return; }
    if (e.target.closest && e.target.closest('[data-fa-close]')) { self.closeFightsAs(); return; }
    var row = e.target.closest && e.target.closest('[data-fa-pick]');
    if (row) self.pickFightsAs(pk.rows[Number(row.getAttribute('data-fa-pick'))]);
  });
  // The tabs move with the arrow keys, Home and End, as tabs do.
  host.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('role') !== 'tab') return;
    var i = -1;
    FA_TABS.forEach(function (x, n) { if (x[0] === t.getAttribute('data-fa-tab')) i = n; });
    var to = e.key === 'ArrowRight' ? (i + 1) % FA_TABS.length : e.key === 'ArrowLeft' ? (i - 1 + FA_TABS.length) % FA_TABS.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? FA_TABS.length - 1 : -1;
    if (to === -1) return;
    e.preventDefault();
    self.pickerTab(FA_TABS[to][0], true);
  });
  pk.host = host;
  this.paintPicker();
  try { q.focus({ preventScroll: true }); } catch (err) { /* best effort */ }
};

StatblockPanel.prototype.closeFightsAs = function () {
  var pk = this.fa.picker;
  if (!pk) return;
  this.fa.picker = null;
  clearTimeout(pk.timer);
  if (pk.fold) pk.fold.close();
};

StatblockPanel.prototype.pickerTab = function (tab, focus) {
  var pk = this.fa.picker;
  if (!pk) return;
  pk.tab = tab;
  [].forEach.call(pk.host.querySelectorAll('[data-fa-tab]'), function (b) {
    var on = b.getAttribute('data-fa-tab') === tab;
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.setAttribute('tabindex', on ? '0' : '-1');
    if (on && focus) b.focus();
  });
  this.paintPicker();
};

// pickerRows lists one place's monsters as {name, sub, choice}: the book's
// monsters, this campaign's creature pages that have a stat block, or the
// monsters Foundry last reported (a creature page's own actor counts as that
// page). The book and the campaign are read once per picker; Foundry is
// searched on each pause in typing.
StatblockPanel.prototype.pickerRows = function (tab, term) {
  var self = this, S = DrawSteelStatblock, pk = this.fa.picker, cid = encodeURIComponent(this.cid);
  function extra(o, src) {
    ['level', 'organization', 'role', 'ev'].forEach(function (k) { if (src[k] !== undefined && src[k] !== null && src[k] !== '') o[k] = src[k]; });
    return o;
  }
  if (tab === 'foundry') {
    return S.getJSON('/api/v1/campaigns/' + cid + '/foundry-monsters?q=' + encodeURIComponent(term)).then(function (body) {
      var own = String((self.entity && self.entity.name) || '').toLowerCase();
      return S.unwrap(body).filter(function (m) { return m && m.name && String(m.name).toLowerCase() !== own; }).map(function (m) {
        var sum = S.fightsAsSummary(m);
        return {
          name: m.name,
          sub: [sum, m.linked ? 'from its Chronicle page' : m.pack ? 'in the ' + m.pack + ' compendium' : 'in this world'].filter(Boolean).join(' · '),
          choice: m.linked && m.page ? extra({ from: 'page', id: String(m.page), name: m.name }, m) : extra({ from: 'foundry', name: m.name, pack: m.pack || '' }, m)
        };
      });
    });
  }
  if (!pk.cache[tab]) {
    pk.cache[tab] = tab === 'book'
      ? S.getJSON('/campaigns/' + cid + '/systems/drawsteel/data/monsters.json').then(function (list) {
        return S.unwrap(list).filter(function (r) { return r && r.slug && r.name && r.properties; }).map(function (r) {
          var p = r.properties;
          return { name: r.name, sub: S.fightsAsSummary(p), choice: function () { return extra({ from: 'book', id: r.slug, name: r.name, stats: S.toFields(S.normalize(p)) }, p); } };
        });
      })
      : S.creatureType(this.cid).then(function (type) {
        if (!type) return [];
        var acc = [];
        function page(n) {
          return S.getJSON('/api/v1/campaigns/' + cid + '/entities?type_id=' + encodeURIComponent(type.id) + '&per_page=100&page=' + n).then(function (b) {
            var got = S.unwrap(b);
            acc = acc.concat(got);
            var total = (b && typeof b.total === 'number') ? b.total : acc.length;
            if (got.length && acc.length < total && n < 40) return page(n + 1);
            return acc;
          });
        }
        return page(1).then(function (all) {
          return all.filter(function (r) { return r && r.name && S.hasStatblock(r.fields_data || {}); }).map(function (r) {
            var f = r.fields_data;
            return { name: r.name, sub: S.fightsAsSummary(f), choice: extra({ from: 'page', id: String(r.id), name: r.name }, f) };
          });
        });
      });
    pk.cache[tab].catch(function () { if (self.fa.picker === pk) delete pk.cache[tab]; });
  }
  return pk.cache[tab].then(function (rows) {
    var t = term.toLowerCase();
    return t ? rows.filter(function (r) { return r.name.toLowerCase().indexOf(t) >= 0; }) : rows;
  });
};

StatblockPanel.prototype.paintPicker = function () {
  var self = this, S = DrawSteelStatblock, esc = S.esc, pk = this.fa.picker;
  if (!pk) return;
  var list = pk.host.querySelector('[data-fa-list]'), q = pk.host.querySelector('[data-fa-q]');
  var tab = pk.tab, term = String(q.value || '').trim(), seq = ++pk.seq;
  var cur = S.fightsAs(this.fa.choice);
  if (!list.children.length || list.getAttribute('data-for') !== tab) list.innerHTML = '<li class="sbx-pick-li-note">Loading…</li>';
  list.setAttribute('data-for', tab);
  this.pickerRows(tab, term).then(function (rows) {
    if (self.fa.picker !== pk || pk.seq !== seq) return;
    var hits = rows.slice(0, 100);
    pk.rows = hits;
    list.innerHTML = hits.map(function (r, i) {
      var c = typeof r.choice === 'function' ? null : r.choice;
      var on = !!(cur && (c ? c.from === cur.from && (c.id || c.name) === (cur.id || cur.name) : cur.from === 'book' && cur.name === r.name));
      return '<li><button type="button" class="sbx-pick-row' + (on ? ' is-on' : '') + '" data-fa-pick="' + i + '"' + (on ? ' aria-current="true"' : '') + '>' +
        '<b>' + esc(r.name) + '</b>' + (r.sub ? '<span>' + esc(r.sub) + '</span>' : '') + '</button></li>';
    }).join('') || '<li class="sbx-pick-li-note">' + (tab === 'campaign' && !term ? 'No creature page in this campaign has a stat block yet.' : 'No monsters match.') + '</li>';
    // Never cut the list silently: say what isn't shown.
    if (rows.length > hits.length) list.innerHTML += '<li class="sbx-pick-li-note">' + (rows.length - hits.length) + ' more not shown. Type a name to narrow the list.</li>';
  }, function () {
    if (self.fa.picker !== pk || pk.seq !== seq) return;
    pk.rows = [];
    list.innerHTML = '<li class="sbx-pick-li-note">' + (tab === 'foundry'
      ? 'Could not read Foundry’s monsters. Foundry sends its list when the Chronicle module connects; try again then.'
      : 'Could not load these monsters. Try again.') + '</li>';
  });
};

StatblockPanel.prototype.pickFightsAs = function (row) {
  var self = this, pk = this.fa.picker;
  if (!row || !pk) return;
  var choice = typeof row.choice === 'function' ? row.choice() : row.choice;
  this.saveFightsAs(choice).then(function (ok) {
    if (!ok) {
      var m = pk.host && pk.host.querySelector('.sbx-pick-msg');
      if (m) m.textContent = 'Could not save that. Try again.';
      return;
    }
    self.fa.undo = null;
    self.closeFightsAs();
    self.render();
    self.focus('[data-sbx-act="fa-change"]');
  });
};

StatblockPanel.prototype.stateUrl = function () {
  return '/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid) + '/system-state/drawsteel/foundry';
};

// drawFoundry redraws only the box, so a toggle never re-renders the stat block.
StatblockPanel.prototype.drawFoundry = function () {
  var box = this.el.querySelector && this.el.querySelector('[data-sbx-fvtt-box]');
  if (box) box.innerHTML = DrawSteelStatblock.foundryHtml(this.fields(), this.fvtt);
};

StatblockPanel.prototype.loadFoundry = function () {
  var self = this;
  return DrawSteelStatblock.getJSON(this.stateUrl()).then(function (state) {
    var gm = (state && state.gm && typeof state.gm === 'object') ? state.gm : {};
    self.fvtt.gm = gm;
    self.fvtt.sendBack = gm.sendBack === true;
    self.drawFoundry();
  }).catch(function () {
    self.fvtt.error = 'Could not read whether Foundry may send values back. Reload to try again.';
    self.drawFoundry();
  });
};

// setSendBack writes only the gm half, keeping any other keys in it; a failed
// save puts the box back as it was.
StatblockPanel.prototype.setSendBack = function (on) {
  var self = this, prev = this.fvtt.sendBack;
  var gm = {}, k;
  for (k in this.fvtt.gm) if (Object.prototype.hasOwnProperty.call(this.fvtt.gm, k)) gm[k] = this.fvtt.gm[k];
  gm.sendBack = on === true;
  this.fvtt.sendBack = gm.sendBack;
  this.fvtt.saving = true;
  this.fvtt.error = '';
  this.drawFoundry();
  return DrawSteelStatblock.apiFetch(this.stateUrl(), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gm: gm })
  }).then(function (res) {
    if (!res.ok) throw new Error('save ' + res.status);
    self.fvtt.gm = gm;
  }).catch(function () {
    self.fvtt.sendBack = prev;
    self.fvtt.error = 'Could not save that. Try again.';
  }).then(function () {
    self.fvtt.saving = false;
    self.drawFoundry();
  });
};

// ── Which monster in Foundry this page is ──────────────────────────────────

StatblockPanel.prototype.matchUrl = function () {
  return '/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid) + '/foundry-match';
};

// loadMatch reads the page's match. A Chronicle without matching, or a page
// it does not count as a creature, answers 404: the box then shows no match.
StatblockPanel.prototype.loadMatch = function () {
  var self = this, mt = this.fvtt.match;
  return DrawSteelStatblock.apiFetch(this.matchUrl()).then(function (res) {
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('match ' + res.status);
    return res.json();
  }).then(function (body) {
    mt.data = (body && body.match) || null;
    self.drawFoundry();
  }).catch(function () {
    mt.error = 'Could not read which monster in Foundry this is. Reload to try again.';
    self.drawFoundry();
  });
};

// changeMatch sends one change and shows the answer. Chronicle's refusal
// message is plain words, so it is shown as given; anything else gets a
// fixed one.
StatblockPanel.prototype.changeMatch = function (body) {
  var self = this, mt = this.fvtt.match;
  mt.saving = true;
  mt.error = '';
  this.drawFoundry();
  return DrawSteelStatblock.apiFetch(this.matchUrl(), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (j) {
      if (!res.ok) throw new Error((res.status === 400 && j && j.message) || 'Could not save that. Try again.');
      mt.data = j.match || mt.data;
      mt.search = null;
    });
  }).catch(function (err) {
    mt.error = (err && err.message) || 'Could not save that. Try again.';
  }).then(function () {
    mt.saving = false;
    self.drawFoundry();
    self.focus('[data-sbx-match-state] input:checked, [data-sbx-match-state] button');
  });
};

// searchMatch looks Foundry's monsters up by part of a name, keeping only
// the newest answer when the director types fast.
StatblockPanel.prototype.searchMatch = function (q) {
  var self = this, sr = this.fvtt.match.search;
  if (!sr) return;
  sr.q = q;
  var seq = (sr.seq || 0) + 1;
  sr.seq = seq;
  sr.loading = true;
  sr.error = '';
  var url = '/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/foundry-monsters?q=' + encodeURIComponent(q);
  return DrawSteelStatblock.getJSON(url).then(function (body) {
    if (sr.seq !== seq) return;
    sr.results = (body && body.data) || [];
  }).catch(function () {
    if (sr.seq !== seq) return;
    sr.error = 'Could not search Foundry\u2019s monsters. Try again.';
  }).then(function () {
    if (sr.seq !== seq) return;
    sr.loading = false;
    self.drawMatchSearch();
  });
};

// drawMatchSearch redraws the box but keeps the search field's focus and
// caret, so typing is not interrupted.
StatblockPanel.prototype.drawMatchSearch = function () {
  var input = this.el.querySelector('[data-sbx-match-q]');
  var had = input && document.activeElement === input;
  var at = had ? input.selectionStart : 0;
  this.drawFoundry();
  var again = this.el.querySelector('[data-sbx-match-q]');
  if (again && had) { again.focus(); try { again.setSelectionRange(at, at); } catch (e) { /* not a text field */ } }
};

StatblockPanel.prototype.matchAct = function (which, i) {
  var mt = this.fvtt.match, mon = (mt.data && mt.data.monster) || {};
  if (which === 'confirm') return this.changeMatch({ action: 'match', name: mon.name, pack: mon.pack || '' });
  if (which === 'notsame') return this.changeMatch({ action: 'not_same', name: mon.name });
  if (which === 'search') { mt.search = { open: true, q: '', results: null }; this.drawFoundry(); this.focus('[data-sbx-match-q]'); return this.searchMatch(''); }
  if (which === 'close') { mt.search = null; this.drawFoundry(); this.focus('[data-sbx-match="search"]'); return null; }
  var hit = which === 'pick' && mt.search && mt.search.results && mt.search.results[Number(i)];
  return hit ? this.changeMatch({ action: 'match', name: hit.name, pack: hit.pack || '' }) : null;
};

// ── Forms on the page ───────────────────────────────────────────────────────

StatblockPanel.prototype.formUrl = function (key) {
  return '/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid) + '/system-state/drawsteel/' + key;
};

// loadForms reads the director's forms, or for a player the forms they have
// been shown. A form that fails to load is left out; the first form is
// always there, so nothing here can hide the stat block.
StatblockPanel.prototype.loadForms = function () {
  var self = this, F = DrawSteelForms, S = DrawSteelStatblock, fm = this.forms;
  return S.getJSON(this.formUrl(F.INDEX_KEY)).then(function (doc) {
    var idx = F.index(doc);
    fm.shown = idx.shown; fm.current = idx.current;
    var ids = self.isGM ? (idx.order || []) : idx.shown;
    return Promise.all(ids.map(function (id) {
      return S.getJSON(self.formUrl(F.formKey(id))).then(function (d) {
        var half = self.isGM ? d && d.gm : d && d.public;
        var form = F.clean(half);
        return form && form.id === id ? form : null;
      }, function () { return null; });
    }));
  }).then(function (list) {
    fm.list = list.filter(Boolean);
    fm.loaded = true;
    // A player opens on the form the creature is in at the table.
    if (!self.isGM && fm.current && self.formById(fm.current)) fm.tab = fm.current;
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not load this creature’s forms', err);
    fm.loaded = true; fm.error = true;
  }).then(function () { if (!self.editor) self.render(); });
};

StatblockPanel.prototype.formById = function (id) {
  var l = this.forms.list;
  for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
  return null;
};

// form is the form on show, or null for the first form.
StatblockPanel.prototype.form = function () {
  return this.forms.tab ? this.formById(this.forms.tab) : null;
};

StatblockPanel.prototype.baseName = function () {
  return (this.entity && this.entity.name) || 'the first form';
};

// tabsHtml is the strip of forms above the stat block. A creature with one
// form shows no strip to players; the director always has the dashed slot.
StatblockPanel.prototype.tabsHtml = function () {
  var esc = DrawSteelStatblock.esc, fm = this.forms;
  var edits = this.isGM && !this.readOnly();
  if (!fm.list.length && !(edits && fm.loaded && !fm.error)) return '';
  var tabs = [{ id: '', name: this.baseName() }].concat(fm.list);
  var h = '<div class="sbx-forms" role="tablist" aria-label="Forms">' + tabs.map(function (x, i) {
    var on = (fm.tab || '') === x.id;
    return '<button type="button" role="tab" class="sbx-tab" data-sbx-form="' + esc(x.id) + '" aria-selected="' + on + '" tabindex="' + (on ? '0' : '-1') + '">' +
      '<span class="sbx-tab-n">' + (i + 1) + '</span>' + esc(x.name) +
      (this.isGM && x.id && fm.shown.indexOf(x.id) === -1 ? '<span class="sbx-sr"> (not shown to players)</span><i class="fa-solid fa-eye-slash sbx-tab-hid" aria-hidden="true" title="Not shown to players yet"></i>' : '') + '</button>';
  }, this).join('');
  if (edits && fm.list.length < DrawSteelForms.MAX_FORMS) {
    h += '<button type="button" class="sbx-forms-add" data-sbx-act="form-add"' + (fm.saving ? ' disabled' : '') + '>Add a form</button>';
  }
  return h + '</div>' + (fm.error && this.isGM ? '<p class="sbx-msg is-error">Could not load this creature’s other forms. Reload to try again.</p>' : '');
};

// formNoteHtml says what the form on show changes and, for the director,
// how it starts, how Stamina carries, and whether players have seen it.
StatblockPanel.prototype.formNoteHtml = function (form, v) {
  var S = DrawSteelStatblock, F = DrawSteelForms, esc = S.esc, fm = this.forms;
  var cells = { size: 1, speed: 1, stamina: 1, stability: 1, free_strike: 1 };
  S.CHARS.forEach(function (k) { cells[k] = 1; });
  var also = Object.keys(v.changed).filter(function (k) { return !cells[k]; }).map(F.label);
  var h = '<div class="sbx-formnote"><p class="sbx-line"><b>' + esc(form.name) + '</b> changes ' + esc(F.summary(form)) + '.' +
    (also.length ? ' Also changed: ' + esc(also.join(', ')) + '.' : '') + '</p>';
  // A practice shows what the form changes and none of its settings.
  if (!this.isGM || this.readOnly()) return h + '</div>';
  var shown = fm.shown.indexOf(form.id) !== -1;
  h += '<p class="sbx-line sbx-formnote-h">When it starts is up to each encounter, or you by hand from the token in Foundry.</p>' +
    '<div class="sbx-formnote-acts"><label class="sbx-fstam"><span>When it takes this form</span><select class="input" data-sbx-fstam' + (fm.saving ? ' disabled' : '') + '>' +
    Object.keys(F.STAMINA).map(function (k) { return '<option value="' + k + '"' + (form.stamina === k ? ' selected' : '') + '>' + esc(F.STAMINA[k]) + '</option>'; }).join('') + '</select></label>' +
    '<button type="button" class="btn-secondary btn-sm" data-sbx-act="form-show"' + (fm.saving ? ' disabled' : '') + '>' + (shown ? 'Hide from players' : 'Show to players') + '</button>' +
    '<button type="button" class="btn-ghost btn-sm" data-sbx-act="form-remove"' + (fm.saving ? ' disabled' : '') + '>Remove form</button></div>' +
    '<p class="sbx-dm"><span class="sbx-dm-t">Only you see this</span> ' + (shown
      ? 'Players can see this form on the page.'
      : 'Players see this form on the page once it has been shown to them. Until then it isn’t listed for them at all.') + '</p>' +
    (fm.msg ? '<p class="sbx-msg' + (fm.msgKind ? ' is-' + fm.msgKind : '') + '" role="status">' + esc(fm.msg) + '</p>' : '');
  return h + '</div>';
};

// tagFor captions each figure and item of a form with where it comes from.
StatblockPanel.prototype.tagFor = function (v) {
  var esc = DrawSteelStatblock.esc, base = this.baseName(), gm = this.isGM && !this.readOnly();
  var from = 'From ' + base;
  return function (kind, key) {
    if (kind === 'fig') {
      if (!v.changed[key]) return '<span class="sbx-from" title="' + esc(from) + '">' + esc(from) + '</span>';
      return '<span class="sbx-from is-changed">Changed in this form' +
        (gm ? ' · <button type="button" class="sbx-link" data-sbx-reset="' + esc(key) + '">Use ' + esc(base) + '’s</button>' : '') + '</span>';
    }
    var m = /^([atv])(\d+)$/.exec(key);
    var st = m && v.states[m[1]] ? v.states[m[1]][Number(m[2])] : 'base';
    if (st === 'changed') return '<span class="sbx-chip is-changed">Changed in this form</span>';
    if (st === 'new') return '<span class="sbx-chip is-new">Only in this form</span>';
    return '<span class="sbx-chip">' + esc(from) + '</span>';
  };
};

// goneHtml lists, for the director, what the first form has and this one drops.
StatblockPanel.prototype.goneHtml = function (v) {
  if (!this.isGM) return '';
  // A practice lists what the form leaves out but can't put it back.
  var esc = DrawSteelStatblock.esc, rows = [], edits = !this.readOnly();
  [['t', 'Trait'], ['a', 'Ability'], ['v', 'Villain action']].forEach(function (k) {
    (v.gone[k[0]] || []).forEach(function (x) {
      rows.push('<li><span>' + esc(x.name || 'Untitled') + ' <span class="sbx-kind">' + k[1] + '</span></span>' +
        (edits ? '<button type="button" class="sbx-link" data-sbx-putback="' + k[0] + '" data-sbx-name="' + esc(x.name || '') + '">Put back</button>' : '') + '</li>');
    });
  });
  if (!rows.length) return '';
  return '<section class="sbx-gone"><p class="sbx-sec">Not in this form</p><ul>' + rows.join('') + '</ul></section>';
};

StatblockPanel.prototype.pickForm = function (id, fade) {
  if (id && !this.formById(id)) return;
  this.forms.tab = id || '';
  this.forms.msg = '';
  this.publishOpen = false;
  this.render();
  this.focus('.sbx-tab[aria-selected="true"]');
  if (fade) this.fadeBlock();
};

// fadeBlock is a tab switch's short fade, with no rise: the form picked with
// the pointer fades in under its tab. A form picked with the keys is there at
// once, and Off or a device asking for less motion plays nothing.
StatblockPanel.prototype.fadeBlock = function () {
  var doc = this.el.ownerDocument, block = this.el.querySelector ? this.el.querySelector('.sbx') : null;
  if (!doc || !block || !block.animate || doc.documentElement.getAttribute('data-motion') === 'off') return;
  var view = doc.defaultView;
  if (view && view.matchMedia && view.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var raw = foldToken(doc, '--dur-page', '90ms'), ms = /ms$/.test(raw) ? parseFloat(raw) : parseFloat(raw) * 1000;
  block.animate([{ opacity: 0 }, { opacity: 1 }], { duration: isFinite(ms) && ms > 0 ? ms : 90, easing: foldToken(doc, '--ease-out', 'ease-out') });
};

// writeIndex reads the `forms` document fresh and saves it changed by fn, so
// what Foundry wrote there (the current form) survives.
StatblockPanel.prototype.writeIndex = function (fn) {
  var self = this, S = DrawSteelStatblock, F = DrawSteelForms;
  return S.getJSON(this.formUrl(F.INDEX_KEY)).then(function (doc) {
    var idx = F.index(doc);
    var next = fn({ order: idx.order || [], shown: idx.shown, current: idx.current });
    var pub = {}, k;
    for (k in idx.pub) if (Object.prototype.hasOwnProperty.call(idx.pub, k)) pub[k] = idx.pub[k];
    pub.v = 1;
    pub.shown = next.order.filter(function (id) { return next.shown.indexOf(id) !== -1; });
    pub.current = pub.shown.indexOf(next.current) !== -1 ? next.current : '';
    return S.apiFetch(self.formUrl(F.INDEX_KEY), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gm: { v: 1, order: next.order }, public: pub }) }).then(function (res) {
      if (!res.ok) throw new Error('save ' + res.status);
      self.forms.shown = pub.shown; self.forms.current = pub.current;
      return next.order;
    });
  });
};

// writeForm saves one form; players get the same copy once it is shown.
StatblockPanel.prototype.writeForm = function (form, shown) {
  var body = JSON.stringify({ gm: form, public: shown ? form : {} });
  if (DrawSteelForms.tooBig(form)) {
    var e = new Error('This form is too big to save. Change fewer abilities in it, or make it a creature of its own.');
    e.user = true;
    return Promise.reject(e);
  }
  return DrawSteelStatblock.apiFetch(this.formUrl(DrawSteelForms.formKey(form.id)), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body
  }).then(function (res) { if (!res.ok) throw new Error('save ' + res.status); });
};

// changeForm saves an edit made on the page itself, then redraws.
StatblockPanel.prototype.changeForm = function (form, said) {
  var self = this, fm = this.forms;
  fm.saving = true; fm.msg = 'Saving…'; fm.msgKind = '';
  this.render();
  return this.writeForm(form, fm.shown.indexOf(form.id) !== -1).then(function () {
    var l = fm.list;
    for (var i = 0; i < l.length; i++) if (l[i].id === form.id) l[i] = form;
    fm.msg = said || 'Saved.'; fm.msgKind = 'ok';
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not save this form', err);
    fm.msg = (err && err.user) ? err.message : 'Could not save that. Try again.'; fm.msgKind = 'error';
  }).then(function () { fm.saving = false; self.render(); });
};

function copyForm(f) { return DrawSteelForms.clean(JSON.parse(JSON.stringify(f))); }

StatblockPanel.prototype.resetFigure = function (key) {
  var form = this.form();
  if (!form || this.forms.saving) return;
  var next = copyForm(form);
  delete next.changes[key];
  this.changeForm(next, 'Now uses ' + this.baseName() + '’s ' + DrawSteelForms.label(key).toLowerCase() + '.');
};

StatblockPanel.prototype.putBack = function (kind, name) {
  var form = this.form(), F = DrawSteelForms;
  if (!form || this.forms.saving) return;
  var key = null;
  F.LISTS.forEach(function (l) { if (l[1] === kind) key = l[0]; });
  var next = copyForm(form), d = key && next.lists[key];
  if (!d || d.drop.indexOf(name) === -1) return;
  d.drop.splice(d.drop.indexOf(name), 1);
  if (!d.drop.length && !d.add.length) delete next.lists[key];
  this.changeForm(next, 'Put back ' + (name || 'it') + '.');
};

StatblockPanel.prototype.setStamina = function (mode) {
  var form = this.form();
  if (!form || this.forms.saving || !DrawSteelForms.STAMINA[mode]) return;
  var next = copyForm(form);
  next.stamina = mode;
  this.changeForm(next, 'Saved.');
};

// toggleShown shows a form to players, or takes it back. The form's public
// copy is written before the index lists it, so a player never sees an id
// with nothing behind it.
StatblockPanel.prototype.toggleShown = function () {
  var self = this, form = this.form(), fm = this.forms;
  if (!form || fm.saving) return;
  var show = fm.shown.indexOf(form.id) === -1;
  fm.saving = true; fm.msg = 'Saving…'; fm.msgKind = '';
  this.render();
  var steps = show
    ? this.writeForm(form, true).then(function () { return self.writeIndex(function (x) { x.shown = x.shown.concat([form.id]); return x; }); })
    : this.writeIndex(function (x) { x.shown = x.shown.filter(function (id) { return id !== form.id; }); return x; })
      .then(function () { return self.writeForm(form, false); });
  steps.then(function () {
    fm.msg = show ? 'Players can now see ' + form.name + '.' : form.name + ' is hidden from players again.'; fm.msgKind = 'ok';
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not change who sees this form', err);
    fm.msg = 'Could not save that. Try again.'; fm.msgKind = 'error';
  }).then(function () { fm.saving = false; self.render(); self.focus('[data-sbx-act="form-show"]'); });
};

StatblockPanel.prototype.removeForm = function () {
  var self = this, form = this.form(), fm = this.forms;
  if (!form || fm.saving) return;
  if (typeof confirm === 'function' && !confirm('Remove the form ' + form.name + '? Its changes are deleted. The rest of the creature stays as it is.')) return;
  fm.saving = true; fm.msg = 'Removing…'; fm.msgKind = '';
  this.render();
  this.writeIndex(function (x) {
    x.order = x.order.filter(function (id) { return id !== form.id; });
    x.shown = x.shown.filter(function (id) { return id !== form.id; });
    return x;
  }).then(function () {
    fm.list = fm.list.filter(function (f) { return f.id !== form.id; });
    fm.tab = ''; fm.msg = '';
    // The index no longer lists it, so a failure here leaves only an orphan.
    return DrawSteelStatblock.apiFetch(self.formUrl(DrawSteelForms.formKey(form.id)), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gm: {}, public: {} })
    }).catch(function () { return null; });
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not remove this form', err);
    fm.msg = 'Could not remove that form. Try again.'; fm.msgKind = 'error';
  }).then(function () { fm.saving = false; self.render(); self.focus('.sbx-tab[aria-selected="true"]'); });
};

// editForm opens the editor on a form, or on a new one when form is null.
// The editor sees the form as the page draws it; what it saves is only what
// differs from the first form, and a picture it was only borrowing stays
// borrowed.
StatblockPanel.prototype.editForm = function (form) {
  var self = this, S = DrawSteelStatblock, F = DrawSteelForms, fm = this.forms;
  var Ed = (typeof DrawSteelCreatureEditor !== 'undefined') ? DrawSteelCreatureEditor : null;
  if (!Ed || !Ed.roundTrip) { this.say('The stat block editor did not load. Reload the page to try again.', 'error'); return; }
  var isNew = !form;
  var cur = form || { id: F.newId(), name: 'Form ' + (fm.list.length + 2), stamina: 'carry', changes: {}, lists: {}, art: '', token: '' };
  var v = F.view(this.fields(), S.pictures(this.entity), cur);
  var C = (typeof Chronicle !== 'undefined') ? Chronicle : null;
  // The form editor opens the same way as the page's editor (docked, or a
  // full sheet on a phone), never inside the page column, where its pickers
  // are cut off. Docked, the form's stat block follows each change.
  var pic = { art: v.art, token: v.token, page: v.art || v.token }, title = (this.entity && this.entity.name) || '';
  function closeForm() {
    self.editor = null;
    self.render();
    if (self.fold) { self.fold.close(); self.fold = null; }
    self.focus('.sbx-tab[aria-selected="true"]');
  }
  var opts = {
    campaignId: this.cid,
    entityId: this.eid,
    entity: { name: cur.name, image_path: v.art, fields_data: v.fields },
    refs: this.refs,
    ref: this.ref,
    form: { heading: isNew ? 'New form' : 'Editing form', nameLabel: 'Form name', dirtyKey: 'monster-builder:form:' + this.eid + ':' + cur.id },
    saveAs: function (out, pics) {
      var base = Ed.roundTrip(self.baseName(), self.fields(), self.refs);
      var d = F.diff(base, out.fields);
      var next = F.clean({ id: cur.id, name: out.name, stamina: cur.stamina, changes: d.changes, lists: d.lists,
        art: pics.art === v.art ? cur.art : pics.art, token: pics.token === v.token ? cur.token : pics.token });
      var shown = fm.shown.indexOf(cur.id) !== -1;
      return self.writeForm(next, shown).then(function () {
        if (!isNew) return null;
        return self.writeIndex(function (x) { if (x.order.indexOf(cur.id) === -1) x.order = x.order.concat([cur.id]); return x; });
      }).then(function () {
        if (fm.list.every(function (f) { return f.id !== next.id; })) fm.list.push(next);
        else fm.list = fm.list.map(function (f) { return f.id === next.id ? next : f; });
        fm.tab = next.id; cur = next;
        fm.msg = isNew ? 'Added ' + next.name + '. Players don’t see it until you show it to them.' : 'Saved.';
        fm.msgKind = 'ok';
        return next;
      });
    },
    onClose: closeForm,
    onDraft: function (out) {
      if (self.fold && self.fold.docked) self.drawDraft(title, out.fields, pic, null);
    }
  };
  this.withMaker(function (Maker) {
    if (!Maker) { self.formBeside(Ed, opts, title, v, pic, closeForm); return; }
    opts.title = title;
    opts.picture = function () { return pic; };
    self.make(Maker, opts, 'Form ' + cur.name, function () { self.render(); self.focus('.sbx-tab[aria-selected="true"]'); });
  });
};

// formBeside opens a form in the builder's whole form, as editBeside does the page.
StatblockPanel.prototype.formBeside = function (Ed, opts, title, v, pic, closeForm) {
  var self = this, C = (typeof Chronicle !== 'undefined') ? Chronicle : null, name = opts.entity.name;
  var host = this.el.ownerDocument.createElement('div');
  this.editor = Ed.mount(host, opts);
  this.fold = DrawSteelStatblock.foldOut(this.el, host, {
    chronicle: C,
    label: name ? 'Form ' + name : 'Form',
    isDirty: function () { return !!(self.editor && self.editor.isDirty && self.editor.isDirty()); },
    detail: 'Your changes to this form haven’t been saved.',
    leave: function () {
      if (self.editor && self.editor.discard) self.editor.discard();
      else closeForm();
    }
  });
  if (!this.fold) { this.el.innerHTML = ''; this.el.appendChild(host); }
  else if (this.fold.docked) this.drawDraft(title, v.fields, pic, null);
};

StatblockPanel.prototype.publishHtml = function () {
  return '<div class="sbx-pub"><p class="sbx-line">Share this stat block in the community bestiary, where directors on this Chronicle can add it to their campaigns.</p>' +
    '<p class="sbx-pub-acts"><button type="button" class="btn-primary btn-sm" data-sbx-pub="published">Publish for everyone</button>' +
    '<button type="button" class="btn-secondary btn-sm" data-sbx-pub="draft">Save as a private draft</button>' +
    '<button type="button" class="btn-ghost btn-sm" data-sbx-act="publish">Cancel</button></p></div>';
};

// ── At the table: the page's current Stamina ───────────────────────────────

// playShown says who gets the Stamina buttons: the page's player, and the
// Director on a page a player holds (a companion). A plain monster keeps its
// one Director view.
StatblockPanel.prototype.playShown = function () {
  return !!(this.entity && (this.isOwner || (this.isGM && this.entity.owner_user_id)));
};

// playStamina is the current and the most Stamina: a page with no current
// value yet is at its most.
StatblockPanel.prototype.playStamina = function () {
  var S = DrawSteelStatblock, f = this.fields();
  var max = S.num(f.stamina);
  var cur = this.play.cur !== null ? this.play.cur : S.num(f.stamina_current);
  if (cur === null) cur = max;
  return { cur: cur, max: max };
};

StatblockPanel.prototype.playHtml = function () {
  if (!this.playShown()) return '';
  var S = DrawSteelStatblock, esc = S.esc, st = this.playStamina(), f = this.fields();
  if (st.cur === null) return '';
  var ids = this.condIds(), ref = this.ref, opts = this.condOptions;
  var words = ids.map(function (c) { return S.term(ref, c, S.cap(c.replace(/[-_]+/g, ' '))); });
  var change = opts.length
    ? '<button type="button" class="sbx-quiet" data-sbx-cond-open aria-expanded="' + (this.play.condOpen ? 'true' : 'false') + '" aria-controls="sbx-cond-pick-' + esc(this.eid) + '">Change</button>'
    : '';
  var pick = '';
  if (opts.length && this.play.condOpen) {
    var on = {};
    ids.forEach(function (c) { on[c.toLowerCase()] = true; });
    var busy = this.play.condSaving;
    pick = '<div class="sbx-cond-pick" id="sbx-cond-pick-' + esc(this.eid) + '" role="group" aria-label="Conditions">' + opts.map(function (o) {
      return '<button type="button" class="sbx-cond" data-sbx-cond="' + esc(o) + '" aria-pressed="' + (on[o.toLowerCase()] ? 'true' : 'false') + '"' + (busy ? ' disabled' : '') + '>' + esc(S.cap(o.replace(/[-_]+/g, ' '))) + '</button>';
    }).join('') + '</div>';
  }
  var shown = st.cur + (st.max !== null ? ' / ' + st.max : '');
  return '<section class="sbx-play" aria-label="At the table">' +
    '<p class="sbx-sec">At the table</p>' +
    '<div class="sbx-play-row"><span class="sbx-play-k">Stamina</span>' +
      '<button type="button" class="sbx-play-b" data-sbx-play="-1" aria-label="One less Stamina"' + (st.cur <= 0 ? ' disabled' : '') + '>&minus;</button>' +
      '<span class="sbx-play-v" data-sbx-play-v>' + esc(shown) + '</span>' +
      '<button type="button" class="sbx-play-b" data-sbx-play="1" aria-label="One more Stamina"' + (st.max !== null && st.cur >= st.max ? ' disabled' : '') + '>+</button></div>' +
    '<div class="sbx-play-row"><span class="sbx-play-k">Conditions</span><span class="sbx-play-c">' + (words.length ? words.join(', ') : 'None') + '</span>' + change + '</div>' +
    pick +
  '</section>';
};

// condIds is the page's conditions as ids: the sheet stores a JSON list of
// ids, or of {name} objects from older syncs.
StatblockPanel.prototype.condIds = function () {
  var c = DrawSteelStatblock.parseJSON(this.fields().conditions_json, []);
  if (!Array.isArray(c)) return [];
  var seen = {};
  return c.map(function (x) { return String(typeof x === 'string' ? x : (x && x.name) || '').trim(); })
    .filter(function (x) { var k = x.toLowerCase(); if (!x || seen[k]) return false; seen[k] = true; return true; });
};

// toggleCondition puts one condition on or takes it off and saves the whole
// list at once. Conditions the server would refuse (not in the block's list)
// are dropped from the write, so one odd entry from an old sync can't block
// the player; a refused save puts the list back and says so.
StatblockPanel.prototype.toggleCondition = function (id) {
  var self = this, p = this.play;
  if (p.condSaving || !id || typeof Chronicle === 'undefined' || !Chronicle || typeof Chronicle.apiFetch !== 'function') return;
  var allowed = {};
  this.condOptions.forEach(function (o) { allowed[o.toLowerCase()] = o; });
  var key = String(id).toLowerCase();
  if (!allowed[key]) return;
  var before = this.fields().conditions_json;
  var ids = this.condIds().filter(function (c) { return allowed[c.toLowerCase()]; });
  var has = ids.some(function (c) { return c.toLowerCase() === key; });
  var next = has ? ids.filter(function (c) { return c.toLowerCase() !== key; }) : ids.concat([allowed[key]]);
  var text = JSON.stringify(next);
  this.fields().conditions_json = text;
  p.condSaving = true;
  this.render();
  Chronicle.apiFetch('/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid) + '/fields', {
    method: 'PUT', body: { fields_patch: { conditions_json: text } }
  }).then(function (r) {
    if (!r.ok) throw new Error('save ' + r.status);
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not save conditions', err);
    self.fields().conditions_json = before;
    self.failed = 'Could not save conditions. Try again.';
  }).then(function () {
    p.condSaving = false;
    self.render();
    self.focus('[data-sbx-cond="' + allowed[key].replace(/"/g, '') + '"]');
    if (self.failed) { self.say(self.failed, 'error'); self.failed = ''; }
  });
};

// rollAbility rolls one of the shown abilities' power rolls at the Table, as
// this creature: Chronicle checks the roller plays it, and Foundry posts it as
// its actor. The label is the plain power roll, so the Table's log reads the
// tier; the panel names the ability.
StatblockPanel.prototype.rollAbility = function (key) {
  var self = this, S = DrawSteelStatblock, p = this.play;
  // Asked at the moment of the roll: a practice roll never leaves the browser.
  // A mount that was ever a practice stays one, so a lost mark never rolls at the Table.
  if (this.readOnly()) { this.rollHere(key); return; }
  if (p.rolling || typeof Chronicle === 'undefined' || !Chronicle || typeof Chronicle.apiFetch !== 'function') return;
  var a = S.abilityByKey(S.normalize(this.shownFields || this.fields()), key);
  var bonus = a ? S.rollBonus(a.power_roll) : null;
  if (!a || bonus === null) return;
  p.rolling = true;
  var name = a.name || 'Ability';
  var body = { formula: '2d10' + (bonus < 0 ? '-' + Math.abs(bonus) : '+' + bonus), label: 'Power roll', mode: 'public', characterId: this.eid };
  // Only a main action can crit; the server judges the dice, this just says
  // what kind of roll it is.
  if (S.isMainAction(a)) body.critTags = ['main-action'];
  Chronicle.apiFetch('/campaigns/' + encodeURIComponent(this.cid) + '/rolls', { method: 'POST', body: body })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) { return { ok: res.ok, d: d || {} }; });
    })
    .then(function (out) {
      if (!out.ok) throw { server: String(out.d.message || out.d.error || '') };
      var d = out.d, dice = Array.isArray(d.dice) ? d.dice : [];
      var total = Number(d.total);
      var line = name + ': ' + (isFinite(total) ? total : 'rolled');
      if (dice.length === 2 && isFinite(total)) {
        var nat = (Number(dice[0].value) || 0) + (Number(dice[1].value) || 0);
        line = name + ': Tier ' + S.rollTier(Number(dice[0].value) || 0, Number(dice[1].value) || 0, total - nat) + ' · ' + total;
      }
      var crit = dice.some(function (x) { return x && x.crit === 'succ'; });
      self.say(line + '. In the Table’s log.' + (crit ? ' Critical hit: ' + name + ' takes another main action now.' : ''), 'ok');
    })
    .catch(function (err) {
      self.say(err && err.server ? err.server : 'The roll didn’t go through. Check your connection and try again.', 'error');
    })
    .then(function () { p.rolling = false; });
};

// nudge moves current Stamina by one, between 0 and the most. Presses in a
// row are saved once, after a short pause, and a refused save puts the last
// saved number back and says so.
StatblockPanel.prototype.nudge = function (by) {
  var self = this, st = this.playStamina();
  if (!by || st.cur === null) return;
  var next = st.cur + by;
  if (next < 0 || (st.max !== null && next > st.max)) return;
  if (this.play.saved === null) this.play.saved = st.cur;
  this.play.cur = next;
  this.render();
  this.focus('[data-sbx-play="' + (by > 0 ? '1' : '-1') + '"]:not([disabled])');
  clearTimeout(this.play.timer);
  this.play.timer = setTimeout(function () { self.savePlay(); }, 450);
};

StatblockPanel.prototype.savePlay = function () {
  var self = this, p = this.play, want = p.cur;
  if (want === null || want === p.saved) { p.saved = null; return; }
  if (typeof Chronicle === 'undefined' || !Chronicle || typeof Chronicle.apiFetch !== 'function') return;
  p.saving = true;
  Chronicle.apiFetch('/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(this.eid) + '/fields', {
    method: 'PUT', body: { fields_patch: { stamina_current: want } }
  }).then(function (r) {
    if (!r.ok) throw new Error('save ' + r.status);
    var f = self.fields();
    f.stamina_current = want;
    if (p.cur === want) { p.cur = null; p.saved = null; }
    else p.saved = want;
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not save Stamina', err);
    if (p.cur === want) { p.cur = p.saved; p.saved = null; self.render(); }
    self.say('Could not save Stamina. Try again.', 'error');
  }).then(function () { p.saving = false; });
};

StatblockPanel.prototype.bind = function () {
  var self = this;
  if (this._bound) return;
  this._bound = true;
  this.el.addEventListener('click', function (e) {
    if (self.readOnly()) { self.practiceClick(e); return; }
    var act = e.target.closest && e.target.closest('[data-sbx-act]');
    if (act && self.el.contains(act)) {
      var which = act.getAttribute('data-sbx-act');
      if (which === 'edit') self.edit();
      else if (which === 'fa-open' || which === 'fa-change') self.openFightsAs();
      else if (which === 'fa-stop') self.stopFightsAs();
      else if (which === 'fa-undo') self.undoStop();
      else if (which === 'fa-own') self.copyFightsAs();
      else if (which === 'compare') self.toggleCompare();
      else if (which === 'form-add') self.editForm(null);
      else if (which === 'form-edit') { if (self.form()) self.editForm(self.form()); }
      else if (which === 'form-show') self.toggleShown();
      else if (which === 'form-remove') self.removeForm();
      else if (which === 'rah') self.toggleRules();
      else if (which === 'malice') self.toggleMalice();
      else { self.publishOpen = !self.publishOpen; self.render(); }
      return;
    }
    var rr = e.target.closest && e.target.closest('[data-sbx-rah-row]');
    if (rr && self.el.contains(rr)) { self.unfoldRule(rr.getAttribute('data-sbx-rah-row')); return; }
    var va = e.target.closest && e.target.closest('[data-sbx-var], [data-sbx-var-fix], [data-sbx-var-free], [data-sbx-var-drop]');
    if (va && self.el.contains(va)) {
      if (va.hasAttribute('data-sbx-var-fix')) { self.editStep('fix', va.getAttribute('data-sbx-var-fix')); return; }
      if (va.hasAttribute('data-sbx-var-free')) { self.editStep('free', va.getAttribute('data-sbx-var-free')); return; }
      if (va.hasAttribute('data-sbx-var-drop')) { self.editStep('drop', va.getAttribute('data-sbx-var-drop')); return; }
      var v = va.getAttribute('data-sbx-var');
      if (v === 'make' || v === 'new') self.openVariantFold(v);
      else if (v === 'sources') { self.vr.open = self.vr.open === 'sources' ? '' : 'sources'; self.render(); self.focus('[data-sbx-var="sources"]'); }
      else if (v === 'go') self.makeVariant();
      else if (v === 'author') self.authorRecipe(null);
      else if (v === 'reedit') self.reeditRecipe();
      return;
    }
    var pb = e.target.closest && e.target.closest('[data-sbx-play]');
    if (pb && self.el.contains(pb)) { self.nudge(Number(pb.getAttribute('data-sbx-play'))); return; }
    var co = e.target.closest && e.target.closest('[data-sbx-cond-open]');
    if (co && self.el.contains(co)) { self.play.condOpen = !self.play.condOpen; self.render(); self.focus('[data-sbx-cond-open]'); return; }
    var cb = e.target.closest && e.target.closest('[data-sbx-cond]');
    if (cb && self.el.contains(cb)) { self.toggleCondition(cb.getAttribute('data-sbx-cond')); return; }
    var rb = e.target.closest && e.target.closest('[data-sbx-roll]');
    if (rb && self.el.contains(rb) && self.playShown()) { self.rollAbility(rb.getAttribute('data-sbx-roll')); return; }
    var tab = e.target.closest && e.target.closest('[data-sbx-form]');
    if (tab && self.el.contains(tab)) { self.pickForm(tab.getAttribute('data-sbx-form'), e.detail !== 0 && tab.getAttribute('aria-selected') !== 'true'); return; }
    var reset = e.target.closest && e.target.closest('[data-sbx-reset]');
    if (reset && self.el.contains(reset)) { self.resetFigure(reset.getAttribute('data-sbx-reset')); return; }
    var back = e.target.closest && e.target.closest('[data-sbx-putback]');
    if (back && self.el.contains(back)) { self.putBack(back.getAttribute('data-sbx-putback'), back.getAttribute('data-sbx-name') || ''); return; }
    var cmp = e.target.closest && e.target.closest('[data-sbx-cmp]');
    if (cmp && self.el.contains(cmp)) { self.take(cmp.getAttribute('data-sbx-cmp')); return; }
    var ma = e.target.closest && e.target.closest('[data-sbx-match]');
    if (ma && self.el.contains(ma)) { self.matchAct(ma.getAttribute('data-sbx-match'), ma.getAttribute('data-sbx-i')); return; }
    var pub = e.target.closest && e.target.closest('[data-sbx-pub]');
    if (pub && self.el.contains(pub)) self.publish(pub.getAttribute('data-sbx-pub'));
  });
  this.el.addEventListener('change', function (e) {
    var t = e.target;
    if (self.readOnly()) return;
    if (t && t.getAttribute && t.getAttribute('data-sbx-fvtt') === 'sendback') self.setSendBack(!!t.checked);
    if (t && t.hasAttribute && t.hasAttribute('data-sbx-match-use') && t.checked) self.changeMatch({ action: 'use', use: t.value });
    if (t && t.hasAttribute && t.hasAttribute('data-sbx-fstam')) self.setStamina(t.value);
    if (t && t.hasAttribute && t.hasAttribute('data-sbx-var-recipe')) { self.vr.pick = t.value; self.render(); self.focus('[data-sbx-var-recipe]:checked'); }
  });
  // Searching Foundry's monsters waits for a pause in typing.
  this.el.addEventListener('input', function (e) {
    var t = e.target;
    if (self.readOnly() || !t || !t.hasAttribute || !t.hasAttribute('data-sbx-match-q')) return;
    clearTimeout(self._matchTimer);
    self._matchTimer = setTimeout(function () { self.searchMatch(t.value); }, 250);
  });
  // The form tabs move with the arrow keys, Home and End, as tabs do.
  this.el.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!self.readOnly() && e.key === 'Escape' && t && t.hasAttribute && t.hasAttribute('data-sbx-match-q')) { self.matchAct('close'); return; }
    if (!t || !t.getAttribute || t.getAttribute('role') !== 'tab') return;
    var tabs = Array.prototype.slice.call(self.el.querySelectorAll('.sbx-tab'));
    var i = tabs.indexOf(t), to = -1;
    if (e.key === 'ArrowRight') to = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') to = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = tabs.length - 1;
    if (to === -1 || !tabs[to]) return;
    e.preventDefault();
    self.pickForm(tabs[to].getAttribute('data-sbx-form'));
  });
};

StatblockPanel.prototype.say = function (msg, kind) {
  var m = this.el.querySelector('.sbx-msg');
  if (!m) return;
  m.className = 'sbx-msg' + (kind ? ' is-' + kind : '');
  m.textContent = msg;
};

// publish posts the stat block to the instance's community bestiary, named as a
// Draw Steel creature so the bestiary's Draw Steel search finds it; only a fixed
// message is ever shown for a failure.
StatblockPanel.prototype.publish = function (visibility) {
  var self = this, S = DrawSteelStatblock;
  var c = S.normalize(this.fields());
  var name = (this.entity && this.entity.name) || c.name;
  var body = {
    name: String(name || '').slice(0, 200),
    statblock_json: S.toStatblock(name, c),
    visibility: visibility === 'published' ? 'published' : 'draft',
    system_id: 'drawsteel',
    source_campaign_id: this.cid,
    source_entity_id: this.eid
  };
  this.publishOpen = false;
  this.render();
  this.say('Publishing…');
  S.apiFetch('/bestiary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (res) {
      if (res.status === 429) { self.say('You have reached the bestiary’s publishing limit for now. Try again in an hour.', 'error'); return; }
      if (!res.ok) throw new Error('publish ' + res.status);
      self.say(body.visibility === 'published'
        ? 'Published to the community bestiary.'
        : 'Saved as a private draft in the community bestiary. Only you can see it.', 'ok');
    })
    .catch(function (err) {
      if (typeof console !== 'undefined') console.warn('Stat block: publish failed', err);
      self.say('Could not publish this stat block. Try again.', 'error');
    });
};

// edit opens the editor on this stat block: the monster maker, which edits it
// where it stands, or without it the builder's whole form (foldOut): docked
// beside the page on a computer, where the stat block follows each change, or
// as a full sheet on a phone; without a document to lay it over, the editor
// takes the panel's place. The builder lives in monster-builder.js and is looked up now, not at
// load: widget scripts load in manifest order and this one may run first.
StatblockPanel.prototype.edit = function () {
  var self = this;
  var Ed = (typeof DrawSteelCreatureEditor !== 'undefined') ? DrawSteelCreatureEditor : null;
  if (!Ed) { this.say('The stat block editor did not load. Reload the page to try again.', 'error'); return; }
  this.withMaker(function (Maker) { if (Maker) self.editHere(Maker); else self.editBeside(Ed); });
};

// editHere edits this page's stat block where it stands.
StatblockPanel.prototype.editHere = function (Maker) {
  var self = this, S = DrawSteelStatblock, name = (this.entity && this.entity.name) || '';
  this.make(Maker, {
    entityId: this.eid,
    entity: this.entity,
    book: this.bookProps(),
    picture: function () { return S.pictures(self.entity); },
    onSaved: function (saved) { if (saved) self.entity = saved; }
  }, name ? 'Stat block for ' + name : 'Stat block', function (saved) {
    self.render();
    self.focus('[data-sbx-act="edit"]');
    if (saved && self.isGM) self.refreshKids();
  });
};

// editBeside opens the whole form beside or over the page, for a Chronicle
// that can't fetch the monster maker.
StatblockPanel.prototype.editBeside = function (Ed) {
  var self = this, doc = this.el.ownerDocument, S = DrawSteelStatblock;
  var C = (typeof Chronicle !== 'undefined') ? Chronicle : null;
  var host = doc.createElement('div');
  // The panel is redrawn before the editor shrinks, so it shrinks into the
  // stat block as it now stands, and focus goes to the redrawn Edit stat
  // block button: the one that opened the editor is gone.
  function finish(saved) {
    self.editor = null;
    if (saved) self.entity = saved;
    self.render();
    if (self.fold) { self.fold.close(); self.fold = null; }
    self.focus('[data-sbx-act="edit"]');
    if (saved && self.isGM) self.refreshKids();
  }
  var name = (this.entity && this.entity.name) || '';
  // The editor is built before it opens so the grow starts from its real size.
  this.editor = Ed.mount(host, {
    campaignId: this.cid,
    entityId: this.eid,
    entity: this.entity,
    refs: this.refs,
    ref: this.ref,
    book: this.bookProps(),
    onClose: finish,
    onDraft: function (out) {
      if (self.fold && self.fold.docked) self.drawDraft(out.name || name, out.fields, S.pictures(self.entity), self.bookProps());
    }
  });
  this.fold = S.foldOut(this.el, host, {
    chronicle: C,
    label: name ? 'Stat block for ' + name : 'Stat block',
    isDirty: function () { return !!(self.editor && self.editor.isDirty && self.editor.isDirty()); },
    detail: name ? 'Your changes to ' + name + '’s stat block haven’t been saved.' : 'Your changes haven’t been saved.',
    leave: function () {
      if (self.editor && self.editor.discard) self.editor.discard();
      else finish(null);
    }
  });
  if (!this.fold) { this.el.innerHTML = ''; this.el.appendChild(host); }
  else if (this.fold.docked) this.drawDraft(name, this.fields(), S.pictures(this.entity), this.bookProps());
};

// fetchMaker adds the monster maker's script to the page once and resolves when
// it has loaded or failed. No widget lists it in `needs`, which would send it
// to every player who opens a creature; its address is this package's own
// widget address, with the version the page already carries.
var makerScript = null;
function fetchMaker(doc, cid) {
  if (!makerScript) {
    makerScript = new Promise(function (done) {
      if (DrawSteelStatblock.inFrame() && Chronicle.loadScript) {
        Chronicle.loadScript('/campaigns/' + encodeURIComponent(cid) + '/systems/drawsteel/widgets/monster-maker.js').then(function () {
          if (typeof DrawSteelMonsterMaker === 'undefined') makerScript = null;
          done();
        });
        return;
      }
      var v = '', s = doc.createElement('script');
      [].forEach.call(doc.querySelectorAll('script[src*="/systems/drawsteel/widgets/"]'), function (x) { v = (/\?v=[\w.+%-]+$/.exec(x.getAttribute('src') || '') || [v])[0]; });
      s.src = '/campaigns/' + encodeURIComponent(cid) + '/systems/drawsteel/widgets/monster-maker.js' + v;
      s.onload = function () { done(); };
      // Forgotten, so the next press asks again.
      s.onerror = function () { makerScript = null; done(); };
      doc.head.appendChild(s);
    });
  }
  return makerScript;
}

// withMaker calls `then` with the monster maker (monster-maker.js), or with
// null where it can't run: without a page, or when its script didn't load.
StatblockPanel.prototype.withMaker = function (then) {
  var self = this, doc = this.el.ownerDocument;
  function now() { return typeof DrawSteelMonsterMaker !== 'undefined' ? DrawSteelMonsterMaker : null; }
  if (now()) { then(now()); return; }
  if (!doc || !doc.body || !doc.body.animate || !doc.head || !this.cid) { then(null); return; }
  if (this.fetching) return;
  this.fetching = true;
  fetchMaker(doc, this.cid).then(function () {
    self.fetching = false;
    if (self.el.isConnected !== false && !self.editor) then(now());
  });
};

// The maker beside the page keeps this much of it in view, in CSS pixels.
var MAKER_SIZE = { max: 444, page: 480 };

// make opens the monster maker on this stat block: beside the page where there
// is room, else as a sheet under it. o is what DrawSteelMonsterMaker.mount
// takes; back(saved) runs once it has closed, before the panel is drawn again.
StatblockPanel.prototype.make = function (Maker, o, label, back) {
  var self = this, S = DrawSteelStatblock, doc = this.el.ownerDocument;
  var room = dockRoom(doc, this.el, MAKER_SIZE), m;
  function done(saved) {
    var fold = self.fold;
    self.editor = null; self.maker = null; self.fold = null;
    back(saved);
    if (fold) fold.close();
    else if (m.el.parentNode) m.el.parentNode.removeChild(m.el);
  }
  o.campaignId = this.cid; o.refs = this.refs; o.ref = this.ref; o.stage = this.el; o.sheet = !room; o.onClose = done;
  m = Maker.mount(o);
  this.editor = this.maker = m;
  // A sheet of its own: a page change that takes the stat block away leaves at
  // once, as the docked panel does (Chronicle asked before it went).
  function onSheet() {
    doc.body.appendChild(m.el);
    function swap() { if (self.maker === m && self.el.isConnected !== false) return; doc.removeEventListener('htmx:afterSwap', swap); doc.removeEventListener('htmx:historyRestore', swap); if (self.maker === m) m.discard(); }
    doc.addEventListener('htmx:afterSwap', swap);
    doc.addEventListener('htmx:historyRestore', swap);
  }
  if (!room) { onSheet(); return; }
  this.fold = S.foldOut(this.el, m.el, {
    chronicle: (typeof Chronicle !== 'undefined') ? Chronicle : null,
    label: label,
    size: MAKER_SIZE,
    // The maker asks about unsaved work itself, under its own top line.
    leave: m.leave,
    onNarrow: function () {
      var fold = self.fold;
      self.fold = null;
      onSheet();
      m.toSheet(true);
      if (fold) fold.close();
    }
  });
};

// drawDraft shows the stat block as the docked editor has it, in the panel's
// place on the page, so the director watches it change. The bar says it is
// being edited; its buttons come back when the editor closes.
StatblockPanel.prototype.drawDraft = function (name, fields, picture, book) {
  var S = DrawSteelStatblock, esc = S.esc, f = fields || {};
  var body = S.hasStatblock(f)
    ? S.html(name, f, { ref: this.ref, refs: this.refs, book: book, picture: picture, key: this.isGM })
    : '<p class="sbx-line sbx-soon"><b>' + esc(name || 'This creature') + '</b>’s stat block appears here as you fill it in.</p>';
  this.el.hidden = false;
  this.el.innerHTML = '<div class="sbx-wrap sbx-drafting"><div class="sbx-bar"><span class="sbx-bar-l">Stat block</span>' +
    '<span class="sbx-bar-r"><span class="sbx-live">Editing · updates as you type</span></span></div>' + body + '</div>';
};

// ── Variants on the page (directors only) ───────────────────────────────────

StatblockPanel.prototype.variantUrl = function (eid) {
  return '/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(eid || this.eid) + '/system-state/drawsteel/' + DrawSteelVariants.KEY;
};

StatblockPanel.prototype.entityUrl = function (eid) {
  return '/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(eid || this.eid);
};

StatblockPanel.prototype.pageHref = function (eid) {
  return '/campaigns/' + encodeURIComponent(this.cid) + '/entities/' + encodeURIComponent(eid);
};

// readVariant reads one page's `variant` gm half; a page without one reads empty.
StatblockPanel.prototype.readVariant = function (eid) {
  var S = DrawSteelStatblock, V = DrawSteelVariants;
  return S.getJSON(this.variantUrl(eid)).then(function (d) {
    var gm = d && d.gm && typeof d.gm === 'object' ? d.gm : {};
    return { gm: gm, v: V.read(gm) };
  });
};

// writeVariant lays a change over a page's gm half, keeping its other keys.
StatblockPanel.prototype.writeVariant = function (eid, change) {
  var S = DrawSteelStatblock, self = this;
  // A failed read stops the write: writing the change alone would drop the
  // page's other links.
  return this.readVariant(eid).then(function (cur) {
    var gm = {}, k;
    for (k in cur.gm) if (Object.prototype.hasOwnProperty.call(cur.gm, k)) gm[k] = cur.gm[k];
    change(gm);
    gm.v = 1;
    if (S.byteLength(JSON.stringify(gm)) > DrawSteelVariants.MAX_BYTES) throw new Error('variant too large');
    return S.apiFetch(self.variantUrl(eid), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gm: gm }) })
      .then(function (res) { if (!res.ok) throw new Error('variant ' + res.status); return gm; });
  });
};

// putFields saves another page's stat block keys over its current fields.
// The page is read fresh, so a value Foundry or the AI page wrote since it
// loaded survives.
StatblockPanel.prototype.putFields = function (eid, entity, statFields) {
  var S = DrawSteelStatblock, url = this.entityUrl(eid);
  return S.getJSON(url).then(function (cur) {
    var merged = {}, k, now = (cur && cur.fields_data) || {};
    for (k in now) if (Object.prototype.hasOwnProperty.call(now, k)) merged[k] = now[k];
    for (k in statFields) if (Object.prototype.hasOwnProperty.call(statFields, k)) merged[k] = statFields[k];
    var name = (cur && cur.name) || (entity && entity.name) || '';
    var body = S.inFrame() ? { fields_data: S.changedOnly(now, merged), expected_updated_at: cur && cur.updated_at } : { name: name, fields_data: merged };
    return S.apiFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { if (!res.ok) throw new Error('save ' + res.status); return merged; });
  });
};

// loadVariant reads what this page is: a recipe, a variant that follows an
// original (brought up to date now, so the original's edits arrive), and the
// variants made from it.
StatblockPanel.prototype.loadVariant = function () {
  var self = this, S = DrawSteelStatblock, vr = this.vr;
  return this.readVariant().then(function (r) {
    vr.doc = r.v;
    var jobs = [];
    if (r.v.recipe && r.v.recipe.sample) {
      jobs.push(S.getJSON(self.entityUrl(r.v.recipe.sample)).then(function (e) { vr.sampleName = e && e.name ? String(e.name) : ''; }, function () { vr.sampleName = ''; }));
    }
    if (r.v.follow) jobs.push(self.followUp(r.v.follow));
    jobs.push(Promise.all(r.v.children.map(function (id) {
      return S.getJSON(self.entityUrl(id)).then(function (e) { return { id: id, name: e && e.name ? String(e.name) : '' }; }, function () { return null; });
    })).then(function (kids) { vr.kids = kids.filter(Boolean); }));
    return Promise.all(jobs);
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not read this creature’s variants', err);
    vr.error = true;
  }).then(function () { vr.loaded = true; if (!self.editor) self.render(); });
};

// refresh brings one variant up to date with its original and recipe parts,
// saving only when its stat block would change. It returns what it read, so
// the page it is on can say where each figure comes from.
StatblockPanel.prototype.refresh = function (vid, ventity, follow) {
  var self = this, S = DrawSteelStatblock, V = DrawSteelVariants;
  var Ed = (typeof DrawSteelCreatureEditor !== 'undefined') ? DrawSteelCreatureEditor : null;
  if (!Ed) return Promise.reject(new Error('editor missing'));
  return Promise.all([
    S.getJSON(this.entityUrl(follow.of)),
    Promise.all(follow.parts.map(function (id) {
      // A recipe that can't be read stops the refresh; one that is gone (its
      // page deleted) is simply no longer applied.
      return self.readVariant(id).then(function (r) { return r.v.recipe ? { id: id, recipe: r.v.recipe, steps: r.v.recipe.steps } : null; }, function (err) {
        if (err && /-> 404$/.test(String(err.message))) return null;
        throw err;
      });
    }))
  ]).then(function (x) {
    var orig = x[0], parts = x[1].filter(Boolean);
    var page = (ventity && ventity.fields_data) || {};
    var m = V.materialize(Ed, (orig && orig.fields_data) || {}, parts, page, follow.base, self.refs);
    var out = { original: orig, parts: parts, base: m.base, fields: m.fields };
    if (!V.stale(page, m.fields) && JSON.stringify(follow.base) === JSON.stringify(m.base)) { out.fields = V.pick(page); return out; }
    return self.putFields(vid, ventity, m.fields).then(function (merged) {
      if (vid === self.eid && self.entity) self.entity.fields_data = merged;
      return self.writeVariant(vid, function (gm) {
        gm.follow = { of: follow.of, parts: follow.parts, base: m.base };
      });
    }).then(function () { return out; });
  });
};

StatblockPanel.prototype.followUp = function (follow) {
  var vr = this.vr;
  return this.refresh(this.eid, this.entity, follow).then(function (out) {
    vr.original = out.original ? { id: follow.of, name: String(out.original.name || '') } : null;
    vr.parts = out.parts;
    vr.base = out.base;
    vr.origFields = (out.original && out.original.fields_data) || {};
  }, function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not bring this variant up to date', err);
    vr.msg = err && err.message === 'editor missing'
      ? 'The stat block editor did not load, so this page may be behind its original. Reload to try again.'
      : err && err.message === 'variant too large'
        ? 'This variant’s stat block is too long to keep following its original. Its figures are saved; shorten its abilities to link it again.'
        : 'Could not read the original or its recipe, so this page may be behind. Reload to try again.';
    vr.msgKind = 'error';
  });
};

// refreshKids passes a saved edit on to every variant made from this page.
StatblockPanel.prototype.refreshKids = function () {
  var self = this, S = DrawSteelStatblock, vr = this.vr;
  var ids = (vr.doc && vr.doc.children) || [];
  if (!ids.length) return Promise.resolve();
  var failed = 0;
  return Promise.all(ids.map(function (id) {
    return Promise.all([S.getJSON(self.entityUrl(id)), self.readVariant(id)]).then(function (x) {
      if (!x[1].v.follow || x[1].v.follow.of !== self.eid) return null;
      return self.refresh(id, x[0], x[1].v.follow);
    }).catch(function () { failed++; });
  })).then(function () {
    if (failed) { vr.msg = failed + ' of its variants could not be brought up to date. Opening one updates it.'; vr.msgKind = 'error'; self.render(); }
  });
};

// loadRecipes lists the campaign's recipe pages, once per page view.
StatblockPanel.prototype.loadRecipes = function () {
  var self = this, S = DrawSteelStatblock, V = DrawSteelVariants, vr = this.vr;
  if (vr.recipes) return Promise.resolve(vr.recipes);
  return S.getJSON('/campaigns/' + encodeURIComponent(this.cid) + '/system-state/drawsteel/' + V.KEY).then(function (d) {
    var items = (d && Array.isArray(d.items)) ? d.items : [];
    vr.recipes = items.map(function (it) {
      var r = V.read(it && it.gm).recipe;
      return r && it.entityId ? { id: String(it.entityId), page: String(it.entityName || ''), recipe: r } : null;
    }).filter(Boolean);
    vr.truncated = !!(d && d.truncated);
    return vr.recipes;
  });
};

// recipeGroups is each recipe once, its base part first.
StatblockPanel.prototype.recipeGroups = function () {
  var groups = {}, order = [];
  (this.vr.recipes || []).forEach(function (r) {
    var key = r.recipe.name.toLowerCase();
    if (!groups[key]) { groups[key] = { name: r.recipe.name, base: null, addons: [] }; order.push(key); }
    if (r.recipe.part === 'base' && !groups[key].base) groups[key].base = r;
    else if (r.recipe.part === 'addon') groups[key].addons.push(r);
  });
  return order.map(function (k) { return groups[k]; }).filter(function (g) { return g.base; });
};

StatblockPanel.prototype.openVariantFold = function (which) {
  var self = this, vr = this.vr;
  vr.open = vr.open === which ? '' : which;
  vr.msg = ''; vr.msgKind = '';
  if (!vr.open) { this.render(); this.focus('[data-sbx-var="' + which + '"]'); return; }
  vr.loading = true;
  this.render();
  this.loadRecipes().catch(function () { vr.listError = true; }).then(function () {
    vr.loading = false;
    var g = self.recipeGroups();
    if (!vr.pick && g.length) vr.pick = g[0].name.toLowerCase();
    self.render();
    self.focus('.sbx-var-fold input, .sbx-var-fold button');
  });
};

// variantsHtml is the director's Variants section under the stat block.
StatblockPanel.prototype.variantsHtml = function () {
  var S = DrawSteelStatblock, esc = S.esc, vr = this.vr, self = this;
  if (!this.isGM || !vr.loaded) return '';
  var out = '<section class="sbx-var" aria-label="Variants"><h4 class="sbx-var-tab">Variants</h4>';
  var d = vr.doc || {};
  if (d.follow && vr.original) {
    var parts = (vr.parts || []).map(function (p) { return DrawSteelVariants.partLabel(p.recipe); });
    out += '<p class="sbx-var-line">Follows <a href="' + esc(this.pageHref(vr.original.id)) + '">' + esc(vr.original.name || 'its original') + '</a>' +
      (parts.length ? ' · ' + esc(parts.join(', ')) : '') + '. Changes to the original reach this page unless you changed the same thing here.' +
      ' <button type="button" class="sbx-quiet" data-sbx-var="sources" aria-expanded="' + (vr.open === 'sources') + '">Where each figure comes from</button></p>';
    if (vr.open === 'sources') out += this.sourcesHtml();
  }
  if (vr.kids && vr.kids.length) {
    out += '<p class="sbx-var-line">Made from it: ' + vr.kids.map(function (k) {
      return '<a href="' + esc(self.pageHref(k.id)) + '">' + esc(k.name || 'a variant') + '</a>';
    }).join(', ') + '</p>';
  }
  out += '<p class="sbx-var-acts"><button type="button" class="sbx-quiet" data-sbx-var="make" aria-expanded="' + (vr.open === 'make') + '">Make a variant</button>' +
    '<button type="button" class="sbx-quiet" data-sbx-var="new" aria-expanded="' + (vr.open === 'new') + '">New recipe from this creature</button></p>';
  if (vr.open === 'make') out += this.makeHtml();
  if (vr.open === 'new') out += this.newRecipeHtml();
  out += '<p class="sbx-var-msg' + (vr.msgKind ? ' is-' + vr.msgKind : '') + '" role="status" aria-live="polite">' + (vr.msgHtml || esc(vr.msg || '')) + '</p></section>';
  return out;
};

StatblockPanel.prototype.sourcesHtml = function () {
  var S = DrawSteelStatblock, esc = S.esc, vr = this.vr;
  var rows = DrawSteelVariants.sources(vr.origFields, vr.base || {}, this.fields(), vr.parts);
  var show = DrawSteelVariants.show;
  var text = { yours: 'changed by you', original: 'from the original', formula: 'published formula' };
  return '<div class="sbx-var-fold sbx-var-src">' + rows.map(function (r) {
    var src = r.src === 'recipe'
      ? 'recipe' + (r.was !== null && r.was !== '' && r.was !== undefined ? ' (was ' + show(r.key, r.was) + ')' : '')
      : text[r.src];
    return '<div class="sbx-var-row"><span>' + esc(r.what) + '</span><b>' + esc(show(r.key, r.value)) + '</b><span class="sbx-var-s is-' + esc(r.src) + '">' + esc(src) + '</span></div>';
  }).join('') + '</div>';
};

StatblockPanel.prototype.makeHtml = function () {
  var S = DrawSteelStatblock, esc = S.esc, vr = this.vr, self = this;
  if (vr.loading) return '<div class="sbx-var-fold"><p class="sbx-var-line">Reading this campaign’s recipes…</p></div>';
  if (vr.listError) return '<div class="sbx-var-fold"><p class="sbx-var-line">Could not read this campaign’s recipes. Try again.</p></div>';
  var groups = this.recipeGroups();
  if (!groups.length) return '<div class="sbx-var-fold"><p class="sbx-var-line">No recipes yet. Use <b>New recipe from this creature</b> to make one: change this creature the way the recipe should, and every step is read from what you changed.</p></div>';
  var g = null;
  groups.forEach(function (x) { if (x.name.toLowerCase() === vr.pick) g = x; });
  g = g || groups[0];
  var name = DrawSteelVariants.nameFor(g.name, this.entity && this.entity.name);
  var out = '<div class="sbx-var-fold"><fieldset class="sbx-var-q"><legend>Recipe</legend>' + groups.map(function (x) {
    return '<label><input type="radio" name="sbx-var-recipe-' + esc(self.eid) + '" value="' + esc(x.name.toLowerCase()) + '" data-sbx-var-recipe' +
      (x === g ? ' checked' : '') + '> ' + esc(x.name) + '</label>';
  }).join('') + '</fieldset>';
  if (g.addons.length) {
    out += '<fieldset class="sbx-var-q"><legend>Add-ons</legend>' + g.addons.map(function (a) {
      return '<label><input type="checkbox" value="' + esc(a.id) + '" data-sbx-var-addon> ' + esc(a.recipe.label) + '</label>';
    }).join('') + '</fieldset>';
  }
  if (vr.truncated) out += '<p class="sbx-var-line">Only the first 200 recipe pages are listed.</p>';
  out += '<p class="sbx-var-line">Makes a new page, <b>' + esc(name) + '</b>, that follows this one. You can rename it.</p>' +
    '<p class="sbx-var-acts"><button type="button" class="btn-primary btn-sm" data-sbx-var="go"' + (vr.saving ? ' disabled' : '') + '>Make the variant</button></p></div>';
  return out;
};

StatblockPanel.prototype.newRecipeHtml = function () {
  var S = DrawSteelStatblock, esc = S.esc, vr = this.vr, eid = esc(this.eid);
  var names = this.recipeGroups().map(function (g) { return '<option value="' + esc(g.name) + '"></option>'; }).join('');
  return '<div class="sbx-var-fold">' +
    '<p class="sbx-var-line">You change this creature the way the recipe should, and each change becomes a step that works on any creature: a number moves by the same amount, an organization or size by the same steps. This creature itself is not changed.</p>' +
    '<label class="sbx-var-field">Recipe name <input type="text" maxlength="60" list="sbx-var-names-' + eid + '" data-sbx-var-name placeholder="Name this recipe"></label>' +
    '<datalist id="sbx-var-names-' + eid + '">' + names + '</datalist>' +
    '<fieldset class="sbx-var-q"><legend>This is</legend>' +
    '<label><input type="radio" name="sbx-var-part-' + eid + '" value="base" checked data-sbx-var-part> the recipe itself</label>' +
    '<label><input type="radio" name="sbx-var-part-' + eid + '" value="addon" data-sbx-var-part> an add-on to it, called <input type="text" maxlength="60" data-sbx-var-label placeholder="add-on name" aria-label="Add-on name"></label></fieldset>' +
    '<p class="sbx-var-acts"><button type="button" class="btn-primary btn-sm" data-sbx-var="author">Change this creature to show it</button></p></div>';
};

// makeVariant makes the new page, links it to this one and to its recipe
// parts, and tells the director where it is.
StatblockPanel.prototype.makeVariant = function () {
  var self = this, V = DrawSteelVariants, vr = this.vr, esc = DrawSteelStatblock.esc;
  var g = null;
  this.recipeGroups().forEach(function (x) { if (x.name.toLowerCase() === vr.pick) g = x; });
  if (typeof DrawSteelCreatureEditor === 'undefined') { vr.msg = 'The stat block editor did not load. Reload the page to try again.'; vr.msgKind = 'error'; this.render(); return; }
  if (!g || vr.saving) return;
  var ticked = Array.prototype.slice.call(this.el.querySelectorAll('[data-sbx-var-addon]')).filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
  var parts = [g.base].concat(g.addons.filter(function (a) { return ticked.indexOf(a.id) !== -1; })).slice(0, V.MAX_PARTS);
  var made = { id: null, name: V.nameFor(g.name, this.entity && this.entity.name) };
  vr.saving = true; vr.msg = 'Making ' + made.name + '…'; vr.msgKind = ''; vr.msgHtml = '';
  this.render();
  this.makeLinked(parts, made).then(function () {
    vr.doc.children = (vr.doc.children || []).concat([made.id]);
    vr.kids = (vr.kids || []).concat([{ id: made.id, name: made.name }]);
    vr.open = '';
    vr.msgHtml = 'Made <a href="' + esc(self.pageHref(made.id)) + '">' + esc(made.name) + '</a>.';
    vr.msgKind = 'ok';
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not make the variant', err);
    vr.msgHtml = made.id ? 'Made <a href="' + esc(self.pageHref(made.id)) + '">' + esc(made.name) + '</a>, but could not link it to this page' +
      (err && err.message === 'variant too large' ? ', because its stat block is too long to follow its original. It stays as a plain copy.' : '. Delete it and try again.') : '';
    vr.msg = 'Could not make the variant. Try again.';
    vr.msgKind = 'error';
  }).then(function () { vr.saving = false; self.render(); self.focus('.sbx-var-msg a, [data-sbx-var="make"]'); });
};

// makeLinked makes this creature's variant by the given recipe parts
// ({id, recipe}) as a new page that follows it, and links it back here.
// made.name is the new page's name; made.id is set as soon as the page
// exists, so a caller can name a page that was made but not linked.
StatblockPanel.prototype.makeLinked = function (parts, made) {
  var self = this, S = DrawSteelStatblock, V = DrawSteelVariants;
  var m = V.materialize(DrawSteelCreatureEditor, this.fields(), parts.map(function (p) { return { steps: p.recipe.steps }; }), {}, null, this.refs);
  var fields = {}, k;
  for (k in m.fields) if (Object.prototype.hasOwnProperty.call(m.fields, k)) fields[k] = m.fields[k];
  if (this.fields()[S.TOKEN_KEY]) fields[S.TOKEN_KEY] = this.fields()[S.TOKEN_KEY];
  return S.apiFetch('/api/v1/campaigns/' + encodeURIComponent(this.cid) + '/entities', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: made.name, entity_type_id: this.entity.entity_type_id, is_private: this.entity.is_private === true, fields_data: fields })
  }).then(function (res) {
    if (!res.ok) throw new Error('create ' + res.status);
    return res.json();
  }).then(function (page) {
    made.id = page && page.id ? String(page.id) : null;
    if (!made.id) throw new Error('create returned no id');
    return self.writeVariant(made.id, function (gm) { gm.follow = { of: self.eid, parts: parts.map(function (p) { return p.id; }), base: m.base }; });
  }).then(function () {
    return self.writeVariant(self.eid, function (gm) {
      var kids = Array.isArray(gm.children) ? gm.children.slice(0, V.MAX_CHILDREN - 1) : [];
      if (kids.indexOf(made.id) === -1) kids.push(made.id);
      gm.children = kids;
    });
  }).then(function () { return made; });
};

// authorRecipe opens the editor on this creature; what the director saves is
// read as recipe steps on a new private page, and this creature is untouched.
StatblockPanel.prototype.authorRecipe = function (existing) {
  var self = this, S = DrawSteelStatblock, V = DrawSteelVariants, vr = this.vr, esc = S.esc;
  var Ed = (typeof DrawSteelCreatureEditor !== 'undefined') ? DrawSteelCreatureEditor : null;
  if (!Ed || !Ed.roundTrip) { vr.msg = 'The stat block editor did not load. Reload the page to try again.'; vr.msgKind = 'error'; this.render(); return; }
  var recipe = existing ? existing.recipe : null;
  if (!recipe) {
    var nameEl = this.el.querySelector('[data-sbx-var-name]'), partEl = this.el.querySelector('[data-sbx-var-part]:checked'), labelEl = this.el.querySelector('[data-sbx-var-label]');
    var rname = nameEl ? String(nameEl.value || '').trim().slice(0, 60) : '';
    var part = partEl && partEl.value === 'addon' ? 'addon' : 'base';
    var label = labelEl ? String(labelEl.value || '').trim().slice(0, 60) : '';
    if (!rname) { vr.msg = 'Give the recipe a name first.'; vr.msgKind = 'error'; this.render(); this.focus('[data-sbx-var-name]'); return; }
    if (part === 'addon' && !label) { vr.msg = 'Give the add-on a name first.'; vr.msgKind = 'error'; this.render(); this.focus('[data-sbx-var-label]'); return; }
    recipe = { name: rname, part: part, label: label, sample: this.eid, steps: { changes: {}, lists: {} } };
  }
  var sampleFields = existing ? existing.sampleFields : this.fields();
  var sampleName = existing ? existing.sampleName : ((this.entity && this.entity.name) || '');
  var start = V.apply(Ed.roundTrip(sampleName, sampleFields, this.refs), recipe.steps);
  var title = recipe.part === 'addon' ? recipe.name + ': ' + recipe.label : recipe.name;
  var opts = {
    campaignId: this.cid,
    entityId: existing ? existing.sampleId : this.eid,
    entity: { name: sampleName, image_path: '', fields_data: start },
    refs: this.refs,
    ref: this.ref,
    form: { heading: title + ' recipe, shown on ' + sampleName, nameLabel: 'Name (not saved)', dirtyKey: 'monster-builder:recipe:' + this.eid },
    saveAs: function (out) {
      var steps = V.stepsFrom(Ed.roundTrip(sampleName, sampleFields, self.refs), out.fields);
      var next = { name: recipe.name, part: recipe.part, label: recipe.label, sample: existing ? existing.sampleId : self.eid, steps: steps };
      if (existing) return self.writeVariant(self.eid, function (gm) { gm.recipe = next; }).then(function () { self.vr.doc.recipe = V.read({ recipe: next }).recipe; return next; });
      return S.apiFetch('/api/v1/campaigns/' + encodeURIComponent(self.cid) + '/entities', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: title + ' (recipe)', entity_type_id: self.entity.entity_type_id, is_private: true, fields_data: {} })
      }).then(function (res) {
        if (!res.ok) throw new Error('create ' + res.status);
        return res.json();
      }).then(function (made) {
        var id = made && made.id ? String(made.id) : null;
        if (!id) throw new Error('create returned no id');
        return self.writeVariant(id, function (gm) { gm.recipe = next; }).catch(function (err) {
          vr.msgHtml = 'Made the page <a href="' + esc(self.pageHref(id)) + '">' + esc(title + ' (recipe)') + '</a> but could not save the recipe on it' +
            (err && err.message === 'variant too large' ? ', because it is too long. Make it with fewer or shorter changes.' : '. Delete that page and try again.');
          vr.msgKind = 'error';
          throw err;
        }).then(function () {
          vr.recipes = null; vr.open = '';
          vr.msgHtml = 'Saved the recipe on its own page, <a href="' + esc(self.pageHref(id)) + '">' + esc(title + ' (recipe)') + '</a>, which only directors see. ' +
            (Object.keys(steps.changes).length || Object.keys(steps.lists).length ? '' : 'You changed nothing, so it has no steps yet.');
          vr.msgKind = 'ok';
          return next;
        });
      });
    },
    onClose: function () { self.editor = null; self.render(); self.focus('.sbx-var-msg a, [data-sbx-var="new"]'); }
  };
  this.withMaker(function (Maker) {
    if (!Maker) {
      self.el.innerHTML = '';
      var host = self.el.ownerDocument.createElement('div');
      self.el.appendChild(host);
      self.editor = Ed.mount(host, opts);
      return;
    }
    // One save makes the recipe's page, so the maker closes on it.
    opts.title = sampleName;
    opts.closeOnSave = true;
    self.make(Maker, opts, title + ' recipe', opts.onClose);
  });
};

// ── The recipe page ──

StatblockPanel.prototype.recipeHtml = function () {
  var S = DrawSteelStatblock, esc = S.esc, V = DrawSteelVariants, vr = this.vr, r = vr.doc.recipe;
  var rows = V.describe(r.steps);
  var title = r.part === 'addon' ? 'Add-on <b>' + esc(r.label) + '</b> to the recipe <b>' + esc(r.name) + '</b>' : 'The recipe <b>' + esc(r.name) + '</b>';
  var out = '<div class="sbx-wrap"><div class="sbx-bar"><span class="sbx-bar-l">Variant recipe</span></div>' +
    '<section class="sbx-var"><p class="sbx-var-line">' + title + '. Players never see a recipe. Use <b>Make a variant</b> on any creature’s page to apply it.</p>';
  out += rows.length ? '<div class="sbx-var-src">' + rows.map(function (x, i) {
    var acts = '';
    if (x.canFix) acts += '<button type="button" class="sbx-quiet" data-sbx-var-fix="' + esc(x.key) + '">always ' + esc(V.show(x.key, r.steps.changes[x.key].to)) + ' instead</button>';
    if (x.canFree) acts += '<button type="button" class="sbx-quiet" data-sbx-var-free="' + esc(x.key) + '">' + (r.steps.changes[x.key].was.mode === 'step' ? 'move by steps instead' : 'move by the amount instead') + '</button>';
    if (x.mode !== 'list') acts += '<button type="button" class="sbx-quiet" data-sbx-var-drop="' + esc(x.key) + '">remove</button>';
    return '<div class="sbx-var-row" data-i="' + i + '"><span>' + esc(x.what) + '</span><b>' + esc(x.text) + '</b><span class="sbx-var-s">' + acts + '</span></div>';
  }).join('') + '</div>' : '<p class="sbx-var-line">No steps yet.</p>';
  out += '<p class="sbx-var-acts"><button type="button" class="sbx-quiet" data-sbx-var="reedit">' +
    (vr.sampleName ? 'Change it on ' + esc(vr.sampleName) : 'Change it on its sample creature') + '</button></p>' +
    '<p class="sbx-var-msg' + (vr.msgKind ? ' is-' + vr.msgKind : '') + '" role="status" aria-live="polite">' + (vr.msgHtml || esc(vr.msg || '')) + '</p></section></div>';
  return out;
};

// editStep switches one step between relative and fixed, or removes it.
StatblockPanel.prototype.editStep = function (how, key) {
  var self = this, V = DrawSteelVariants, vr = this.vr, r = vr.doc.recipe;
  var s = r.steps.changes[key];
  if (!s) return;
  var steps = { changes: {}, lists: r.steps.lists };
  Object.keys(r.steps.changes).forEach(function (k) { if (k !== key) steps.changes[k] = r.steps.changes[k]; });
  if (how === 'fix') steps.changes[key] = V.fixed(s);
  else if (how === 'free' && s.was) steps.changes[key] = s.was;
  if (how !== 'drop' && !steps.changes[key]) return;
  var next = { name: r.name, part: r.part, label: r.label, sample: r.sample, steps: V.cleanSteps(steps) };
  vr.msg = 'Saving…'; vr.msgKind = ''; vr.msgHtml = '';
  this.render();
  this.writeVariant(this.eid, function (gm) { gm.recipe = next; }).then(function () {
    vr.doc.recipe = V.read({ recipe: next }).recipe;
    vr.msg = 'Saved. Variants made with it change when their page is next opened, or their original is next saved.'; vr.msgKind = 'ok';
  }, function () { vr.msg = 'Could not save that. Try again.'; vr.msgKind = 'error'; }).then(function () { self.render(); });
};

StatblockPanel.prototype.reeditRecipe = function () {
  var self = this, S = DrawSteelStatblock, vr = this.vr, r = vr.doc.recipe;
  if (!r.sample) { vr.msg = 'This recipe has no sample creature. Make a new recipe from a creature’s page.'; vr.msgKind = 'error'; this.render(); return; }
  S.getJSON(this.entityUrl(r.sample)).then(function (e) {
    self.authorRecipe({ recipe: r, sampleId: r.sample, sampleName: String((e && e.name) || ''), sampleFields: (e && e.fields_data) || {} });
  }, function () { vr.msg = 'Could not open its sample creature. It may have been deleted; make the recipe again from another creature.'; vr.msgKind = 'error'; self.render(); });
};

StatblockPanel.prototype.destroy = function () {
  clearTimeout(this.play.timer);
  this.closeFightsAs();
  if (this.editor && this.editor.destroy) this.editor.destroy();
  this.editor = null;
  if (this.fold) { this.fold.close(); this.fold = null; }
  if (this._unbindCards) { this._unbindCards(); this._unbindCards = null; }
};

DrawSteelStatblock.Panel = StatblockPanel;
DrawSteelStatblock.fetchMaker = fetchMaker;

// ── Practice fights ─────────────────────────────────────────────────────────

// A practice fight keeps nothing and tells nobody, and Chronicle marks its
// mounts with data-practice. In one the panel reads only: it rolls in the
// browser and sends no request that writes.

function inPractice(el) {
  if (!el) return false;
  if (el.getAttribute && el.getAttribute('data-practice')) return true;
  return !!(el.closest && el.closest('[data-practice]'));
}

// d10 uses the browser's random source where there is one, dropping the few
// values that would favour some faces.
function d10() {
  var c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && c.getRandomValues) {
    var a = new Uint32Array(1);
    do { c.getRandomValues(a); } while (a[0] >= 4294967290);
    return (a[0] % 10) + 1;
  }
  return Math.floor(Math.random() * 10) + 1;
}

// readOnly stays true once a mount has been a practice, so a redraw or a late
// save can't turn it into a page that writes.
StatblockPanel.prototype.readOnly = function () {
  if (inPractice(this.el)) this.wasPractice = true;
  return !!this.wasPractice;
};

// startPractice reads the page and what it takes to draw it, and nothing a
// writing feature would need.
StatblockPanel.prototype.startPractice = function () {
  var self = this, S = DrawSteelStatblock, H = DrawSteelPracticeHero;
  var base = '/api/v1/campaigns/' + encodeURIComponent(this.cid);
  if (typeof DrawSteelRefRenderer !== 'undefined') this.ref = new DrawSteelRefRenderer('', this.cid);
  return Promise.all([
    S.getJSON(base + '/entities/' + encodeURIComponent(this.eid)),
    S.getJSON(base + '/entity-types').then(S.unwrap).catch(function () { return []; })
  ]).then(function (r) {
    var entity = r[0], types = r[1], type = null, i;
    if (!entity) { self.el.hidden = true; return null; }
    for (i = 0; i < types.length; i++) if (types[i] && types[i].id === entity.entity_type_id) type = types[i];
    self.entity = entity;
    self.creaturePage = !!(type && (type.preset_category === 'creature' || type.slug === 'drawsteel-creature'));
    var ref = self.ref ? self.ref.load() : null;
    var ready;
    if (H.isHero(type, self.fields())) {
      // A transformed hero practises as the sheet shows them.
      ready = Promise.all([H.loadRefs(self.cid), H.loadLayers(self.cid, self.eid), ref]).then(function (x) {
        self.hero = H.read(H.layered(self.fields(), x[1]), x[0]);
        self.hero.changedBy = x[1].filter(function (l) { return l && l.name && Array.isArray(l.changes) && l.changes.length; })
          .map(function (l) { return String(l.name); });
      });
    } else {
      ready = Promise.all([S.loadRefs(self.cid, self.isGM), ref,
        self.isGM && !self.creaturePage ? self.loadFightsAs() : null]).then(function (x) { self.refs = x[0]; });
    }
    return ready.then(function () {
      if (self.ref && self.ref.injectStyles) self.ref.injectStyles();
      self.render();
      // Its forms are read only; an NPC borrowing a stat block has none here.
      if (!self.hero && S.hasStatblock(self.fields())) return self.loadForms();
    });
  }).catch(function (err) {
    if (typeof console !== 'undefined') console.warn('Stat block: could not load this page for practice', err);
    self.el.hidden = true;
  });
};

// renderPractice draws the creature, the monster an NPC fights as, or the
// hero, with a Roll on each power roll and no control that saves.
StatblockPanel.prototype.renderPractice = function () {
  var S = DrawSteelStatblock, esc = S.esc, f = this.fields();
  var name = (this.entity && this.entity.name) || '';
  var src = f, title = name, lead = '', body = '', borrowed = null, form = null;
  S.injectStyles(this.el.ownerDocument);
  this.el.hidden = false;
  if (!this.el.classList || !this.el.classList.contains('ds-statblock-panel')) this.el.className = 'ds-statblock-panel';
  if (this.hero) {
    body = DrawSteelPracticeHero.html(this.hero, name, this.ref);
  } else {
    if (this.isGM && !this.creaturePage && !S.hasStatblock(f)) borrowed = S.fightsAs(this.fa.choice);
    if (borrowed) {
      title = borrowed.name;
      src = borrowed.from === 'book' ? borrowed.stats : null;
      if (borrowed.from === 'page') {
        if (this.fa.creatureFor !== borrowed.id) this.loadBorrowed(borrowed);
        var cr = this.fa.creatureFor === borrowed.id ? this.fa.creature : null;
        if (cr) { src = cr.fields_data; title = cr.name || title; }
      }
      lead = '<p class="sbx-fa">Fights as <b>' + esc(title) + '</b></p>';
    }
    // A creature's other forms practise too: the tabs switch what is shown,
    // and nothing here can add, change or show a form to players.
    form = borrowed ? null : this.form();
    if (form && S.hasStatblock(src)) {
      var v = DrawSteelForms.view(src, S.pictures(this.entity), form);
      this.shownFields = v.fields;
      body = this.tabsHtml() + this.formNoteHtml(form, v) + this.withRules(title, S.html(title, v.fields, { ref: this.ref, refs: this.refs,
        picture: { art: v.art, token: v.token, page: v.art || v.token }, tag: this.tagFor(v), key: this.isGM, roll: true })) + this.goneHtml(v);
    } else if (src && S.hasStatblock(src)) {
      this.shownFields = src;
      body = (borrowed ? '' : this.tabsHtml()) + this.withRules(title, S.html(title, src, { ref: this.ref, refs: this.refs, book: borrowed ? null : this.bookProps(),
        picture: S.pictures(this.entity), key: this.isGM, roll: true })) + (borrowed ? '' : this.maliceHtml());
    } else {
      this.shownFields = {};
      body = '<p class="sbx-line"><b>' + esc(title) + '</b> has no stat block to roll from here.</p>';
    }
  }
  this.el.innerHTML = '<div class="sbx-wrap sbx-practice"><div class="sbx-bar"><span class="sbx-bar-l">' + (this.hero ? 'Hero' : 'Stat block') + '</span>' +
    '<span class="sbx-prac-note">Practice: nothing is saved</span></div>' + lead + body +
    '<div class="sbx-msg' + (this.practiceLine ? ' is-ok' : '') + '" role="status" aria-live="polite">' + esc(this.practiceLine || '') + '</div></div>';
  this.arrive();
  this.bind();
  if (this.ref && this.ref.bindCards && !this._unbindCards) this._unbindCards = this.ref.bindCards(this.el);
  if (!this.hero && !borrowed && !form && src && S.hasStatblock(src)) { this.loadBook(); this.loadMalice(); }
};

// practiceClick answers only what changes nothing: a roll and the rules folds.
StatblockPanel.prototype.practiceClick = function (e) {
  var self = this;
  var hit = function (sel) {
    var x = e.target.closest && e.target.closest(sel);
    return x && self.el.contains(x) ? x : null;
  };
  var x;
  if ((x = hit('[data-sbx-roll]'))) this.rollAbility(x.getAttribute('data-sbx-roll'));
  else if ((x = hit('[data-sbx-rah-row]'))) this.unfoldRule(x.getAttribute('data-sbx-rah-row'));
  else if (hit('[data-sbx-act="rah"]')) this.toggleRules();
  else if (hit('[data-sbx-act="malice"]')) this.toggleMalice();
  else if ((x = hit('[data-sbx-form]'))) this.pickForm(x.getAttribute('data-sbx-form'), e.detail !== 0 && x.getAttribute('aria-selected') !== 'true');
};

// rollHere is a practice's power roll: same tiers and same critical hit (a
// natural 19 or 20 on a main action) as the Table's, shown only in this panel.
StatblockPanel.prototype.rollHere = function (key) {
  var S = DrawSteelStatblock, name = '', bonus = null, main = false;
  if (this.hero) {
    var h = /^h(\d+)$/.exec(String(key || ''));
    var mine = h ? this.hero.abilities[Number(h[1])] : null;
    if (mine) { name = mine.name; bonus = mine.bonus; main = mine.main; }
  } else {
    var a = S.abilityByKey(S.normalize(this.shownFields || this.fields()), key);
    if (a) { name = a.name || 'Ability'; bonus = S.rollBonus(a.power_roll); main = S.isMainAction(a); }
  }
  if (bonus === null) return;
  var d1 = d10(), d2 = d10();
  var line = 'Practice roll, ' + name + ': Tier ' + S.rollTier(d1, d2, bonus) + ' · ' + (d1 + d2 + bonus) + '. Only you see it.';
  if (main && d1 + d2 >= 19) line += ' Critical hit: ' + name + ' takes another main action now.';
  this.practiceLine = line;
  this.say(line, 'ok');
};

// Every method that writes, or opens something that can, does nothing in a
// practice, whatever calls it.
['edit', 'editHere', 'editBeside', 'make', 'editForm', 'removeForm', 'toggleShown', 'writeIndex', 'writeForm', 'changeForm',
  'resetFigure', 'putBack', 'setStamina', 'saveFields', 'take', 'saveFightsAs', 'stopFightsAs', 'undoStop', 'copyFightsAs',
  'openFightsAs', 'pickFightsAs', 'setSendBack', 'changeMatch', 'matchAct', 'nudge', 'savePlay', 'toggleCondition', 'publish',
  'writeVariant', 'putFields', 'loadVariant', 'refresh', 'followUp', 'refreshKids', 'openVariantFold', 'makeVariant',
  'makeLinked', 'authorRecipe', 'editStep', 'reeditRecipe'
].forEach(function (method) {
  var real = StatblockPanel.prototype[method];
  StatblockPanel.prototype[method] = function () {
    if (this.readOnly()) return Promise.resolve(false);
    return real.apply(this, arguments);
  };
});

// ── The fold-out ────────────────────────────────────────────────────────────

// foldOut opens `content`, the editor, from `fromEl`, the stat block it edits,
// and returns { leave, close, docked }. An editor never covers what it edits,
// so on a computer with room it docks beside the page (dockOut) and the stat
// block stays in view. Otherwise, on a phone or a narrow window, it grows out
// of fromEl into a full-screen sheet over the page, and close shrinks it back.
// The sheet sits at z-index 70: over Chronicle's page chrome, under the
// editor's own drawers (80) and Chronicle's token maker (92), which it opens
// on top of itself. Clicking off or Escape leaves through o.leave; with
// unsaved work it asks first with Chronicle's ask-in-place slip, because a box
// holding unsaved work never closes behind the person's back. Returns null
// without a document.
DrawSteelStatblock.foldOut = function (fromEl, content, o) {
  o = o || {};
  var C = o.chronicle || null;
  var doc = fromEl && fromEl.ownerDocument;
  if (!doc || !doc.body || !fromEl.getBoundingClientRect) return null;
  injectFoldStyles(doc);
  var room = dockRoom(doc, fromEl, o.size);
  if (room) return dockOut(doc, C, fromEl, content, o, room);
  var layer = doc.createElement('div'), bg = doc.createElement('div'), panel = doc.createElement('div');
  layer.className = 'sbx-fold';
  bg.className = 'sbx-fold-bg';
  panel.className = 'sbx-fold-p';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('tabindex', '-1');
  if (o.label) panel.setAttribute('aria-label', o.label);
  layer.appendChild(bg);
  layer.appendChild(panel);
  panel.appendChild(content);
  var from = fromEl.getBoundingClientRect();
  var prevFocus = doc.activeElement;
  doc.body.appendChild(layer);
  foldMove(doc, C, panel, bg, from, false);
  try { panel.focus({ preventScroll: true }); } catch (e) { /* best effort */ }
  var open = true;

  function leave() {
    if (!open) return;
    if (o.isDirty && o.isDirty() && C && C.askSlip) {
      C.askSlip(panel, {
        ask: 'Discard your changes to this stat block?',
        detail: o.detail || '',
        discard: 'Discard changes',
        onDiscard: function () { if (o.leave) o.leave(); }
      });
      return;
    }
    if (o.leave) o.leave();
  }
  // Escape a drawer or picker handled first (they stop it) never reaches here.
  function onKey(e) {
    if (!open || e.defaultPrevented) return;
    if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
    if (e.key !== 'Tab' || !panel.contains(e.target)) return;
    var els = [].filter.call(panel.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'),
      function (x) { return x.offsetParent !== null; });
    if (!els.length) return;
    var first = els[0], last = els[els.length - 1];
    if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  doc.addEventListener('keydown', onKey);
  bg.addEventListener('click', leave);

  return {
    leave: leave,
    docked: false,
    close: function () {
      if (!open) return;
      open = false;
      doc.removeEventListener('keydown', onKey);
      bg.removeEventListener('click', leave);
      if (C && C.askSlip && C.askSlip.close) C.askSlip.close(panel);
      var to = fromEl.isConnected === false ? null : fromEl.getBoundingClientRect();
      var anim = foldMove(doc, C, panel, bg, to, true);
      var gone = false;
      function remove() {
        if (gone) return;
        gone = true;
        if (layer.parentNode) layer.parentNode.removeChild(layer);
        if (prevFocus && prevFocus.isConnected !== false && prevFocus.focus) {
          try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* element may be gone */ }
        }
      }
      if (anim && anim.finished && anim.finished.then) anim.finished.then(remove, remove);
      else remove();
    }
  };
};

// The docked editor's sizes, in CSS pixels: its narrowest and widest, and the
// least the page keeps beside it. The page's own layout follows the window's
// width, not its column's, so it keeps the 740 pixels Chronicle gives every
// page shown beside another; with less room the editor is a sheet.
var DOCK_MIN = 420, DOCK_MAX = 600, DOCK_PAGE = 740;

// dockRoom says where the docked editor goes, or null when the editor should
// be the full sheet: in a narrow window, outside Chronicle's page column
// (#main-content), or with pages already open beside this one, whose row the
// panel would cover. base is the room something else docked on the right,
// such as the notes, already takes from the page. size ({ max, page }) is for
// an editor that edits the page's own stat block: it is narrower, and the page
// puts its side column under the stat block to make the room.
function dockRoom(doc, fromEl, size) {
  var win = doc.defaultView;
  var main = doc.getElementById ? doc.getElementById('main-content') : null;
  if (!win || !win.getComputedStyle || !main || !main.parentElement || !main.contains || !main.contains(fromEl)) return null;
  var row = main.parentElement.getBoundingClientRect(), m = main.getBoundingClientRect();
  var base = parseFloat(win.getComputedStyle(main).marginRight) || 0;
  if (row.right - m.right - base > 2) return null;
  var w = Math.floor(Math.min((size && size.max) || DOCK_MAX, m.width - ((size && size.page) || DOCK_PAGE)));
  if (w < DOCK_MIN) return null;
  return { main: main, w: w, base: base };
}

// dockOut stands the editor beside the page: the page column narrows and the
// panel slides out from behind its edge, so the stat block it edits stays in
// view. Nothing dims and the page still works; Escape from the panel leaves,
// asking first over unsaved work. A page change that takes the stat block
// away (a boosted link, Back) leaves at once: Chronicle asked before it went.
function dockOut(doc, C, fromEl, content, o, room) {
  var win = doc.defaultView, main = room.main;
  var panel = doc.createElement('div');
  panel.className = 'sbx-dock';
  panel.setAttribute('role', 'region');
  panel.setAttribute('tabindex', '-1');
  if (o.label) panel.setAttribute('aria-label', o.label);
  panel.appendChild(content);
  var was = { margin: main.style.marginRight || '', transition: main.style.transition || '' };
  // The panel takes the page column's right-hand edge, from its top (under
  // Chronicle's bar and banners) to its foot.
  function place() {
    var row = main.parentElement.getBoundingClientRect(), m = main.getBoundingClientRect();
    var top = Math.max(0, m.top), s = panel.style;
    s.left = (row.right - room.base - room.w) + 'px';
    s.top = top + 'px';
    s.width = room.w + 'px';
    s.height = Math.max(0, m.bottom - top) + 'px';
  }
  place();
  if (o.size && main.classList) main.classList.add('mk-beside');
  function onSize() {
    place();
    // Too little page left beside it: the editor goes under the page instead.
    if (o.onNarrow && main.getBoundingClientRect().width < DOCK_MIN) o.onNarrow();
  }
  var prevFocus = doc.activeElement;
  doc.body.appendChild(panel);
  var ms = foldMs(doc, '--dur-standard', 200), ease = foldToken(doc, '--ease-out', 'ease-out');
  dockMove(doc, C, panel, main, (room.base + room.w) + 'px', ms, ease, false);
  var open = true;
  try { panel.focus({ preventScroll: true }); } catch (e) { /* best effort */ }
  // The narrower page grows taller; if that carries the stat block out of
  // view, bring it back.
  win.setTimeout(function () {
    if (!open || !fromEl.scrollIntoView) return;
    var r = fromEl.getBoundingClientRect(), m = main.getBoundingClientRect();
    if (r.bottom < m.top + 40 || r.top > m.bottom - 80) fromEl.scrollIntoView({ block: 'start' });
  }, ms + 20);

  function leave() {
    if (!open) return;
    if (o.isDirty && o.isDirty() && C && C.askSlip) {
      C.askSlip(panel, {
        ask: 'Discard your changes to this stat block?',
        detail: o.detail || '',
        discard: 'Discard changes',
        onDiscard: function () { if (o.leave) o.leave(); }
      });
      return;
    }
    if (o.leave) o.leave();
  }
  // Escape leaves from inside the panel, or from nowhere in particular; an
  // Escape meant for something else on the page is left alone.
  function onKey(e) {
    if (!open || e.defaultPrevented || e.key !== 'Escape') return;
    var t = e.target;
    if (t && t !== doc.body && t !== doc.documentElement && !panel.contains(t)) return;
    e.preventDefault();
    leave();
  }
  function onSwap() {
    if (open && fromEl.isConnected === false) { if (o.leave) o.leave(); else api.close(); }
  }
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('htmx:afterSwap', onSwap);
  doc.addEventListener('htmx:historyRestore', onSwap);
  win.addEventListener('resize', onSize);

  var api = {
    leave: leave,
    docked: true,
    close: function () {
      if (!open) return;
      open = false;
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('htmx:afterSwap', onSwap);
      doc.removeEventListener('htmx:historyRestore', onSwap);
      win.removeEventListener('resize', onSize);
      if (main.classList) main.classList.remove('mk-beside');
      if (C && C.askSlip && C.askSlip.close) C.askSlip.close(panel);
      var anim = dockMove(doc, C, panel, main, was.margin, ms, ease, true, fromEl.isConnected === false);
      var gone = false;
      function remove() {
        if (gone) return;
        gone = true;
        main.style.transition = was.transition;
        if (panel.parentNode) panel.parentNode.removeChild(panel);
        if (prevFocus && prevFocus.isConnected !== false && prevFocus.focus) {
          try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* element may be gone */ }
        }
      }
      if (anim && anim.finished && anim.finished.then) anim.finished.then(remove, remove);
      else remove();
    }
  };
  return api;
}

// dockMove narrows the page to `margin` (or gives the room back) while the
// panel slides out from behind its edge, or slides back. Under Calm the panel
// fades and the page changes width at once; under Off, or when the page has
// already gone, both simply change. Returns the panel's animation, or null.
function dockMove(doc, C, panel, main, margin, ms, ease, back, now) {
  var how = now ? 'none' : foldMotion(doc, C, panel);
  main.style.transition = how === 'grow' ? 'margin-right ' + ms + 'ms ' + ease : 'none';
  main.style.marginRight = margin;
  if (how === 'none') return null;
  var shut = how === 'grow' ? { opacity: 0, transform: 'translateX(24px)' } : { opacity: 0 };
  var still = how === 'grow' ? { opacity: 1, transform: 'none' } : { opacity: 1 };
  return panel.animate(back ? [still, shut] : [shut, still], { duration: ms, easing: ease, fill: 'both' });
}

// foldMs reads a motion token as milliseconds.
function foldMs(doc, name, fallback) {
  var raw = foldToken(doc, name, fallback + 'ms');
  var ms = /ms$/.test(raw) ? parseFloat(raw) : parseFloat(raw) * 1000;
  return isFinite(ms) && ms > 0 ? ms : fallback;
}

// foldMotion is how the fold-out moves: 'grow' (the sheet grows out of its
// spot and shrinks back; the docked panel slides), 'fade' under Calm or the
// device's reduce-motion setting, 'none' under Off or without Web Animations.
function foldMotion(doc, C, panel) {
  var html = doc.documentElement;
  var setting = html && html.getAttribute ? html.getAttribute('data-motion') : '';
  if (setting === 'off' || !panel.animate) return 'none';
  var reduced = (C && C.reducedMotion) ? C.reducedMotion() :
    !!(doc.defaultView && doc.defaultView.matchMedia && doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches);
  return reduced ? 'fade' : 'grow';
}

// foldToken reads one of Chronicle's motion tokens, so the fold-out keeps the
// site's own timing.
function foldToken(doc, name, fallback) {
  try {
    var v = doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  } catch (e) { return fallback; }
}

// foldMove plays the grow (or, with back, the shrink) between `rect` and where
// the sheet sits, with the backdrop fading alongside. Returns the sheet's
// animation, or null when there is nothing to wait for.
function foldMove(doc, C, panel, bg, rect, back) {
  var how = foldMotion(doc, C, panel);
  if (how === 'none') return null;
  var raw = foldToken(doc, how === 'grow' ? '--dur-large' : '--dur-standard', how === 'grow' ? '280ms' : '200ms');
  var ms = /ms$/.test(raw) ? parseFloat(raw) : parseFloat(raw) * 1000;
  if (!isFinite(ms) || ms <= 0) ms = how === 'grow' ? 280 : 200;
  var ease = foldToken(doc, '--ease-in-out', 'ease-in-out');
  var shut = { opacity: how === 'grow' ? 0.65 : 0 };
  var at = panel.getBoundingClientRect();
  if (how === 'grow' && rect && rect.width && rect.height && at.width && at.height) {
    panel.style.transformOrigin = 'top left';
    shut.transform = 'translate(' + (rect.left - at.left) + 'px,' + (rect.top - at.top) + 'px) scale(' +
      (rect.width / at.width) + ',' + (rect.height / at.height) + ')';
  } else {
    shut.opacity = 0;
  }
  var still = { opacity: 1, transform: 'none' };
  var frames = back ? [still, shut] : [shut, still];
  bg.animate(back ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: ease, fill: 'both' });
  return panel.animate(frames, { duration: ms, easing: ease, fill: 'both' });
}

function injectFoldStyles(doc) {
  if (doc.getElementById('ds-sbx-fold-css')) return;
  var st = doc.createElement('style');
  st.id = 'ds-sbx-fold-css';
  st.textContent = [
    '.sbx-fold{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:16px}',
    '.sbx-fold-bg{position:absolute;inset:0;background:rgba(6,7,11,.55)}',
    '.sbx-fold-p{position:relative;width:min(1180px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:var(--color-bg-primary,#f9fafb);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.28)}',
    '.sbx-fold-p:focus{outline:none}',
    // Docked: beside the page, full height of its column, only the inner edge
    // drawn. The editor inside reads its width, not the window's.
    '.sbx-dock{position:fixed;z-index:var(--z-sheet,60);display:flex;flex-direction:column;overflow:auto;overscroll-behavior:contain;container:sbe-host/inline-size;background:var(--color-bg-primary,#f9fafb);border-left:var(--shape-edge,1px) solid var(--color-border,#e5e7eb);box-shadow:var(--elev-resting,-8px 0 24px rgb(0 0 0 / .08))}',
    '.sbx-dock:focus{outline:none}',
    '.sbx-dock>:first-child{padding:0 16px 16px}',
    '@media (max-width:640px){.sbx-fold{padding:0}.sbx-fold-p{max-height:100dvh;height:100dvh;border-radius:0}}'
  ].join('\n');
  (doc.head || doc.body).appendChild(st);
}

// ── Rise as a variant (a Homebrew Workshop action) ──────────────────────────

// DrawSteelRise is the browser side of the Workshop's `rise-as-variant`
// action. A campaign's own rule ("when a marked creature dies, it rises as
// its variant") is held in the Homebrew drawer, and when the director presses
// Run the drawer calls this: only this package can work a variant's stat
// block out. The rule's creature-mark part names the recipe, its add-ons and
// the marked creatures; the run's scope is the creature that died. The new
// page is recorded on the mark, so one creature never rises twice.
var DrawSteelRise = (function () {
  'use strict';
  var MARK = 'creature-mark';

  // plain is a failure the director can read as it is; any other one (a
  // network or server answer) is put in words by run.
  function plain(msg) { var e = new Error(msg); e.plain = true; return e; }

  function recipeUrl(cid, rid) {
    return '/campaigns/' + encodeURIComponent(cid) + '/homebrew/recipes/' + encodeURIComponent(rid);
  }

  // markOf finds the step's mark part in a Workshop recipe.
  function markOf(recipe, key) {
    var parts = (recipe && recipe.doc && Array.isArray(recipe.doc.parts)) ? recipe.doc.parts : [];
    for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].key === key && parts[i].kind === MARK) return parts[i];
    return null;
  }

  // record writes the new variant onto the mark, reading the recipe fresh
  // and trying once more if someone saved it in between.
  function record(cid, rid, key, from, to, tries) {
    var S = DrawSteelStatblock;
    return S.getJSON(recipeUrl(cid, rid)).then(function (r) {
      var part = markOf(r, key);
      if (!part) throw plain('its mark is gone from the recipe.');
      var d = part.data || {};
      d.variants = d.variants || {};
      d.variants[from] = to;
      part.data = d;
      return S.apiFetch(recipeUrl(cid, rid), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: r.name, doc: r.doc, version: r.version }) });
    }).then(function (res) {
      if (res.status === 409 && tries > 1) return record(cid, rid, key, from, to, tries - 1);
      if (!res.ok) throw plain('could not note the variant on the mark.');
    });
  }

  // run raises the creature named by the run, and says what happened in one
  // line for the drawer. A failure throws with the reason in plain words.
  function run(ctx) {
    var S = DrawSteelStatblock, V = DrawSteelVariants;
    var cid = ctx && ctx.campaignId ? String(ctx.campaignId) : '';
    var r = (ctx && ctx.run) || {}, step = (ctx && ctx.step) || {};
    var rid = r.recipeId ? String(r.recipeId) : '', eid = r.scope ? String(r.scope) : '';
    if (!cid || !rid || !eid) return Promise.reject(plain('it does not say which creature died.'));
    if (typeof DrawSteelCreatureEditor === 'undefined') return Promise.reject(plain('the stat block editor did not load. Reload the page to try again.'));
    var p = Object.create(StatblockPanel.prototype);
    p.cid = cid; p.eid = eid;
    var mark, made;
    return S.getJSON(recipeUrl(cid, rid)).then(function (recipe) {
      var part = markOf(recipe, step.part);
      if (!part) throw plain('its mark is gone from the recipe.');
      mark = part.data || {};
      return Promise.all([S.getJSON(p.entityUrl(eid)), S.loadRefs(cid)]);
    }).then(function (x) {
      p.entity = x[0] || {};
      p.refs = x[1];
      var name = String(p.entity.name || 'The creature');
      if ((mark.marked || []).indexOf(eid) === -1) return name + ' is not marked, so nothing rose.';
      if (mark.variants && mark.variants[eid]) return name + ' has already risen.';
      var ids = [mark.recipe].concat(mark.addons || []).slice(0, V.MAX_PARTS);
      return Promise.all(ids.map(function (id) {
        return p.readVariant(id).then(function (rv) { return rv.v.recipe ? { id: id, recipe: rv.v.recipe } : null; });
      })).then(function (parts) {
        if (!parts[0] || parts[0].recipe.part !== 'base') throw plain('its recipe page is no longer a recipe.');
        parts = parts.filter(Boolean);
        made = { id: null, name: V.nameFor(parts[0].recipe.name, name) };
        return p.makeLinked(parts, made);
      }).then(function () {
        return record(cid, rid, step.part, eid, made.id, 2);
      }).then(function () {
        return name + ' rose as ' + made.name + '.';
      });
    }).catch(function (err) {
      if (typeof console !== 'undefined') console.warn('Rise as its variant:', err);
      var why = err && err.plain ? err.message : made ? 'could not make its variant page.' : 'could not read the recipe or the creature.';
      if (made && made.id) throw plain('made ' + made.name + ', but ' + (err && err.plain ? err.message : 'could not link it to its original.'));
      throw plain(why);
    });
  }

  return { run: run, MARK: MARK };
})();

DrawSteelStatblock.Rise = DrawSteelRise;

if (typeof Chronicle !== 'undefined' && Chronicle) {
  Chronicle.homebrewActions = Chronicle.homebrewActions || {};
  Chronicle.homebrewActions['rise-as-variant'] = DrawSteelRise.run;
  // The AI Import review's check of a creature the AI wrote, against the
  // published formulas (Chronicle's docs/system-package-rendering.md).
  Chronicle.sheetChecks = Chronicle.sheetChecks || {};
  Chronicle.sheetChecks.creature = {
    check: function (fields, env) {
      var e = env || {};
      return DrawSteelStatblock.loadRefs(e.campaignId).then(function (refs) {
        return DrawSteelStatblock.reviewCheck(fields, refs, e.written, e.stored);
      });
    }
  };
}

if (typeof Chronicle !== 'undefined' && Chronicle && Chronicle.register) {
  Chronicle.register('statblock-renderer', {
    init: function (el, config) {
      var p = new StatblockPanel(el, config);
      el._dsStatblock = p;
      p.start();
    },
    destroy: function (el) {
      if (el._dsStatblock) el._dsStatblock.destroy();
      el._dsStatblock = null;
      el.innerHTML = '';
    }
  });
}

// Test seam: inert in a browser (no CommonJS module).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = DrawSteelStatblock;
}
