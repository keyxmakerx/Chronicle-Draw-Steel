/**
 * Draw Steel Negotiation Tracker Widget
 *
 * A compact card Chronicle mounts below the title of NPC pages. The GM runs
 * the negotiation (meters, motivations, arguments, log); players only ever
 * see the `public` half the GM widget derives from the `gm` half.
 *
 * Where Chronicle can run a negotiation as a talk (its `npc-talk-box` widget),
 * the GM's card holds that box instead of the panel drawn here: the same
 * document, with the talk on the players' screens. This file's own panel is
 * what an older Chronicle shows.
 *
 * Every number comes from data/negotiation.json (read via the systems data
 * route), never from tables in this file. The pure rules live in `Logic`
 * below and are exported for tools/test-negotiation-tracker.mjs.
 */
(function () {
  'use strict';

  var STATE_KEY = 'negotiation';
  // The log keeps the newest 20 lines and shows 3; the rest sit behind a
  // quiet word, so a long negotiation never pushes the panel down the page.
  var LOG_CAP = 20;
  var LOG_SHOWN = 3;
  var METER_MAX = 5;
  // "Three or more" is the largest group the language rule counts.
  var SPEAKERS_MAX = 3;

  // ── Pure logic (no DOM) ─────────────────────────────────────

  function clamp(n, lo, hi) {
    n = Number(n);
    if (isNaN(n)) n = lo;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  }

  function uniq(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (s) {
      if (typeof s === 'string' && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }

  function without(list, slug) {
    return list.filter(function (s) { return s !== slug; });
  }

  // The rules whose text explains a part of the panel when the GM hovers or
  // focuses its name: the help is the book's own words, never ours.
  var HELP_SLUGS = ['language-and-patience', 'interest',
    'patience', 'motivations', 'pitfalls', 'argument-appeal-to-motivation', 'argument-motivation-reused',
    'argument-no-motivation', 'argument-pitfall-used', 'argument-caught-in-lie'];

  // helpText is a rule's opening sentences, as many as fit a short hint, and
  // never a lead-in such as "The test has the following outcomes:" that
  // points at a table the hint doesn't show.
  var HELP_MAX = 340;
  function helpText(description) {
    var para = String(description || '').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
    var sentences = para.match(/[^.!?]+[.!?]+(\s|$)/g) || (para ? [para] : []);
    var out = '';
    for (var i = 0; i < sentences.length; i++) {
      var next = sentences[i].trim();
      if (/:$/.test(next)) break;
      if (out && (out + ' ' + next).length > HELP_MAX) break;
      out = out ? out + ' ' + next : next;
    }
    return out;
  }

  // buildRules turns data/negotiation.json entries into the lookup tables the
  // logic needs. Returns null when a required entry is missing so callers can
  // say so instead of guessing numbers.
  function buildRules(entries) {
    var rules = { attitudes: [], motivations: [], offers: {}, args: {}, help: {} };
    (Array.isArray(entries) ? entries : []).forEach(function (e) {
      var p = (e && e.properties) || {};
      if (e && e.slug === 'negotiation-stats') {
        rules.overview = String(e.description || '').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
      }
      if (e && HELP_SLUGS.indexOf(e.slug) >= 0) {
        var h = helpText(e.description);
        if (h) rules.help[e.slug] = h;
      }
      if (p.kind === 'attitude') {
        rules.attitudes.push({ slug: String(e.slug).replace(/^attitude-/, ''), name: e.name,
          interest: p.interest, patience: p.patience, help: helpText(e.description || e.summary) });
      } else if (p.kind === 'motivation') {
        rules.motivations.push({ slug: String(e.slug).replace(/^motivation-/, ''), name: e.name });
      } else if (p.kind === 'offer') {
        rules.offers[p.interest] = { response: p.response, description: e.description || '' };
      } else if (p.kind === 'argument-outcome') {
        rules.args[e.slug] = p;
      } else if (e && e.slug === 'interest' && p.kind === 'rule') {
        rules.interest = p;
      } else if (e && e.slug === 'patience' && p.kind === 'rule') {
        rules.patience = p;
      } else if (e && e.slug === 'language-and-patience' && Array.isArray(p.patience_bonus)) {
        rules.language = p.patience_bonus.filter(function (b) {
          return b && Number(b.speakers) > 0;
        }).sort(function (x, y) { return Number(y.speakers) - Number(x.speakers); });
      }
    });
    var a = rules.args;
    var ok = rules.attitudes.length && rules.motivations.length &&
      a['argument-appeal-to-motivation'] && a['argument-appeal-to-motivation'].tiers &&
      a['argument-no-motivation'] && a['argument-no-motivation'].tiers &&
      a['argument-motivation-reused'] && a['argument-pitfall-used'] && a['argument-caught-in-lie'] &&
      rules.offers[0] && rules.offers[5];
    return ok ? rules : null;
  }

  function motivationName(rules, slug) {
    for (var i = 0; i < rules.motivations.length; i++) {
      if (rules.motivations[i].slug === slug) return rules.motivations[i].name;
    }
    return '';
  }

  function attitudeFor(rules, slug) {
    for (var i = 0; i < rules.attitudes.length; i++) {
      if (rules.attitudes[i].slug === slug) return rules.attitudes[i];
    }
    return null;
  }

  function pushLog(gm, text, now) {
    gm.log = gm.log.concat([{ at: now || new Date().toISOString(), text: text }]);
    if (gm.log.length > LOG_CAP) gm.log = gm.log.slice(gm.log.length - LOG_CAP);
  }

  // normalizeGm coerces whatever was stored into the contract shape, so a
  // hand-edited or older record can never crash the widget.
  function normalizeGm(rules, raw) {
    var r = (raw && typeof raw === 'object') ? raw : {};
    var known = function (s) { return !!motivationName(rules, s); };
    var found = (r.found && typeof r.found === 'object') ? r.found : {};
    var att = attitudeFor(rules, r.attitude) || attitudeFor(rules, 'neutral') || rules.attitudes[0];
    var imp = r.impression;
    return {
      attitude: att.slug,
      interest: clamp(r.interest === undefined ? att.interest : r.interest, 0, METER_MAX),
      patience: clamp(r.patience === undefined ? att.patience : r.patience, 0, METER_MAX),
      impression: (imp === null || imp === undefined || imp === '') ? null : clamp(imp, 1, 12),
      motivations: uniq(r.motivations).filter(known),
      pitfalls: uniq(r.pitfalls).filter(known),
      found: { motivations: uniq(found.motivations).filter(known), pitfalls: uniq(found.pitfalls).filter(known) },
      used: uniq(r.used).filter(known),
      speakers: clamp(r.speakers, 0, SPEAKERS_MAX),
      languageApplied: clamp(r.languageApplied, 0, METER_MAX),
      shown: r.shown === true,
      over: r.over === true,
      log: (Array.isArray(r.log) ? r.log : []).filter(function (l) {
        return l && typeof l.text === 'string';
      }).map(function (l) { return { at: String(l.at || ''), text: l.text }; }).slice(-LOG_CAP)
    };
  }

  // languageBonus is the patience the NPC gains at the start when this many
  // heroes speak their native language ("Language and Patience"); 0 when the
  // rule isn't in the data.
  function languageBonus(rules, speakers) {
    var n = Number(speakers) || 0;
    var list = rules.language || [];
    for (var i = 0; i < list.length; i++) {
      if (n >= Number(list[i].speakers)) return Number(list[i].patience) || 0;
    }
    return 0;
  }

  // startFromAttitude resets the meters to an attitude's starting values plus
  // the language bonus and clears the play state, keeping the NPC's
  // motivations, pitfalls, impression and who speaks their language.
  function startFromAttitude(rules, gm, slug, now) {
    var att = attitudeFor(rules, slug);
    if (!att) return gm;
    var next = normalizeGm(rules, gm);
    var bonus = languageBonus(rules, next.speakers);
    next.attitude = att.slug;
    next.interest = clamp(att.interest, 0, METER_MAX);
    next.patience = clamp(att.patience + bonus, 0, METER_MAX);
    // What the cap let through, so a later change of speakers takes back only that.
    next.languageApplied = next.patience - clamp(att.patience, 0, METER_MAX);
    next.over = false;
    next.used = [];
    pushLog(next, 'Starting attitude ' + att.name + ': interest ' + next.interest +
      ', patience ' + next.patience + (bonus ? ' (+' + bonus + ' for their language)' : '') + '.', now);
    return next;
  }

  // setSpeakers records how many heroes speak the NPC's language and moves
  // patience by the change in the start bonus, so it can be set after the
  // attitude without starting over. It takes back only the bonus the cap of 5
  // let through before, so the order of clicks doesn't change the result.
  function setSpeakers(rules, gm, speakers, now) {
    var next = normalizeGm(rules, gm);
    var n = clamp(speakers, 0, SPEAKERS_MAX);
    var base = next.patience - next.languageApplied;
    var after = clamp(base + languageBonus(rules, n), 0, METER_MAX);
    var delta = after - next.patience;
    next.speakers = n;
    next.languageApplied = after - base;
    if (delta) {
      next.patience = clamp(next.patience + delta, 0, METER_MAX);
      pushLog(next, 'Heroes who speak their language: ' + (n >= SPEAKERS_MAX ? 'three or more' : n ? 'one or two' : 'none') +
        '. Patience ' + (delta > 0 ? '+' : '') + delta + ' (now ' + next.patience + ').', now);
      return settle(next, now);
    }
    return next;
  }

  // endReason is the ending rule from "Interest", "Patience" and "Keep Going
  // or Stop": interest 5 or patience 0 is a final offer, interest 0 is no deal.
  function endReason(gm) {
    if (gm.interest <= 0) return 'Interest dropped to 0: no deal.';
    if (gm.interest >= METER_MAX) return 'Interest reached 5: final offer.';
    if (gm.patience <= 0) return 'Patience ran out: final offer.';
    return '';
  }

  // settle sets `over` from the meters and logs the reason when it newly ends.
  function settle(gm, now) {
    var reason = endReason(gm);
    if (reason && !gm.over) pushLog(gm, reason, now);
    gm.over = !!reason;
    return gm;
  }

  // setMeter is the GM's by-hand edit of one meter.
  function setMeter(rules, gm, which, value, now) {
    var next = normalizeGm(rules, gm);
    next[which] = clamp(value, 0, METER_MAX);
    pushLog(next, (which === 'interest' ? 'Interest' : 'Patience') + ' set to ' + next[which] + '.', now);
    return settle(next, now);
  }

  function tierKey(tier) { return tier === 1 ? 't1' : tier === 3 ? 't3' : 't2'; }

  // applyArgument applies one argument using the deltas in negotiation.json.
  // arg = { type: 'appeal'|'none'|'pitfall'|'lie', slug, tier: 1|2|3,
  //         natural?: the dice's own total, or true for "a natural 19 or 20",
  //         repeat?: true }.
  // `natural` and `repeat` matter only to an argument with no motivation.
  function applyArgument(rules, gm, arg, now) {
    var next = normalizeGm(rules, gm);
    if (next.over) return next;
    var a = rules.args;
    var d = { interest: 0, patience: 0 };
    var label;
    var name = motivationName(rules, arg.slug);
    var tier = clamp(arg.tier || 2, 1, 3);
    var tierText = tier === 1 ? ' (11 or less)' : tier === 3 ? ' (17 or more)' : ' (12 to 16)';
    if (arg.type === 'appeal' && next.used.indexOf(arg.slug) >= 0) {
      d = a['argument-motivation-reused'];
      label = 'Appealed to ' + name + ' again';
    } else if (arg.type === 'appeal') {
      d = a['argument-appeal-to-motivation'].tiers[tierKey(tier)];
      label = 'Appealed to ' + name + tierText;
    } else if (arg.type === 'pitfall') {
      d = a['argument-pitfall-used'];
      label = 'Touched a pitfall, ' + name;
    } else if (arg.type === 'lie') {
      d = a['argument-caught-in-lie'];
      label = 'Caught in a lie';
    } else {
      var none = a['argument-no-motivation'];
      // The same argument twice with no motivation is an automatic tier 1.
      if (arg.repeat === true && none.repeat_tier) {
        tier = clamp(none.repeat_tier, 1, 3);
        label = 'Same argument again, no motivation (automatic tier ' + tier + ')';
      } else {
        label = 'Argument with no motivation' + tierText;
      }
      d = none.tiers[tierKey(tier)];
      var nat = none.natural;
      var natHit = arg.natural === true || (nat && Array.isArray(nat.rolls) && nat.rolls.indexOf(Number(arg.natural)) >= 0);
      if (arg.repeat !== true && nat && natHit) {
        d = { interest: d.interest, patience: nat.patience };
        label += ', natural ' + (arg.natural === true ? nat.rolls.join(' or ') : Number(arg.natural));
      }
    }
    var di = Number(d.interest) || 0;
    var dp = Number(d.patience) || 0;
    next.interest = clamp(next.interest + di, 0, METER_MAX);
    next.patience = clamp(next.patience + dp, 0, METER_MAX);
    // "Each motivation can be successfully appealed to only once", and a
    // successful appeal is one with no pitfall and no lie, whatever the roll:
    // so any appeal uses the motivation up and makes it known. A pitfall is
    // learned by touching it.
    if (arg.type === 'appeal' && next.used.indexOf(arg.slug) < 0) {
      next.used = next.used.concat([arg.slug]);
      if (next.found.motivations.indexOf(arg.slug) < 0) next.found.motivations.push(arg.slug);
    }
    if (arg.type === 'pitfall' && next.found.pitfalls.indexOf(arg.slug) < 0) {
      next.found.pitfalls.push(arg.slug);
    }
    var parts = [];
    if (di) parts.push('interest ' + (di > 0 ? '+' : '') + di);
    if (dp) parts.push('patience ' + (dp > 0 ? '+' : '') + dp);
    pushLog(next, label + ': ' + (parts.length ? parts.join(', ') : 'no change') +
      ' (now ' + next.interest + '/' + next.patience + ').', now);
    return settle(next, now);
  }

  // derivePublic builds the half players may read. It names only found
  // motivations/pitfalls and shows the meters only when the GM has shown them.
  function derivePublic(rules, gm) {
    var g = normalizeGm(rules, gm);
    var names = function (slugs) {
      return slugs.map(function (s) { return motivationName(rules, s); }).filter(Boolean);
    };
    var pub = {
      shown: g.shown,
      motivationsFound: names(g.found.motivations),
      pitfallsFound: names(g.found.pitfalls)
    };
    if (g.shown) {
      pub.interest = g.interest;
      pub.patience = g.patience;
      pub.response = (rules.offers[g.interest] || {}).response || '';
    }
    return pub;
  }

  // startOver restarts the negotiation from the NPC's current attitude, keeping
  // who the NPC is (motivations, pitfalls, impression) but not what was learned.
  function startOver(rules, gm, now) {
    var g = normalizeGm(rules, gm);
    g.found = { motivations: [], pitfalls: [] };
    g.shown = false;
    g.log = [];
    return startFromAttitude(rules, g, g.attitude, now);
  }

  var Logic = {
    startOver: startOver,
    LOG_CAP: LOG_CAP, buildRules: buildRules, normalizeGm: normalizeGm, startFromAttitude: startFromAttitude,
    applyArgument: applyArgument, derivePublic: derivePublic, setMeter: setMeter, settle: settle,
    languageBonus: languageBonus, setSpeakers: setSpeakers, SPEAKERS_MAX: SPEAKERS_MAX,
    endReason: endReason, motivationName: motivationName, clamp: clamp, pushLog: pushLog
  };
  if (typeof window !== 'undefined') window.ChronicleDrawSteelNegotiation = Logic;
  if (typeof module !== 'undefined' && module.exports) module.exports = Logic;

  // ── UI ──────────────────────────────────────────────────────

  // A tint is mixed from its colour over the card, never a fixed pale one: the
  // words on it take the theme's text colour, which is white in dark mode. The
  // panel takes the page's own face and Chronicle's shape tokens, so it wears
  // whichever style kit the campaign picked.
  var STYLES = [
    '.dsn { font-family:inherit; font-size:14px; color:var(--color-text-primary,#111827); background:var(--color-card-bg,var(--bg-primary,#fff)); border:var(--shape-edge,1px) solid var(--color-border,#e5e7eb); border-radius:var(--shape-r-panel,12px); box-shadow:var(--elev-resting,0 1px 2px rgba(0,0,0,0.05)); padding:16px; margin:12px 0; }',
    '.dsn h3 { font-size:16px; font-weight:600; margin:0 0 12px; }',
    '.dsn-note { color:var(--color-text-secondary,#6b7280); font-size:13px; margin:0; }',
    '.dsn-row { display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px; margin-bottom:12px; }',
    '.dsn-field { display:flex; align-items:center; gap:6px; }',
    '.dsn label, .dsn-label { font-size:12px; font-weight:600; color:var(--color-text-secondary,#6b7280); }',
    '.dsn select, .dsn input[type=number] { font:inherit; padding:4px 8px; border:1px solid var(--color-border,#e5e7eb); border-radius:6px; background:var(--color-card-bg,var(--bg-primary,#fff)); color:inherit; }',
    '.dsn input[type=number] { width:64px; }',
    '.dsn button { font:inherit; cursor:pointer; }',
    '.dsn button:disabled, .dsn select:disabled, .dsn input:disabled { opacity:0.55; cursor:not-allowed; }',
    '.dsn button:focus-visible, .dsn select:focus-visible, .dsn input:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; }',
    '.dsn-meter { display:flex; align-items:center; gap:6px; }',
    '.dsn-pips { display:inline-flex; gap:4px; }',
    '.dsn-pip { width:18px; height:18px; padding:0; border-radius:50%; border:2px solid var(--color-border,#d1d5db); background:transparent; transition:background-color 0.15s; }',
    '.dsn-pip.on { background:var(--color-accent,#6366f1); border-color:var(--color-accent,#6366f1); }',
    '.dsn-pip.patience.on { background:var(--color-warning,#d97706); border-color:var(--color-warning,#d97706); }',
    'span.dsn-pip { display:inline-block; }',
    '.dsn-chips { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-bottom:12px; }',
    '.dsn-chip { display:inline-flex; align-items:center; border:1px solid var(--color-border,#d1d5db); border-radius:999px; overflow:hidden; font-size:13px; }',
    '.dsn-chip button { border:0; background:transparent; color:inherit; padding:3px 10px; }',
    '.dsn-chip button.x { padding:3px 8px 3px 2px; color:var(--color-text-secondary,#6b7280); }',
    '.dsn-chip.found { background:color-mix(in srgb, var(--color-accent,#6366f1) 16%, transparent); border-color:var(--color-accent,#6366f1); }',
    '.dsn-chip.pit.found { background:color-mix(in srgb, var(--color-danger,#dc2626) 16%, transparent); border-color:var(--color-danger,#dc2626); }',
    '.dsn-chip small { color:var(--color-text-secondary,#6b7280); margin-left:4px; }',
    '.dsn-offer { padding:8px 12px; border-radius:8px; background:var(--color-bg-secondary,#f9fafb); margin-bottom:12px; }',
    '.dsn-btn { border:1px solid var(--color-border,#d1d5db); background:var(--color-card-bg,var(--bg-primary,#fff)); color:inherit; border-radius:6px; padding:5px 12px; }',
    '.dsn-btn.primary { background:var(--color-accent,#6366f1); border-color:var(--color-accent,#6366f1); color:#fff; }',
    '.dsn-log { list-style:none; margin:0 0 12px; padding:0; font-size:13px; max-height:160px; overflow:auto; }',
    '.dsn-log li { padding:2px 0; border-top:1px solid var(--color-border,#f3f4f6); }',
    '.dsn-earlier { margin:-8px 0 12px; font-size:13px; }',
    '.dsn-earlier summary { list-style:none; display:inline; cursor:pointer; color:var(--color-accent,#6366f1); }',
    '.dsn-earlier summary::-webkit-details-marker { display:none; }',
    '.dsn-earlier summary:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; border-radius:2px; }',
    '.dsn-earlier .dsn-log { margin:6px 0 0; color:var(--color-text-secondary,#6b7280); }',
    '.dsn-over { margin:0; flex:1; min-width:0; line-height:1.45; }',
    '.dsn { container-type:inline-size; }',
    '.dsn-next { display:flex; align-items:baseline; gap:10px; margin:0 0 6px; min-width:0; }',
    '.dsn-next-k { font-size:11px; font-weight:600; letter-spacing:0.08em; text-transform:uppercase; color:var(--color-accent,#6366f1); flex:none; }',
    '.dsn-next-t { flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; line-height:1.45; }',
    '.dsn-next-t:hover, .dsn-next-t:focus { white-space:normal; outline:none; }',
    '.dsn-how { margin:0 0 12px; padding-bottom:10px; border-bottom:1px solid var(--color-border,#e5e7eb); font-size:13px; }',
    '.dsn-how summary { list-style:none; display:inline; cursor:pointer; color:var(--color-accent,#6366f1); }',
    '.dsn-how summary::-webkit-details-marker { display:none; }',
    '.dsn-how summary:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; border-radius:2px; }',
    '.dsn-how p { margin:6px 0 0; color:var(--color-text-secondary,#6b7280); line-height:1.5; }',
    '.dsn-end { display:flex; align-items:center; gap:12px; padding:10px 12px; margin:0 0 12px; border-radius:8px; border-left:3px solid; }',
    '.dsn-end.bad { background:color-mix(in srgb, var(--color-danger,#dc2626) 16%, transparent); border-color:var(--color-danger,#dc2626); }',
    '.dsn-end.good { background:color-mix(in srgb, var(--color-success,#059669) 16%, transparent); border-color:var(--color-success,#059669); }',
    '.dsn-end.mid { background:color-mix(in srgb, var(--color-warning,#d97706) 16%, transparent); border-color:var(--color-warning,#d97706); }',
    '.dsn-end .dsn-btn { flex:none; }',
    '.dsn-row, .dsn-sec, .dsn-q { position:relative; }',
    '.dsn-term { font:inherit; color:inherit; background:none; border:0; padding:0; cursor:help; text-decoration:underline dotted; text-decoration-color:var(--color-text-secondary,#9ca3af); text-underline-offset:3px; }',
    '.dsn-tip { display:none; position:absolute; z-index:20; left:0; top:100%; margin-top:4px; width:max-content; max-width:min(340px, 100%); padding:8px 10px; border-radius:8px; background:var(--color-text-primary,#111827); color:var(--color-card-bg,#fff); font-size:13px; font-weight:400; line-height:1.45; text-transform:none; letter-spacing:0; box-shadow:0 6px 20px rgba(0,0,0,0.25); white-space:normal; pointer-events:none; }',
    '.dsn-q .dsn-tip { top:auto; bottom:100%; margin:0 0 4px; }',
    '.dsn-term:hover + .dsn-tip, .dsn-term:focus-visible + .dsn-tip, .dsn-term.pinned + .dsn-tip { display:block; }',
    '.dsn-argue { display:flex; flex-wrap:wrap; align-items:flex-end; gap:10px 16px; padding-top:12px; margin-bottom:12px; border-top:1px solid var(--color-border,#e5e7eb); }',
    '.dsn-q { display:flex; flex-direction:column; gap:4px; }',
    '.dsn-checks { display:flex; flex-wrap:wrap; gap:6px 16px; flex-basis:100%; }',
    '.dsn-live { flex-basis:100%; }',
    '.dsn-live:empty { display:none; }',
    '.dsn-preview { margin:0; padding:8px 12px; border-radius:8px; background:var(--color-bg-secondary,#f9fafb); line-height:1.5; }',
    '.dsn-preview ul { margin:4px 0 0; padding:0; list-style:none; }',
    '.dsn-preview li span { color:var(--color-text-secondary,#6b7280); }',
    '@container (max-width: 420px) {',
    '  .dsn { padding:12px; }',
    '  .dsn-row { flex-direction:column; align-items:stretch; gap:10px; }',
    '  .dsn-field { flex-direction:column; align-items:flex-start; gap:4px; }',
    '  .dsn-field select, .dsn-q select, .dsn-q { width:100%; }',
    '  .dsn-field:has(input[type=checkbox]) { flex-direction:row; align-items:center; }',
    '  .dsn-argue { flex-direction:column; align-items:stretch; }',
    '  .dsn-argue .dsn-btn.primary { width:100%; }',
    '  .dsn-end { flex-direction:column; align-items:flex-start; }',
    '  .dsn-row .dsn-btn { width:100%; }',
    '}',
    '.dsn-status { font-size:12px; color:var(--color-text-secondary,#6b7280); min-height:16px; }',
    '.dsn-head { display:flex; flex-wrap:wrap; align-items:center; gap:6px 16px; width:100%; border:0; background:transparent; color:inherit; padding:0; text-align:left; }',
    '.dsn-head h3 { margin:0; }',
    '.dsn-sum { display:inline-flex; flex-wrap:wrap; align-items:center; gap:4px 12px; font-size:13px; color:var(--color-text-secondary,#6b7280); }',
    '.dsn-sum .dsn-pip { width:10px; height:10px; border-width:1.5px; }',
    '.dsn-chev { margin-left:auto; color:var(--color-text-secondary,#6b7280); transition:transform 0.22s ease; }',
    '.dsn.open .dsn-chev { transform:rotate(180deg); }',
    '.dsn-body { display:grid; grid-template-rows:0fr; transition:grid-template-rows 0.22s ease; }',
    '.dsn.open .dsn-body { grid-template-rows:1fr; }',
    '.dsn-body > div { overflow:hidden; min-height:0; }',
    '.dsn-inner { padding-top:12px; }',
    '.dsn-talks { padding:12px 16px; }',
    '@media (prefers-reduced-motion: reduce) { .dsn-pip, .dsn-chev, .dsn-body { transition:none; } }'
  ].join('\n');

  function esc(s) { return Chronicle.escapeHtml(s); }
  function escA(s) { return (Chronicle.escapeAttr || Chronicle.escapeHtml)(s); }

  function pipsHtml(count, cls, which, editable, disabled) {
    var out = '<span class="dsn-pips" role="group" aria-label="' + escA(which) + ' ' + count + ' of ' + METER_MAX + '">';
    for (var i = 1; i <= METER_MAX; i++) {
      var on = i <= count ? ' on' : '';
      if (editable) {
        out += '<button type="button" class="dsn-pip ' + cls + on + '" data-act="pip" data-meter="' + cls +
          '" data-n="' + i + '" data-k="pip-' + cls + '-' + i + '" aria-pressed="' + (i <= count) +
          '" aria-label="Set ' + escA(which) + ' to ' + i + '"' + (disabled ? ' disabled' : '') + '></button>';
      } else {
        out += '<span class="dsn-pip ' + cls + on + '" aria-hidden="true"></span>';
      }
    }
    return out + '</span>';
  }

  function chipHtml(rules, slug, kind, gm, disabled) {
    var found = gm.found[kind].indexOf(slug) >= 0;
    var nm = motivationName(rules, slug);
    return '<span class="dsn-chip ' + (kind === 'pitfalls' ? 'pit' : 'mot') + (found ? ' found' : '') + '">' +
      '<button type="button" data-act="found" data-kind="' + kind + '" data-slug="' + escA(slug) +
      '" data-k="found-' + kind + '-' + escA(slug) + '" aria-pressed="' + found + '"' + (disabled ? ' disabled' : '') + '>' +
      esc(nm) + (found ? '' : '<small>not found</small>') + '</button>' +
      '<button type="button" class="x" data-act="remove" data-kind="' + kind + '" data-slug="' + escA(slug) +
      '" aria-label="Remove ' + escA(nm) + '"' + (disabled ? ' disabled' : '') + '>&times;</button></span>';
  }

  function pickerHtml(rules, gm, kind, disabled) {
    var opts = '<option value="">Add ' + (kind === 'motivations' ? 'motivation' : 'pitfall') + '…</option>';
    rules.motivations.forEach(function (m) {
      if (gm.motivations.indexOf(m.slug) >= 0 || gm.pitfalls.indexOf(m.slug) >= 0) return;
      opts += '<option value="' + escA(m.slug) + '">' + esc(m.name) + '</option>';
    });
    return '<select data-act="add" data-kind="' + kind + '" data-k="add-' + kind + '" aria-label="Add ' +
      (kind === 'motivations' ? 'a motivation' : 'a pitfall') + '"' + (disabled ? ' disabled' : '') + '>' + opts + '</select>';
  }

  function chipListHtml(rules, gm, kind, disabled) {
    var out = '<div class="dsn-chips" data-list="' + kind + '">';
    gm[kind].forEach(function (s) { out += chipHtml(rules, s, kind, gm, disabled); });
    if (!gm[kind].length) out += '<span class="dsn-note">None yet.</span>';
    return out + pickerHtml(rules, gm, kind, disabled) + '</div>';
  }

  // talksHere is true when this Chronicle runs talks in this campaign: its
  // layout then carries the listener that puts one on screen.
  function talksHere() {
    return typeof document !== 'undefined' && !!document.querySelector &&
      !!document.querySelector('[data-widget="npc-talk"]') && typeof Chronicle.mountWidget === 'function';
  }

  function playerHtml(pub, talks) {
    var chips = function (list, cls) {
      return list.map(function (n) { return '<span class="dsn-chip ' + cls + ' found"><button type="button" disabled>' + esc(n) + '</button></span>'; }).join('');
    };
    var out = '<div class="dsn" role="region" aria-label="Negotiation"><h3>Negotiation</h3>';
    if (pub.shown) {
      out += '<div class="dsn-row"><span class="dsn-meter"><span class="dsn-label">Interest</span>' +
        pipsHtml(pub.interest, 'interest', 'Interest', false) + '</span>' +
        '<span class="dsn-meter"><span class="dsn-label">Patience</span>' +
        pipsHtml(pub.patience, 'patience', 'Patience', false) + '</span></div>';
      if (pub.response) out += '<div class="dsn-offer">If they answered now: <strong>' + esc(pub.response) + '</strong></div>';
    } else if (!talks) {
      out += '<p class="dsn-note">The GM hasn\'t shown the meters yet.</p>';
    }
    if (pub.motivationsFound.length) out += '<div class="dsn-label">Motivations found</div><div class="dsn-chips">' + chips(pub.motivationsFound, 'mot') + '</div>';
    if (pub.pitfallsFound.length) out += '<div class="dsn-label">Pitfalls found</div><div class="dsn-chips">' + chips(pub.pitfallsFound, 'pit') + '</div>';
    return out + '</div>';
  }

  // sanitizePublic reads the server's public half defensively; only names the
  // GM widget wrote are displayed, as escaped text.
  function sanitizePublic(p) {
    p = (p && typeof p === 'object') ? p : {};
    var names = function (l) {
      return (Array.isArray(l) ? l : []).filter(function (x) { return typeof x === 'string' && x; });
    };
    return {
      shown: p.shown === true,
      interest: clamp(p.interest, 0, METER_MAX),
      patience: clamp(p.patience, 0, METER_MAX),
      response: typeof p.response === 'string' ? p.response : '',
      motivationsFound: names(p.motivationsFound),
      pitfallsFound: names(p.pitfallsFound)
    };
  }

  function argSelectHtml(rules, gm, sel, disabled) {
    var o = '<option value=""' + (sel ? '' : ' selected') + '>Pick one…</option>';
    var opt = function (v, t) {
      o += '<option value="' + escA(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(t) + '</option>';
    };
    gm.motivations.forEach(function (s) {
      if (gm.used.indexOf(s) < 0) opt('appeal:' + s, 'Appeals to ' + motivationName(rules, s));
    });
    gm.motivations.forEach(function (s) {
      if (gm.used.indexOf(s) >= 0) opt('appeal:' + s, 'Appeals to ' + motivationName(rules, s) + ' (already used)');
    });
    opt('none', 'No motivation');
    gm.pitfalls.forEach(function (s) { opt('pitfall:' + s, 'Touches ' + motivationName(rules, s)); });
    opt('lie', 'Caught in a lie');
    return '<select id="dsn-arg" data-act="argsel" data-k="argsel" aria-label="Argument"' + (disabled ? ' disabled' : '') + '>' + o + '</select>';
  }

  function parseSel(sel) {
    var i = sel.indexOf(':');
    if (i < 0) return { type: sel, slug: '' };
    return { type: sel.slice(0, i), slug: sel.slice(i + 1) };
  }

  function needsTier(gm, a) {
    if (!a.type) return false;
    if (a.type === 'pitfall' || a.type === 'lie') return false;
    if (a.type === 'appeal' && gm.used.indexOf(a.slug) >= 0) return false;
    return true;
  }

  var TIERS = [[1, '11 or less'], [2, '12 to 16'], [3, '17 or more']];

  // termHtml is a rule's name with its hint: hover or focus shows it, a tap
  // or click pins it open, Escape closes it. Without rule text it is a plain
  // name, so a missing entry never shows an empty hint. The hint is hidden
  // from the accessible name of the field it sits in the label of, and read
  // as the term's description instead.
  function termHtml(label, key, text, ui) {
    if (!text) return esc(label);
    var open = ui.tip === key;
    return '<button type="button" class="dsn-term' + (open ? ' pinned' : '') + '" data-act="term" data-term="' + escA(key) +
      '" data-k="term-' + escA(key) + '" aria-expanded="' + open + '" aria-describedby="dsn-tip-' + escA(key) + '">' + esc(label) +
      '</button><span class="dsn-tip" aria-hidden="true" id="dsn-tip-' + escA(key) + '">' + esc(text) + '</span>';
  }

  // argHelpKey names the rule that decides what the picked argument does.
  function argHelpKey(gm, a) {
    if (a.type === 'appeal') return gm.used.indexOf(a.slug) >= 0 ? 'argument-motivation-reused' : 'argument-appeal-to-motivation';
    if (a.type === 'pitfall') return 'argument-pitfall-used';
    if (a.type === 'lie') return 'argument-caught-in-lie';
    if (a.type === 'none') return 'argument-no-motivation';
    return '';
  }

  // endInfo says how a finished negotiation ended and in what tone: no deal
  // is a failure, interest 5 the best offer, and running out of patience is the
  // offer that interest earned, so it is neither.
  function endInfo(rules, gm) {
    var offer = (rules.offers[gm.interest] || {}).response || '';
    if (gm.interest <= 0) {
      return { tone: 'bad', title: 'No deal.', text: 'Interest hit 0, so they end the negotiation without offering the heroes any deal.' };
    }
    if (gm.interest >= METER_MAX) {
      return { tone: 'good', title: 'Final offer.', text: 'Interest reached 5, so they make their best offer: ' + offer };
    }
    return { tone: 'mid', title: 'Out of patience.', text: 'Patience hit 0, so they make their final offer now: ' + offer };
  }

  // nextText is the one line that says what to do now.
  function nextText(gm) {
    if (!gm.motivations.length && !gm.pitfalls.length) {
      return 'Set up first: pick their attitude, then add their motivations (at least two) and pitfalls (at least one). Players see only the ones they find.';
    }
    return 'Record each argument below. Patience is ' + gm.patience + ': most arguments use 1, and at 0 they make their final offer.';
  }

  function coachHtml(rules, gm, ui, busy) {
    if (gm.over) {
      var end = endInfo(rules, gm);
      return '<div class="dsn-end ' + end.tone + '" role="status"><p class="dsn-over"><strong>' + esc(end.title) + '</strong> ' +
        esc(end.text) + '</p><button type="button" class="dsn-btn" data-act="reset" data-k="reset-end"' + (busy ? ' disabled' : '') +
        '>Start over</button></div>';
    }
    var how = rules.overview ? '<details class="dsn-how"' + (ui.how ? ' open' : '') + '><summary data-act="how" data-k="how">How this works</summary><p>' +
      esc(rules.overview) + '</p></details>' : '';
    return '<div class="dsn-next"><span class="dsn-next-k">Next</span><span class="dsn-next-t" tabindex="0">' + esc(nextText(gm)) +
      '</span></div>' + how;
  }

  function deltaWords(before, after) {
    return 'Interest ' + before.interest + ' → ' + after.interest + ', Patience ' + before.patience + ' → ' + after.patience;
  }

  // previewHtml works out what the picked argument would do with the same
  // rules code that records it. Until the roll is known it shows each roll's
  // result rather than guessing one.
  function previewHtml(rules, gm, a, ui) {
    if (!a.type || gm.over) return '';
    var arg = function (tier) {
      var x = { type: a.type, slug: a.slug, tier: tier };
      if (a.type === 'none') { x.repeat = ui.repeat === true; x.natural = ui.natural === true; }
      return x;
    };
    var none = rules.args['argument-no-motivation'];
    var fixed = !needsTier(gm, a) || (a.type === 'none' && ui.repeat && none.repeat_tier);
    var one = function (tier) {
      var next = applyArgument(rules, gm, arg(tier), 'preview');
      var tail = next.over ? ' That ends it: ' + endInfo(rules, next).title.replace(/\.$/, '') + '.' :
        ' They would answer: ' + ((rules.offers[next.interest] || {}).response || '');
      return deltaWords(gm, next) + '.' + tail;
    };
    if (fixed || ui.tier) {
      return '<p class="dsn-preview"><strong>This will:</strong> ' + esc(one(ui.tier || 2)) + '</p>';
    }
    return '<div class="dsn-preview"><strong>If they roll</strong><ul>' + TIERS.map(function (t) {
      return '<li><span>' + esc(t[1]) + ':</span> ' + esc(one(t[0])) + '</li>';
    }).join('') + '</ul></div>';
  }

  function gmHtml(rules, gm, ui, busy) {
    var d = busy ? ' disabled' : '';
    var attOpts = rules.attitudes.map(function (a) {
      return '<option value="' + escA(a.slug) + '"' + (a.slug === gm.attitude ? ' selected' : '') + '>' + esc(a.name) + '</option>';
    }).join('');
    var att = attitudeFor(rules, gm.attitude) || {};
    var help = rules.help || {};
    var offer = rules.offers[gm.interest] || {};
    var sel = ui.sel;
    var parsed = parseSel(sel);
    var valid = sel === '' || sel === 'none' || sel === 'lie' || (parsed.slug && (gm.motivations.indexOf(parsed.slug) >= 0 || gm.pitfalls.indexOf(parsed.slug) >= 0));
    if (!valid) { sel = ''; parsed = { type: '', slug: '' }; }
    var out = '<div class="dsn' + (ui.open ? ' open' : '') + '" role="region" aria-label="Negotiation">' +
      headHtml(gm, ui.open) + '<div class="dsn-body" id="dsn-body"><div' + (ui.open ? '' : ' inert') + '><div class="dsn-inner">';
    out += coachHtml(rules, gm, ui, busy);
    out += '<div class="dsn-row"><span class="dsn-field"><label for="dsn-att">' +
      termHtml('Starting attitude', 'attitude', att.help ? att.name + ': ' + att.help + ' They start at Interest ' + att.interest + ', Patience ' + att.patience + '.' : '', ui) +
      '</label><select id="dsn-att" data-act="attitude" data-k="attitude"' + d + '>' + attOpts + '</select></span>' +
      (rules.language && rules.language.length ? '<span class="dsn-field"><label for="dsn-lang">' +
        termHtml('Heroes who speak their language', 'language-and-patience', help['language-and-patience'], ui) + '</label>' +
        '<select id="dsn-lang" data-act="speakers" data-k="speakers"' + d + '>' +
        [[0, 'None'], [1, 'One or two'], [SPEAKERS_MAX, 'Three or more']].map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === gm.speakers || (o[0] === 1 && gm.speakers === 2) ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></span>' : '') +
      '<span class="dsn-field"><label for="dsn-imp">Impression</label>' +
      '<input id="dsn-imp" type="number" min="1" max="12" step="1" data-act="impression" data-k="impression" value="' +
      (gm.impression === null ? '' : gm.impression) + '"' + d + '></span></div>';
    out += '<div class="dsn-row"><span class="dsn-meter"><span class="dsn-label">' + termHtml('Interest', 'interest', help.interest, ui) + '</span>' +
      pipsHtml(gm.interest, 'interest', 'Interest', true, busy) + '<span>' + gm.interest + '</span></span>' +
      '<span class="dsn-meter"><span class="dsn-label">' + termHtml('Patience', 'patience', help.patience, ui) + '</span>' +
      pipsHtml(gm.patience, 'patience', 'Patience', true, busy) + '<span>' + gm.patience + '</span></span></div>';
    out += '<div class="dsn-sec"><div class="dsn-label">' + termHtml('Motivations', 'motivations', help.motivations, ui) + '</div>' + chipListHtml(rules, gm, 'motivations', busy) + '</div>';
    out += '<div class="dsn-sec"><div class="dsn-label">' + termHtml('Pitfalls', 'pitfalls', help.pitfalls, ui) + '</div>' + chipListHtml(rules, gm, 'pitfalls', busy) + '</div>';
    out += '<div class="dsn-offer">If they answered now: <strong>' + esc(offer.response || '') + '</strong>' +
      (offer.description ? ' <span class="dsn-note">' + esc(offer.description) + '</span>' : '') + '</div>';
    if (!gm.over) {
      var none = rules.args['argument-no-motivation'];
      var canRepeat = parsed.type === 'none' && !!none.repeat_tier;
      var repeat = canRepeat && ui.repeat;
      var tierNeeded = needsTier(gm, parsed) && !repeat;
      var ready = !!parsed.type && (!tierNeeded || !!ui.tier);
      out += '<div class="dsn-argue"><div class="dsn-q"><label for="dsn-arg">' +
        termHtml('1. What did the argument lean on?', 'arg', help[argHelpKey(gm, parsed)], ui) + '</label>' +
        argSelectHtml(rules, gm, sel, busy) + '</div>';
      if (tierNeeded) {
        out += '<div class="dsn-q"><label for="dsn-tier">2. What did they roll?</label>' +
          '<select id="dsn-tier" data-act="tier" data-k="tier" aria-label="Test result"' + d + '>' +
          '<option value=""' + (ui.tier ? '' : ' selected') + '>Pick the roll…</option>' +
          TIERS.map(function (t) {
            return '<option value="' + t[0] + '"' + (t[0] === ui.tier ? ' selected' : '') + '>' + t[1] + '</option>';
          }).join('') + '</select></div>';
      }
      if (canRepeat || (parsed.type === 'none' && none.natural && !repeat)) {
        out += '<div class="dsn-checks">';
        if (canRepeat) {
          out += '<label class="dsn-field"><input type="checkbox" data-act="repeat" data-k="repeat"' + (repeat ? ' checked' : '') + d +
            '> Same argument again (automatic tier ' + esc(String(none.repeat_tier)) + ')</label>';
        }
        if (parsed.type === 'none' && none.natural && !repeat) {
          out += '<label class="dsn-field"><input type="checkbox" data-act="natural" data-k="natural"' + (ui.natural ? ' checked' : '') + d +
            '> Natural ' + esc(none.natural.rolls.join(' or ')) + ' (patience stays)</label>';
        }
        out += '</div>';
      }
      out += '<div class="dsn-live" aria-live="polite">' + previewHtml(rules, gm, parsed, ui) + '</div>' +
        '<button type="button" class="dsn-btn primary" data-act="argue" data-k="argue"' + ((busy || !ready) ? ' disabled' : '') +
        '>Make the argument</button></div>';
    }
    if (gm.log.length) {
      var lines = gm.log.slice().reverse().map(function (l) { return '<li>' + esc(l.text) + '</li>'; });
      out += '<ul class="dsn-log" aria-label="Negotiation log">' + lines.slice(0, LOG_SHOWN).join('') + '</ul>';
      if (lines.length > LOG_SHOWN) {
        out += '<details class="dsn-earlier"' + (ui.earlier ? ' open' : '') + '><summary data-act="earlier" data-k="earlier">Earlier (' +
          (lines.length - LOG_SHOWN) + ')</summary><ul class="dsn-log" aria-label="Earlier in the negotiation">' +
          lines.slice(LOG_SHOWN).join('') + '</ul></details>';
      }
    }
    out += '<div class="dsn-row"><button type="button" class="dsn-btn" data-act="show" data-k="show"' + d + '>' +
      (gm.shown ? 'Hide from players' : 'Show players the meters') + '</button>' +
      '<button type="button" class="dsn-btn" data-act="reset" data-k="reset"' + d + '>Start over</button>' +
      '<span class="dsn-status" role="status" aria-live="polite">' + esc(ui.status) + '</span></div></div></div></div></div>';
    return out;
  }

  // headHtml is the one-line bar the GM sees by default: the meters at a
  // glance, so the page isn't led by a full tracker on every visit.
  function headHtml(gm, open, state) {
    state = state || (gm.over ? 'Over' : (gm.shown ? 'Shown to players' : 'Hidden from players'));
    return '<button type="button" class="dsn-head" data-act="toggle" data-k="toggle" aria-expanded="' + !!open +
      '" aria-controls="dsn-body"><h3>Negotiation</h3><span class="dsn-sum">' +
      '<span class="dsn-meter"><span>Interest</span>' + pipsHtml(gm.interest, 'interest', 'Interest', false) + '<span>' + gm.interest + '</span></span>' +
      '<span class="dsn-meter"><span>Patience</span>' + pipsHtml(gm.patience, 'patience', 'Patience', false) + '<span>' + gm.patience + '</span></span>' +
      '<span>' + esc(state) + '</span></span><span class="dsn-chev" aria-hidden="true">&#9662;</span></button>';
  }

  // The open/closed choice is per page and per browser; storage can be
  // missing or blocked, so every access is guarded and closed is the default.
  function openKey(entityId) { return 'dsn-open:' + entityId; }
  function readOpen(entityId) {
    try { return window.localStorage.getItem(openKey(entityId)) === '1'; } catch (e) { return false; }
  }
  function writeOpen(entityId, open) {
    try { window.localStorage.setItem(openKey(entityId), open ? '1' : '0'); } catch (e) { /* best effort */ }
  }

  // One Tracker per mounted element: boot.js calls init/destroy on the shared
  // registration object, so per-panel state must not live on it.
  var Tracker = {
    init: function (el, config) {
      var self = this;
      var ds = el.dataset || {};
      config = config || {};
      this.el = el;
      this.campaignId = config.campaign_id || config.campaignId || ds.campaignId || '';
      this.entityId = config.entity_id || config.entityId || ds.entityId || '';
      this.rules = null;
      this.gm = null;
      this.ui = { sel: '', tier: 0, repeat: false, natural: false, status: '', open: false, tip: '', how: false, earlier: false };
      this.box = null;
      this.busy = false;
      this.dirty = false;
      this.timer = null;
      this.isGm = false;
      this.dead = false;
      this._onClick = function (e) { self._handle(e, 'click'); };
      this._onChange = function (e) { self._handle(e, 'change'); };
      this._onKey = function (e) { self._key(e); };
      el.addEventListener('click', this._onClick);
      el.addEventListener('change', this._onChange);
      el.addEventListener('keydown', this._onKey);
      // The box says what it shows, so the closed line above it stays true;
      // while it is closed, or for a player, the page is read again.
      this._onView = function (e) { self._seen(e.detail || {}); };
      this._onTalk = function () { if (!self.box) self._load(); };
      el.addEventListener('npc-talk-view', this._onView);
      if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('chronicle:talk-changed', this._onTalk);

      if (!this.campaignId || !this.entityId) {
        // Without ids there is nothing to load; only the GM gets a hint.
        if (ds.isGm === 'true') this._note('The negotiation tracker needs a campaign and an NPC page.');
        return;
      }
      this.ui.open = readOpen(this.entityId);
      this._load();
    },

    destroy: function (el) {
      this.dead = true;
      if (this.timer) clearTimeout(this.timer);
      if (this._onClick) el.removeEventListener('click', this._onClick);
      if (this._onChange) el.removeEventListener('change', this._onChange);
      if (this._onKey) el.removeEventListener('keydown', this._onKey);
      if (this._onView) el.removeEventListener('npc-talk-view', this._onView);
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('chronicle:talk-changed', this._onTalk);
      this._shutBox();
      el.innerHTML = '';
    },

    _stateUrl: function () {
      return '/campaigns/' + encodeURIComponent(this.campaignId) + '/entities/' +
        encodeURIComponent(this.entityId) + '/system-state/drawsteel/' + STATE_KEY;
    },

    _dataUrl: function () {
      return '/campaigns/' + encodeURIComponent(this.campaignId) + '/systems/drawsteel/data/negotiation.json';
    },

    // _note shows one quiet line (GM only, callers decide).
    _note: function (text) {
      this._styles();
      this.el.innerHTML = '<div class="dsn"><p class="dsn-note">' + esc(text) + '</p></div>';
    },

    _styles: function () {
      if (this.el.querySelector && this.el.querySelector('style.dsn-styles')) return;
      var style = document.createElement('style');
      style.className = 'dsn-styles';
      style.textContent = STYLES;
      this.el.appendChild(style);
    },

    _load: function () {
      var self = this;
      var wantGm = (this.el.dataset || {}).isGm === 'true';
      Chronicle.apiFetch(this._stateUrl()).then(function (r) {
        if (!r.ok) { var err = new Error('state ' + r.status); err.status = r.status; throw err; }
        return r.json();
      }).then(function (state) {
        if (self.dead) return;
        state = state || {};
        if (state.isGm === true && state.gm && typeof state.gm === 'object') {
          self.isGm = true;
          return Chronicle.apiFetch(self._dataUrl()).then(function (r) {
            if (!r.ok) throw new Error('rules ' + r.status);
            return r.json();
          }).then(function (entries) {
            if (self.dead) return;
            self.rules = buildRules(entries);
            if (!self.rules) { self._note('The negotiation rules could not be read.'); return; }
            self.gm = normalizeGm(self.rules, state.gm);
            self._render();
          });
        }
        // Players read only the public half.
        self.pub = sanitizePublic(state.public);
        self._render();
      }).catch(function (err) {
        if (self.dead) return;
        self.el.innerHTML = '';
        if (!wantGm) return;
        self._note(err && err.status === 404 ? 'This needs a newer Chronicle.' :
          'The negotiation tracker could not load. Reload the page to try again.');
      });
    },

    // _renderTalk draws the card round Chronicle's box. The box is only there
    // while the card is open, so a page nobody negotiates on asks for nothing.
    _renderTalk: function () {
      var open = this.ui.open, head = headHtml(this.gm, open, this.ui.live ? 'On the players\' screens' : this.gm.over ? 'Over' : 'Talk to them');
      var card = this.el.querySelector('.dsn-talks');
      if (!card) {
        this.el.innerHTML = '<style class="dsn-styles">' + STYLES + '</style><div class="dsn dsn-talks' + (open ? ' open' : '') +
          '" role="region" aria-label="Negotiation"><div class="dsn-top"></div><div class="dsn-body" id="dsn-body"><div' + (open ? '' : ' inert') + '><div class="dsn-inner"></div></div></div></div>';
        card = this.el.querySelector('.dsn-talks');
      }
      var top = card.querySelector('.dsn-top');
      if (this.headShown !== head || !top.firstChild) {
        this.headShown = head;
        var had = top.contains(document.activeElement);
        top.innerHTML = head;
        if (had) top.querySelector('.dsn-head').focus();
      }
      if (open && !this.box) {
        this.box = document.createElement('div');
        this.box.setAttribute('data-widget', 'npc-talk-box');
        this.box.setAttribute('data-campaign-id', this.campaignId);
        this.box.setAttribute('data-entity-id', this.entityId);
        card.querySelector('.dsn-inner').appendChild(this.box);
        Chronicle.mountWidget(this.box);
      }
    },

    _shutBox: function () {
      if (!this.box) return;
      if (Chronicle.destroyWidget) Chronicle.destroyWidget(this.box);
      if (this.box.remove) this.box.remove();
      this.box = null;
    },

    // _seen takes the numbers the box is showing into the line above it.
    _seen: function (v) {
      if (this.dead || !this.gm) return;
      this.gm.interest = clamp(v.interest, 0, METER_MAX);
      this.gm.patience = clamp(v.patience, 0, METER_MAX);
      this.gm.over = v.over === true;
      this.ui.live = v.live === true;
      this._renderTalk();
    },

    _render: function () {
      if (this.isGm && talksHere()) { this._renderTalk(); return; }
      var active = (typeof document !== 'undefined' && document.activeElement) || null;
      var key = active && active.getAttribute ? active.getAttribute('data-k') : null;
      var html;
      if (this.isGm) {
        html = gmHtml(this.rules, this.gm, this.ui, this.busy);
      } else {
        var p = this.pub;
        if (!p || (!p.shown && !p.motivationsFound.length && !p.pitfallsFound.length)) {
          this.el.innerHTML = '';
          return;
        }
        html = playerHtml(p, talksHere());
      }
      this.el.innerHTML = '<style class="dsn-styles">' + STYLES + '</style>' + html;
      if (key && this.el.querySelector) {
        var again = this.el.querySelector('[data-k="' + key.replace(/"/g, '') + '"]');
        if (again && again.focus && !again.disabled) again.focus();
      }
    },

    // _toggle flips the class on the live card instead of re-rendering, so
    // the body animates open and closed.
    _toggle: function () {
      var open = !this.ui.open;
      this.ui.open = open;
      writeOpen(this.entityId, open);
      var card = this.el.querySelector ? this.el.querySelector('.dsn') : null;
      if (!card || !card.classList) { this._render(); return; }
      card.classList.toggle('open', open);
      var head = card.querySelector('.dsn-head');
      if (head) head.setAttribute('aria-expanded', String(open));
      var inner = card.querySelector('.dsn-body > div');
      if (inner) { if (open) inner.removeAttribute('inert'); else inner.setAttribute('inert', ''); }
      if (this.isGm && talksHere()) {
        this._renderTalk();
        // Gone once the card has folded, not while it folds.
        var self = this;
        if (!open) setTimeout(function () { if (!self.ui.open) self._shutBox(); }, 240);
      }
    },

    // _key closes a pinned rule hint on Escape; nothing else listens for keys.
    _key: function (e) {
      if (e.key !== 'Escape' || !this.ui.tip) return;
      this.ui.tip = '';
      this._render();
    },

    // _handle routes delegated clicks and changes by data-act.
    _handle: function (e, type) {
      if (!this.isGm || !this.gm) return;
      var t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      var act = t ? t.getAttribute('data-act') : '';
      // A pinned hint closes on any other click, so only one is ever open.
      if (type === 'click' && act !== 'term' && this.ui.tip) {
        this.ui.tip = '';
        if (!t) { this._render(); return; }
        // Opening the panel or the rules drawer doesn't redraw, so unpin here.
        var pinned = this.el.querySelector ? this.el.querySelector('.dsn-term.pinned') : null;
        if (pinned && pinned.classList) {
          pinned.classList.remove('pinned');
          pinned.setAttribute('aria-expanded', 'false');
        }
      }
      if (!t) return;
      // Opening and closing, hints and the rules drawer work mid-save; they
      // change nothing on the server.
      if (act === 'toggle' && type === 'click') { this._toggle(); return; }
      if (act === 'term' && type === 'click') {
        var key = t.getAttribute('data-term');
        this.ui.tip = this.ui.tip === key ? '' : key;
        this._render();
        return;
      }
      if ((act === 'how' || act === 'earlier') && type === 'click') {
        var det = t.parentNode;
        this.ui[act] = !(det && det.open);
        return;
      }
      if (this.busy) return;
      var rules = this.rules;
      var self = this;
      var value = t.value;
      if (type === 'click') {
        if (act === 'pip') {
          var n = Number(t.getAttribute('data-n'));
          var meter = t.getAttribute('data-meter');
          var cur = this.gm[meter];
          // Clicking the lit last pip turns it off, so 0 is reachable by hand.
          this._apply(function (gm) { return Logic.setMeter(rules, gm, meter, n === cur ? n - 1 : n); });
        } else if (act === 'found') {
          var kind = t.getAttribute('data-kind');
          var slug = t.getAttribute('data-slug');
          this._apply(function (gm) {
            var g = Logic.normalizeGm(rules, gm);
            var on = g.found[kind].indexOf(slug) >= 0;
            g.found[kind] = on ? without(g.found[kind], slug) : g.found[kind].concat([slug]);
            return g;
          });
        } else if (act === 'remove') {
          var k2 = t.getAttribute('data-kind');
          var s2 = t.getAttribute('data-slug');
          this._apply(function (gm) {
            var g = Logic.normalizeGm(rules, gm);
            g[k2] = without(g[k2], s2);
            g.found[k2] = without(g.found[k2], s2);
            if (k2 === 'motivations') g.used = without(g.used, s2);
            return g;
          });
        } else if (act === 'argue') {
          var a = parseSel(this.ui.sel);
          if (!a.type) return;
          a.tier = this.ui.tier;
          if (a.type === 'none') {
            a.repeat = this.ui.repeat === true;
            a.natural = this.ui.natural === true;
          }
          if (needsTier(this.gm, a) && !a.repeat && !this.ui.tier) return;
          // Each argument starts from blank questions, so the last answers
          // are never recorded twice by accident.
          this.ui.sel = '';
          this.ui.tier = 0;
          this.ui.repeat = false;
          this.ui.natural = false;
          this._apply(function (gm) { return applyArgument(rules, gm, a); });
        } else if (act === 'show') {
          this._apply(function (gm) {
            var g = Logic.normalizeGm(rules, gm);
            g.shown = !g.shown;
            return g;
          });
        } else if (act === 'reset') {
          if (typeof window !== 'undefined' && window.confirm &&
              !window.confirm('Start this negotiation over? The meters, found items and log are cleared.')) return;
          this._apply(function (gm) { return Logic.startOver(rules, gm); });
        }
        return;
      }
      if (act === 'attitude') {
        this._apply(function (gm) { return startFromAttitude(rules, gm, value); });
      } else if (act === 'impression') {
        this._apply(function (gm) {
          var g = Logic.normalizeGm(rules, gm);
          g.impression = value === '' ? null : clamp(value, 1, 12);
          return g;
        });
      } else if (act === 'add') {
        var k3 = t.getAttribute('data-kind');
        if (!value) return;
        this._apply(function (gm) {
          var g = Logic.normalizeGm(rules, gm);
          if (g.motivations.indexOf(value) < 0 && g.pitfalls.indexOf(value) < 0) g[k3] = g[k3].concat([value]);
          return g;
        });
      } else if (act === 'argsel') {
        this.ui.sel = value;
        this.ui.repeat = false;
        this.ui.natural = false;
        this._render();
      } else if (act === 'tier') {
        this.ui.tier = value === '' ? 0 : clamp(value, 1, 3);
        this._render();
      } else if (act === 'speakers') {
        this._apply(function (gm) { return Logic.setSpeakers(rules, gm, value); });
      } else if (act === 'repeat') {
        this.ui.repeat = !!t.checked;
        this._render();
      } else if (act === 'natural') {
        this.ui.natural = !!t.checked;
        this._render();
      }
    },

    // _apply runs one edit, redraws, and schedules the debounced save.
    _apply: function (fn) {
      var self = this;
      this.gm = fn(this.gm);
      this.dirty = true;
      this.ui.status = '';
      this._render();
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(function () { self._save(); }, 400);
    },

    // _save sends both halves in one PUT; public is always re-derived from gm.
    _save: function () {
      var self = this;
      this.timer = null;
      if (this.dead || !this.dirty) return;
      this.busy = true;
      this.ui.status = 'Saving…';
      this._render();
      var body = JSON.stringify({ public: derivePublic(this.rules, this.gm), gm: this.gm });
      Chronicle.apiFetch(this._stateUrl(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: body
      }).then(function (r) {
        if (!r.ok) throw new Error('save ' + r.status);
        self.dirty = false;
        self.ui.status = 'Saved';
      }).catch(function () {
        self.ui.status = 'Couldn\'t save — try again.';
      }).then(function () {
        self.busy = false;
        if (!self.dead) self._render();
      });
    }
  };

  Chronicle.register('negotiation-tracker', {
    init: function (el, config) {
      var t = Object.create(Tracker);
      el.__negotiationTracker = t;
      t.init(el, config);
    },
    destroy: function (el) {
      var t = el && el.__negotiationTracker;
      if (!t) return;
      el.__negotiationTracker = null;
      t.destroy(el);
    }
  });
})();
