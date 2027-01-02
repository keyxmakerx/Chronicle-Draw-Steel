/**
 * Draw Steel Character Sheet Widget — dynamic-surface adopter.
 *
 * Mounts on a drawsteel-character entity page via Chronicle's manifest-driven
 * renderer registration. Reads entity fields_data + children from the mount
 * div's data attributes for first paint without an API call; falls back to
 * the entities API when embedded as a plain widget.
 *
 * MOUNT CONTRACT (do not change — the manifest binding
 * `drawsteel-character → character-sheet` depends on it):
 *   Chronicle.register('character-sheet', { init, destroy })
 *   init reads el.dataset.{fieldsData,entityId,campaignId,csrfToken,children,
 *   isGm,isOwner,visibility,canEditIdentity,canChangeImage,foundryLinked,
 *   armoryItems,sheetHistory,standinImage,heroPicture,heroPreview}
 *
 * When Chronicle.sheetMotion exists the sheet is laid out as paper (see the
 * "Paper sheet" section): a data-sheet root, one .paper of parts, each part
 * a pull with its panel in a <template>. Without it the box render below
 * runs unchanged.
 *
 * Mounts via Chronicle's dynamic-surface frame (`Chronicle.surface`): each
 * section is a box renderer (`registerBox('ds-*', fn)`) emitting INNER
 * content only: the frame owns box chrome. An empty section shows a
 * placeholder; only what the viewer may not read is left out.
 *
 * The Abilities box is a master-detail (rail + detail pane) wired via one
 * delegated listener, since the frame re-renders box bodies.
 *
 * Foundry is the source of truth when a world is linked. The write paths:
 *   - the origin picker (ancestry / culture / career / complication / kit, and
 *     class when no Foundry world is linked), through Chronicle.pickChoice;
 *   - the inline editors (traits, skills, languages, story, looks, GM lore, and
 *     perks when no world is linked), the vitals and the Progression panel, all
 *     through saveFields;
 *   - the Director's Changes drawer, through Chronicle's layer routes.
 *
 * LAYOUT: cross-system slot points (character_skills / character_inventory /
 * character_purchase_history) are appended after the sheet, empty and hidden.
 * Nothing in Chronicle fills them today.
 */
(function () {
  'use strict';

  // In a browser this is window.Chronicle; in Node (the unit tests below) it's
  // null — the register/registerBoxes side-effects are guarded on it, while the
  // pure helpers are exported for testing. Browser behavior is unchanged.
  var Chronicle = (typeof window !== 'undefined' && window.Chronicle) ? window.Chronicle : null;

  // Module-singleton reference renderer. One Draw Steel system per page, so a
  // single shared renderer (and its glossary cache) backs every box renderer.
  var refRenderer = null;

  // Skill catalog (slug → {name, description, group}) from data/skills.json,
  // loaded once at mount so skill chips can show a definition tooltip. Module
  // singleton like the reference renderer (one DS system per page).
  var skillDefs = null;
  function loadSkillDefs(campaignId) {
    if (skillDefs) return Promise.resolve();
    // Campaign-scoped is the only route Chronicle serves for this file. With
    // no campaign id the honest behaviour is the degraded one the .catch
    // below already provides: empty defs, no tooltips, no fake fetch.
    if (!campaignId) { skillDefs = {}; return Promise.resolve(); }
    var url = '/campaigns/' + encodeURIComponent(campaignId) + '/systems/drawsteel/data/skills.json';
    var fetchFn = Chronicle.apiFetch || fetch;
    return fetchFn(url)
      .then(function (r) { return r.json(); })
      .then(function (arr) {
        var m = {};
        (Array.isArray(arr) ? arr : []).forEach(function (s) { if (s && s.slug) m[String(s.slug).toLowerCase()] = s; });
        skillDefs = m;
      })
      .catch(function () { skillDefs = {}; });
  }

  // ── Reference data for the editors ────────────────────────────────

  // Perk catalog (lower-cased name → entry) so a perk stored as a bare name
  // still shows its rules; Foundry writes whole objects, the sheet's own
  // editor writes names.
  var perkDefs = null;
  var refCache = {};

  // loadRefFile reads one reference file through the campaign route, the only one
  // Chronicle serves. A failed or empty read is not cached, so reopening an
  // editor tries again.
  function loadRefFile(campaignId, file) {
    if (!campaignId || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve([]);
    var key = campaignId + '/' + file;
    if (refCache[key]) return refCache[key];
    var p = Chronicle.apiFetch('/campaigns/' + encodeURIComponent(campaignId) + '/systems/drawsteel/data/' + file)
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (a) { return Array.isArray(a) ? a : []; })
      .catch(function () { return []; });
    refCache[key] = p;
    p.then(function (a) { if (!a.length && refCache[key] === p) delete refCache[key]; });
    return p;
  }

  function loadPerkDefs(campaignId) {
    if (perkDefs) return Promise.resolve();
    return loadRefFile(campaignId, 'perks.json').then(function (arr) {
      var m = {};
      arr.forEach(function (e) { if (e && e.name) m[String(e.name).toLowerCase()] = e; });
      perkDefs = m;
    });
  }

  // The package's own ability list, by name, for the text Foundry leaves
  // out of a synced hero's abilities (it sends the roll and tiers, not the
  // effect). Names drop a trailing "(5 Insight)" cost and apostrophes so
  // "Hesitation is Weakness" finds "Hesitation Is Weakness (1 Insight)".
  var abilityDefs = null;
  function abilityKey(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/\s*\([^)]*\)\s*$/, '')
      .replace(/[\u2018\u2019']/g, '').replace(/\s+/g, ' ').trim();
  }
  function loadAbilityDefs(campaignId) {
    if (abilityDefs) return Promise.resolve();
    return loadRefFile(campaignId, 'abilities.json').then(function (arr) {
      abilityDefs = indexAbilities(arr);
    });
  }
  function indexAbilities(arr) {
    var m = {};
    arr.forEach(function (e) {
      if (!e || !e.name) return;
      var k = abilityKey(e.name);
      (m[k] = m[k] || []).push(e);
    });
    return m;
  }
  // abilityDef finds an ability by name. Two classes can print one under the
  // same name (the Censor's and the Conduit's Faithful Friend), so the hero's
  // own class is tried first.
  function abilityDef(name, cls) {
    var list = (abilityDefs && abilityDefs[abilityKey(name)]) || [];
    var c = String(cls || '').trim().toLowerCase();
    return list.filter(function (e) { return c && String((e.properties || {})['class'] || '').toLowerCase() === c; })[0] || list[0] || null;
  }

  // An ability picked in Chronicle's hero builder is saved as its name alone.
  // Anything more, from Foundry or from a player's own writing, is somebody's
  // version of the ability, and its rules are not mixed with the book's.
  var ABILITY_RULES = ['type', 'category', 'cost', 'keywords', 'distance', 'distanceType', 'target', 'targetType', 'targetCustom',
    'powerRollChars', 'tiers', 'trigger', 'effects', 'effectBefore', 'effectAfter', 'effect', 'description', 'story'];
  function nameOnly(a) {
    return !ABILITY_RULES.some(function (k) {
      var v = a[k];
      return Array.isArray(v) ? v.length > 0 : v != null && v !== '';
    });
  }

  // fillFromPackage fills only what the synced ability leaves empty, so
  // Foundry's own text always wins. The common actions have no effect line
  // in the package, only their rules text, which stands in for it.
  // A bare name takes the rest of the book's ability too: its action, cost,
  // distance, target and roll. This is for drawing only and is never saved.
  function fillFromPackage(a, cls) {
    var e = a && abilityDef(a.name, cls);
    if (!e || !e.properties) return a;
    var p = e.properties;
    if (nameOnly(a)) {
      var book = abilityFromEntry(e);
      ['type', 'category', 'cost', 'keywords', 'distance', 'target', 'powerRollChars', 'tiers'].forEach(function (k) { a[k] = book[k]; });
    }
    if (!cleanFoundryText(a.effectAfter) && !cleanFoundryText(a.effectBefore)) {
      var eff = p.effect || (p.category === 'common' ? e.description : '');
      if (eff) a.effectAfter = eff;
    }
    if (!cleanFoundryText(a.trigger) && p.trigger) a.trigger = p.trigger;
    return a;
  }

  // featureOf lets a perk be a bare name (what the sheet's own editor writes)
  // as well as the object Foundry writes, looking the rules up by name.
  function featureOf(ft) {
    if (typeof ft !== 'string') return ft;
    var d = perkDefs && perkDefs[ft.toLowerCase()];
    return { name: ft, description: d ? (d.description || d.summary || '') : '' };
  }

  // findEntry matches a reference entry by name or slug, ignoring case.
  function findEntry(list, name) {
    var n = String(name == null ? '' : name).trim().toLowerCase();
    if (!n || !Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e && ((e.name && String(e.name).toLowerCase() === n) || (e.slug && String(e.slug).toLowerCase() === n))) return e;
    }
    return null;
  }

  // ancestryPurchase reads what a hero may buy from an ancestry the way the
  // server's hero creator does, so a pick the sheet allows is one it accepts:
  // the budget is the first positive numeric property ending in "_points",
  // the list is the first property that is a list of {name, cost} throughout.
  // null when the ancestry has no budget or no such list.
  function ancestryPurchase(entry) {
    var p = (entry && entry.properties) || {};
    var keys = Object.keys(p).sort();
    var budget = 0, traits = null, i;
    for (i = 0; i < keys.length; i++) {
      if (/_points$/.test(keys[i]) && typeof p[keys[i]] === 'number' && p[keys[i]] > 0) { budget = p[keys[i]]; break; }
    }
    if (!budget) return null;
    for (i = 0; i < keys.length && !traits; i++) {
      var list = p[keys[i]];
      if (!Array.isArray(list) || !list.length) continue;
      var ok = list.every(function (t) {
        return t && typeof t === 'object' && typeof t.name === 'string' && t.name.trim() && typeof t.cost === 'number' && t.cost >= 0;
      });
      if (ok) traits = list;
    }
    return traits ? { budget: budget, traits: traits } : null;
  }

  // The names of the traits a hero bought: the `ancestry_choices_json` array.
  function boughtTraits(data) {
    return parseStrList(f(data, 'ancestry_choices_json', ''));
  }

  // splitNames turns a data string such as "Disguise, Lie, Sneak" into names.
  // A phrase with no list in it ("One language") has no names to offer.
  function splitNames(s) {
    if (s == null || typeof s !== 'string') return [];
    return s.split(/\s*,\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  // grantsFor reads what one origin entry (a culture, career or kit) gives:
  // the rule text and, where the data has one, the suggested quick-build
  // names. Properties absent from the entry stay absent.
  function grantsFor(entry) {
    var p = (entry && entry.properties) || {};
    function one(text, quick) {
      return { text: typeof text === 'string' ? text : '', quick: splitNames(quick) };
    }
    return {
      skills: one(p.skills || p.skill_options, p.skills_quick_build || p.skill_options_quick_build),
      languages: one(p.languages || p.language, ''),
      perks: one(p.perk, p.perk_quick_build)
    };
  }

  // skillSlug maps a skill name from the data ("Handle Animals") to the id
  // the sheet stores and reads ("handleAnimals"); null when none matches.
  function skillSlug(name, skills) {
    var e = findEntry(skills, name);
    if (e && e.slug) return e.slug;
    var n = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    for (var i = 0; i < (skills || []).length; i++) {
      var s = skills[i];
      if (s && String(s.slug || '').toLowerCase() === n) return s.slug;
    }
    return null;
  }

  // fixedSkill reads the one skill a rule text gives outright ("The Sneak
  // skill from the intrigue skill group, plus …") as its id. A choice ("The
  // Music or Perform skill", "the Blacksmithing skill …, the Handle Animals
  // skill …, or …") gives none, so the player keeps that pick.
  function fixedSkill(text, skills) {
    if (typeof text !== 'string') return null;
    var m = text.match(/^\s*(?:the\s+)?([A-Za-z' ]+?)(?:\s+skill)?\s+(?:\(from [^)]*\)|from the [a-z ]*?group)\s*(?:,\s*plus\b|\.?\s*$)/i);
    if (!m || /\bor\b/i.test(m[1])) return null;
    return skillSlug(m[1], skills);
  }

  // The most entries and the longest entry the server takes in one list.
  var LIST_MAX = 40, ENTRY_MAX = 64;

  // cleanList drops blanks and case-insensitive repeats, keeping order.
  function cleanList(arr) {
    var seen = {}, out = [];
    (arr || []).forEach(function (x) {
      var t = String(x == null ? '' : x).trim();
      if (t && !seen[t.toLowerCase()]) { seen[t.toLowerCase()] = true; out.push(t); }
    });
    return out;
  }

  // listProblem says in words why a list cannot be saved, or '' when it can.
  function listProblem(arr, noun) {
    if (arr.length > LIST_MAX) return 'Choose at most ' + LIST_MAX + ' ' + noun + '.';
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].length > ENTRY_MAX) return 'Each of the ' + noun + ' can be at most ' + ENTRY_MAX + ' characters.';
    }
    return '';
  }

  // saveFields writes only the changed keys, the way Chronicle's own picker
  // does; a refused save rejects so the editor can say so and stay open.
  function saveFields(data, patch) {
    if (!data.campaignId || !data.entityId || !Chronicle || typeof Chronicle.apiFetch !== 'function') {
      return Promise.reject(new Error('no save'));
    }
    return Chronicle.apiFetch('/campaigns/' + encodeURIComponent(data.campaignId) +
      '/entities/' + encodeURIComponent(data.entityId) + '/fields', {
      method: 'PUT', body: { fields_patch: patch }
    }).then(function (r) { if (!r.ok) throw new Error('save ' + r.status); });
  }

  // readFields asks Chronicle for the hero's fields as they stand now.
  function readFields(data) {
    if (!data.campaignId || !data.entityId || !Chronicle || typeof Chronicle.apiFetch !== 'function') {
      return Promise.reject(new Error('no save'));
    }
    return Chronicle.apiFetch('/campaigns/' + encodeURIComponent(data.campaignId) +
      '/entities/' + encodeURIComponent(data.entityId) + '/fields').then(function (r) {
      if (!r.ok) throw new Error('save ' + r.status);
      return r.json();
    }).then(function (b) {
      if (!b || !b.fields_data || typeof b.fields_data !== 'object') throw new Error('no fields');
      return b.fields_data;
    });
  }

  // ── primitive helpers ──────────────────────────────────────────────

  function esc(s) {
    return Chronicle.escapeHtml(s == null ? '' : String(s));
  }

  // escAttr escapes for HTML ATTRIBUTE context — it also escapes quotes, which
  // Chronicle.escapeHtml does NOT, so it is required wherever a value lands
  // inside a "…" attribute (else a value with a double-quote breaks out and
  // injects an event handler). Prefers the platform helper; falls back to a
  // local implementation so the widget works across Chronicle versions and
  // off-browser.
  function escAttr(s) {
    s = (s == null) ? '' : String(s);
    if (Chronicle && Chronicle.escapeAttr) return Chronicle.escapeAttr(s);
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // safeImgUrl returns the URL only when it is http(s), protocol-relative,
  // root-relative, or a scheme-less relative path; otherwise '' (caller shows a
  // placeholder). Blocks javascript:/data:/vbscript: portrait_url values.
  function safeImgUrl(u) {
    u = String(u == null ? '' : u).trim();
    if (!u) return '';
    if (/^(?:https?:)?\/\//i.test(u)) return u;   // http(s):// or //host
    if (u.charAt(0) === '/') return u;             // root-relative /path
    if (u.indexOf(':') === -1) return u;           // scheme-less relative
    return '';                                      // foreign scheme -> reject
  }

  // A hero's art is its page picture (image_path, a bare media id or an older
  // dated path), the picture Chronicle's upload writes and Foundry's actor
  // art syncs to; /media/<id> serves it to anyone who may read the page.
  // portrait_url is the Foundry token art, often a Foundry-world path, so it
  // is only the fallback for a page with no picture.
  var MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function mediaSrc(v) {
    var id = String(v == null ? '' : v).split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    return MEDIA_ID.test(id) ? '/media/' + id.toLowerCase() : '';
  }
  function portraitSrc(data) {
    // Last comes the page's first tag's picture (data-standin-image), the
    // stand-in for a page with no art of its own, then the class's picture.
    return ownPortrait(data) || safeImgUrl(classPicture(data).url);
  }
  function ownPortrait(data) {
    return mediaSrc(data && data.imagePath) || safeImgUrl(f(data, 'portrait_url', '')) ||
      mediaSrc(data && data.standInPath);
  }
  // The package's picture for the hero's class, as Chronicle hands it over
  // (data-hero-picture: url, small, motion).
  function classPicture(data) { return (data && data.classPicture) || {}; }
  function readPicture(raw) {
    try { var p = raw ? JSON.parse(raw) : null; return p && typeof p.url === 'string' ? p : null; } catch (e) { return null; }
  }
  // Chronicle moves the class's picture where it stands large; a hero's own
  // picture, and the frame in every other state, is left as it is.
  function movePortrait(el, data) {
    var box = el.querySelector('.sh-dport'), pic = classPicture(data), C = window.Chronicle;
    if (!box || !pic.motion || ownPortrait(data) || !(C && typeof C.mountWidget === 'function')) return;
    box.setAttribute('data-widget', 'hero-portrait');
    box.setAttribute('data-picture', JSON.stringify(pic));
    C.mountWidget(box);
  }

  // editorReady: Chronicle's Editor (token, picture, effects) can be opened for
  // this hero, so it is the one way to change the picture and the sheet adds no
  // picture controls of its own.
  function editorReady(data) {
    var C = window.Chronicle;
    return !!(data && data.canChangeImage && data.campaignId && data.entityId && C && C.heroStage &&
      typeof C.heroStage.open === 'function');
  }

  // The same options wherever the Editor opens from; a hero sheet's page is a
  // hero's, so the stage offers only the effect looks the Director lets heroes pick.
  function editorOpts(data, src, from) {
    var o = { campaignId: data.campaignId, entityId: data.entityId, name: data.name || '', art: src, from: from, save: 'field', hero: true };
    var cls = f(data, 'class', '');
    o.subtitle = (cls ? cls + ' \u00b7 ' : '') + 'Level ' + num(data, 'level', 1);
    return o;
  }

  // The Editor tab sits inside the portrait box and slides up from under its
  // bottom edge; the box clips it.
  function editorTab(data, src) {
    if (!(src && editorReady(data))) return '';
    return '<button type="button" class="cs-edtab" data-cs-hero-editor aria-label="' +
      escAttr('Open the editor for ' + (data.name || 'this hero') + ': token, picture and effects') + '">Editor</button>';
  }

  // portraitAttrs makes the portrait itself the way in, except where the
  // Editor tab is the way (a picture, Chronicle's Editor, and the right to
  // change it). Otherwise whoever may change a picture that is there gets a
  // small menu, so they can see it full size as well as change it; with no
  // picture yet the click opens the picker straight away. Anyone else opens the
  // art full size over the sheet, and an empty portrait does nothing. The
  // server still refuses an upload from a viewer who may not change it.
  function portraitAttrs(data, src) {
    if (src && editorReady(data)) return '';
    if (data.canChangeImage && src) return ' data-cs-portrait-menu="' + escAttr(src) + '" role="button" tabindex="0" aria-haspopup="menu" aria-expanded="false" aria-label="Picture: see it full size or change it"';
    if (data.canChangeImage) return ' data-cs-change-image role="button" tabindex="0" aria-label="Change picture"';
    if (src) return ' data-cs-portrait-view="' + escAttr(src) + '" role="button" tabindex="0" aria-haspopup="dialog" aria-label="See the picture full size"';
    return '';
  }

  // A hero whose picture has no map token made from it yet wears a dashed
  // empty token on the portrait and a line saying the Editor makes one. Only
  // for whoever may change the picture, and only where Chronicle has the Editor.
  function noTokenYet(data, src) {
    return !!(src && editorReady(data) && !f(data, 'token_image', ''));
  }
  var NO_TOKEN_SLOT = '<span class="cs-notoken" aria-hidden="true">No token</span>';
  var NO_TOKEN_LINE = '<p class="cs-notoken-line">No token yet: Foundry shows the generic token until one is made in the Editor.</p>';

  // refText escapes THEN resolves {@category term} tokens to ref spans. Safe to
  // call before the glossary loads (renderText degrades to plain text), but the
  // mount is deferred until refRenderer.load() resolves so first paint is lit.
  function refText(s) {
    var e = esc(s);
    return refRenderer ? refRenderer.renderText(e) : e;
  }

  // refSynced renders SYNCED Foundry prose (already enricher-cleaned to plain
  // text): escape, resolve any {@…} (usually none), THEN scan for bare condition
  // terms and wrap them with glossary tooltips — so synced text gets the same
  // condition definitions hand-authored {@…} text would. Safe because the input
  // is plain (no pre-existing ref spans for the scanner to corrupt).
  function refSynced(s) {
    var e = esc(s);
    if (!refRenderer) return e;
    e = refRenderer.renderText(e);
    return refRenderer.scanText ? refRenderer.scanText(e) : e;
  }

  function parseJson(raw, fallback) {
    if (raw == null || raw === '') return fallback;
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  // parseStrList coerces a Set-derived field (array, JSON-string array, or CSV)
  // into an array of strings. For movement modes / languages / status immunities.
  function parseStrList(v) {
    if (v == null || v === '') return [];
    if (Array.isArray(v)) return v.map(String);
    if (typeof v === 'object') return Object.keys(v).map(String);
    var s = String(v).trim();
    if (s.charAt(0) === '[') { var p = parseJson(s, null); if (Array.isArray(p)) return p.map(String); }
    return s.split(/[,;]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function parseJsonAttr(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (e) { return fallback; }
  }

  // ── Transformation layers ─────────────────────────────────────────
  // Hero layers: what a transformation (a vampire's bite, rising as a
  // revenant) does to a hero's fields, worked out in the browser.
  //
  // Chronicle stores each layer as a list of changes and never writes the
  // hero's own fields, which mostly come from Foundry. The sheet works out
  // the fields as the layers make them, and what each layer changed, so it
  // can draw the old value struck through beside the new one.
  // Taking a layer off is simply not applying it.
  //
  // A change is { field, op, value, label }:
  //   set     replaces the value; an object value sets those keys of an object
  //           field (a damage immunity or weakness) and keeps the rest
  //   add     adds a number
  //   append  adds an entry to a list field
  //   remove  hides the list entry with that name
  // Inside an object value, "@level" (any "@" and a field key) stands for that
  // field's number now, so a revenant's immunities grow with the hero.
  var Layers = (function () {

    function isObj(v) { return v != null && typeof v === 'object' && !Array.isArray(v); }

    function parse(v) {
      if (typeof v !== 'string') return v;
      var s = v.trim();
      if (s.charAt(0) !== '[' && s.charAt(0) !== '{') return v;
      try { return JSON.parse(s); } catch (e) { return v; }
    }

    // Foundry writes some numbers as { value, … }; a bare number or numeric
    // string reads as itself; anything else reads as 0.
    function numberOf(v) {
      if (isObj(v) && v.value !== undefined) v = v.value;
      var n = typeof v === 'number' ? v : parseFloat(v);
      return isFinite(n) ? n : 0;
    }

    function copy(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

    function entryName(e) {
      if (e == null) return '';
      if (typeof e === 'string') return e;
      return e.name != null ? String(e.name) : '';
    }

    function sameName(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }

    // "@level" and the like, resolved against the fields as they stand.
    function resolve(v, fields) {
      if (typeof v === 'string' && /^@[a-z][a-z0-9_]*$/.test(v)) return numberOf(fields[v.slice(1)]);
      if (isObj(v)) {
        var out = {};
        Object.keys(v).forEach(function (k) { out[k] = resolve(v[k], fields); });
        return out;
      }
      return v;
    }

    function diffFor(diff, key, was) {
      if (!diff[key]) diff[key] = { was: copy(was), by: [], added: [], removed: [] };
      return diff[key];
    }
    function note(d, name) { if (d.by.indexOf(name) < 0) d.by.push(name); }

    /**
     * apply returns { fields, diff }. fields is a copy of the hero's fields
     * with every layer applied, oldest first; the input is never changed.
     * diff[key] is { was, now, by, added, removed }: the value before any
     * layer, the value after, the names of the layers that changed it, and
     * for a list field the entries layers added ({ entry, label, by }) and
     * hid ({ entry, by }).
     */
    function apply(fields, layers) {
      var out = {};
      Object.keys(fields || {}).forEach(function (k) { out[k] = fields[k]; });
      var diff = {};
      (Array.isArray(layers) ? layers : []).forEach(function (layer) {
        var name = (layer && layer.name) || 'Layer';
        (layer && Array.isArray(layer.changes) ? layer.changes : []).forEach(function (c) {
          if (!c || typeof c.field !== 'string' || !/^[a-z][a-z0-9_]*$/.test(c.field)) return;
          var key = c.field, cur = out[key], d, list;
          switch (c.op) {
            case 'set':
              d = diffFor(diff, key, cur);
              if (isObj(c.value)) {
                var base = parse(cur);
                var merged = isObj(base) ? copy(base) : {};
                var val = resolve(c.value, out);
                Object.keys(val).forEach(function (k) { merged[k] = val[k]; });
                out[key] = merged;
              } else {
                out[key] = resolve(c.value, out);
              }
              break;
            case 'add':
              d = diffFor(diff, key, cur);
              out[key] = numberOf(cur) + numberOf(c.value);
              break;
            case 'append':
              d = diffFor(diff, key, cur);
              list = parse(cur);
              list = Array.isArray(list) ? list.slice() : [];
              list.push(copy(c.value));
              d.added.push({ entry: copy(c.value), label: c.label || entryName(c.value), by: name });
              out[key] = list;
              break;
            case 'remove':
              list = parse(cur);
              if (!Array.isArray(list)) return;
              var keep = [], gone = [];
              list.forEach(function (e) { (sameName(entryName(e), c.value) ? gone : keep).push(e); });
              if (!gone.length) return;
              d = diffFor(diff, key, cur);
              gone.forEach(function (e) { d.removed.push({ entry: e, by: name }); });
              out[key] = keep;
              break;
            default:
              return;
          }
          note(d, name);
        });
      });
      Object.keys(diff).forEach(function (k) { diff[k].now = out[k]; });
      return { fields: out, diff: diff };
    }

    // changed reports whether a layer left the field different from before,
    // so a sheet marks only real changes (a set to the same value is quiet).
    function changed(diff, key) {
      var d = diff && diff[key];
      if (!d) return false;
      if (d.added.length || d.removed.length) return true;
      return JSON.stringify(d.was) !== JSON.stringify(d.now);
    }

    return { apply: apply, changed: changed, entryName: entryName };
  })();

  // fetchLayers reads the hero's layers from Chronicle, and whether this
  // viewer may change them. With the Transformations add-on off, no
  // campaign, or any failure, the sheet is the hero's own: no layers and no
  // drawer, never an error on the page. strict (a refresh of a drawn sheet)
  // rejects on a failure instead, so a lost request never reads as the
  // layers being gone.
  function fetchLayers(cid, eid, strict) {
    var none = { layers: [], canEdit: false };
    if (!cid || !eid || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve(none);
    var url = '/campaigns/' + encodeURIComponent(cid) + '/pages/' + encodeURIComponent(eid) + '/layers';
    return Chronicle.apiFetch(url).then(function (res) {
      if (!res.ok) return refused(res, strict, none);
      return res.json().then(function (b) {
        return { layers: (b && Array.isArray(b.layers)) ? b.layers : [], canEdit: !!(b && b.canEdit) };
      });
    }).catch(function (e) { if (strict) throw e; return none; });
  }

  // A 403 or 404 is Chronicle's answer (the add-on is off, or this viewer
  // gets nothing), so it reads as none; any other refusal is a failure.
  function refused(res, strict, none) {
    if (strict && res.status !== 403 && res.status !== 404) throw new Error('load ' + res.status);
    return none;
  }

  // fetchChoiceRules reads what the Director's hero-choice rules say about
  // this hero: picks it holds that are no longer offered, and requests
  // waiting for a Director's answer. Only the hero's player and Directors
  // get them; anything else, or a failure, is no lines and never an error.
  function fetchChoiceRules(cid, eid, strict) {
    var none = { breaks: [], waiting: [] };
    if (!cid || !eid || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve(none);
    var url = '/campaigns/' + encodeURIComponent(cid) + '/entities/' + encodeURIComponent(eid) + '/fields';
    return Chronicle.apiFetch(url).then(function (res) {
      if (!res.ok) return refused(res, strict, none);
      return res.json().then(function (b) {
        return {
          breaks: (b && Array.isArray(b.choice_breaks)) ? b.choice_breaks : [],
          waiting: (b && Array.isArray(b.choice_waiting)) ? b.choice_waiting : []
        };
      });
    }).catch(function (e) { if (strict) throw e; return none; });
  }

  // fetchHeroWindow reads how long the hero's player may still change its
  // picks, and where the builder opens on it. Chronicle answers only the
  // player who holds the hero; anyone else, or a Chronicle without the
  // route, gets null and the sheet shows nothing.
  function fetchHeroWindow(cid, eid) {
    if (!cid || !eid || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve(null);
    var url = '/campaigns/' + encodeURIComponent(cid) + '/entities/' + encodeURIComponent(eid) + '/hero-changes';
    return Chronicle.apiFetch(url).then(function (res) {
      return res.ok ? res.json() : null;
    }).then(function (b) { return b && b.lock ? b : null; }, function () { return null; });
  }

  // fetchCarried reads what the hero carries from the page's links, as this
  // viewer may see them (Chronicle drops Director-only links and hidden
  // items), shaped like the mount's children. The sheet asks only when the
  // host shows no item panel of its own for this viewer and handed no
  // children; a failed read is an empty list, never a broken sheet.
  function fetchCarried(cid, eid) {
    if (!cid || !eid || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve([]);
    var url = '/campaigns/' + encodeURIComponent(cid) + '/entities/' + encodeURIComponent(eid) + '/relations';
    return Chronicle.apiFetch(url).then(function (res) {
      return res.ok ? res.json() : [];
    }).then(function (list) {
      return (Array.isArray(list) ? list : []).filter(function (r) {
        return r && String(r.relationType || '').toLowerCase() === 'has item' && r.targetEntityId;
      }).map(function (r) {
        var meta = r.metadata;
        if (typeof meta === 'string') meta = parseJson(meta, null);
        return { relation: { slug: 'has-item' }, entity: { id: r.targetEntityId, name: r.targetEntityName || '' },
          metadata: meta && typeof meta === 'object' ? meta : {} };
      });
    }).catch(function () { return []; });
  }

  function stepLabel(key) {
    var all = ORIGIN_SLOTS.concat([CLASS_SLOT]);
    for (var i = 0; i < all.length; i++) if (all[i].key === key) return all[i].label;
    return humanizeId(key);
  }

  // The same quiet lines Chronicle's Attributes box shows, drawn under the
  // identity: a kept pick the rules no longer offer, and a pick waiting for
  // the Director. Nothing is drawn when the rules have nothing to say.
  function choiceNotesHtml(data) {
    var lines = [];
    (data.choiceBreaks || []).forEach(function (b) {
      var label = stepLabel(b.fieldKey).toLowerCase();
      lines.push((b.value || 'That') + (b.kind === 'off_list' ? ' isn\u2019t on the ' + label + ' list any more.' : ' isn\u2019t offered any more.') +
        ' You keep it; a new pick must be on the list.' + (b.reason ? ' Your Director says: \u201c' + b.reason + '\u201d' : ''));
    });
    (data.choiceWaiting || []).forEach(function (w) {
      lines.push((w.entryName || 'Your pick') + ' is waiting for your Director, for ' + stepLabel(w.fieldKey).toLowerCase() + '.');
    });
    if (!lines.length) return '';
    return '<div class="sh-rules cs-rules" role="status">' + lines.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>';
  }

  function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // withLayers puts the layers into the seed bundle: fields become the
  // fields as the layers make them, and the hero's own stay beside them.
  // preview is the Director's unpushed change, { add: layer } or
  // { remove: layer }: the sheet then shows the hero as they would be, and
  // keeps the fields the player has now so it can mark what the preview moves.
  function withLayers(data, layers, preview) {
    var own = data.ownFields || data.fields;
    var pushed = Array.isArray(layers) ? layers : [];
    var view = pushed;
    var pv = preview && (preview.add || preview.remove) ? preview : null;
    if (pv && pv.remove) view = pushed.filter(function (l) { return l !== pv.remove; });
    if (pv && pv.add) view = view.concat([pv.add]);
    var res = Layers.apply(own, view);
    data.ownFields = own;
    data.fields = res.fields;
    data.layers = pushed;
    data.layerDiff = res.diff;
    data.preview = null;
    if (pv) {
      var now = Layers.apply(own, pushed);
      data.preview = { add: pv.add || null, remove: pv.remove || null, fields: now.fields, diff: now.diff };
    }
    return data;
  }

  // ── A hero no Foundry world fills in ──────────────────────────────────────
  // Foundry works out Speed, Stability and the rest and syncs them. A hero
  // made only in Chronicle has nobody to do that, so the sheet reads what the
  // package's own entries print for their picks. Nothing here is saved, a
  // number the hero already holds always wins, and a linked hero is left to
  // Foundry.

  // An ancestry trait the hero has that sets or adds to a figure, read from
  // its printed words: "You have speed 6", "+1 bonus to stability".
  var TRAIT_FIGURES = {
    speed: { sets: /(?:you have speed|your speed is) (\d+)/i },
    stability: { adds: /\+(\d+) bonus to (?:your )?(?:\{@combat )?stability/i },
    disengage: { adds: /\+(\d+) bonus to the distance you can (?:\{@movement )?shift\}? when you take the/i }
  };
  function traitFigures(data, key) {
    var how = TRAIT_FIGURES[key], anc = findEntry(editRefs['ancestries.json'], originVal(data, 'ancestry'));
    if (!how || !anc || !anc.properties) return [];
    var have = {};
    (anc.properties.signature_traits || []).forEach(function (t) { if (t && t.name) have[String(t.name).toLowerCase()] = true; });
    boughtTraits(data).forEach(function (n) { have[String(n).toLowerCase()] = true; });
    return (anc.properties.signature_traits || []).concat(anc.properties.purchased_traits || []).map(function (t) {
      if (!t || !have[String(t.name).toLowerCase()]) return null;
      var m = (how.sets || how.adds).exec(String(t.description || ''));
      return m ? { name: String(t.name), sets: !!how.sets, n: Number(m[1]) } : null;
    }).filter(Boolean);
  }

  // Where a figure comes from: the ancestry's base, its traits and the kit.
  // value is null when the ancestry's base isn't known.
  function bookFigure(data, key) {
    var anc = findEntry(editRefs['ancestries.json'], originVal(data, 'ancestry'));
    var ap = (anc && anc.properties) || {}, rows = [], sum = null;
    if (key === 'disengage') { sum = 1; rows.push(['Base', '1']); }
    else if (anc && ap[key] != null && isFinite(Number(ap[key]))) { sum = Number(ap[key]); rows.push(['Ancestry', esc(String(anc.name || '')) + ' ' + sum]); }
    traitFigures(data, key).forEach(function (t) {
      rows.push(['Trait', esc(t.name) + ' ' + (t.sets ? t.n : signedStat(t.n))]);
      if (sum != null) sum = t.sets ? Math.max(sum, t.n) : sum + t.n;
    });
    var k = kitObject(data), kv = k ? Number(k[key]) : 0;
    if (kv) {
      rows.push(['Kit', esc((k.from && k.from[key]) || k.name || kitNames(data)[0] || '') + ' ' + signedStat(kv)]);
      if (sum != null) sum += kv;
    }
    return { value: sum, rows: rows };
  }

  // The hero's fields with the blanks filled; data.fromBook lists which.
  function fillFromBook(data) {
    data.fromBook = {};
    if (foundryLinked(data)) return data;
    var cls = findEntry(editRefs['classes.json'], originVal(data, 'class')), cp = (cls && cls.properties) || {};
    var anc = findEntry(editRefs['ancestries.json'], originVal(data, 'ancestry')), ap = (anc && anc.properties) || {};
    var add = {};
    ['speed', 'stability'].forEach(function (k) { add[k] = bookFigure(data, k).value; });
    if (/^\d/.test(String(ap.size || ''))) add.size = ap.size;
    if (cls) {
      if (cp.heroic_resource) add.heroic_resource_name = humanizeId(String(cp.heroic_resource));
      add.disengage = bookFigure(data, 'disengage').value;
      add.surges = 0;
      add.save_threshold = 6;
    }
    var fields = {};
    Object.keys(data.fields || {}).forEach(function (k) { fields[k] = data.fields[k]; });
    Object.keys(add).forEach(function (k) {
      if (add[k] == null || f(data, k, null) != null) return;
      fields[k] = add[k];
      data.fromBook[k] = true;
    });
    data.fields = fields;
    return data;
  }

  // wasHtml is the struck-through old value before a field a layer changed,
  // or '' when no layer changed it. show turns a value into the text the
  // sheet would have shown for it. While the Director previews, a field the
  // preview moves is struck in the preview colour with the value the player
  // has now; otherwise the strike shows the hero's own value.
  function wasHtml(data, key, show) {
    if (!data) return '';
    var pv = data.preview, was, title, cls = 'sh-was';
    if (pv && !sameJson(pv.fields[key], data.fields[key])) {
      was = pv.fields[key];
      cls += ' sh-was-pv';
      title = 'Preview: only you see this. Now ';
    } else if (Layers.changed(data.layerDiff, key)) {
      was = data.layerDiff[key].was;
      title = 'Before ' + data.layerDiff[key].by.join(', ');
    } else {
      return '';
    }
    was = show ? show(was) : scalar(was);
    var txt = (was == null || was === '') ? '' : String(was);
    if (cls !== 'sh-was') title += txt || 'nothing';
    return '<s class="' + cls + '" title="' + escAttr(title) + '"><span class="sh-sr">Was </span>' + (txt ? esc(txt) : '&ndash;') + '</s> ';
  }

  // The layers on the hero, by name, for the sheet's title. A previewed
  // layer is drawn in the preview colour, one being taken off struck.
  function layerChips(data) {
    var ls = (data && data.layers) || [], pv = data && data.preview;
    if (!ls.length && !(pv && pv.add)) return '';
    var chips = ls.map(function (l) {
      var off = pv && pv.remove === l;
      var t = esc(l.name || 'Layer');
      return '<span class="sh-layer' + (off ? ' sh-layer-pv' : '') + '" title="' + escAttr(off ? 'Preview: coming off' : (l.note || 'A transformation layered over the hero')) + '">' +
        (off ? '<s><span class="sh-sr">Coming off: </span>' + t + '</s>' : t) + '</span>';
    });
    if (pv && pv.add) chips.push('<span class="sh-layer sh-layer-pv" title="Preview: only you see this"><span class="sh-sr">Preview: </span>' + esc(pv.add.name || 'Layer') + '</span>');
    return '<span class="sh-layers" aria-label="Transformed">' + chips.join('') + '</span>';
  }

  // f / num read a custom field off the seed bundle (data.fields = the entity's
  // custom_fields), mirroring the former this._f / this._num helpers.
  function f(data, key, fallback) {
    var cf = (data && data.fields) || {};
    var v = cf[key];
    if (v === undefined || v === null || v === '') return fallback;
    return v;
  }

  // scalar unwraps Foundry's power-roll object shape to a plain value. The
  // Foundry sync writes characteristics as { value, dice, edges, banes } objects
  // (not bare numbers), so num()/isNum() must read .value or every stat reads 0.
  function scalar(v) {
    if (v && typeof v === 'object' && !Array.isArray(v) && v.value !== undefined) return v.value;
    return v;
  }

  function num(data, key, fallback) {
    var v = scalar(f(data, key, fallback));
    var n = Number(v);
    return isNaN(n) ? fallback : n;
  }

  function isNum(data, key) {
    var v = scalar(f(data, key, null));
    if (v == null) return false;
    return !isNaN(Number(v));
  }

  // invItems returns the entity's has-item child relations (inventory source).
  function invItems(data) {
    var ch = data && data.children;
    if (!Array.isArray(ch)) return [];
    return ch.filter(function (c) { return c && c.relation && c.relation.slug === 'has-item'; });
  }

  // parseAbilities returns the flat ability array (the indices used by the
  // in-box cards' data-ds-ability and the overlay handler MUST agree).
  function parseAbilities(data) {
    var arr = parseJson(f(data, 'abilities_json', ''), []);
    var hr = f(data, 'heroic_resource_name', ''), cls = f(data, 'class', '');
    var own = Array.isArray(arr) ? arr.map(function (a) {
      return a && typeof a === 'object' ? fillFromPackage(fromEffectList(a, hr), cls) : a;
    }) : [];
    return Array.isArray(arr) ? own.concat(grantedAbilities(data, own)) : own;
  }

  // The package's granted abilities (perk, title, treasure, ancestry and
  // complication entries list them in grants_abilities) in the sheet's own
  // ability shape. They are shown, never written into abilities_json, and an
  // ability the hero's list already holds by name is not shown twice.
  function grantedAbilities(data, have) {
    var defs = editRefs['abilities.json'];
    if (!Array.isArray(defs) || !defs.length) return [];
    var bySlug = {};
    defs.forEach(function (e) { if (e && e.slug) bySlug[e.slug] = e; });
    var seen = {};
    (have || []).forEach(function (a) { if (a && a.name) seen[abilityKey(a.name)] = true; });
    var out = [];
    function take(e, src) {
      if (!e || !e.properties) return;
      var a = abilityFromEntry(e, src);
      var k = abilityKey(a.name);
      if (seen[k]) return;
      seen[k] = true;
      out.push(a);
    }
    function grant(src, entry) {
      var slugs = entry && entry.properties && entry.properties.grants_abilities;
      if (!Array.isArray(slugs)) return;
      slugs.forEach(function (s) { take(bySlug[s], src); });
    }
    // Foundry puts the kit's signature ability and the class's own ones on a
    // linked hero; nobody does on a hero made only here.
    if (!foundryLinked(data)) {
      kitFieldNames(data).forEach(function (n) {
        var kit = findEntry(editRefs['kits.json'], n), sig = kit && kit.properties && kit.properties.signature_ability;
        if (sig && sig.name) take({ name: sig.name, properties: sig }, kit.name);
      });
      classAbilities(data, defs).forEach(function (e) { take(e, f(data, 'class', '')); });
    }
    [['perks_json', 'perks.json'], ['titles_json', 'titles.json'], ['treasures_json', 'treasures.json']].forEach(function (p) {
      listNames(data, p[0]).forEach(function (n) { var e = findEntry(editRefs[p[1]], n); if (e) grant(e.name, e); });
    });
    var comp = originVal(data, 'complication');
    if (comp) { var ce = findEntry(editRefs['complications.json'], comp); if (ce) grant(ce.name, ce); }
    var anc = findEntry(editRefs['ancestries.json'], f(data, 'ancestry', ''));
    if (anc && anc.properties && Array.isArray(anc.properties.grants_abilities)) {
      var via = {};
      (anc.properties.signature_traits || []).forEach(function (t) { if (t && t.name) via[String(t.name).toLowerCase()] = true; });
      boughtTraits(data).forEach(function (n) { via[String(n).toLowerCase()] = true; });
      anc.properties.grants_abilities.forEach(function (s) {
        var e = bySlug[s], t = e && e.properties && e.properties.granted_via;
        if (e && t && via[String(t).toLowerCase()]) grant(anc.name, { properties: { grants_abilities: [s] } });
      });
    }
    return out;
  }

  // The abilities a class gives without a pick, up to the hero's level. Where
  // the class offers several of one kind to choose from, the sheet can't know
  // the choice, so none are listed. A Censor's and a Conduit's subclass
  // entries hang on a domain, which is a choice of its own.
  var DOMAIN_CLASSES = { censor: true, conduit: true };
  function classAbilities(data, defs) {
    var cls = String(originVal(data, 'class') || '').trim().toLowerCase(), lv = num(data, 'level', 1);
    var sub = String(f(data, 'subclass', '') || '').toLowerCase();
    if (!cls) return [];
    var own = defs.filter(function (e) {
      var p = e && e.properties;
      if (!p || p.type !== 'ability' || String(p.class || '').toLowerCase() !== cls || (Number(p.level) || 1) > lv) return false;
      if (/^no action/i.test(String(p.action_type || ''))) return false;
      if (!p.subclass) return true;
      return !DOMAIN_CLASSES[cls] && sub.indexOf(String(p.subclass).toLowerCase()) !== -1;
    });
    return own.filter(function (e) {
      var p = e.properties, act = String(p.action_type || '').toLowerCase();
      if (p.subclass || act.indexOf('main') === 0) return true;
      return own.filter(function (o) { return !o.properties.subclass && o.properties.level === p.level && String(o.properties.action_type || '').toLowerCase() === act; }).length === 1;
    });
  }

  // A reference ability entry as the sheet draws one: the cost leaves the name,
  // and `grantedFrom` names the source.
  function abilityFromEntry(e, source) {
    var p = e.properties, act = String(p.action_type || '').toLowerCase();
    var type = act.indexOf('trigger') !== -1 ? 'triggered' : act.indexOf('free maneuver') !== -1 ? 'freeManeuver'
      : act.indexOf('maneuver') !== -1 ? 'maneuver' : act.indexOf('move') !== -1 ? 'move' : 'main';
    var cost = Number(p.cost_amount) > 0 ? Number(p.cost_amount) : 0;
    var chars = rollChars(p.power_roll);
    return {
      name: String(e.name || '').replace(/\s*\([^)]*\)\s*$/, ''), type: type, cost: cost,
      category: cost ? 'heroic' : p.type === 'signature' ? 'signature' : p.type === 'free-strike' ? 'freeStrike' : '',
      keywords: Array.isArray(p.keywords) ? p.keywords.slice() : [], powerRollChars: chars,
      distance: p.distance || '', target: p.target || '', trigger: p.trigger_display || p.trigger || '',
      effectAfter: p.effect_display || p.effect || '', tiers: bookTiers(p, chars), grantedFrom: source
    };
  }

  // The characteristics a printed power roll may use. "Your Highest
  // Characteristic Score" is any of the five.
  function rollChars(text) {
    var t = String(text || '').toLowerCase(), all = Object.keys(CHAR_LABELS);
    return t.indexOf('highest characteristic') !== -1 ? all : all.filter(function (k) { return t.indexOf(k) !== -1; });
  }

  // The printed tiers ("6 + M holy damage; push 2") in Foundry's shape, so the
  // sheet works out the damage for this hero as it does for a synced one. When
  // any tier does not read that way, all three stay as printed.
  var PRINTED_DAMAGE = /^(\d+)(?: \+ ([MARIP](?:(?:, or |, | or )[MARIP])*))? (?:([a-z]+) )?damage(?:; (.+))?$/;
  function bookTiers(p, chars) {
    var letters = chars.map(function (k) { return POTENCY_LETTERS[k]; }).sort().join('');
    var words = {}, damage = {}, rest = {}, read = true;
    [1, 2, 3].forEach(function (n) {
      var key = 'tier' + n, t = p[key + '_display'] || p[key];
      if (t) words[key] = t;
      var m = PRINTED_DAMAGE.exec(String(t || ''));
      if (!m || (m[2] && m[2].replace(/[^MARIP]/g, '').split('').sort().join('') !== letters)) { read = false; return; }
      damage[key] = { value: m[1] + (m[2] ? ' + @chr' : ''), types: m[3] ? [m[3]] : [] };
      if (m[4]) rest[key] = m[4];
    });
    if (!Object.keys(words).length) return [];
    if (!read) return [words];
    return Object.keys(rest).length ? [{ damage: damage }, rest] : [{ damage: damage }];
  }

  // Draw Steel 1.1 and later keep an ability's rules text as a list of
  // effects, each above or below the power roll, instead of one before and
  // one after field. fromEffectList folds that list into effectBefore and
  // effectAfter, so every view reads one shape; text the older fields already
  // hold is kept. A spend, persistent or strained entry gets the heading
  // Foundry shows for it.
  function effectLabel(e, hr) {
    var type = String(e.type || '');
    if (type === 'spend') {
      var r = e.resource || {};
      var amount = Number(r.value) > 0 ? String(Number(r.value)) : '';
      return 'Spend ' + (amount ? amount + (r.multiple ? '+' : '') + ' ' : '') + (hr || 'Heroic Resource');
    }
    if (type === 'persistent') return 'Persistent' + (Number(e.essence) > 0 ? ' ' + Number(e.essence) : '');
    if (type === 'strained') return 'Strained';
    return e.name ? String(e.name) : '';
  }
  function fromEffectList(a, hr) {
    var list = Array.isArray(a.effects) ? a.effects.filter(function (e) {
      return e && typeof e === 'object' && cleanFoundryText(e.description);
    }) : [];
    if (!list.length) return a;
    list = list.slice().sort(function (x, y) { return (Number(x.sort) || 0) - (Number(y.sort) || 0); });
    function join(part) {
      return part.map(function (e) {
        var label = effectLabel(e, hr);
        return (label ? '<p>' + esc(label) + ':</p>' : '') + String(e.description);
      }).join(' ');
    }
    var before = list.filter(function (e) { return e.before === true; });
    var after = list.filter(function (e) { return e.before !== true; });
    if (before.length && !cleanFoundryText(a.effectBefore)) a.effectBefore = join(before);
    if (after.length && !cleanFoundryText(a.effectAfter)) a.effectAfter = join(after);
    return a;
  }

  // flag reads a boolean mount attribute defensively: absent means false.
  function flag(v) { return v === 'true' || v === '1'; }

  // ── box renderers (INNER content only; the frame owns the box chrome) ──
  // Each is a pure function of (boxDef, seed). Registered once via registerBoxes.

  // rIdentity is the identity band under Chronicle's page header (which shows
  // the name): portrait, the four origin choices, and the fixed Foundry-owned
  // facts. Editable origin values are buttons only when the host says the
  // viewer may edit them; otherwise they are plain text.
  var ORIGIN_SLOTS = [
    { key: 'ancestry', label: 'Ancestry' },
    { key: 'culture', label: 'Culture' },
    { key: 'career', label: 'Career' },
    // The book makes the complication optional, so an empty one reads as a
    // choice left open rather than a gap, and is never "still to choose".
    { key: 'complication', label: 'Complication', optional: true, none: 'No complication \u2014 optional' },
    { key: 'kit', label: 'Kit' }
  ];

  // originVal is a hero's origin choice, or '' when it only holds the name
  // Foundry gives a new, empty item of that kind ("Complication", "New
  // Complication"): that is no choice, so it reads as unset, names no entry
  // and opens the picker empty rather than as typed text.
  function originVal(data, key) {
    var v = String(f(data, key, '') || '').trim();
    var label = key.charAt(0).toUpperCase() + key.slice(1);
    var low = v.toLowerCase(), l = label.toLowerCase();
    return low === l || low === 'new ' + l ? '' : v;
  }

  // Class has no slot in the origin row: Foundry owns it when a world is
  // linked, and otherwise it is a builder choice like the origins.
  var CLASS_SLOT = { key: 'class', label: 'Class' };

  // The host says whether a Foundry world syncs this campaign. A host that
  // does not say is treated as linked, which is the long-standing wording.
  function foundryLinked(data) { return !data || data.foundryLinked !== false; }

  function rIdentity(def, data) {
    var name = data.name || 'Unnamed Hero';
    var level = num(data, 'level', 1);
    var canEdit = !!data.canEditIdentity;
    // Without Chronicle's picker an editable-looking value would do nothing,
    // so the values stay plain text.
    var canPick = canEdit && typeof Chronicle.pickChoice === 'function';

    // portrait_url is user-authored: validate the scheme and escape both
    // attribute values (escAttr, not esc, since escapeHtml leaves quotes).
    var safePortrait = portraitSrc(data);
    var portraitHtml = safePortrait
      ? '<img class="cs-portrait" data-cs-portrait src="' + escAttr(safePortrait) + '" alt="' + escAttr(name) + '"' + portraitAttrs(data, safePortrait) + '>'
      : '<div class="cs-portrait cs-portrait-placeholder" data-cs-portrait' + portraitAttrs(data, '') + '><i class="fa-solid fa-shield-halved"></i></div>';
    // Whoever may edit identity usually may replace the picture too, but the
    // host decides each separately, so the chip follows its own flag.
    var chip = (data.canChangeImage && !(safePortrait && editorReady(data)))
      ? '<button type="button" class="cs-port-chip" data-cs-change-image><i class="fa-solid fa-camera"></i> Change</button>'
      : '';

    var slots = ORIGIN_SLOTS.map(function (s) {
      var v = originVal(data, s.key);
      var text = v ? esc(v) : '<span class="cs-id-unset">' + esc(s.none || 'Not set') + '</span>';
      var inner = canPick
        ? '<button type="button" class="cs-id-pick" data-cs-pick="' + s.key + '" data-cs-label="' + s.label + '" aria-expanded="false">' +
            '<span data-cs-val>' + text + '</span><span class="cs-id-chev" aria-hidden="true"></span></button>'
        : '<span class="cs-id-val" data-cs-val>' + text + '</span>';
      return '<div class="cs-id-slot"><span class="cs-id-k">' + s.label + '</span>' + inner + '</div>';
    }).join('');

    var className = f(data, 'class', '');
    var subclass = f(data, 'subclass', '');
    var faction = f(data, 'faction', '');
    var classPick = canPick && !foundryLinked(data);
    var classText = className ? esc(className) : '&ndash;';
    var classCell = classPick
      ? '<button type="button" class="cs-id-pick" data-cs-pick="class" data-cs-label="Class" aria-expanded="false">' +
          '<span data-cs-val>' + classText + '</span><span class="cs-id-chev" aria-hidden="true"></span></button>'
      : '<span class="cs-id-val">' + classText + '</span>';
    var fixed =
      '<div class="cs-id-fixed">' +
        '<span class="cs-id-ro"><span class="cs-id-k">Class</span>' + classCell + '</span>' +
        '<span class="cs-id-ro"><span class="cs-id-k">Subclass</span><span class="cs-id-val">' + (subclass ? esc(subclass) : '&ndash;') + '</span></span>' +
        '<span class="cs-id-ro"><span class="cs-id-k">Level</span><span class="cs-id-val">' + level + '</span></span>' +
        (faction ? '<span class="cs-id-ro"><span class="cs-id-k">Faction</span><span class="cs-id-val">' + esc(faction) + '</span></span>' : '') +
        (foundryLinked(data) ? '<span class="cs-id-hint"><i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i> set in Foundry</span>' : '') +
      '</div>';

    return '<div class="cs-id">' +
      '<div class="cs-port' + (editorTab(data, safePortrait) ? ' has-edtab' : '') + '">' + portraitHtml + (noTokenYet(data, safePortrait) ? NO_TOKEN_SLOT : '') + editorTab(data, safePortrait) + chip + '</div>' +
      '<div class="cs-id-main"><div class="cs-id-orig">' + slots + '</div>' + fixed + '</div>' +
    '</div>' + choiceNotesHtml(data) +
    '<div class="cs-id-fold" data-cs-pick-fold tabindex="-1"></div>';
  }

  // renderPips draws filled/empty glyphs for a small pool (recoveries, heroic
  // resource) capped so a large pool doesn't blow out the row, with a trailing
  // count. Returns a muted dash when there's nothing to show.
  function renderPips(cur, max, fullCh, emptyCh, cls) {
    var n = max || cur;
    if (!n) return '<span class="cs-pips-empty">–</span>';
    if (n > 12) n = 12;
    var out = '';
    for (var i = 0; i < n; i++) out += (i < cur) ? fullCh : emptyCh;
    return '<span class="' + cls + '">' + out + '</span>' +
      '<span class="cs-pips-count">' + cur + (max ? '/' + max : '') + '</span>';
  }

  // rVitals is the full-width vitals strip: stamina bar, recoveries, heroic
  // resource and surges. Characteristics are their own box below it.
  function rVitals(def, data) {
    var current = num(data, 'stamina_current', 0);
    var max = num(data, 'stamina_max', 0);
    var winded = windedOf(data);
    var recoveries = num(data, 'recoveries', 0);
    var recoveriesMax = num(data, 'recoveries_max', 0);

    var pct = max > 0 ? Math.max(0, Math.min(100, (current / max) * 100)) : 0;
    var windedPct = max > 0 ? (winded / max) * 100 : 0;
    var dangerClass = (current <= winded) ? ' cs-bar-danger' : '';

    var hrName = f(data, 'heroic_resource_name', '') || 'Heroic Resource';
    var hrCur = num(data, 'heroic_resource_current', 0);

    var stamina =
      '<div class="cs-bar-wrap">' +
        '<div class="cs-bar-label">Stamina <span class="cs-bar-value">' + current + ' / ' + max + '</span></div>' +
        '<div class="cs-bar"><div class="cs-bar-fill' + dangerClass + '" style="width:' + pct + '%"></div>' +
          (winded > 0 ? '<div class="cs-bar-threshold" style="left:' + windedPct + '%" title="Winded"></div>' : '') +
        '</div>' +
        (winded > 0 ? '<div class="cs-bar-sub">Winded at ' + winded + '</div>' : '') +
      '</div>';
    var rec =
      '<span class="cs-statline-label">Recoveries</span>' +
      '<span class="cs-vit-v">' + recoveries + (recoveriesMax ? '<small>/ ' + recoveriesMax + '</small>' : '') + '</span>' +
      (recoveriesMax ? renderPips(recoveries, recoveriesMax, '●', '○', 'cs-dots').replace(/<span class="cs-pips-count">.*?<\/span>/, '') : '');
    // Heroic resources have no fixed max (you accumulate them), so a bare
    // count with a single accent pip rather than a pool that implies a cap.
    var hr =
      '<span class="cs-statline-label">' + esc(hrName) + '</span>' +
      '<span class="cs-vit-v"><span class="cs-hr-pips">&#9670;</span> ' + signed(hrCur) + '</span>' +
      '<span class="cs-bar-sub">Heroic resource</span>';
    var surges = isNum(data, 'surges')
      ? '<div class="cs-vit"><span class="cs-statline-label">Surges</span><span class="cs-vit-v">' + num(data, 'surges', 0) + '</span></div>'
      : '';

    return '<div class="cs-vitals">' +
      '<div class="cs-vit">' + stamina + '</div>' +
      '<div class="cs-vit">' + rec + '</div>' +
      '<div class="cs-vit">' + hr + '</div>' + surges +
    '</div>';
  }

  function rCharacteristics(def, data) {
    var stats = ['might', 'agility', 'reason', 'intuition', 'presence'];
    var labels = { might: 'Might', agility: 'Agility', reason: 'Reason', intuition: 'Intuition', presence: 'Presence' };
    var cells = stats.map(function (s) {
      var v = num(data, s, 0);
      var sign = v > 0 ? '+' : '';
      var tone = v > 0 ? ' cs-stat-positive' : (v < 0 ? ' cs-stat-negative' : ' cs-stat-zero');
      return '<div class="cs-stat' + tone + '">' +
        '<div class="cs-stat-label">' + labels[s] + '</div>' +
        '<div class="cs-stat-value">' + sign + v + '</div>' +
      '</div>';
    }).join('');
    return '<div class="cs-stat-row">' + cells + '</div>';
  }

  // rCombat is the COMBAT panel: the static combat-reference scalars (Speed /
  // Stability / Disengage / Size), the potency thresholds, and current
  // conditions. Live combat STATE (initiative / in-combat / round) is NOT shown
  // here — Draw Steel uses alternating activation (no initiative), and turn order
  // lives on the Character viewer page, not the reference sheet.
  function rCombat(def, data) {
    var chip = function (label, key) {
      var v = f(data, key, null);
      var val = (v == null || v === '') ? '–' : esc(String(scalar(v)));
      return '<div class="cs-chip"><span class="cs-chip-label">' + esc(label) + '</span>' +
        '<span class="cs-chip-value">' + val + '</span></div>';
    };
    // chips: static combat-relevant scalars. Disengage/Size/Save render only when synced.
    var chipList = chip('Speed', 'speed') + chip('Stability', 'stability');
    if (isNum(data, 'disengage') || f(data, 'disengage', '') !== '') chipList += chip('Disengage', 'disengage');
    if (f(data, 'size', '') !== '') chipList += chip('Size', 'size');
    // Save (roll ≥ threshold to end an effect) — how sticky conditions are on this hero.
    if (isNum(data, 'save_threshold')) {
      var sbl = saveBonusLine(data);
      chipList += '<div class="cs-chip"><span class="cs-chip-label">Save</span>' +
        '<span class="cs-chip-value">' + saveText(data) + (sbl ? ' <small>' + sbl + '</small>' : '') + '</span></div>';
    }
    var chips = '<div class="cs-chip-row">' + chipList + '</div>';

    // Movement modes (fly / climb / swim / burrow / teleport / hover) — dictates
    // terrain & line-of-effect design. Plain "walk" is the default, omitted here.
    var modes = parseStrList(f(data, 'movement_types', '')).map(function (m) { return String(m).toLowerCase(); });
    var special = modes.filter(function (m) { return m && m !== 'walk'; });
    var moveHtml = '';
    if (special.length || num(data, 'movement_hover', 0)) {
      var badges = special.map(function (m) { return '<span class="cs-move-mode">' + esc(humanizeId(m)) + '</span>'; });
      if (num(data, 'movement_hover', 0)) badges.push('<span class="cs-move-mode">Hover</span>');
      moveHtml = '<div class="cs-move-modes"><span class="cs-statline-label">Movement</span>' + badges.join('') + '</div>';
    }

    // Potency strip (weak / average / strong) — the derived thresholds an
    // ability's potency checks compare against. Compact, only when present.
    var potency = '';
    if (isNum(data, 'potency_weak') || isNum(data, 'potency_average') || isNum(data, 'potency_strong')) {
      var pot = function (lbl, key) {
        return '<span class="cs-pot"><span class="cs-pot__k">' + lbl + '</span>' +
          '<span class="cs-pot__v">' + (isNum(data, key) ? num(data, key, 0) : '–') + '</span></span>';
      };
      potency = '<div class="cs-pot-strip"><span class="cs-pot-strip__label">Potency</span>' +
        pot('Weak', 'potency_weak') + pot('Avg', 'potency_average') + pot('Strong', 'potency_strong') + '</div>';
    }

    // conditions: status ids from actor.statuses (or {name,severity} objects).
    var conds = parseJson(f(data, 'conditions_json', ''), []);
    var pills;
    if (Array.isArray(conds) && conds.length) {
      pills = '<div class="cs-cond-row">' + conds.map(function (c) {
        var raw = (c && (c.name || c)) || '';
        var sev = (c && c.severity) || '';
        var cls = 'cs-cond';
        if (/bleed|burn|dam|poison/i.test(raw + ' ' + sev)) cls += ' cs-cond--danger';
        else if (/slow|weak|daz|frighten|restrain|prone|grab|taunt/i.test(raw + ' ' + sev)) cls += ' cs-cond--warn';
        return '<span class="' + cls + '">' + esc(humanizeId(raw)) + '</span>';
      }).join('') + '</div>';
    } else {
      pills = ph('No conditions.');
    }
    return chips + moveHtml + potency + pills;
  }
  // toDamageEntries tolerates every shape immunities/weaknesses can sync as: an
  // array, a JSON string, a CSV/plain string, a bare number (a blanket "all"),
  // or a per-type object { fire: 5, all: 0, … } → [{type,value}] (drops zeros).
  function toDamageEntries(v) {
    if (v == null || v === '' || v === 0) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'number') return [{ type: 'All', value: v }];
    if (typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) {
        var val = v[k];
        if (val != null && val !== 0 && val !== '') out.push({ type: humanizeId(k), value: val });
      });
      return out;
    }
    var s = String(v).trim();
    if (!s) return [];
    if (s.charAt(0) === '[' || s.charAt(0) === '{') { var p = parseJson(s, null); if (p) return toDamageEntries(p); }
    return s.split(/[,;]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function rDamage(def, data) {
    var imm = toDamageEntries(f(data, 'immunities', ''));
    var weak = toDamageEntries(f(data, 'weaknesses', ''));

    var rowFor = function (entry) {
      if (entry == null) return '';
      if (typeof entry === 'string') return esc(entry);
      var type = entry.type ? esc(String(entry.type)) : '';
      var value = (entry.value != null && entry.value !== '') ? ' ' + esc(String(entry.value)) : '';
      return (type + value).trim();
    };

    var immHtml = (imm && imm.length)
      ? '<div class="cs-damage-row"><div class="cs-damage-label">Immunities</div><div class="cs-damage-list">' +
          imm.map(function (e) { return '<span class="cs-chip cs-chip-pill">' + rowFor(e) + '</span>'; }).join('') +
        '</div></div>'
      : '';
    var weakHtml = (weak && weak.length)
      ? '<div class="cs-damage-row"><div class="cs-damage-label">Weaknesses</div><div class="cs-damage-list">' +
          weak.map(function (e) { return '<span class="cs-chip cs-chip-pill cs-chip-warn">' + rowFor(e) + '</span>'; }).join('') +
        '</div></div>'
      : '';

    // Condition immunities — which statuses are wasted on this hero (a DM
    // building a control-focused monster wants to know in advance).
    var statusImm = parseStrList(f(data, 'status_immunities', ''));
    var statusHtml = statusImm.length
      ? '<div class="cs-damage-row"><div class="cs-damage-label">Cond. Immunities</div><div class="cs-damage-list">' +
          statusImm.map(function (s) { return '<span class="cs-chip cs-chip-pill">' + esc(humanizeId(s)) + '</span>'; }).join('') +
        '</div></div>'
      : '';

    return (immHtml + weakHtml + statusHtml) || ph('No immunities or weaknesses.');
  }

  // humanizeId turns a Foundry id ("handleAnimals", "criminalUnderworld",
  // "pickLock") into a display label ("Handle Animals", …): split camelCase,
  // then Title-case each word. Used for skills, conditions, and damage types.
  function humanizeId(id) {
    var s = String(id == null ? '' : id).replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return s.replace(/\b\w/g, function (m) { return m.toUpperCase(); }).trim();
  }

  // ── Skills (grouped by the five Draw Steel skill groups, like the sheet) ──
  var SKILL_GROUPS = [
    { key: 'crafting', label: 'Crafting', ids: ['alchemy', 'architecture', 'blacksmithing', 'carpentry', 'cooking', 'fletching', 'forgery', 'jewelry', 'mechanics', 'tailoring'] },
    { key: 'exploration', label: 'Exploration', ids: ['climb', 'drive', 'endurance', 'gymnastics', 'heal', 'jump', 'lift', 'navigate', 'ride', 'swim'] },
    { key: 'interpersonal', label: 'Interpersonal', ids: ['brag', 'empathize', 'flirt', 'gamble', 'handleAnimals', 'interrogate', 'intimidate', 'lead', 'lie', 'music', 'perform', 'persuade', 'readPerson'] },
    { key: 'intrigue', label: 'Intrigue', ids: ['alertness', 'concealObject', 'disguise', 'eavesdrop', 'escapeArtist', 'hide', 'pickLock', 'pickPocket', 'sabotage', 'search', 'sneak', 'track'] },
    { key: 'lore', label: 'Lore', ids: ['culture', 'criminalUnderworld', 'history', 'magic', 'monsters', 'nature', 'psionics', 'religion', 'rumors', 'society', 'strategy', 'timescape'] }
  ];
  // group lookup: skill id → group key (so a skill the catalog doesn't know still
  // lands in an "Other" bucket rather than vanishing).
  var SKILL_TO_GROUP = (function () {
    var m = {};
    SKILL_GROUPS.forEach(function (g) { g.ids.forEach(function (id) { m[id.toLowerCase()] = g.key; }); });
    return m;
  })();

  // rSkills renders the hero's trained skills as compact chips grouped by the
  // five DS skill groups — the official sheet's organization, not a flat dump.
  // A skill is a plain id string in skills_json (a Foundry Set → array).
  function rSkills(def, data) {
    var skills = parseJson(f(data, 'skills_json', ''), []);
    var langs = parseStrList(f(data, 'languages_json', ''));
    var html = '';

    if (Array.isArray(skills) && skills.length) {
      var buckets = {};
      skills.forEach(function (s) {
        var id = String(s == null ? '' : s);
        var gk = SKILL_TO_GROUP[id.toLowerCase()] || 'other';
        (buckets[gk] = buckets[gk] || []).push(id);
      });
      var skillTip = function (id) {
        var d = skillDefs && skillDefs[String(id).toLowerCase()];
        return (d && d.description) ? ' data-tip="' + escAttr(d.description) + '" tabindex="0"' : '';   // M-4
      };
      var groupOut = function (key, label, cls) {
        var list = buckets[key];
        if (!list || !list.length) return '';
        var chips = list.map(function (id) {
          return '<span class="cs-skill' + (cls || '') + '"' + skillTip(id) + '>' + esc(humanizeId(id)) + '</span>';
        }).join('');
        return '<div class="cs-skill-grp"><div class="cs-skill-grp__label">' + esc(label) + '</div>' +
          '<div class="cs-skill-list">' + chips + '</div></div>';
      };
      html += SKILL_GROUPS.map(function (g) { return groupOut(g.key, g.label); }).join('');
      if (buckets.other) html += groupOut('other', 'Other');
    }

    if (langs.length) {
      html += '<div class="cs-skill-grp"><div class="cs-skill-grp__label">Languages</div>' +
        '<div class="cs-skill-list">' + langs.map(function (l) {
          return '<span class="cs-skill cs-skill--lang">' + esc(humanizeId(l)) + '</span>';
        }).join('') + '</div></div>';
    }

    return html || ph('No trained skills.');
  }

  // rKit renders the equipped kit's mechanical bonuses as a compact stat box:
  // the melee/ranged damage tier mini-ladder + the flat bonus chips. Reads the
  // kit projection (kitObject: one kit, or a tactician's two). Distinct from
  // the ability cards — a kit is reference stats, not a clickable action.
  function rKit(def, data) {
    var k = kitObject(data);
    if (!k) return ph(noKitNote(data) || (kitNumbersPending(data) ? kitNoNumbers(data) : 'No kit equipped.'));

    var has = function (v) { return v != null && v !== '' && v !== 0; };
    // H-2: escape the non-numeric branch — kit_details_json values are
    // user-authored and 'v > 0' is false for a string, so String(v) would
    // otherwise reach element content raw. (v > 0 implies a number, so '+' + v
    // is inherently safe.)
    var fmt = function (v) { return (v == null || v === '') ? '–' : (v > 0 ? '+' + v : esc(String(v))); };

    // damage tier mini-ladder (melee / ranged rows × T1/T2/T3) — only if any set.
    var dmgRows = '';
    [['Melee', 'melee'], ['Ranged', 'ranged']].forEach(function (pair) {
      var p = pair[1];
      var t1 = k[p + 'DamageT1'], t2 = k[p + 'DamageT2'], t3 = k[p + 'DamageT3'];
      var dist = k[p + 'Distance'];
      if (!(has(t1) || has(t2) || has(t3) || has(dist))) return;
      dmgRows += '<div class="cs-kit-row">' +
        '<span class="cs-kit-row__k">' + pair[0] + (has(dist) ? ' <span class="cs-kit-dist">' + esc(String(dist)) + '</span>' : '') + '</span>' +
        '<span class="cs-kit-tiers"><span>' + fmt(t1) + '</span><span>' + fmt(t2) + '</span><span>' + fmt(t3) + '</span></span>' +
      '</div>';
    });
    var dmg = dmgRows
      ? '<div class="cs-kit-dmg"><div class="cs-kit-dmg__head"><span>Damage</span><span class="cs-kit-tierhead"><span>≤11</span><span>12–16</span><span>17+</span></span></div>' + dmgRows + '</div>'
      : '';

    // flat bonus chips (stability / speed / stamina / disengage).
    var bonuses = [['Stability', 'stability'], ['Speed', 'speed'], ['Stamina', 'stamina'], ['Disengage', 'disengage']]
      .filter(function (b) { return has(k[b[1]]); })
      .map(function (b) {
        return '<div class="cs-chip"><span class="cs-chip-label">' + b[0] + '</span>' +
          '<span class="cs-chip-value">' + fmt(k[b[1]]) + '</span></div>';
      }).join('');
    var bonusHtml = bonuses ? '<div class="cs-chip-row">' + bonuses + '</div>' : '';

    var name = k.name ? '<div class="cs-kit-name">' + esc(String(k.name)) + '</div>' : '';
    return name + dmg + bonusHtml || ph('No kit details.');
  }
  // ── Abilities: bare master–detail ─────────────────────────────────────────
  // A grouped list (master rail) + a detail pane. Clicking a row fills the pane
  // with an even-smaller BARE card; hovering the card lifts+glows; clicking it
  // grows the two-section big card (① rules ② "For <hero>" odds). Monochrome
  // with a single violet accent. Design contract: docs/CHARACTER-SHEET-DESIGN.md.
  //
  // rAbilities emits ONLY the static shell (rail rows + a resting pane). The
  // pane is populated imperatively by attachInteractions (which closes over the
  // ability array + entity data), so selection state lives in the DOM and the
  // box renderer stays a pure function of (def, data).

  var GROUP_ORDER = ['signature', 'heroic', 'maneuver'];
  var GROUP_LABELS = { signature: 'Signature', heroic: 'Heroic', maneuver: 'Other' };
  var CHAR_LABELS = { might: 'Might', agility: 'Agility', reason: 'Reason', intuition: 'Intuition', presence: 'Presence' };

  // groupOf buckets a Draw Steel ability into the three list groups. Categories
  // (signature/heroic/freeStrike/villain) and a heroic-resource cost decide it;
  // everything else (maneuvers, free strikes, moves, utility actions) is the
  // dimmed "Other" bucket. Tolerates sparse data.
  function groupOf(a) {
    var c = String((a && a.category) || '').toLowerCase();
    if (c === 'signature') return 'signature';
    if (c === 'heroic') return 'heroic';
    if (Number(a && a.cost) > 0) return 'heroic';
    return 'maneuver';
  }

  // The sheet's face lists abilities by when they are used. Foundry's
  // system.type names it (main, maneuver, freeManeuver, move, triggered,
  // freeTriggered; "action" is Chronicle's own word for main) and a free strike
  // is told apart by its category. A type the sheet does not know falls back to
  // what the ability is: signature, heroic or rolled abilities are main actions,
  // the rest maneuvers. Moves share the Maneuver heading.
  var ACTION_ORDER = ['main', 'maneuver', 'triggered', 'free'];
  var ACTION_LABELS = { main: 'Main action', maneuver: 'Maneuver', triggered: 'Triggered', free: 'Free strike' };

  function actionKind(a) {
    var cat = String((a && a.category) || '').toLowerCase();
    var t = String((a && a.type) || '').toLowerCase();
    if (cat === 'freestrike') return 'free';
    if (t.indexOf('trigger') !== -1) return 'triggered';
    if (t === 'main' || t === 'action') return 'main';
    if (t === 'maneuver' || t === 'freemaneuver' || t === 'move' || t === 'free') return 'maneuver';
    var g = groupOf(a);
    return (g === 'signature' || g === 'heroic' || (Array.isArray(a && a.powerRollChars) && a.powerRollChars.length)) ? 'main' : 'maneuver';
  }

  // What every hero can do, by name, from the Heroes book's common abilities
  // (data/abilities.json, category "common"). The face lists a hero's own
  // abilities first and keeps these together after them.
  var COMMON_ABILITIES = ['advance', 'aid attack', 'catch breath', 'charge', 'defend', 'disengage', 'escape grab',
    'grab', 'heal', 'hide', 'knockback', 'make or assist a test', 'ride', 'search for hidden creatures', 'stand up',
    'use consumable'];
  function isCommonAbility(a) {
    if (!a || Number(a.cost) > 0) return false;
    var c = String(a.category || '').toLowerCase();
    if (c === 'signature' || c === 'heroic' || c === 'freestrike') return false;
    return COMMON_ABILITIES.indexOf(String(a.name || '').trim().toLowerCase()) !== -1;
  }

  function charLabel(k) {
    var key = String(k || '').toLowerCase();
    return CHAR_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '');
  }

  function firstName(name) {
    return String(name || '').split(/[\s,]+/)[0] || 'this hero';
  }

  function rAbilities(def, data) {
    var abilities = parseAbilities(data);
    if (!abilities.length) return ph('No abilities yet.');

    var groups = { signature: [], heroic: [], maneuver: [] };
    abilities.forEach(function (a, idx) { groups[groupOf(a)].push({ a: a, idx: idx }); });

    // Open on Signature, or the first group that has anything.
    var active = GROUP_ORDER.filter(function (g) { return groups[g].length; })[0] || 'signature';
    if (groups.signature.length) active = 'signature';

    var tabs = GROUP_ORDER.map(function (g) {
      var on = g === active;
      return '<button type="button" role="tab" class="ds-tab' + (on ? ' ds-tab--on' : '') + '" id="ds-tab-' + g + '"' +
        ' aria-selected="' + (on ? 'true' : 'false') + '" tabindex="' + (on ? '0' : '-1') + '" data-ds-tab="' + g + '">' +
        esc(GROUP_LABELS[g]) + ' <em>' + groups[g].length + '</em></button>';
    }).join('');

    // A long list gets a filter; it narrows the open tab only.
    var many = abilities.length >= 10;

    var rail = GROUP_ORDER.map(function (g) {
      var list = groups[g];
      // within a group, order by heroic-resource cost ascending (the flat index
      // stays attached to each entry, so selection lookups are unaffected).
      list.sort(function (x, y) { return (Number(x.a.cost) || 0) - (Number(y.a.cost) || 0); });
      var rows = list.length
        ? list.map(function (it) { return railRow(it.a, it.idx, g); }).join('')
        : '<div class="ds-rail__empty">None yet.</div>';
      return '<div class="ds-ab-grp ds-ab-grp--' + g + (g === active ? '' : ' ds-ab-grp--off') + '" data-ds-grp="' + g + '">' +
        '<div class="ds-ab-grp__rows">' + rows + '</div>' +
      '</div>';
    }).join('');

    var tools = many
      ? '<div class="ds-rail__tools"><input type="text" class="ds-rail__filter" data-ds-filter' +
          ' placeholder="Filter abilities…" aria-label="Filter abilities" autocomplete="off"></div>'
      : '';

    return '<div class="ds-tabs" role="tablist" aria-label="Ability groups">' + tabs + '</div>' +
      '<div class="ds-md">' +
      '<div class="ds-rail" role="listbox" aria-label="Abilities">' +
        tools + rail +
        '<div class="ds-rail__empty" data-ds-no-match hidden>No matching abilities.</div>' +
      '</div>' +
      '<div class="ds-pane" data-ds-pane>' + paneEmptyHtml() + '</div>' +
    '</div>';
  }

  // railRow — one plain master-list entry: name + (heroic) cost number. A native
  // <button> so Enter/Space select it for free. Maneuvers are dimmed.
  function railRow(a, idx, g) {
    var costN = Number(a && a.cost);
    var cost = (g !== 'maneuver' && costN > 0)
      ? '<span class="ds-li__c">' + esc(String(costN)) + '</span>' : '';
    return '<button type="button" class="ds-li' + (g === 'maneuver' ? ' ds-li--dim' : '') + '"' +
        ' role="option" aria-selected="false" data-ds-ability="' + idx + '">' +
      '<span class="ds-li__nm">' + esc((a && a.name) || 'Untitled') + '</span>' + cost +
    '</button>';
  }

  function paneEmptyHtml() {
    return '<div class="ds-pane__empty">' +
      '<div class="ds-pane__empty-t">Select an ability</div>' +
      '<div class="ds-pane__empty-d">Pick one on the left to see its card and tiers.</div>' +
    '</div>';
  }
  // slugify normalizes a name to a comparable slug ("Sword and Board" →
  // "sword-and-board") for matching a feature against its origin.
  function slugify(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // FEATURES FRAMEWORK
  // ------------------
  // Draw Steel stores class/ancestry/kit/culture/career features all as generic
  // `feature` items, and a feature does NOT record which item granted it
  // (system.source is the publication book, not the origin). So we can't trust a
  // single field. Instead we classify defensively: match each feature's rules-id
  // (_dsid) / name against the hero's KNOWN origin names (class/ancestry/kit/…,
  // which we already sync) and bucket it there; anything we can't place lands in
  // a generic group. If nothing classifies, we render ONE flat "Features" list
  // rather than fake groups. When live data shows which signal actually carries
  // the origin, the classifier tightens — but it already works, ungrouped at worst.
  var FEATURE_ORIGINS = [
    { key: 'class', label: 'Class', field: 'class' },
    { key: 'subclass', label: 'Subclass', field: 'subclass' },
    { key: 'ancestry', label: 'Ancestry', field: 'ancestry' },
    { key: 'culture', label: 'Culture', field: 'culture' },
    { key: 'career', label: 'Career', field: 'career' },
    { key: 'kit', label: 'Kit', field: 'kit' }
  ];
  var FEATURE_GROUP_ORDER = ['class', 'subclass', 'ancestry', 'culture', 'career', 'kit', 'other'];
  var FEATURE_GROUP_LABELS = { class: 'Class', subclass: 'Subclass', ancestry: 'Ancestry', culture: 'Culture', career: 'Career', kit: 'Kit', other: 'Features' };

  // classifyFeature picks an origin key by looking for an origin's slug or name
  // inside the feature's _dsid + name. Specific origins are tried first.
  function classifyFeature(ft, origins) {
    var hay = (String((ft && ft.dsid) || '') + ' ' + String((ft && ft.name) || '')).toLowerCase();
    for (var i = 0; i < origins.length; i++) {
      var o = origins[i];
      if ((o.slug && hay.indexOf(o.slug) !== -1) || (o.lname && hay.indexOf(o.lname) !== -1)) return o.key;
    }
    return 'other';
  }

  // renderFeature — a native <details> accordion (name + level → description on
  // expand) so a long feature list collapses with zero JS. Flat row when there's
  // no description to reveal.
  function renderFeature(ft) {
    ft = featureOf(ft);
    var name = esc((ft && ft.name) || 'Feature');
    var lvl = (ft && ft.level) ? '<span class="cs-tag cs-tag-level">L' + esc(String(ft.level)) + '</span>' : '';
    var descTxt = cleanFoundryText(ft && ft.description);
    if (descTxt) {
      return '<details class="cs-feature"><summary class="cs-feature__sum">' +
        '<span class="cs-feature-name">' + name + '</span>' + lvl +
        '<span class="cs-feature__caret" aria-hidden="true">&#9662;</span>' +
      '</summary><div class="cs-feature-desc">' + refSynced(descTxt) + '</div></details>';
    }
    return '<div class="cs-feature cs-feature--flat"><span class="cs-feature-name">' + name + '</span>' + lvl + '</div>';
  }

  function featureGroupHtml(label, list) {
    if (!list || !list.length) return '';
    return '<div class="cs-feature-group">' +
      '<h4 class="cs-feature-group-title">' + esc(label) + '</h4>' +
      '<div class="cs-feature-list">' + list.map(renderFeature).join('') + '</div>' +
    '</div>';
  }

  function rFeatures(def, data) {
    var feats = parseJson(f(data, 'features_json', ''), []);
    // Perks (build choices) + Titles (aspirational progression) are their own
    // Foundry item types, rendered as extra groups after the origin features.
    var extra = featureGroupHtml('Perks', parseJson(f(data, 'perks_json', ''), [])) +
      featureGroupHtml('Titles', parseJson(f(data, 'titles_json', ''), []));

    if (Array.isArray(feats) && feats.length) {
      // build the origin matchers from the hero's known identity.
      var origins = FEATURE_ORIGINS.map(function (o) {
        var nm = f(data, o.field, '');
        return { key: o.key, lname: String(nm).toLowerCase(), slug: slugify(nm) };
      }).filter(function (o) { return o.lname; });

      var buckets = {};
      feats.forEach(function (ft) {
        var g = classifyFeature(ft, origins);
        (buckets[g] = buckets[g] || []).push(ft);
      });

      // If we couldn't confidently place ANY feature, show one flat list instead
      // of a misleading lone "Features" group header.
      var placed = FEATURE_GROUP_ORDER.filter(function (k) { return k !== 'other' && buckets[k]; });
      if (!placed.length) {
        return '<div class="cs-feature-list">' + feats.map(renderFeature).join('') + '</div>' + extra;
      }
      return FEATURE_GROUP_ORDER.map(function (k) {
        return featureGroupHtml(FEATURE_GROUP_LABELS[k], buckets[k]);
      }).join('') + extra;
    }

    // No origin/class features synced yet — still show Perks/Titles if present,
    // otherwise a placeholder.
    return extra || ph('No features yet.');
  }

  function rProgression(def, data) {
    var entries = [
      { label: 'XP', key: 'xp' },
      { label: 'Victories', key: 'victories' },
      { label: 'Renown', key: 'renown' },
      { label: 'Wealth', key: 'wealth' }
    ];
    // always render the chips; unset values show "–" so the section's structure
    // is visible even on a fresh hero. (Project Points → the Projects item type,
    // handled separately — not a hero scalar.)
    var chips = entries.map(function (e) {
      var v = f(data, e.key, null);
      var val = (v == null || v === '') ? '–' : esc(String(v));
      return '<div class="cs-chip"><span class="cs-chip-label">' + esc(e.label) + '</span>' +
        '<span class="cs-chip-value">' + val + '</span></div>';
    }).join('');
    return '<div class="cs-chip-row">' + chips + '</div>';
  }

  // Treasures = Draw Steel's magic-item system (consumable / trinket / leveled /
  // artifact). They change what a hero can DO in a fight, so they belong on a
  // DM-reference sheet. Grouped by category; each a <details> accordion.
  var TREASURE_CATS = [
    { key: 'leveled', label: 'Leveled Treasures' },
    { key: 'trinket', label: 'Trinkets' },
    { key: 'consumable', label: 'Consumables' },
    { key: 'artifact', label: 'Artifacts' }
  ];
  function renderTreasure(t) {
    var name = esc((t && t.name) || 'Treasure');
    var ech = (t && t.echelon) ? '<span class="cs-tag cs-tag-level">E' + esc(String(t.echelon)) + '</span>' : '';
    var qN = Number(t && t.quantity);
    var qty = (qN > 1) ? '<span class="cs-treasure__qty">&times;' + qN + '</span>' : '';
    var kws = (Array.isArray(t && t.keywords) && t.keywords.length)
      ? '<div class="cs-treasure__kws">' + t.keywords.map(function (k) { return esc(String(k)); }).join(' &middot; ') + '</div>' : '';
    var desc = cleanFoundryText(t && t.description);
    if (desc) {
      return '<details class="cs-feature"><summary class="cs-feature__sum">' +
        '<span class="cs-feature-name">' + name + '</span>' + ech + qty +
        '<span class="cs-feature__caret" aria-hidden="true">&#9662;</span></summary>' +
        kws + '<div class="cs-feature-desc">' + refSynced(desc) + '</div></details>';
    }
    return '<div class="cs-feature cs-feature--flat"><span class="cs-feature-name">' + name + '</span>' + ech + qty + '</div>';
  }
  function renderTreasures(list) {
    var buckets = {};
    list.forEach(function (t) { var c = String((t && t.category) || 'other').toLowerCase(); (buckets[c] = buckets[c] || []).push(t); });
    var grp = function (label, b) {
      return '<div class="cs-feature-group"><h4 class="cs-feature-group-title">' + esc(label) +
        '</h4><div class="cs-feature-list">' + b.map(renderTreasure).join('') + '</div></div>';
    };
    var html = TREASURE_CATS.map(function (c) { return buckets[c.key] && buckets[c.key].length ? grp(c.label, buckets[c.key]) : ''; }).join('');
    Object.keys(buckets).forEach(function (k) {
      if (!TREASURE_CATS.some(function (c) { return c.key === k; })) html += grp(humanizeId(k), buckets[k]);
    });
    return html;
  }

  function rInventory(def, data) {
    var out = '';
    var treasures = parseJson(f(data, 'treasures_json', ''), []);
    if (Array.isArray(treasures) && treasures.length) out += renderTreasures(treasures);

    var items = invItems(data);
    if (items.length) {
      var cid = data.campaignId;
      var rows = items.map(function (it) {
        var entity = it.entity || it;
        var name = esc(entity.name || 'Item');
        var qty = (it.metadata && it.metadata.quantity) ? ' &times; ' + esc(String(it.metadata.quantity)) : '';
        var equipped = (it.metadata && it.metadata.equipped) ? ' <span class="cs-tag">equipped</span>' : '';
        var href = (entity.id && cid) ? '/campaigns/' + cid + '/entities/' + entity.id : '';
        var label = href ? '<a class="cs-inventory-link" href="' + escAttr(href) + '">' + name + '</a>' : name;   // L-2
        return '<li class="cs-inventory-item">' + label + qty + equipped + '</li>';
      }).join('');
      out += '<ul class="cs-inventory-list">' + rows + '</ul>';
    }
    return out || ph('Empty.');
  }

  // rNotes renders the Background section as a TEASER + "Read full story" — the
  // full prose opens in the reading-view overlay (openReadingView). Large lore
  // shouldn't accordion-shove the sheet; it gets its own typeset page instead.
  function rNotes(def, data) {
    // Backstory is stored under `backstory` (the manifest field synced from Foundry
    // system.biography.value); older payloads used `notes`, so fall back to it.
    var notes = f(data, 'backstory', '') || f(data, 'notes', '');
    if (!notes) return ph('No backstory yet.');
    return '<div class="cs-bg">' +
      '<p class="cs-bg__teaser">' + esc(teaser(cleanFoundryText(notes), 180)) + '</p>' +
      '<button type="button" class="cs-bg__read" data-cs-read-story>Read full story &rsaquo;</button>' +
    '</div>';
  }

  // rGmLore renders GM-only notes. Scheduled ONLY when data.isGm (the buildSchema
  // gate), so it never reaches a player; rendered inline (not the reading overlay).
  function rGmLore(def, data) {
    var notes = cleanFoundryProse(f(data, 'gm_notes', ''));
    if (!notes) return ph('No GM notes.');
    return '<div class="cs-gmlore">' + refText(notes) + '</div>';
  }

  // teaser flattens {@cat term|disp} tokens to plain words, collapses whitespace,
  // and trims to ~n chars on a word boundary for the Background preview line.
  function teaser(s, n) {
    s = String(s).replace(/\{@\w+\s+([^|}]+)(?:\|([^}]+))?\}/g, function (_m, term, disp) { return (disp || term).trim(); });
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length <= n) return s;
    var cut = s.slice(0, n), sp = cut.lastIndexOf(' ');
    if (sp > n * 0.6) cut = cut.slice(0, sp);
    return cut + '…';
  }

  // readingIsDark picks the reading-view palette (parchment vs ink-blue) by the
  // page background's luminance, so the lore page tracks Chronicle's light/dark
  // theme without needing to know the theme toggle's mechanism.
  function readingIsDark() {
    var c = (Chronicle.surface && Chronicle.surface.cssVar) ? Chronicle.surface.cssVar('--color-bg-primary', '') : '';
    if (!c) { try { c = getComputedStyle(document.body).backgroundColor; } catch (e) { c = ''; } }
    c = String(c).trim();
    var r, g, b, m;
    if (c.charAt(0) === '#') {
      if (c.length === 4) { r = parseInt(c.charAt(1) + c.charAt(1), 16); g = parseInt(c.charAt(2) + c.charAt(2), 16); b = parseInt(c.charAt(3) + c.charAt(3), 16); }
      else { r = parseInt(c.substr(1, 2), 16); g = parseInt(c.substr(3, 2), 16); b = parseInt(c.substr(5, 2), 16); }
    } else if ((m = c.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/))) { r = +m[1]; g = +m[2]; b = +m[3]; }
    else { return false; }
    if (isNaN(r) || isNaN(g) || isNaN(b)) return false;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45;
  }

  // renderReadingView builds the lore page node (eyebrow + serif title + drop-cap
  // body) with its Back control wired to pop the overlay.
  function renderReadingView(title, prose) {
    var node = document.createElement('div');
    node.className = 'cs-reading';
    node.innerHTML =
      '<button type="button" class="cs-reading__back" data-cs-reading-back>&lsaquo; Back to sheet</button>' +
      '<div class="cs-reading__eyebrow">Background</div>' +
      '<h1 class="cs-reading__title">' + esc(title || 'Background') + '</h1>' +
      '<div class="cs-reading__body">' + refSynced(cleanFoundryProse(prose)) + '</div>';
    var back = node.querySelector('[data-cs-reading-back]');
    if (back) back.addEventListener('click', function () { Chronicle.surface.overlay.pop(); });
    return node;
  }

  // openReadingView pushes the lore page as a full overlay, themed light/dark.
  // The page dims behind it; Escape / backdrop / Back all return to the sheet.
  function openReadingView(title, prose) {
    if (!prose || !Chronicle.surface || !Chronicle.surface.overlay) return;
    Chronicle.surface.overlay.push(renderReadingView(title, prose), {
      transition: 'scale-fade',
      label: title || 'Background',
      panelClass: 'cs-overlay__panel--reading' + (readingIsDark() ? ' cs-reading-dark' : '')
    });
  }

  // ── ability text/label helpers ────────────────────────────────────────────

  // htmlToText flattens Foundry HTML fields (effect.before/after) to plain text:
  // strips tags, decodes the common entities, collapses whitespace. The result
  // is then re-escaped + {@…}-resolved by refText, so it's render-safe.
  function htmlToText(h) {
    if (!h) return '';
    return decodeEntities(String(h).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  }

  // decodeEntities turns the entities editors and Foundry write (numeric, and the
  // named quotes and dashes) back into characters, so the later escape shows
  // "can't" rather than "can&rsquo;t". &amp; goes last so "&amp;lt;" stays "&lt;".
  var NAMED_ENTITIES = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: '\u2018', rsquo: '\u2019',
    ldquo: '\u201C', rdquo: '\u201D', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', times: '\u00D7',
    minus: '\u2212', frac12: '\u00BD', deg: '\u00B0', middot: '\u00B7', bull: '\u2022', copy: '\u00A9' };
  function decodeEntities(s) {
    return String(s)
      .replace(/&#(\d{1,7});/g, function (m, n) { var c = +n; return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
      .replace(/&#x([0-9a-f]{1,6});/gi, function (m, n) { var c = parseInt(n, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
      .replace(/&([a-z][a-z0-9]*);/gi, function (m, n) { return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, n) ? NAMED_ENTITIES[n] : m; })
      .replace(/&amp;/g, '&');
  }

  // stripEnrichers removes Foundry rich-text enrichers that arrive raw in synced
  // ability/feature/biography text and would otherwise show as literal junk:
  //   [[/surge 1]]                       → "surge 1"   (bare command)
  //   [[lookup @hero.victories]]{your …} → "your …"    (labeled)
  //   @UUID[Item.x]{Falchion}            → "Falchion"  (document link)
  // Labeled forms keep the display label; bare forms keep the cleaned command
  // (drop a leading "/", the "lookup" keyword, and @path tokens).
  function stripEnrichers(s) {
    return String(s == null ? '' : s)
      .replace(/@[A-Za-z]+\[[^\]]*\]\{([^}]*)\}/g, '$1')
      .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, '$1')
      .replace(/\[\[([^\]]*)\]\]/g, function (_m, inner) {
        return String(inner).replace(/^\s*\//, '').replace(/\blookup\b/g, '')
          .replace(/@[\w.]+/g, '').replace(/\s+/g, ' ').trim();
      })
      .replace(/@(?:UUID|Compendium|Embed|Item|Actor|JournalEntry|RollTable|Scene|Macro)\[[^\]]*\]/g, '');
  }

  // cleanFoundryText — inline-safe plain text from a synced rich field: strip
  // tags + decode entities (htmlToText) THEN strip enrichers. Use for chips,
  // cards, and teasers.
  function cleanFoundryText(h) {
    return stripEnrichers(htmlToText(h)).replace(/\s+/g, ' ').trim();
  }

  // cleanFoundryProse — like cleanFoundryText but PRESERVES paragraph breaks
  // (block close-tags / <br> → newlines) for the reading-view lore page, which
  // renders white-space:pre-wrap. Use for full backstory / long descriptions.
  function cleanFoundryProse(h) {
    if (!h) return '';
    var s = String(h)
      .replace(/<\/(p|div|h[1-6]|ul|ol)>/gi, '\n\n').replace(/<\/li>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\u2022 ')
      .replace(/<[^>]+>/g, '');
    return stripEnrichers(decodeEntities(s)).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
  }

  function powerRollChars(a) {
    var cs = a && a.powerRollChars;
    return Array.isArray(cs) ? cs.filter(Boolean) : [];
  }
  function powerRollLabel(a) {
    var cs = powerRollChars(a).map(charLabel).filter(Boolean);
    return cs.length ? cs.join(' or ') : '';
  }

  // distanceLabel / targetLabel humanize the Foundry distance/target shapes into
  // a short phrase (e.g. "Ranged 10", "1 creature"). Best-effort + defensive.
  function distanceLabel(a) {
    if (!a) return '';
    var t = String(a.distanceType || '').toLowerCase();
    var d = (a.distance != null && a.distance !== '') ? a.distance : '';
    if (!t && d === '') return '';
    if (t === 'self') return 'Self';
    var d2 = a.distanceSecondary, d3 = a.distanceTertiary;
    // Area and two-range shapes read the way the rules print them.
    if (t === 'meleeranged') return ('Melee ' + d + (d2 ? ' or ranged ' + d2 : '')).trim();
    if (t === 'cube' && d !== '') return d + ' cube' + (d2 ? ' within ' + d2 : '');
    if (t === 'wall' && d !== '') return d + ' wall' + (d2 ? ' within ' + d2 : '');
    if (t === 'line' && d !== '') return d + (d2 ? ' \u00D7 ' + d2 : '') + ' line' + (d3 ? ' within ' + d3 : '');
    if (t === 'burst' && d !== '') return d + ' burst';
    var label = t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
    if (d !== '') label += (label ? ' ' : '') + d;
    if (a.distanceSecondary) label += ' × ' + a.distanceSecondary;
    return label.trim();
  }
  function targetLabel(a) {
    if (!a) return '';
    if (a.targetCustom) return String(a.targetCustom);
    var t = String(a.targetType || '');
    var v = (a.target != null && a.target !== '') ? a.target : '';
    if (!t && v === '') return '';
    var human = t.replace(/([A-Z])/g, ' $1').replace(/^./, function (m) { return m.toUpperCase(); }).trim();
    return (v !== '') ? (v + ' ' + human).trim() : human;
  }

  function costLabel(a, data) {
    var c = Number(a && a.cost);
    if (!(c > 0)) return '';
    var hr = f(data, 'heroic_resource_name', '');
    return hr ? c + ' ' + hr : c + '';
  }

  // ── power-roll math (the "For <hero>" section) ─────────────────────────────

  // safeEvalArith evaluates a pure-arithmetic string ("2 + 3") after @chr was
  // substituted. The input is regex-restricted to digits/space/+-*/() and then
  // parsed by a tiny hand-written recursive-descent evaluator — NO Function /
  // eval, ever. Grammar: decimal numbers, binary + - * /, unary + -,
  // parentheses. Returns a finite number, or null on empty / gate-fail /
  // parse-error / non-finite result (e.g. division by zero). Never throws:
  // pathological input (deep paren/unary-sign nesting) that would otherwise
  // overflow the call stack is also folded into the "returns null" contract
  // via a try/catch around the parse.
  function safeEvalArith(s) {
    s = String(s == null ? '' : s).trim();
    // Belt-and-suspenders: keep the original character gate.
    if (s === '' || !/^[0-9+\-*/(). ]+$/.test(s)) return null;

    var pos = 0;
    function peek() { return s.charAt(pos); }
    function skipSpace() { while (peek() === ' ') pos++; }

    // number — a maximal digits-and-single-dot run. A leading-zero integer
    // ("08") is rejected to match the old strict-mode octal SyntaxError.
    function parseNumber() {
      skipSpace();
      var start = pos, seenDot = false, c;
      while (pos < s.length) {
        c = s.charAt(pos);
        if (c >= '0' && c <= '9') { pos++; }
        else if (c === '.' && !seenDot) { seenDot = true; pos++; }
        else break;
      }
      if (pos === start) return null;
      var tok = s.slice(start, pos);
      if (/^0[0-9]/.test(tok)) return null;
      var n = Number(tok);
      return isFinite(n) ? n : null;
    }

    // factor — unary +/-, a parenthesised expression, or a number.
    function parseFactor() {
      skipSpace();
      var c = peek();
      if (c === '+') { pos++; return parseFactor(); }
      if (c === '-') { pos++; var f = parseFactor(); return f === null ? null : -f; }
      if (c === '(') {
        pos++;
        var e = parseExpr();
        if (e === null) return null;
        skipSpace();
        if (peek() !== ')') return null;
        pos++;
        return e;
      }
      return parseNumber();
    }

    // term — factor (('*' | '/') factor)*
    function parseTerm() {
      var v = parseFactor();
      if (v === null) return null;
      for (;;) {
        skipSpace();
        var c = peek();
        if (c === '*' || c === '/') {
          pos++;
          var r = parseFactor();
          if (r === null) return null;
          v = (c === '*') ? v * r : v / r;
        } else break;
      }
      return v;
    }

    // expr — term (('+' | '-') term)*
    function parseExpr() {
      var v = parseTerm();
      if (v === null) return null;
      for (;;) {
        skipSpace();
        var c = peek();
        if (c === '+' || c === '-') {
          pos++;
          var r = parseTerm();
          if (r === null) return null;
          v = (c === '+') ? v + r : v - r;
        } else break;
      }
      return v;
    }

    var result;
    try {
      result = parseExpr();
    } catch (e) {
      // Pathological input (thousands of nested parens or unary signs) can
      // exceed the call stack — degrade to null like any other parse
      // failure instead of throwing an uncaught RangeError through
      // substituteFormula -> tierFragments -> the card render.
      return null;
    }
    skipSpace();
    if (result === null || pos !== s.length) return null; // parse error / trailing garbage
    return (typeof result === 'number' && isFinite(result)) ? result : null;
  }

  // substituteFormula resolves a tier damage formula. With subVal (a hero's
  // characteristic value) it substitutes @chr and evaluates to a number; without
  // it (the generic card) it shows @chr as the characteristic letter(s).
  function substituteFormula(formula, subVal, a) {
    var s = String(formula == null ? '' : formula);
    if (s === '') return '';
    if (subVal == null) {
      var cs = powerRollChars(a).map(function (k) { return charLabel(k).charAt(0); });
      var letter = cs.length ? cs.join('/') : 'M';
      return s.replace(/@chr/gi, letter);
    }
    var ev = safeEvalArith(s.replace(/@chr/gi, String(subVal)));
    return ev != null ? String(ev) : s.replace(/@chr/gi, String(subVal));
  }

  // fillTierDisplay fills the {{potency}} and {{forced}} placeholders Foundry
  // leaves in a tier's display text, the way the rules print them ("M < WEAK
  // push 2"); an unknown placeholder is dropped rather than shown raw.
  var POTENCY_LETTERS = { might: 'M', agility: 'A', reason: 'R', intuition: 'I', presence: 'P' };
  function potencyPhrase(pt) {
    if (!pt || typeof pt !== 'object') return '';
    var letter = POTENCY_LETTERS[String(pt.characteristic || '').toLowerCase()];
    if (!letter) return '';
    var v = String(pt.value == null ? '' : pt.value).trim();
    var m = v.match(/^@potency\.(weak|average|strong)$/i);
    if (m) v = m[1].toUpperCase();
    return v ? letter + ' < ' + v : '';
  }
  function fillTierDisplay(disp, tt) {
    if (!disp) return '';
    var forced = '';
    if (tt.movement) {
      var mv = (Array.isArray(tt.movement) ? tt.movement : [tt.movement]).filter(Boolean).join(' or ');
      var vert = Array.isArray(tt.properties) && tt.properties.indexOf('vertical') !== -1;
      forced = ((vert ? 'vertical ' : '') + mv + (tt.distance != null && tt.distance !== '' ? ' ' + tt.distance : '')).trim();
    }
    return String(disp)
      .replace(/\{\{\s*potency\s*\}\}/gi, potencyPhrase(tt.potency))
      .replace(/\{\{\s*forced\s*\}\}/gi, forced)
      .replace(/\{\{[^}]*\}\}/g, '')
      .replace(/\s+/g, ' ').trim();
  }

  // tierFragments builds the outcome text for one tier (1..3) from the ability's
  // power-roll effects (system.power.effects, normalized to an array). Handles
  // the damage-effect shape well; degrades to '' for effect types we don't model
  // (the caller then falls back to the ability's effect text). subVal substitutes
  // the hero's characteristic into damage formulas (null = generic).
  function tierFragments(a, n, subVal) {
    var tiers = a && a.tiers;
    if (!Array.isArray(tiers) || !tiers.length) return '';
    var frags = [];
    tiers.forEach(function (eff) {
      if (!eff || typeof eff !== 'object') return;
      var key = 'tier' + n;
      // damage effect: { damage: { tier1: { value, types[] }, … } }
      if (eff.damage && eff.damage[key]) {
        var td = eff.damage[key];
        var val = substituteFormula(td.value, subVal, a);
        if (val === '' || val === '0') return;
        var types = Array.isArray(td.types) ? td.types.filter(Boolean) : [];
        frags.push(val + (types.length ? ' ' + types.join('/') : '') + ' damage');
        return;
      }
      // Applied, forced and other effects keep their tiers under their own type
      // ({ type: 'applied', applied: { tier1: { display, potency } } }); a flat
      // { tier1: … } is still read for older data.
      var tt = eff[key] || (eff.type && eff[eff.type] && typeof eff[eff.type] === 'object' ? eff[eff.type][key] : null);
      if (tt && typeof tt === 'object') {
        var disp = fillTierDisplay(tt.display || tt.text || tt.description, tt);
        if (disp) frags.push(cleanFoundryText(disp));
      } else if (typeof tt === 'string' && tt) {
        frags.push(cleanFoundryText(tt));
      }
    });
    return frags.join('; ');
  }

  // tierOdds returns [T1%, T2%, T3%] for a 2d10 + mod power roll, folding in the
  // natural-19/20 → auto Tier 3 rule. Exact (enumerates all 100 outcomes).
  function tierOdds(mod) {
    var t = [0, 0, 0];
    for (var d1 = 1; d1 <= 10; d1++) {
      for (var d2 = 1; d2 <= 10; d2++) {
        var nat = d1 + d2, tier;
        if (nat >= 19) tier = 3; // natural 19-20 auto Tier 3
        else { var tot = nat + mod; tier = tot <= 11 ? 1 : (tot <= 16 ? 2 : 3); }
        t[tier - 1]++;
      }
    }
    return t; // counts out of 100 == percentages
  }

  // ── the cards ──────────────────────────────────────────────────────────────

  // tierLinesHtml — the three plain tier lines for the SMALL card (no tint, no
  // glyphs). Returns '' when no tier text is derivable (caller shows a fallback).
  function tierLinesHtml(a, subVal) {
    var bands = ['≤11', '12–16', '17+'];
    var any = false, rows = '';
    for (var n = 1; n <= 3; n++) {
      var txt = tierFragments(a, n, subVal);
      if (txt) any = true;
      rows += '<div class="ds-tr"><span class="ds-tr__b">' + bands[n - 1] + '</span>' +
        '<span class="ds-tr__t">' + (txt ? refSynced(txt) : '<span class="ds-muted">—</span>') + '</span></div>';
    }
    return any ? rows : '';
  }

  // fallbackBodyHtml — when an ability has no derivable tier ladder (a non-damage
  // effect, or sparse data), show a power-roll line + a teaser of its effect.
  function fallbackBodyHtml(a) {
    var bits = '';
    var pr = powerRollLabel(a);
    if (pr) bits += '<div class="ds-card__line"><span class="ds-card__k">Power Roll</span><span>2d10 + ' + esc(pr) + '</span></div>';
    var eff = abilityEffectText(a);
    if (eff) bits += '<div class="ds-card__eff">' + refSynced(teaser(eff, 170)) + '</div>';
    if (!cleanFoundryText(a.effectAfter) && !cleanFoundryText(a.effectBefore)) bits += '<div class="ds-card__eff ds-muted">' + NO_EFFECT_WORDS + '</div>';
    return bits;
  }

  // smallCardHtml — the EVEN-SMALLER bare card (the default detail). Header line
  // (name · Sig · cost) + three plain tier lines (or a fallback), glossary terms
  // in accent. The whole card is the click target; hover lifts+glows (CSS).
  function smallCardHtml(a, idx, data) {
    var sig = groupOf(a) === 'signature' ? '<span class="ds-card__sig">Sig</span>' : '';
    var cost = costLabel(a, data);
    var costHtml = cost ? '<span class="ds-card__cost">' + esc(cost) + '</span>' : '';
    var body = tierLinesHtml(a, null) || fallbackBodyHtml(a);
    return '<div class="ds-card" data-ds-expand="' + idx + '" role="button" tabindex="0"' +
        ' aria-label="' + escAttr((a && a.name) || 'Ability') + ' — click to expand">' +   // L-1
      '<div class="ds-card__h"><span class="ds-card__nm">' + esc((a && a.name) || 'Untitled') + '</span>' + sig + costHtml + '</div>' +
      body +
      '<div class="ds-card__hint" aria-hidden="true">↳ click to expand</div>' +
    '</div>';
  }

  // bigStatRow — distance / target / power-roll cells for the big card's rules.
  function bigStatRow(a) {
    var cells = [];
    function cell(k, v) { return '<div class="ds-big__stat"><span class="ds-big__sk">' + esc(k) + '</span><span class="ds-big__sv">' + esc(v) + '</span></div>'; }
    var d = distanceLabel(a); if (d) cells.push(cell('Distance', d));
    var t = targetLabel(a); if (t) cells.push(cell('Target', t));
    var pr = powerRollLabel(a); if (pr) cells.push(cell('Power Roll', pr));
    return cells.length ? '<div class="ds-big__stats">' + cells.join('') + '</div>' : '';
  }

  // bigLadderHtml — the tier ladder for the big card (subtle tier accent edge).
  function bigLadderHtml(a, subVal) {
    var bands = ['≤11', '12–16', '17+'];
    var any = false, rows = '';
    for (var n = 1; n <= 3; n++) {
      var txt = tierFragments(a, n, subVal);
      if (txt) any = true;
      rows += '<div class="ds-big__tier ds-big__tier--t' + n + '"><span class="ds-big__tb">' + bands[n - 1] + '</span>' +
        '<span class="ds-big__tt">' + (txt ? refSynced(txt) : '<span class="ds-muted">—</span>') + '</span></div>';
    }
    return any ? '<div class="ds-big__ladder">' + rows + '</div>' : '';
  }

  // forHeroHtml — section ②: computed for THIS hero. Roll expression, average →
  // tier, the T1/T2/T3 odds bar, and resolved per-tier damage. Renders only when
  // the ability has power-roll characteristics AND the hero's stats are synced.
  function forHeroHtml(a, data) {
    var chars = powerRollChars(a);
    if (!chars.length) return '';
    var best = null, bestKey = null;
    chars.forEach(function (k) {
      var v = num(data, String(k).toLowerCase(), null);
      if (v != null && (best == null || v > best)) { best = v; bestKey = k; }
    });
    if (best == null) return '';
    var odds = tierOdds(best);
    var avg = 11 + best;
    var avgTier = avg <= 11 ? 1 : (avg <= 16 ? 2 : 3);
    var roll = '2d10 + ' + best + ' (' + esc(charLabel(bestKey)) + ')';
    var resolved = bigLadderHtml(a, best);
    var resolvedHtml = resolved
      ? '<div class="ds-for__sub">Resolved for ' + esc(firstName(data.name)) + '</div>' + resolved : '';
    var bar = '<div class="ds-for__bar">' +
        '<i class="ds-for__o1" style="width:' + odds[0] + '%"></i>' +
        '<i class="ds-for__o2" style="width:' + odds[1] + '%"></i>' +
        '<i class="ds-for__o3" style="width:' + odds[2] + '%"></i>' +
      '</div>' +
      '<div class="ds-for__key">' +
        '<span><i class="ds-sw ds-sw--1"></i>T1 <b>' + odds[0] + '%</b></span>' +
        '<span><i class="ds-sw ds-sw--2"></i>T2 <b>' + odds[1] + '%</b></span>' +
        '<span><i class="ds-sw ds-sw--3"></i>T3 <b>' + odds[2] + '%</b></span>' +
      '</div>';
    return '<div class="ds-for">' +
      '<div class="ds-for__roll"><b>' + roll + '</b> → avg <b>' + avg + '</b> → likely <span class="ds-for__tier">Tier ' + avgTier + '</span></div>' +
      bar + resolvedHtml +
    '</div>';
  }

  // The rules part of an ability: keywords, distance/target/roll, the tier
  // ladder, trigger and effect. Shared by the big card and the paper list.
  function abilityRulesHtml(a) {
    var kw = (Array.isArray(a.keywords) && a.keywords.length)
      ? '<div class="ds-big__kw">' + a.keywords.map(function (k) {
          var en = (refRenderer && refRenderer.getEntry) ? refRenderer.getEntry(k) : null;
          var tip = (en && en.description) ? ' data-tip="' + escAttr(en.description) + '" tabindex="0"' : '';
          return '<span' + tip + '>' + esc(String(k)) + '</span>';
        }).join('') + '</div>' : '';
    // Text before the power roll is rules, not flavour (flavour is `story`),
    // so it reads as an Effect block like the text after it.
    var before = cleanFoundryText(a.effectBefore), after = cleanFoundryText(a.effectAfter);
    var effBefore = before ? '<div class="ds-big__block"><span class="ds-big__block-k">Effect</span><span>' + refSynced(before) + '</span></div>' : '';
    var trig = a.trigger ? '<div class="ds-big__block"><span class="ds-big__block-k">Trigger</span><span>' + refSynced(cleanFoundryText(a.trigger)) + '</span></div>' : '';
    var effAfter = after ? '<div class="ds-big__block"><span class="ds-big__block-k">Effect</span><span>' + refSynced(after) + '</span></div>' : '';
    var ladder = bigLadderHtml(a, null);
    // With no rules text at all, the flavour line is shown above the note
    // rather than nothing.
    var bare = !ladder && !before && !after;
    var story = bare && a.story ? cleanFoundryText(a.story) : '';
    var flavour = story ? '<div class="ds-big__flavor">' + refSynced(teaser(story, 420)) + '</div>' : '';
    return kw + bigStatRow(a) + effBefore + ladder + trig + effAfter + flavour + (bare ? NO_EFFECT_TEXT : '');
  }

  // bigCardHtml — the grown two-section card: ① the rules (keywords / distance /
  // target / power roll / tier ladder / effect text) and ② "For <hero>" odds.
  function bigCardHtml(a, idx, data) {
    var g = groupOf(a);
    var star = g === 'signature' ? '★ ' : '';
    var meta = [costLabel(a, data), g === 'maneuver' ? ACTION_LABELS[actionKind(a)] : GROUP_LABELS[g]].filter(Boolean).join(' · ');
    var forHero = forHeroHtml(a, data);

    return '<div class="ds-big" data-ds-collapse="' + idx + '">' +
      '<div class="ds-big__h"><span class="ds-big__nm">' + star + esc((a && a.name) || 'Untitled') + '</span>' +
        (meta ? '<span class="ds-big__meta">' + esc(meta) + '</span>' : '') +
        '<button type="button" class="ds-big__x" data-ds-collapse-btn aria-label="Collapse to card">✕</button></div>' +
      '<div class="ds-big__sec"><span class="ds-big__n">①</span> The rules</div>' +
      abilityRulesHtml(a) +
      (forHero
        ? '<div class="ds-big__sec ds-big__sec--for"><span class="ds-big__n">②</span> For ' + esc(firstName(data.name)) + '</div>' + forHero
        : '') +
    '</div>';
  }

  // ── empty-state placeholder ──────────────────────────────────────────────
  // A section with no data shows this muted placeholder instead of vanishing,
  // so the sheet keeps its shape on a sparse hero. Only the permission gates
  // in buildSchema leave a box out.
  function ph(text) { return '<div class="cs-placeholder">' + esc(text) + '</div>'; }

  // ── schema builder ─────────────────────────────────────────────────

  // boxDef builds one box definition for the surface schema. `expand` is
  // 'expanded' | 'collapsed'; pinned boxes render open with the toggle disabled.
  function boxDef(id, title, block, expand, opts) {
    opts = opts || {};
    var def = { id: id, title: title, block: block, expand: expand };
    if (opts.pinned) def.pinned = true;
    if (opts.transition) def.transition = opts.transition;
    return def;
  }

  // buildSchema lays the sheet out top to bottom: identity, vitals,
  // characteristics (each full width), then a main column (abilities,
  // features, skills) beside a side column (combat, kit, progression). The
  // frame wraps the two columns into one on a phone, so DOM order is the
  // phone order. Chronicle places its own Items and money panel; the in-sheet
  // Inventory stays only when the host does not show that panel.
  function buildSchema(data) {
    var rows = [];

    rows.push({ columns: [ { width: 12, boxes: [
      boxDef('ds-identity', '', 'ds-identity', 'expanded', { pinned: true })
    ] } ] });
    rows.push({ columns: [ { width: 12, boxes: [
      boxDef('ds-vitals', 'Vitals', 'ds-vitals', 'expanded', { pinned: true })
    ] } ] });
    rows.push({ columns: [ { width: 12, boxes: [
      boxDef('ds-characteristics', 'Characteristics', 'ds-characteristics', 'expanded', { pinned: true })
    ] } ] });

    var main = [
      boxDef('ds-abilities', 'Abilities', 'ds-abilities', 'expanded'),
      boxDef('ds-features', 'Features', 'ds-features', 'collapsed'),
      boxDef('ds-skills', 'Skills', 'ds-skills', 'collapsed')
    ];
    var side = [
      boxDef('ds-combat', 'Combat', 'ds-combat', 'expanded', { pinned: true }),
      boxDef('ds-kit', 'Kit', 'ds-kit', 'collapsed'),
      boxDef('ds-damage', 'Damage', 'ds-damage', 'collapsed')
    ];
    if (!data.armoryItems) side.push(boxDef('ds-inventory', 'Inventory', 'ds-inventory', 'collapsed'));
    side.push(boxDef('ds-progression', 'Progression', 'ds-progression', 'collapsed'));
    rows.push({ columns: [ { width: 8, boxes: main }, { width: 4, boxes: side } ] });

    // Background and GM lore are permission gates, not data gates: a viewer
    // who may not read them gets no box at all rather than an empty one.
    if (data.isGm || data.isOwner) {
      rows.push({ columns: [ { width: 12, boxes: [
        boxDef('ds-notes', 'Background', 'ds-notes', 'expanded', { pinned: true })
      ] } ] });
    }
    if (data.isGm) {
      rows.push({ columns: [ { width: 12, boxes: [
        boxDef('ds-gmlore', 'GM Lore', 'ds-gmlore', 'collapsed')
      ] } ] });
    }

    return { provider: { key: 'drawsteel:entity:' + (data.entityId || 'anon'), seed: data }, rows: rows };
  }

  // ── one-time box registration ──────────────────────────────────────

  function registerBoxes() {
    var s = Chronicle.surface;
    if (!s || !s.registerBox) return;
    s.registerBox('ds-identity', rIdentity);
    s.registerBox('ds-vitals', rVitals);
    s.registerBox('ds-characteristics', rCharacteristics);
    s.registerBox('ds-combat', rCombat);
    s.registerBox('ds-kit', rKit);
    s.registerBox('ds-damage', rDamage);
    s.registerBox('ds-abilities', rAbilities);
    s.registerBox('ds-skills', rSkills);
    s.registerBox('ds-features', rFeatures);
    s.registerBox('ds-progression', rProgression);
    s.registerBox('ds-inventory', rInventory);
    s.registerBox('ds-notes', rNotes);
    s.registerBox('ds-gmlore', rGmLore);
  }

  // ── mount + ability overlay ────────────────────────────────────────

  // appendBlockSlots adds the empty slot points named in the file header.
  function appendBlockSlots(el, data) {
    if (!data.entityId || !data.campaignId) return;
    var eid = esc(String(data.entityId));
    var cid = esc(String(data.campaignId));
    var blocks = ['character_skills', 'character_inventory', 'character_purchase_history'];
    blocks.forEach(function (b) {
      var div = document.createElement('div');
      div.className = 'cs-slot';
      div.setAttribute('data-block', b);
      div.setAttribute('data-entity-id', eid);
      div.setAttribute('data-campaign-id', cid);
      el.appendChild(div);
    });
  }

  // reduced reflects the OS reduce-motion preference (via the frame, with a
  // direct fallback) so the accordion snaps instead of animating when asked.
  function reduced() {
    if (Chronicle.surface && Chronicle.surface.reducedMotion) return Chronicle.surface.reducedMotion();
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  // animateCardIn plays the card's reveal: the small card rises+fades, the big
  // card scales+fades up (the "grows into the bigger card" motion). Skipped under
  // reduce-motion (the final state is already in the DOM).
  function animateCardIn(node, isBig) {
    if (!node || reduced()) return;
    node.style.opacity = '0';
    node.style.transform = isBig ? 'scale(0.97)' : 'translateY(5px)';
    node.style.transition = 'opacity 200ms ease, transform 260ms cubic-bezier(.2,.7,.2,1)';
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { node.style.opacity = '1'; node.style.transform = 'none'; });
    });
  }

  // attachInteractions wires the master–detail interactions with ONE delegated
  // click + one keydown listener on the mounted root (the frame re-renders box
  // bodies, so per-node listeners would leak):
  //   • a [data-ds-ability] rail row → SELECT it (fill the pane with the small card)
  //   • the small [data-ds-expand] card (or Enter/Space on it) → GROW to the big card
  //   • clicking anywhere on the big [data-ds-collapse] card (the ✕, or Escape)
  //     → shrink back to the small card (glossary refs / text selection excepted)
  //   • [data-cs-read-story] → open the backstory reading view
  // The pane is filled here (not in rAbilities) so selection state lives in the
  // DOM while the box renderer stays a pure function. On mount the first ability
  // (preferring a signature) is auto-selected so the pane is never blank.
  function attachInteractions(inst, el, data) {
    var abilities = parseAbilities(data);
    // The abilities live in the box on the old render and in the open panel
    // on the paper render, so ability lookups start from whichever is current.
    function scope() { return (inst._panelBody && inst._panelBody.isConnected) ? inst._panelBody : el; }
    function pane() { return scope().querySelector('[data-ds-pane]'); }
    function cardIn(node, isBig) { if (inst._paper) growIn(node); else animateCardIn(node, isBig); }

    function selectAbility(idx) {
      var a = abilities[idx];
      if (!a) return;
      var rows = scope().querySelectorAll('[data-ds-ability]');
      Array.prototype.forEach.call(rows, function (r) {
        var on = r.getAttribute('data-ds-ability') === String(idx);
        r.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) r.classList.add('ds-li--sel'); else r.classList.remove('ds-li--sel');
      });
      var p = pane();
      if (!p) return;
      p.innerHTML = smallCardHtml(a, idx, data);
      cardIn(p.firstChild, false);
    }
    function expandAbility(idx) {
      var a = abilities[idx];
      var p = pane();
      if (!a || !p) return;
      p.innerHTML = bigCardHtml(a, idx, data);
      cardIn(p.firstChild, true);
    }

    // Filter the rail rows by name; hide empty groups and force groups open while
    // a query is active so matches inside a collapsed group still surface.
    function applyFilter(q) {
      q = String(q || '').trim().toLowerCase();
      // The box render filters its rail; the paper list filters its folds by name.
      var rail = scope().querySelector('.ds-rail') || scope();
      var anyShown = false;
      Array.prototype.forEach.call(rail.querySelectorAll('.ds-ab-grp'), function (grp) {
        var shown = 0;
        Array.prototype.forEach.call(grp.querySelectorAll('[data-ds-ability],[data-ds-row]'), function (r) {
          var match = !q || (r.getAttribute('data-ds-name') || r.textContent || '').toLowerCase().indexOf(q) !== -1;
          if (match) { r.classList.remove('ds-li--hidden'); shown++; }
          else r.classList.add('ds-li--hidden');
        });
        if (shown === 0 && q) grp.classList.add('ds-ab-grp--empty');
        else grp.classList.remove('ds-ab-grp--empty');
        if (q) grp.classList.add('ds-ab-grp--filtering');
        else grp.classList.remove('ds-ab-grp--filtering');
        // A typed name searches every tab: a group off-tab still shows its matches.
        if (shown && (q || !grp.classList.contains('ds-ab-grp--off'))) anyShown = true;
      });
      var none = rail.querySelector('[data-ds-no-match]');
      if (none) none.hidden = anyShown;
    }

    // Show one ability group: flip the tab state, hide the other groups' rows,
    // and select a card in it (the one already open if it belongs here).
    function selectTab(g, focusTab) {
      var tabs = scope().querySelectorAll('[data-ds-tab]');
      Array.prototype.forEach.call(tabs, function (b) {
        var on = b.getAttribute('data-ds-tab') === g;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.setAttribute('tabindex', on ? '0' : '-1');
        if (on) { b.classList.add('ds-tab--on'); if (focusTab) b.focus(); } else b.classList.remove('ds-tab--on');
      });
      Array.prototype.forEach.call(scope().querySelectorAll('.ds-ab-grp'), function (grp) {
        if (grp.getAttribute('data-ds-grp') === g) grp.classList.remove('ds-ab-grp--off');
        else grp.classList.add('ds-ab-grp--off');
      });
      var filter = scope().querySelector('[data-ds-filter]');
      if (filter && filter.value) applyFilter(filter.value);
      // The paper list has no detail pane: every ability is already on show.
      if (!pane()) return;
      var cur = scope().querySelector('.ds-li--sel');
      var curGrp = cur ? cur.closest('.ds-ab-grp') : null;
      if (curGrp && curGrp.getAttribute('data-ds-grp') === g) return;
      var first = scope().querySelector('.ds-ab-grp[data-ds-grp="' + g + '"] [data-ds-ability]');
      if (first) selectAbility(parseInt(first.getAttribute('data-ds-ability'), 10));
      else { var p = pane(); if (p) p.innerHTML = paneEmptyHtml(); }
    }

    // The full picture opens over the sheet; the page never changes.
    function openPortrait(node) {
      var src = node.getAttribute('data-cs-portrait-view');
      if (src) showPicture(src, data.name || '', node);
    }

    function openHeroEditor(btn) {
      var src = portraitSrc(data);
      if (src && editorReady(data)) window.Chronicle.heroStage.open(editorOpts(data, src, btn));
    }

    // The portrait menu: the full picture, the picker and the token maker,
    // the same three ways in as the Foundry hero sheet's portrait menu.
    function portraitMenu(node, byKey) {
      if (closePortraitMenu(true) === node) return;
      var src = node.getAttribute('data-cs-portrait-menu');
      var rows = [
        { label: 'See the full picture', note: 'Opens it over the sheet', act: function () { showPicture(src, data.name || '', node); } },
        { label: 'Change picture', note: 'Choose another picture', act: function () { requestImageChange(node); } }
      ];
      // Make token writes the page's token field, so only where Chronicle's
      // token tools are on the page and the hero is a page of its own. The
      // Hero stage is the way in where Chronicle has it; the token maker
      // where it does not yet.
      var C = window.Chronicle;
      var stage = C && C.heroStage && typeof C.heroStage.open === 'function';
      if (C && (stage || (C.tokenMaker && typeof C.tokenMaker.open === 'function')) && data.campaignId && data.entityId) {
        rows.push({ label: stage ? 'Editor' : 'Make token', note: stage ? 'Token, picture and effects' : 'What stands on the map', act: function () {
          var o = editorOpts(data, src, node);
          if (stage) C.heroStage.open(o); else C.tokenMaker.open(o);
        } });
      }
      var menu = document.createElement('div');
      menu.className = 'ds-pmenu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'Picture');
      menu.innerHTML = rows.map(function (r, i) {
        return '<button type="button" role="menuitem" tabindex="-1" class="ds-pmenu-row" data-i="' + i + '">' +
          '<span><span class="ds-pmenu-label">' + esc(r.label) + '</span><small>' + esc(r.note) + '</small></span></button>';
      }).join('');
      // On the body, so a sheet that clips its picture (overflow) or moves
      // (transform) can't cut the menu off or misplace it.
      document.body.appendChild(menu);
      var box = node.getBoundingClientRect();
      var w = menu.offsetWidth, h = menu.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      var top = box.bottom + 6;
      if (top + h > vh - 8 && box.top - h - 6 > 8) top = box.top - h - 6;
      menu.style.left = Math.max(8, Math.min(box.left, vw - w - 8)) + 'px';
      menu.style.top = Math.max(8, top) + 'px';
      node.setAttribute('aria-expanded', 'true');
      var items = [].slice.call(menu.querySelectorAll('.ds-pmenu-row'));
      function onClick(e) {
        var b = e.target.closest && e.target.closest('.ds-pmenu-row');
        if (!b) return;
        e.preventDefault();
        var row = rows[+b.getAttribute('data-i')];
        closePortraitMenu(true);
        row.act();
      }
      function onKey(e) {
        var at = items.indexOf(document.activeElement), go = -1;
        if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); closePortraitMenu(true); return; }
        if (e.key === 'Tab') { closePortraitMenu(true); return; }
        if (e.key === 'ArrowDown') go = (at + 1) % items.length;
        else if (e.key === 'ArrowUp') go = (at + items.length - 1) % items.length;
        else if (e.key === 'Home') go = 0;
        else if (e.key === 'End') go = items.length - 1;
        if (go >= 0) { e.preventDefault(); items[go].focus(); }
      }
      function onOutside(e) {
        if (menu.contains(e.target) || node.contains(e.target)) return;
        closePortraitMenu(false);
      }
      function onMove() { closePortraitMenu(false); }
      menu.addEventListener('click', onClick);
      menu.addEventListener('keydown', onKey);
      document.addEventListener('pointerdown', onOutside, true);
      window.addEventListener('resize', onMove);
      window.addEventListener('scroll', onMove, true);
      inst._pmenu = { node: node, menu: menu, off: function () {
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', onMove);
        window.removeEventListener('scroll', onMove, true);
      } };
      // From the keyboard the first row takes focus; a pointer leaves it on
      // the portrait, so a second click closes the menu again. After Space the
      // focus waits for the key to come up, or Firefox would press the row.
      if (byKey === 'space') document.addEventListener('keyup', function up() { document.removeEventListener('keyup', up, true); if (inst._pmenu && inst._pmenu.menu === menu) items[0].focus(); }, true);
      else if (byKey) items[0].focus();
    }

    // closePortraitMenu returns the portrait that opened the open menu, if any.
    function closePortraitMenu(refocus) {
      var m = inst._pmenu;
      if (!m) return null;
      inst._pmenu = null;
      m.off();
      var had = m.menu.contains(document.activeElement);
      if (m.menu.parentNode) m.menu.parentNode.removeChild(m.menu);
      m.node.setAttribute('aria-expanded', 'false');
      if ((refocus || had) && m.node.isConnected && m.node.focus) m.node.focus();
      return m.node;
    }
    inst._closePortraitMenu = closePortraitMenu;

    function requestImageChange(btn) {
      var ev;
      try {
        ev = new CustomEvent('chronicle:change-image', { bubbles: true, detail: { entityId: data.entityId } });
      } catch (e) { return; }
      btn.dispatchEvent(ev);
    }

    // Origin values open Chronicle's shared choice picker under the band.
    // Without the picker the values simply stay text, as for a viewer who
    // may not edit.
    var openPick = null;
    function pickOrigin(btn) {
      if (typeof Chronicle.pickChoice !== 'function') return;
      var key = btn.getAttribute('data-cs-pick');
      var fold = el.querySelector('[data-cs-pick-fold]');
      if (!fold || !data.campaignId) return;
      // pickChoice toggles on the anchor, so a second field means closing the
      // first fold before opening the next.
      var reopen = openPick && openPick !== key;
      if (openPick) {
        var prev = el.querySelectorAll('[data-cs-pick="' + openPick + '"]');
        Chronicle.pickChoice({ campaignId: data.campaignId, fieldKey: openPick, anchorEl: fold });
        [].forEach.call(prev, function (n) { n.setAttribute('aria-expanded', 'false'); });
        openPick = null;
        if (!reopen) return;
      }
      openPick = key;
      btn.setAttribute('aria-expanded', 'true');
      var p;
      try {
        p = Chronicle.pickChoice({
          campaignId: data.campaignId, entityId: data.entityId, fieldKey: key,
          current: originVal(data, key), label: btn.getAttribute('data-cs-label') || key,
          anchorEl: fold, save: true
        });
      } catch (err) { openPick = null; btn.setAttribute('aria-expanded', 'false'); return; }
      Promise.resolve(p).then(function (res) {
        if (openPick === key) openPick = null;
        btn.setAttribute('aria-expanded', 'false');
        if (!res || res.value == null) {
          // The picker hands focus back to the fold, which is hidden once
          // empty, so a cancel would leave keyboard users nowhere.
          var a = document.activeElement;
          if ((!a || a === document.body || fold.contains(a)) && btn.focus) btn.focus();
          return;
        }
        // The server clears the bought traits when the ancestry changes, and
        // the sheet drops them too so the list never names the old ancestry's.
        wroteHere(inst, el);
        if (key === 'ancestry' && res.value !== f(data, 'ancestry', '')) delete data.fields.ancestry_choices_json;
        data.fields[key] = res.value;
        if (key === 'kit') refreshKit();
        rebook(inst, el, data);
        // On paper the identity is drawn again: a first choice leaves the
        // "Still to choose" line and takes its place among the values.
        var idin = inst._paper ? el.querySelector('[data-cs-idin]') : null;
        if (idin) {
          // The name sits beside its Change word, not inside it.
          var visible = function (sel) {
            return [].filter.call(idin.querySelectorAll(sel), function (n) { return n.offsetParent !== null; })[0];
          };
          var was = visible('[data-v="origin-' + key + '"]');
          var old = was ? was.textContent : undefined;
          idin.innerHTML = pIdentityInner(data);
          var shown = visible('[data-cs-pick="' + key + '"]');
          var val = visible('[data-v="origin-' + key + '"]');
          if (val || shown) Chronicle.sheetMotion.land(val || shown, old);
          if (shown && shown.focus) shown.focus();
          return;
        }
        var out = btn.querySelector('[data-cs-val]');
        if (out) {
          var before = out.textContent;
          out.textContent = res.value;
          if (inst._paper) {
            // Chronicle shows the change the way the sheet's style does.
            Chronicle.sheetMotion.land(out, before);
            btn.setAttribute('aria-label', (btn.getAttribute('data-cs-label') || key) + ': ' + res.value + '. Change');
          } else if (!reduced()) {
            out.classList.remove('ag-landed');
            void out.offsetWidth;
            out.classList.add('ag-landed');
          }
        }
        if (btn.focus) btn.focus();
      }, function () {
        if (openPick === key) openPick = null;
        btn.setAttribute('aria-expanded', 'false');
      });
    }

    // Inline editors open under a quiet word in the panel or band that holds
    // them. The form is filled from the data at open time and read back on
    // Save, so a redraw of the sheet never leaves half an edit behind.
    function edScope(node) { return node && node.closest ? node.closest('[data-cs-ed-scope]') : null; }

    inst._closeEditor = function (scope, focus) {
      if (!scope) return;
      var host = scope.querySelector('[data-cs-ed-host]');
      var open = scope.querySelector('[data-cs-ed-open]');
      if (host) host.innerHTML = '';
      if (open) {
        open.setAttribute('aria-expanded', 'false');
        if (focus && open.focus) open.focus({ preventScroll: true });
      }
    };

    function openEditor(btn) {
      var kind = btn.getAttribute('data-cs-ed-open');
      var scope = edScope(btn);
      var host = scope ? scope.querySelector('[data-cs-ed-host]') : null;
      var build = { backstory: edBackstoryHtml, gmlore: edGmLoreHtml, about: edAboutHtml, traits: edTraitsHtml, skills: edSkillsHtml, perks: edPerksHtml }[kind];
      if (!host || !build) return;
      if (host.firstChild) { inst._closeEditor(scope, true); return; }
      btn.setAttribute('aria-expanded', 'true');
      Promise.resolve(ensureEditRefs(data.campaignId, EDIT_FILES[kind] || [])).then(function () {
        // The panel may have been put away while the lists loaded.
        if (!host.isConnected || host.firstChild) return;
        host.innerHTML = build(data);
        var first = host.querySelector('textarea, input');
        if (first && first.focus) first.focus({ preventScroll: true });
      });
    }

    // After a save the part of the sheet that shows the field is drawn
    // again, in the panel on screen and in the template it opens from.
    var EDIT_PANEL = { backstory: ['notes', pNotesPanel], gmlore: ['notes', pNotesPanel], about: ['notes', pNotesPanel], skills: ['skills', pSkillsPanel], perks: ['features', pFeaturesPanel] };
    // The dashboard shows the same lists in its tabs and left column.
    // A panel's open button is the node the sheet engine hands focus back to
    // when the panel shuts, so a redraw keeps the old buttons in place.
    function redrawKeepingTriggers(host, html) {
      var old = {};
      [].forEach.call(host.querySelectorAll('[data-sheet-open]'), function (b) { old[b.getAttribute('data-sheet-open')] = b; });
      host.innerHTML = html;
      [].forEach.call(host.querySelectorAll('[data-sheet-open]'), function (b) {
        var k = b.getAttribute('data-sheet-open');
        if (old[k]) { b.parentNode.replaceChild(old[k], b); delete old[k]; }
      });
    }
    // A kit pick redraws every place the kit shows, beyond the identity line.
    function refreshKit() {
      var rail = el.querySelector('[data-cs-drail]');
      if (rail) redrawKeepingTriggers(rail, dashRailInner(data));
      var eq = el.querySelector('[data-cs-dkit]');
      if (eq) redrawKeepingTriggers(eq, dashEquipKit(data));
      var html = pKitPanel(data);
      var tpl = el.querySelector('template[data-sheet-panel="kit"]');
      if (tpl) tpl.innerHTML = html;
      if (inst._panelBody && inst._panelBody.isConnected && inst._panelId === 'kit') inst._panelBody.innerHTML = html;
      var cell = el.querySelector('[data-ds="kit"]');
      if (cell) cell.innerHTML = kitLedgerText(data);
      // The free strike worked out from the kit, where no synced one stands in.
      var fs = freeStrikeParts(data);
      var bonus = fs.bonus ? 'kit ' + esc(fs.bonus) : '';
      [].forEach.call(el.querySelectorAll('[data-cs-fs]'), function (top) {
        top.querySelector('.sx-name').textContent = fs.name;
        top.querySelector('.sx-res').innerHTML = bonus;
        var meta = top.parentNode.querySelector('.sx-meta');
        if (meta) meta.textContent = fs.dist;
        var fold = top.closest('details');
        var inner = fold && fold.querySelector('.fold-in');
        if (inner) inner.innerHTML = fs.body;
      });
      var row = el.querySelector('[data-cs-dar="-1"]');
      if (row) {
        row.querySelector('.sh-dan').textContent = fs.name;
        row.querySelector('.sh-dad').textContent = fs.dist;
        row.querySelector('.sh-dadm').innerHTML = bonus;
        var card = document.getElementById(row.getAttribute('aria-controls'));
        var rules = card && card.querySelector('.sh-darules');
        if (rules) rules.innerHTML = fs.body;
      }
    }
    function refreshDash(kind, from) {
      var ids = { skills: ['skills'], perks: ['features'], backstory: ['story'], gmlore: ['story'], about: ['story'] }[kind] || [];
      var home = from && from.closest ? from.closest('[data-cs-dpane-body]') : null;
      ids.forEach(function (id) {
        var pane = el.querySelector('[data-cs-dpane-body="' + id + '"]');
        if (pane) redrawKeepingTriggers(pane, dashPaneHtml(id, data));
      });
      if (kind === 'skills') {
        var rail = el.querySelector('[data-cs-drail]');
        if (rail) redrawKeepingTriggers(rail, dashRailInner(data));
        // The red count follows the save, and goes once nothing is owed.
        [].forEach.call(el.querySelectorAll('[data-cs-skills-go]'), function (go) {
          var mark = go.closest('.sh-miss');
          if (mark) mark.outerHTML = skillsTodoHtml(data, mark.tagName === 'DIV' ? 'dl' : '');
        });
      }
      var counts = { skills: ['skills', skillLists(data).skills.length], perks: ['features', featureCount(data)] }[kind];
      var n = counts ? el.querySelector('[data-cs-dtab="' + counts[0] + '"] small') : null;
      if (n) n.textContent = String(counts[1]);
      if (home && home.isConnected) {
        var again = home.querySelector('[data-cs-ed-open="' + kind + '"]');
        if (again && again.focus) again.focus({ preventScroll: true });
      }
    }

    function redrawAfterSave(kind, from) {
      refreshDash(kind, from);
      if (kind === 'traits') {
        var idin = el.querySelector('[data-cs-idin]');
        if (idin) idin.innerHTML = pIdentityInner(data);
        return;
      }
      var def = EDIT_PANEL[kind];
      if (!def) return;
      var html = def[1](data);
      var tpl = el.querySelector('template[data-sheet-panel="' + def[0] + '"]');
      if (tpl) tpl.innerHTML = html;
      if (inst._panelBody && inst._panelBody.isConnected && inst._panelId === def[0]) {
        inst._panelBody.innerHTML = html;
        var again = inst._panelBody.querySelector('[data-cs-ed-open="' + kind + '"]');
        if (again && again.focus) again.focus({ preventScroll: true });
      }
      var ds = { skills: ['skills', skillsLine], perks: ['features', featuresLine] }[kind];
      var cell = ds ? el.querySelector('[data-ds="' + ds[0] + '"]') : null;
      if (cell) cell.innerHTML = ds[1](data);
    }

    function saveEditor(btn) {
      var root = btn.closest('[data-cs-ed-form]');
      if (!root || btn.disabled) return;
      var kind = root.getAttribute('data-cs-ed-form');
      var msg = root.querySelector('[data-cs-ed-msg]');
      var got = collectEditor(kind, root, data);
      if (got.problem) { if (msg) msg.textContent = got.problem; return; }
      btn.disabled = true;
      if (msg) msg.textContent = 'Saving…';
      saveFields(data, got.patch).then(function () {
        wroteHere(inst, el);
        Object.keys(got.patch).forEach(function (k) { data.fields[k] = got.patch[k]; });
        redrawAfterSave(kind, btn);
        rebook(inst, el, data);
      }, function () {
        btn.disabled = false;
        if (msg) msg.textContent = 'That did not save. Try again in a moment.';
      });
    }

    // The red skills count leads to the Skills panel: it presses the panel's
    // own link on screen, so the sheet engine opens and closes it as usual.
    function openSkillsPanel() {
      var links = [].filter.call(el.querySelectorAll('[data-sheet-open="skills"]'), function (b) {
        return b.getClientRects().length > 0 && !b.closest('.paper-drawer');
      });
      if (links.length && links[0].getAttribute('aria-expanded') !== 'true') links[0].click();
    }

    // The suggested names a career, culture or kit gives, ticked in one go.
    function useSuggested(btn) {
      var root = btn.closest('[data-cs-ed-form]');
      var kind = btn.getAttribute('data-cs-ed-quick');
      if (!root) return;
      var names = parseJson(btn.getAttribute('data-names'), []);
      (Array.isArray(names) ? names : []).forEach(function (n) {
        var want = kind === 'skills' ? skillSlug(n, editRefs['skills.json']) : String(n);
        if (!want) return;
        [].forEach.call(root.querySelectorAll('input[data-cs-opt="' + kind + '"]'), function (box) {
          if (box.value.toLowerCase() === want.toLowerCase()) box.checked = true;
        });
      });
      skillsTally(root);
    }

    inst._onEdChange = function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('input[data-cs-opt="skills"]')) { skillsTally(t.closest('[data-cs-ed-form]')); return; }
      if (!t || !t.matches || !t.matches('input[data-cs-opt="traits"]')) return;
      var root = t.closest('[data-cs-ed-form]');
      var buy = ancestryPurchase(ancestryOf(data));
      if (!root || !buy) return;
      var spent = [].reduce.call(root.querySelectorAll('input[data-cs-opt="traits"]:checked'), function (n, b) { return n + (Number(b.getAttribute('data-cost')) || 0); }, 0);
      var tot = root.querySelector('[data-cs-ed-total]');
      if (tot) tot.textContent = traitsTotalText(buy.budget, spent);
      var save = root.querySelector('[data-cs-ed-save]');
      if (save) save.disabled = spent > buy.budget;
    };
    el.addEventListener('change', inst._onEdChange);

    // The language search: typing lists matches, arrows move the highlight,
    // Enter or a click adds a chip, Escape or leaving the box closes the list.
    function langBox(t) { return t && t.closest ? t.closest('[data-cs-lang]') : null; }
    function langHave(box) {
      return [].map.call(box.querySelectorAll('[data-cs-lang-chip]'), function (n) { return n.getAttribute('data-cs-lang-chip'); });
    }
    function langOpts(box) { return box.querySelectorAll('[data-cs-lang-add]'); }
    function langActive(box, i) {
      var q = box.querySelector('[data-cs-lang-q]'), opts = langOpts(box);
      [].forEach.call(opts, function (o, k) { o.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
      if (!q) return;
      if (i >= 0 && opts[i]) { q.setAttribute('aria-activedescendant', opts[i].id); if (opts[i].scrollIntoView) opts[i].scrollIntoView({ block: 'nearest' }); }
      else q.removeAttribute('aria-activedescendant');
    }
    function langClose(box) {
      var q = box.querySelector('[data-cs-lang-q]'), ul = box.querySelector('.sh-lang-list');
      if (ul) { ul.hidden = true; ul.innerHTML = ''; }
      if (q) { q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); }
    }
    function langOpen(box) {
      var q = box.querySelector('[data-cs-lang-q]'), ul = box.querySelector('.sh-lang-list');
      if (!q || !ul) return;
      var rows = languageMatches(editRefs['languages.json'] || [], langHave(box), q.value);
      ul.innerHTML = langRowsHtml(rows, rows.length ? 0 : -1, ul.id);
      ul.hidden = !rows.length;
      q.setAttribute('aria-expanded', rows.length ? 'true' : 'false');
      langActive(box, rows.length ? 0 : -1);
    }
    function langAdd(box, raw) {
      var name = String(raw || '').trim();
      var ul = box.querySelector('[data-cs-lang-chips]'), q = box.querySelector('[data-cs-lang-q]');
      if (name && ul) {
        name = languageSpelling(editRefs['languages.json'] || [], name);
        var dupe = langHave(box).some(function (n) { return n.toLowerCase() === name.toLowerCase(); });
        if (!dupe) ul.insertAdjacentHTML('beforeend', langChipHtml(name));
      }
      if (q) { q.value = ''; if (q.focus) q.focus({ preventScroll: true }); }
      langClose(box);
    }
    inst._onLangEv = function (e) {
      var t = e.target, box = langBox(t);
      if (!box || !t.matches || !t.matches('[data-cs-lang-q]')) {
        // A press on a row keeps the focus in the box so the click still lands.
        if (e.type === 'mousedown' && box && t.closest && t.closest('.sh-lang-list')) e.preventDefault();
        return;
      }
      if (e.type === 'input') { langOpen(box); return; }
      if (e.type === 'focusout') {
        if (!e.relatedTarget || !box.contains(e.relatedTarget)) langClose(box);
        return;
      }
      if (e.type !== 'keydown') return;
      var opts = langOpts(box), cur = -1;
      [].forEach.call(opts, function (o, k) { if (o.getAttribute('aria-selected') === 'true') cur = k; });
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!opts.length) { langOpen(box); return; }
        var n = opts.length;
        langActive(box, e.key === 'ArrowDown' ? (cur + 1) % n : (cur - 1 + n) % n);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (cur >= 0 && opts[cur]) langAdd(box, opts[cur].getAttribute('data-cs-lang-add'));
      } else if ((e.key === 'Escape' || e.key === 'Esc') && opts.length) {
        e.preventDefault(); e.stopImmediatePropagation(); langClose(box);
      }
    };
    ['input', 'keydown', 'focusout', 'mousedown'].forEach(function (ev) { el.addEventListener(ev, inst._onLangEv, ev === 'keydown'); });
    inst._onLangClick = function (e) {
      var t = e.target, box = langBox(t);
      if (!box || !t.closest) return;
      var add = t.closest('[data-cs-lang-add]'), rm = t.closest('[data-cs-lang-rm]');
      if (add) { e.preventDefault(); langAdd(box, add.getAttribute('data-cs-lang-add')); }
      else if (rm) {
        e.preventDefault();
        var chip = rm.closest('[data-cs-lang-chip]'), q = box.querySelector('[data-cs-lang-q]');
        if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
        if (q && q.focus) q.focus({ preventScroll: true });
      }
    };
    el.addEventListener('click', inst._onLangClick);

    // A name in "Every hero can" opens that move's card under the paragraph;
    // the same name again, or another one, closes it.
    function toggleEvery(btn) {
      var sec = btn.closest('.sh-devery');
      var card = sec && sec.querySelector('.sh-devcard');
      var a = abilities[parseInt(btn.getAttribute('data-cs-devery'), 10)];
      if (!card || !a) return;
      var open = btn.getAttribute('aria-expanded') !== 'true';
      [].forEach.call(sec.querySelectorAll('[data-cs-devery]'), function (b) { b.setAttribute('aria-expanded', 'false'); });
      if (open) {
        card.innerHTML = '<h4 class="sh-devname">' + esc(a.name || 'Untitled') + '</h4>' + dashAbCard(a, data, abilities.indexOf(a));
        btn.setAttribute('aria-expanded', 'true');
      }
      card.hidden = !open;
    }

    // Swaps an ability line's short card for its full one, and back.
    function toggleFullCard(btn) {
      var line = btn.closest('details');
      var full = line && line.querySelector('[data-cs-full]');
      var brief = line && line.querySelector('[data-cs-short]');
      var a = abilities[parseInt(btn.getAttribute('data-cs-fullcard'), 10)];
      if (!full || !brief || !a) return;
      var show = full.hidden;
      if (show && !full.firstChild) full.innerHTML = fullCardHtml(a, data);
      full.hidden = !show;
      brief.hidden = show;
      btn.setAttribute('aria-expanded', show ? 'true' : 'false');
      btn.textContent = show ? 'Short card' : 'Full card';
    }

    // A tab chosen while the bar is stuck under the pinned strip brings the
    // top of its pane into view, so the reader starts at the top of it.
    function pickDashTab(id) {
      var bar = el.querySelector('.sh-dtabs');
      var under = el.querySelector('.sh-dunder');
      var stuck = !!(bar && under && bar.offsetParent !== null && bar.getBoundingClientRect().top - under.getBoundingClientRect().bottom > 32);
      var main = setDashTab(el, id);
      if (!main || !stuck) return;
      var pane = id === 'abilities' ? main.querySelector('.sh-body') : id === 'dock' ? main.querySelector('[data-sheet-dock-panes]') : main.querySelector('[data-dpane="' + id + '"]');
      if (pane && pane.scrollIntoView) pane.scrollIntoView({ block: 'start' });
    }

    // The host opened one of its docked tabs.
    inst._onDockOpen = function (e) {
      if (e.target && e.target.closest && e.target.closest('[data-sheet-dock-tabs]')) pickDashTab('dock');
    };
    el.addEventListener('chronicle:sheet-dock-open', inst._onDockOpen);

    inst._onAbilityClick = function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var idf = t.closest('[data-cs-idfold]');
      if (idf) {
        var idOn = idf.getAttribute('aria-expanded') !== 'true';
        idf.setAttribute('aria-expanded', idOn ? 'true' : 'false');
        return;
      }
      var dtab = t.closest('[data-cs-dtab]');
      if (dtab) { e.preventDefault(); pickDashTab(dtab.getAttribute('data-cs-dtab')); return; }
      var dar = t.closest('[data-cs-dar]');
      if (dar) { e.preventDefault(); toggleDashRow(dar, abilities, data); return; }
      var dev = t.closest('[data-cs-devery]');
      if (dev) { e.preventDefault(); toggleEvery(dev); return; }
      var dfl = t.closest('[data-cs-dfilt]');
      if (dfl) { e.preventDefault(); setDashFilter(el, dfl.getAttribute('data-cs-dfilt')); return; }
      var daf = t.closest('[data-cs-dafford]');
      if (daf) { e.preventDefault(); setDashAfford(el, daf.getAttribute('aria-checked') !== 'true'); return; }
      var dsh = t.closest('[data-cs-dshow]');
      if (dsh) {
        e.preventDefault();
        var grp = dsh.closest('.sh-dag'), on = dsh.getAttribute('aria-expanded') !== 'true';
        if (grp) grp.classList.toggle('is-all', on);
        dsh.setAttribute('aria-expanded', on ? 'true' : 'false');
        dsh.textContent = on ? 'Fold them away' : 'Show them';
        return;
      }
      var tab = t.closest('[data-ds-tab]');
      if (tab) { e.preventDefault(); selectTab(tab.getAttribute('data-ds-tab'), false); return; }
      var unfin = t.closest('[data-cs-unfin]');
      if (unfin) { e.preventDefault(); goToMissing(unfin); return; }
      var chip = t.closest('[data-cs-change-image]');
      if (chip) { e.preventDefault(); requestImageChange(chip); return; }
      var hed = t.closest('[data-cs-hero-editor]');
      if (hed) { e.preventDefault(); openHeroEditor(hed); return; }
      var pmenu = t.closest('[data-cs-portrait-menu]');
      if (pmenu) { e.preventDefault(); portraitMenu(pmenu, e.detail === 0); return; }
      var view = t.closest('[data-cs-portrait-view]');
      if (view) { e.preventDefault(); openPortrait(view); return; }
      var pick = t.closest('[data-cs-pick]');
      if (pick) { e.preventDefault(); pickOrigin(pick); return; }
      var edOpenBtn = t.closest('[data-cs-ed-open]');
      if (edOpenBtn) { e.preventDefault(); openEditor(edOpenBtn); return; }
      var skGo = t.closest('[data-cs-skills-go]');
      if (skGo) { e.preventDefault(); e.stopPropagation(); openSkillsPanel(); return; }
      var askBtn = t.closest('[data-cs-ask-time]');
      if (askBtn) { e.preventDefault(); askMoreTime(askBtn, data); return; }
      var edSave = t.closest('[data-cs-ed-save]');
      if (edSave) { e.preventDefault(); saveEditor(edSave); return; }
      var edCancel = t.closest('[data-cs-ed-cancel]');
      if (edCancel) { e.preventDefault(); inst._closeEditor(edScope(edCancel), true); return; }
      var edQuick = t.closest('[data-cs-ed-quick]');
      if (edQuick) { e.preventDefault(); useSuggested(edQuick); return; }
      var less = t.closest('[data-cs-story-less]');
      if (less) {
        e.preventDefault();
        var more = less.closest('details');
        var sum = more && more.querySelector('summary');
        if (sum) { sum.click(); if (sum.focus) sum.focus({ preventScroll: true }); }
        return;
      }
      var fullBtn = t.closest('[data-cs-fullcard]');
      if (fullBtn) { e.preventDefault(); toggleFullCard(fullBtn); return; }
      var jmp = t.closest('[data-cs-jump]');
      if (jmp) {
        e.preventDefault();
        // Only the panel's own body scrolls: scrolling the anchor into view would also scroll the page under the panel and carry the
        // panel out of the window.
        var box = jmp.closest('.paper-dbody');
        var tgt = box && box.querySelector('[data-cs-anchor="' + jmp.getAttribute('data-cs-jump') + '"]');
        if (tgt) {
          var top = jumpTop(box.getBoundingClientRect().top, tgt.getBoundingClientRect().top, box.scrollTop, box.scrollHeight, box.clientHeight);
          if (top !== null) {
            if (box.scrollTo) box.scrollTo({ top: top, behavior: reduced() ? 'auto' : 'smooth' });
            else box.scrollTop = top;
          }
        }
        return;
      }
      var goItems = t.closest('[data-cs-go-items]');
      if (goItems) { e.preventDefault(); goToItemsTab(); return; }
      var rs = t.closest('[data-cs-read-story]');
      if (rs) {
        e.preventDefault();
        openReadingView(data.name || 'Background', f(data, 'backstory', '') || f(data, 'notes', ''));
        return;
      }
      // Clicking anywhere on the big card returns to the small card (symmetric
      // with the small card being wholly clickable to expand). Guarded: don't
      // hijack a glossary ref / link, and don't collapse on the click that ends
      // a text selection (so the rules text stays readable/selectable).
      var big = t.closest('[data-ds-collapse]');
      if (big) {
        if (t.closest('.ds-ref') || t.closest('a')) return;
        var sel = '';
        try { sel = window.getSelection ? String(window.getSelection()) : ''; } catch (e2) {}
        if (sel) return;
        e.preventDefault();
        selectAbility(parseInt(big.getAttribute('data-ds-collapse'), 10));
        return;
      }
      var card = t.closest('[data-ds-expand]');
      if (card) { e.preventDefault(); expandAbility(parseInt(card.getAttribute('data-ds-expand'), 10)); return; }
      var row = t.closest('[data-ds-ability]');
      if (row) { e.preventDefault(); selectAbility(parseInt(row.getAttribute('data-ds-ability'), 10)); }
    };
    el.addEventListener('click', inst._onAbilityClick);

    // The small card is a div[role=button]; rail rows are native <button>s, so
    // only the card needs an explicit Enter/Space handler.
    inst._onAbilityKey = function (e) {
      var t = e.target;
      // A menu opened by a pointer leaves focus on the portrait: Escape still
      // closes it and the down arrow walks into it.
      if (inst._pmenu && t && inst._pmenu.node === t) {
        if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); closePortraitMenu(true); return; }
        if (e.key === 'ArrowDown') { var first = inst._pmenu.menu.querySelector('.ds-pmenu-row'); if (first) { e.preventDefault(); first.focus(); } return; }
      }
      // Escape on the big card → shrink back to the small card.
      if (e.key === 'Escape' || e.key === 'Esc') {
        var openBig = (t && t.closest) ? t.closest('[data-ds-collapse]') : null;
        if (!openBig) { var p0 = pane(); openBig = p0 ? p0.querySelector('[data-ds-collapse]') : null; }
        if (openBig) { e.preventDefault(); selectAbility(parseInt(openBig.getAttribute('data-ds-collapse'), 10)); }
        return;
      }
      // The portrait is an img or span standing in for a button or link, so
      // Enter (and Space, for the button) has to press it by hand.
      var port = (t && t.matches && (e.key === 'Enter' || e.key === ' ')) ? t : null;
      if (port && t.matches('[data-cs-change-image]:not(button)')) { e.preventDefault(); requestImageChange(t); return; }
      if (port && t.matches('[data-cs-portrait-menu]')) { e.preventDefault(); portraitMenu(t, e.key === ' ' ? 'space' : true); return; }
      if (port && e.key === 'Enter' && t.matches('[data-cs-portrait-view]')) { e.preventDefault(); openPortrait(t); return; }
      // The row's arrow keys walk every tab in it, the host's docked ones
      // too; a docked tab is pressed, so its host opens it.
      var dtEl = (t && t.closest) ? (t.closest('[data-cs-dtab]') || t.closest('[data-sheet-dock-tabs] > [role="tab"]')) : null;
      var dtBar = dtEl && dtEl.closest('.sh-dtabs');
      if (dtBar) {
        var shown = [].filter.call(dtBar.querySelectorAll('[data-cs-dtab],[data-sheet-dock-tabs] > [role="tab"]'), function (b) { return b.offsetParent !== null; });
        var at = shown.indexOf(dtEl), go = -1;
        if (e.key === 'ArrowRight') go = (at + 1) % shown.length;
        else if (e.key === 'ArrowLeft') go = (at + shown.length - 1) % shown.length;
        else if (e.key === 'Home') go = 0;
        else if (e.key === 'End') go = shown.length - 1;
        if (go >= 0 && shown[go]) {
          e.preventDefault();
          var own = shown[go].getAttribute('data-cs-dtab');
          if (own) pickDashTab(own); else shown[go].click();
          shown[go].focus();
          return;
        }
      }
      var tabEl = (t && t.closest) ? t.closest('[data-ds-tab]') : null;
      if (tabEl) {
        var order = GROUP_ORDER, i = order.indexOf(tabEl.getAttribute('data-ds-tab')), to = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = (i + 1) % order.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = (i + order.length - 1) % order.length;
        else if (e.key === 'Home') to = 0;
        else if (e.key === 'End') to = order.length - 1;
        if (to >= 0) { e.preventDefault(); selectTab(order[to], true); return; }
      }
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      var card = (t && t.closest) ? t.closest('[data-ds-expand]') : null;
      if (card) { e.preventDefault(); expandAbility(parseInt(card.getAttribute('data-ds-expand'), 10)); }
    };
    el.addEventListener('keydown', inst._onAbilityKey);

    // The rail filter (present only on long lists) narrows rows as you type.
    inst._onAbilityInput = function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-ds-filter') !== null) applyFilter(t.value);
    };
    el.addEventListener('input', inst._onAbilityInput);

    // Auto-select the first ability (prefer a signature) so the pane shows a card
    // immediately instead of the resting prompt. On paper the abilities exist
    // only while their panel is open, so the panel-ready handler calls this.
    function selectFirst() {
      if (!abilities.length || !pane()) return;
      var firstRow = scope().querySelector('.ds-ab-grp:not(.ds-ab-grp--off) [data-ds-ability]');
      selectAbility(firstRow ? parseInt(firstRow.getAttribute('data-ds-ability'), 10) : 0);
    }
    inst._selectFirst = selectFirst;
    inst._collapse = selectAbility;
    if (!inst._paper) selectFirst();
  }

  // ── tooltips (viewport-clamped) ──────────────────────────────────────────
  // Glossary-term tooltips (.ds-ref[data-ref-tip], from reference-renderer.js)
  // and definition tooltips ([data-tip]) render via one shared floating
  // element appended to <body> (escapes any ancestor's overflow clip) and
  // positioned with position:fixed from a pure, unit-testable placement
  // function — never a CSS popover, which an ancestor with overflow:hidden
  // would clip and which has no viewport awareness near an edge. The CSS
  // popover is suppressed below in injectStyles.
  var TIP_SELECTOR = '[data-tip], .ds-ref[data-ref-tip]';
  var TIP_MARGIN = 8;
  var TIP_GAP = 7;

  // clampTooltipPos is pure (plain rect-shaped objects in, plain {left,top,
  // placement} out) so it's testable off-DOM. Centers the tip on the anchor
  // horizontally, clamped so it never crosses the viewport's left/right edge;
  // prefers placing it above the anchor, flipping below when there isn't room
  // (e.g. the anchor sits near the top of the viewport or a scrolled container).
  function clampTooltipPos(anchor, tip, viewport, gap) {
    gap = (gap == null) ? TIP_GAP : gap;
    var left = anchor.left + (anchor.width / 2) - (tip.width / 2);
    var maxLeft = viewport.width - tip.width - TIP_MARGIN;
    if (left > maxLeft) left = maxLeft;
    if (left < TIP_MARGIN) left = TIP_MARGIN;

    var placement = 'above';
    var top = anchor.top - tip.height - gap;
    if (top < TIP_MARGIN) {
      placement = 'below';
      top = anchor.bottom + gap;
      var maxTop = viewport.height - tip.height - TIP_MARGIN;
      if (top > maxTop) top = (maxTop < TIP_MARGIN) ? TIP_MARGIN : maxTop;
    }
    return { left: left, top: top, placement: placement };
  }

  // One shared tooltip node per page (module singleton — same "one DS system per
  // page" assumption as refRenderer/skillDefs above), created lazily and reused
  // across hovers so we never leak nodes.
  var _tipbox = null;
  function getTipbox() {
    if (!_tipbox) {
      _tipbox = document.createElement('div');
      _tipbox.className = 'ds-tipbox';
      _tipbox.setAttribute('role', 'tooltip');
      (document.body || document.documentElement).appendChild(_tipbox);
    }
    return _tipbox;
  }

  function tipTextFor(trigger) {
    var t = trigger.getAttribute('data-tip');
    if (t == null) t = trigger.getAttribute('data-ref-tip');
    return t;
  }

  // showTipFor measures the tip off-screen first (so the reveal never flashes at
  // the wrong spot), then clamps against the live viewport size — re-derived on
  // every show, not cached, so a resize/rotate between hovers is always honored.
  function showTipFor(trigger) {
    var text = tipTextFor(trigger);
    if (!text) return;
    var box = getTipbox();
    box.textContent = text;
    box.style.maxWidth = Math.min(280, window.innerWidth - TIP_MARGIN * 2) + 'px';
    box.className = 'ds-tipbox ds-tipbox--measuring';
    var tipSize = { width: box.offsetWidth, height: box.offsetHeight };
    var a = trigger.getBoundingClientRect();
    var viewport = { width: window.innerWidth, height: window.innerHeight };
    var pos = clampTooltipPos(
      { left: a.left, top: a.top, bottom: a.bottom, width: a.width, height: a.height },
      tipSize, viewport
    );
    box.style.left = pos.left + 'px';
    box.style.top = pos.top + 'px';
    box.className = 'ds-tipbox ds-tipbox--visible ds-tipbox--' + pos.placement;
  }

  function hideTipbox() {
    if (!_tipbox) return;
    _tipbox.className = 'ds-tipbox';
    _tipbox.textContent = '';
  }

  // attachTooltips (below) wires ONE delegated mouseover/mouseout + focusin/focusout
  // pair (same "one listener on the mount root" approach as attachInteractions)
  // covering every current and future [data-tip]/.ds-ref in the sheet, so box
  // re-renders never need per-node rewiring.
  // A trigger marked data-tip-delay waits before showing, so tips on a row of
  // small boxes don't flicker past as the pointer crosses them.
  var TIP_DELAY_MS = 450;
  // Puts any tip away and takes off the page-wide listeners a mount added, so
  // a redraw or destroy never leaves a tip floating or a listener doubled.
  function dropTips(inst) {
    if (inst._tipReset) inst._tipReset();
    if (typeof document === 'undefined') return;
    if (inst._onTipScroll) document.removeEventListener('scroll', inst._onTipScroll, { capture: true, passive: true });
    if (inst._onTipOutside) document.removeEventListener('pointerdown', inst._onTipOutside, true);
  }
  function attachTooltips(inst, el) {
    dropTips(inst);
    var current = null, timer = null, tapped = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    inst._onTipShow = function (e) {
      var t = e.target;
      var trigger = (t && t.closest) ? t.closest(TIP_SELECTOR) : null;
      if (!trigger || !el.contains(trigger) || trigger === current) return;
      current = trigger;
      cancel();
      if (trigger.hasAttribute('data-tip-delay')) timer = setTimeout(function () { timer = null; if (current === trigger) showTipFor(trigger); }, TIP_DELAY_MS);
      else showTipFor(trigger);
    };
    inst._onTipHide = function (e) {
      var t = e.target;
      var trigger = (t && t.closest) ? t.closest(TIP_SELECTOR) : null;
      var related = e.relatedTarget;
      if (trigger && related && trigger.contains(related)) return; // stayed within the same trigger
      // A tapped tip stays until the next tap, even when a fold opening moves
      // the page under a resting pointer and the browser fires a stray mouseout.
      if (tapped && current === tapped) return;
      current = null;
      cancel();
      hideTipbox();
    };
    // A tier box sits inside an ability's fold header. A tap on it shows what
    // it means instead of opening the fold; a second tap, or one elsewhere,
    // puts the tip away. It listens in the capture phase because the page's
    // fold motion opens a fold from its own click listener inside the sheet.
    inst._onTipTap = function (e) {
      var t = e.target;
      var box = (t && t.closest) ? t.closest('[data-cs-tier]') : null;
      if (box && el.contains(box)) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
        if (tapped === box) { tapped = null; current = null; hideTipbox(); return; }
        tapped = box; current = box;
        showTipFor(box);
        return;
      }
      if (tapped) { tapped = null; current = null; hideTipbox(); }
    };
    // The tip floats over the page, so a scroll, or a press anywhere outside
    // the tapped box (the page header, a drawer), puts it away.
    inst._tipReset = function () { cancel(); tapped = null; current = null; hideTipbox(); };
    inst._onTipScroll = function () { if (current || timer) inst._tipReset(); };
    inst._onTipOutside = function (e) {
      if (tapped && !(e.target && tapped.contains(e.target))) inst._tipReset();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('scroll', inst._onTipScroll, { capture: true, passive: true });
      document.addEventListener('pointerdown', inst._onTipOutside, true);
    }
    el.addEventListener('mouseover', inst._onTipShow);
    el.addEventListener('mouseout', inst._onTipHide);
    el.addEventListener('focusin', inst._onTipShow);
    el.addEventListener('focusout', inst._onTipHide);
    el.addEventListener('click', inst._onTipTap, true);
  }

  // ── entrance motion ────────────────────────────────────────────────
  // countUp animates a single integer-bearing node from 0 → its value, keeping
  // any surrounding text (a leading sign, a " / max"). Restores the exact
  // original string on finish so signs/zeroes stay pixel-correct.
  function countUp(node) {
    var raw = node.textContent;
    var m = raw && raw.match(/-?\d+/);
    if (!m) return;
    var target = parseInt(m[0], 10);
    if (!target) return; // 0 / NaN — nothing to count toward
    var pre = raw.slice(0, m.index), post = raw.slice(m.index + m[0].length);
    var dur = 500, t0 = null;
    function step(ts) {
      if (t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var v = Math.round(target * (1 - Math.pow(1 - p, 3))); // easeOutCubic
      node.textContent = pre + v + post;
      if (p < 1) requestAnimationFrame(step);
      else node.textContent = raw;
    }
    requestAnimationFrame(step);
  }

  // playEntrance choreographs the sheet's reveal: a staggered box rise, bars that
  // fill from empty, and characteristic values that count up. The box stagger is
  // CSS (class + per-box delay), so it collapses cleanly under reduce-motion via
  // the @media guard; the bar/number motion is JS and is skipped outright when
  // reduce-motion is set (the final values are already in the DOM). Called once
  // per mount, synchronously — the seeded surface renders box bodies before this
  // runs, so the 0-state is set before first paint (no flash of full values).
  function playEntrance(el) {
    var boxes = el.querySelectorAll('.cs-box');
    Array.prototype.forEach.call(boxes, function (box, i) {
      box.style.animationDelay = (Math.min(i, 9) * 50) + 'ms';
      box.classList.add('ds-anim-in');
    });
    if (reduced()) return;
    Array.prototype.forEach.call(el.querySelectorAll('.cs-bar-fill'), function (bar) {
      var target = bar.style.width;
      if (!target) return;
      bar.style.width = '0%';
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { bar.style.width = target; });
      });
    });
    Array.prototype.forEach.call(el.querySelectorAll('.cs-stat-value'), countUp);
    // Recovery dots + heroic-resource pips fade/rise in just after the bars,
    // so the Vitals glyphs reveal intentionally rather than snapping in.
    Array.prototype.forEach.call(el.querySelectorAll('.cs-dots, .cs-hr-pips'), function (n, i) {
      n.style.opacity = '0';
      n.style.transform = 'translateY(3px)';
      n.style.transition = 'opacity 300ms ease ' + (120 + i * 80) + 'ms, transform 300ms ease ' + (120 + i * 80) + 'ms';
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { n.style.opacity = '1'; n.style.transform = 'none'; });
      });
    });
  }

  // ── Paper sheet ──────────────────────────────────────────────────────────
  // When Chronicle.sheetMotion exists the sheet is laid out as paper: a root
  // carrying data-sheet, one .paper holding the parts, and each part that has
  // more to show is a .paper-pull with a data-sheet-open button whose body is
  // a <template data-sheet-panel>. Chronicle owns the style, the motion and
  // the panel chrome; this file writes layout only, from --paper-* tokens.
  // Without sheetMotion (an older Chronicle) mountSheet keeps the box render.
  //
  // Every builder here is a pure function of the seed so the markup can be
  // checked without a DOM. Anything user-authored goes through esc (text) or
  // escAttr (attribute), exactly as in the box renderers.

  function paperAvailable() {
    return !!(Chronicle && Chronicle.sheetMotion && typeof Chronicle.sheetMotion.mount === 'function');
  }

  function fa(name) { return '<i class="fa-solid fa-' + name + '" aria-hidden="true"></i>'; }
  function pEmpty(text) { return '<p class="sh-sub sh-empty">' + esc(text) + '</p>'; }
  function signedStat(n) { return (n > 0 ? '+' : (n < 0 ? '−' : '')) + Math.abs(n); }

  // A part's button. The label defaults to the style-dependent "Pull out" /
  // "Open" pair that the sheet CSS shows one of.
  function pullBtn(id, inner, label) {
    return '<button type="button" class="sh-pullbtn" data-sheet-open="' + escAttr(id) + '" aria-expanded="false">' + inner +
      '<span class="sh-pull">' + (label ? esc(label) : '<span class="only-paper">Pull out</span><span class="only-modern">Open</span>') +
      fa('chevron-right') + '</span></button>';
  }

  // A fold is <details data-sheet-fold>; Chronicle measures .fold-body and
  // animates it to its real height. head and body are already-escaped HTML.
  function foldHtml(cls, head, body, open) {
    return '<details class="ft' + (cls ? ' ' + cls : '') + (open ? ' is-in' : '') + '" data-sheet-fold' + (open ? ' open' : '') + '>' +
      '<summary>' + head + '</summary><div class="fold-body"><div class="fold-in" data-move="fold">' + body + '</div></div></details>';
  }

  // Temporary Stamina: extra points a hit uses up before the hero's own.
  function tempOf(data) { return Math.max(0, num(data, 'stamina_temporary', 0)); }
  // The Stamina bar's parts, in percent of its width. Temporary Stamina sits
  // after the hero's own; when both don't fit in the maximum, the whole bar
  // shrinks to make room, so the second colour always shows.
  function barParts(cur, max, winded, temp) {
    var full = Math.max(max, Math.max(0, cur) + temp), pc = function (n) { return Math.max(0, Math.min(100, (n / full) * 100)); };
    return max > 0 ? { cur: pc(cur), temp: pc(temp), winded: pc(winded) } : { cur: 0, temp: 0, winded: 0 };
  }
  // The bar itself, in the element its box needs (div or span).
  function barHtml(tag, cur, max, winded, temp) {
    if (!(max > 0)) return '';
    var b = barParts(cur, max, winded, temp);
    return '<' + tag + ' class="sh-bar" aria-hidden="true"><span style="width:' + b.cur + '%"></span>' +
      '<b class="t" style="left:' + b.cur + '%;width:' + b.temp + '%"' + (temp ? '' : ' hidden') + '></b>' +
      (winded > 0 ? '<i class="w" style="left:' + b.winded + '%"></i>' : '') + '</' + tag + '>';
  }
  function tempLine(cls, temp) {
    return '<span class="' + cls + ' num sh-tmp" data-vt-tmp' + (temp ? '' : ' hidden') + '>' + temp + ' temporary</span>';
  }
  // Winded is half the Stamina maximum, rounded down, by the rules, so it is
  // worked out from the maximum rather than read from the stored field: a
  // level-up or a hand edit raises the maximum and leaves that field behind.
  // The stored value is used only when there is no maximum.
  function windedOf(data) {
    var max = num(data, 'stamina_max', 0);
    return max > 0 ? Math.floor(max / 2) : num(data, 'winded', 0);
  }

  // Dying at 0 and dead at minus the winded value are the Draw Steel rules the
  // Winded/Dying glossary entries state; nothing here is hero-specific.
  function staminaState(current, winded, max) {
    if (!(max > 0)) return null;
    if (winded > 0 && current <= -winded) return ['dead', 'Dead'];
    if (current <= 0) return ['dying', 'Dying'];
    if (winded > 0 && current <= winded) return ['winded', 'Winded'];
    return null;
  }

  // The hero's name is printed once, in Chronicle's page header.
  function pHead(data) {
    return '<header class="sh-head paper-title"><div class="paper-kind">Hero · Draw Steel</div>' + layerChips(data) + '</header>';
  }

  // Who the hero is. The paper styles print one line (ancestry, class and
  // level, subclass, kit) with culture and career one fold away; the quiet look
  // prints the class as a heading and every choice made as a labelled value.
  // Both are emitted and the style shows one. A choice not made yet is in
  // neither: it is named on the "Still to choose" line, so a missing one can be
  // seen without opening anything. The values are pickers only when the host
  // allows editing and Chronicle can open its picker.
  //
  // The name opens the entry it names in Chronicle's peek, for this hero; a
  // real address, so it also works as a plain link and from the keyboard.
  // Changing it is the quiet word beside it, so the two never share a press.
  function pOrigin(data, s, canPick) {
    var v = originVal(data, s.key);
    // An empty choice (only an optional one is drawn empty) names no entry:
    // it is the picker itself, or quiet text for a reader.
    if (!v) {
      var none = '<span class="sh-idnone">' + esc(s.none || 'Not chosen') + '</span>';
      return canPick
        ? '<button type="button" class="sh-idpick" data-cs-pick="' + s.key + '" data-cs-label="' + s.label + '" aria-expanded="false"' +
            ' aria-label="' + escAttr('Choose ' + s.label.toLowerCase()) + '">' +
            '<span data-cs-val data-v="origin-' + s.key + '">' + none + '</span></button>'
        : '<span class="sh-idval" data-cs-val data-v="origin-' + s.key + '">' + none + '</span>';
    }
    var href = originHref(data, s.key, v);
    var many = s.key === 'kit' ? kitNames(data) : [];
    // A struck old value stays outside the link: it is not the entry's name.
    var name = many.length > 1
      ? wasHtml(data, s.key) + '<span data-cs-val data-v="origin-' + s.key + '">' + many.map(function (n) {
          var h = originHref(data, s.key, n);
          return h ? '<a class="sh-idpick sh-idname" href="' + escAttr(h) + '" data-entry-peek="' + escAttr(h) + '">' + esc(n) + '</a>' : esc(n);
        }).join(', ') + '</span>'
      : href
      ? wasHtml(data, s.key) + '<a class="sh-idpick sh-idname" href="' + escAttr(href) + '" data-entry-peek="' + escAttr(href) + '" data-cs-val data-v="origin-' + s.key + '">' + esc(v) + '</a>'
      : '<span data-cs-val data-v="origin-' + s.key + '">' + wasHtml(data, s.key) + esc(v) + '</span>';
    var change = canPick
      ? ' <button type="button" class="sh-idpick sh-idchange" data-cs-pick="' + s.key + '" data-cs-label="' + s.label + '" aria-expanded="false"' +
          ' aria-label="' + escAttr('Change ' + s.label.toLowerCase()) + '">Change</button>'
      : '';
    return '<span class="sh-idval">' + name + change + '</span>';
  }

  // The subclass in the identity line opens its rules panel, and its summary
  // shows on hover; a name the pack does not describe stays plain text.
  function subclassName(data, subclass) {
    if (!subclassDescribed(data)) return esc(subclass);
    return '<button type="button" class="sh-link sh-idsubopen" data-sheet-open="origin-subclass" aria-expanded="false" title="' +
      escAttr(subclassHint(data)) + '">' + esc(subclass) + '<span class="sh-sr"> rules</span></button>';
  }

  // originHref is the address of the entry a hero's choice names. The sheet
  // knows the name, not the slug, so it asks by kind and name and Chronicle
  // answers for whoever reads: a rewritten entry, an old name or a people
  // the campaign left out all lead where they should. '' without a
  // campaign, where no such address exists.
  function originHref(data, key, v) {
    if (!data || !data.campaignId || !v) return '';
    var name = encodeURIComponent(String(v)).replace(/[!'()*]/g, function (ch) {
      return '%' + ch.charCodeAt(0).toString(16).toUpperCase();
    });
    return '/campaigns/' + encodeURIComponent(data.campaignId) + '/systems/drawsteel/named/' + key + '?name=' + name +
      (data.entityId ? '&hero=' + encodeURIComponent(data.entityId) : '');
  }

  // The class is a plain value while Foundry owns it, and a picker like the
  // origins once the sheet is the only place it is chosen.
  function pClass(data, canPick, text) {
    if (!canPick || foundryLinked(data)) return text;
    var v = f(data, 'class', '');
    return '<button type="button" class="sh-idpick" data-cs-pick="class" data-cs-label="Class" aria-expanded="false"' +
      ' aria-label="' + escAttr(v ? 'Class: ' + v + '. Change' : 'Choose class') + '"><span data-cs-val data-v="origin-class">' + text + '</span></button>';
  }

  // Picks a class takes more of than the hero holds: a conduit's second
  // domain, a tactician's second kit. The counts are the class entry's own
  // (subclass_count, kits); a hero with none of them is on the line already.
  function morePicks(data) {
    var cls = originDef(data, 'class'), p = (cls && cls.properties) || {}, out = [];
    var subs = Array.isArray(p.subclasses) ? p.subclasses.length : 0;
    var haveSub = subclassPicks(data).length, wantSub = typeof p.subclass_count === 'number' ? p.subclass_count : 1;
    var word = subclassLabel(p.subclass_type).toLowerCase().replace(/s$/, '');
    // Foundry owns the subclass in a linked world, as it does the class: an
    // empty one is Foundry's to show, but a short one still says so here,
    // since the sheet would otherwise read as finished.
    if (subs && !foundryLinked(data) && !haveSub) out.push(subclassLabel(p.subclass_type));
    else if (subs && haveSub && haveSub < wantSub) out.push('One more ' + word);
    var haveKit = kitNames(data).length;
    if (typeof p.kits === 'number' && p.kits > 1 && haveKit && haveKit < p.kits) out.push('One more kit');
    return out;
  }

  // How short a hero is of a pick its class takes several of, in words for
  // beside the pick itself ("1 of 2 domains"); '' when nothing is short.
  function shortOf(data, kind) {
    var cls = originDef(data, 'class'), p = (cls && cls.properties) || {};
    if (kind === 'subclass') {
      var have = subclassPicks(data).length, want = typeof p.subclass_count === 'number' ? p.subclass_count : 1;
      var word = subclassLabel(p.subclass_type).replace(/\s*\(.*\)\s*$/, '').toLowerCase();
      if (!/s$/.test(word)) word += 's';
      return have && have < want && Array.isArray(p.subclasses) && p.subclasses.length ? have + ' of ' + want + ' ' + word : '';
    }
    var kits = kitNames(data).length;
    return typeof p.kits === 'number' && p.kits > 1 && kits && kits < p.kits ? kits + ' of ' + p.kits + ' kits' : '';
  }

  // How many skills the hero's picks give at least. A class or career gives
  // as many as its quick build names (the book's suggestion fills every
  // slot), a culture one per aspect, a subclass or domain that names a skill
  // one, and an ancestry trait that gives "one skill of your choice" one.
  // A pick the pack does not know adds nothing, so this never overcounts;
  // 0 when the class is unknown, since the class gives most of them.
  var SKILL_TRAIT = /\bone skill of your choice\b/i;
  function skillsWanted(data) {
    var cls = originDef(data, 'class');
    if (!cls) return 0;
    function quick(e) { var p = (e && e.properties) || {}; return splitNames(p.skills_quick_build).length; }
    var n = quick(cls) + quick(originDef(data, 'career'));
    if (originVal(data, 'culture')) n += 3;
    var sub = subclassPicks(data).some(function (s) {
      var d = s.def && String(s.def.description || '');
      return d && (/\bSkill group:/i.test(d) || /\bYou (?:have|gain) (?:the \w[\w ]* skill|a skill)\b/i.test(d));
    });
    if (sub) n += 1;
    var anc = originDef(data, 'ancestry'), ap = (anc && anc.properties) || {};
    var bought = parseJson(f(data, 'ancestry_choices_json', ''), []);
    bought = Array.isArray(bought) ? bought.map(function (x) { return String(x).toLowerCase(); }) : [];
    (Array.isArray(ap.signature_traits) ? ap.signature_traits : []).forEach(function (t) {
      if (t && SKILL_TRAIT.test(String(t.description || ''))) n += 1;
    });
    (Array.isArray(ap.purchased_traits) ? ap.purchased_traits : []).forEach(function (t) {
      if (t && bought.indexOf(String(t.name || '').toLowerCase()) !== -1 && SKILL_TRAIT.test(String(t.description || ''))) n += 1;
    });
    return n;
  }
  // "7 of 9 skills" when the hero holds fewer skills than the picks give;
  // '' when the count is met or unknown.
  function skillsShort(data) {
    var want = skillsWanted(data);
    var have = cleanList(listNames(data, 'skills_json')).length;
    return want && have < want ? have + ' of ' + want + ' skills' : '';
  }
  // How many skills the hero's picks still give; 0 when met or unknown.
  function skillsLeft(data) {
    var want = skillsWanted(data);
    return want ? Math.max(0, want - cleanList(listNames(data, 'skills_json')).length) : 0;
  }
  // The skills item for the to-choose lists: red, and it names where the
  // picks are made: under Skills, linked hero or not, unless this sheet has
  // no editor (no campaign) and a linked world is the only place left.
  function skillsTodoHtml(data, tag) {
    var t = data.canEditIdentity ? skillsShort(data) : '';
    if (!t) return '';
    var inFoundry = !canEditSkills(data) && foundryLinked(data);
    var tip = inFoundry ? 'Pick the rest on the hero in Foundry.' : 'Pick the rest under Skills.';
    // The place is written out too: a hover title never shows on a phone.
    // With a picker on this sheet the place is a link that opens it.
    var where = ' <small class="sh-miss-where">· ' + (inFoundry ? 'pick them in Foundry' : canEditSkills(data)
      ? '<button type="button" class="sh-link sh-miss-go" data-cs-skills-go>pick ' + skillsLeft(data) + ' more</button>' : 'pick them under Skills') + '</small>';
    return tag === 'dl'
      ? '<div class="sh-miss" tabindex="-1" title="' + escAttr(tip) + '"><dt>Skills</dt><dd>' + esc(t) + where + '</dd></div>'
      : '<span class="sh-idpick sh-miss" tabindex="-1" title="' + escAttr(tip) + '">' + esc(t) + where + '</span>';
  }
  // The abilities a 1st-level hero picks, as each class's chapter lists them:
  // signature abilities, then one heroic ability at each cost. A tactician's
  // signatures come from its kits; a summoner picks no signature ability
  // (every summoner has Summoner Strike) and one 5-essence ability.
  var FIRST_ABILITIES = {
    beastheart: { signature: 1, costs: [3, 5] }, summoner: { signature: 0, costs: [5] },
    censor: { signature: 1, costs: [3, 5] }, conduit: { signature: 2, costs: [3, 5] },
    elementalist: { signature: 2, costs: [3, 5] }, fury: { signature: 1, costs: [3, 5] },
    'null': { signature: 2, costs: [3, 5] }, shadow: { signature: 1, costs: [3, 5] },
    tactician: { signature: 0, costs: [3, 5] }, talent: { signature: 2, costs: [3, 5] },
    troubadour: { signature: 1, costs: [3, 5] }
  };
  // What a hero still has to pick of those, like "1 signature ability and
  // a 5-Wrath ability"; '' when all are there or the count is unknown. An
  // ability is the class's signature or heroic one by the package's list,
  // so the features every censor gets (Judgment) never count as a pick; a
  // homebrew heroic ability counts by its own cost.
  function abilitiesShort(data) {
    var want = FIRST_ABILITIES[String(f(data, 'class', '')).trim().toLowerCase()];
    if (!want || !abilityDefs) return '';
    var cls = String(f(data, 'class', '')).trim().toLowerCase();
    // A sheet that keeps no ability list at all (one no sync has filled)
    // has nothing to count against.
    var raw = f(data, 'abilities_json', '');
    if (!raw) return '';
    var list = parseJson(raw, []);
    var sig = 0, costs = {};
    (Array.isArray(list) ? list : []).forEach(function (a) {
      if (!a || typeof a !== 'object') return;
      var e = abilityDef(a.name, cls), p = (e && e.properties) || {};
      var ours = String(p['class'] || '').toLowerCase() === cls;
      if (ours && p.type === 'signature') sig += 1;
      var cost = ours && p.type === 'heroic' ? Number(p.cost_amount) : (!e && a.category === 'heroic' ? Number(a.cost) : 0);
      if (cost > 0) costs[cost] = true;
    });
    var hr = String(f(data, 'heroic_resource_name', '') || '').trim();
    hr = hr ? hr.charAt(0).toUpperCase() + hr.slice(1) : '';
    var parts = [];
    if (sig < want.signature) parts.push((want.signature - sig) + ' signature ' + (want.signature - sig === 1 ? 'ability' : 'abilities'));
    want.costs.forEach(function (c) { if (!costs[c]) parts.push('a ' + c + (hr ? '-' + hr : '-cost') + ' ability'); });
    return parts.length ? parts.join(' and ') + ' to pick' : '';
  }
  function abilitiesTodoHtml(data, tag) {
    var t = data.canEditIdentity ? abilitiesShort(data) : '';
    if (!t) return '';
    var tip = foundryLinked(data) ? 'Add them to the hero in Foundry, from the class\'s abilities.' : 'Add them from the class\'s abilities.';
    return tag === 'dl'
      ? '<div class="sh-miss" tabindex="-1" title="' + escAttr(tip) + '"><dt>Abilities</dt><dd>' + esc(t) + '</dd></div>'
      : '<span class="sh-idpick sh-miss" tabindex="-1" title="' + escAttr(tip) + '">' + esc(t) + '</span>';
  }
  // The red word beside a short pick. Only the hero's player and Directors
  // see it, as they do the Unfinished tape that points at it.
  // The mark opens the hero builder. On a Foundry-linked hero the pick is
  // then offered to the hero's owner in Foundry, which adds it through the
  // system's own steps; Chronicle never puts the item on the sheet itself.
  function missMark(data, kind) {
    var t = data.canEditIdentity ? shortOf(data, kind) : '';
    if (!t) return '';
    var href = data.campaignId ? '/campaigns/' + encodeURIComponent(data.campaignId) + '/characters' : '';
    var tip = foundryLinked(data) ? 'Pick it in the hero builder; Foundry then offers to add it to the sheet.' : 'Pick it in the hero builder';
    return href ? ' <a class="sh-miss" href="' + escAttr(href) + '" title="' + escAttr(tip) + '">' + esc(t) + '</a>'
      : ' <span class="sh-miss" tabindex="-1">' + esc(t) + '</span>';
  }
  // The extra picks for the to-choose lists, less any the red mark beside
  // the pick already names.
  function todoMore(data) {
    return morePicks(data).filter(function (l) { return !(data.canEditIdentity && /^One more /.test(l)); });
  }
  // Whether the hero has any class or origin pick still to make, as the
  // "Still to choose" line counts them.
  function unfinished(data) {
    var unused = noKitNote(data);
    return morePicks(data).length > 0 || !!skillsShort(data) || !!abilitiesShort(data) || ORIGIN_SLOTS.some(function (s) {
      return !s.optional && !originVal(data, s.key) && !(s.key === 'kit' && unused);
    });
  }
  // A corner of tape across the identity for the hero's player and
  // Directors. Hovering it makes the red marks pulse; pressing it takes the
  // reader to the first one.
  function unfinishedTape(data) {
    if (!data.canEditIdentity || !unfinished(data)) return '';
    return '<span class="sh-unfin-c"><button type="button" class="sh-unfin" data-cs-unfin' +
      ' aria-label="Unfinished: show what is still to choose">Unfinished</button></span>';
  }

  function pIdentityTodo(data, canPick) {
    var slots = ORIGIN_SLOTS.filter(function (s) { return !s.optional; });
    if (canPick && !foundryLinked(data)) slots.unshift(CLASS_SLOT);
    var unused = noKitNote(data);
    var left = slots.filter(function (s) { return !originVal(data, s.key) && !(s.key === 'kit' && unused); });
    var more = todoMore(data), sk = skillsTodoHtml(data, 'p') + abilitiesTodoHtml(data, 'p');
    if (!left.length && !more.length && !sk) return '';
    // A pick that adds to others (a second domain) is made in the hero
    // builder, which keeps the first; the sheet's picker would replace it.
    var builder = canPick && data.campaignId ? '/campaigns/' + encodeURIComponent(data.campaignId) + '/characters' : '';
    var miss = data.canEditIdentity ? ' sh-miss' : '';
    return '<p class="sh-idtodo sh-fq"><span class="sh-idtodo-k">Still to choose</span>' + left.map(function (s) {
      return canPick
        ? '<button type="button" class="sh-idpick' + miss + '" data-cs-pick="' + s.key + '" data-cs-label="' + s.label + '" aria-expanded="false"' +
            ' aria-label="' + escAttr('Choose ' + s.label.toLowerCase()) + '">' + s.label + '</button>'
        : '<span>' + s.label + '</span>';
    }).concat(more.map(function (label) {
      return builder ? '<a class="sh-idpick' + miss + '" href="' + escAttr(builder) + '">' + esc(label) + '</a>' : '<span class="' + miss.trim() + '" tabindex="-1">' + esc(label) + '</span>';
    })).join('') + sk + '</p>';
  }

  // The dashboard names a choice not made yet as a dashed tag beside the
  // others, in place of the "Still to choose" line; the same pickers open.
  function dashTodoTags(data, canPick) {
    var slots = ORIGIN_SLOTS.filter(function (s) { return !s.optional; });
    if (canPick && !foundryLinked(data)) slots.unshift(CLASS_SLOT);
    var unused = noKitNote(data);
    var left = slots.filter(function (s) { return !originVal(data, s.key) && !(s.key === 'kit' && unused); });
    var more = todoMore(data), sk = skillsTodoHtml(data, 'dl') + abilitiesTodoHtml(data, 'dl');
    if (!left.length && !more.length && !sk) return '';
    var miss = data.canEditIdentity ? ' class="sh-miss" tabindex="-1"' : '';
    return '<dl class="sh-idset-todo sh-dq">' + sk + more.map(function (label) {
      return '<div' + miss + '><dt>' + esc(label) + '</dt><dd>Still to choose</dd></div>';
    }).join('') + left.map(function (s) {
      return '<div' + miss + '><dt>' + s.label + '</dt><dd>' + (canPick
        ? '<button type="button" class="sh-idpick" data-cs-pick="' + s.key + '" data-cs-label="' + s.label + '" aria-expanded="false"' +
            ' aria-label="' + escAttr('Choose ' + s.label.toLowerCase()) + '">Still to choose</button>'
        : 'Still to choose') + '</dd></div>';
    }).join('') + '</dl>';
  }

  function pIdentityInner(data) {
    var canPick = !!data.canEditIdentity && typeof Chronicle.pickChoice === 'function';
    var has = function (k) { return !!originVal(data, k); };
    var bySlot = {};
    ORIGIN_SLOTS.forEach(function (s) { bySlot[s.key] = s; });
    var className = f(data, 'class', '');
    var subclass = f(data, 'subclass', '');
    var faction = f(data, 'faction', '');
    var level = num(data, 'level', 1);
    var linked = foundryLinked(data);
    var hint = linked ? fa('arrows-rotate') + ' Class and level are set in Foundry.' : '';
    // An empty complication is offered to whoever may pick, and stays quiet
    // for a reader who may not: it is optional, so it is not a gap to point at.
    var shows = function (s) { return has(s.key) || (s.optional && canPick); };

    var line = [
      has('ancestry') ? pOrigin(data, bySlot.ancestry, canPick) : '',
      '<span class="sh-idval">' + pClass(data, canPick, (className ? esc(className) : '&ndash;') + ' ' + level) + '</span>',
      subclass ? '<span class="sh-idval">' + subclassName(data, subclass) + missMark(data, 'subclass') + '</span>' : '',
      has('kit') ? pOrigin(data, bySlot.kit, canPick) + missMark(data, 'kit') : '',
      faction ? '<span class="sh-idval">' + esc(faction) + '</span>' : ''
    ].filter(Boolean);
    // Each dot rides at the end of the part before it, so a wrapped line never
    // starts with one.
    line = line.map(function (part, i) {
      return i < line.length - 1 ? '<span class="sh-idgrp">' + part + '<span class="sh-idsep" aria-hidden="true">\u00b7</span></span>' : part;
    }).join('');
    var folded = [bySlot.culture, bySlot.career, bySlot.complication].filter(shows);
    var more = folded.length ? foldHtml('sh-origins sh-id-l', folded.length === 1 ? folded[0].label : folded.map(function (s, i) { return i ? s.label.toLowerCase() : s.label; }).join(', ').replace(/, ([^,]*)$/, ' and $1'),
      folded.map(function (s) {
        return '<div class="sh-origin-row"><span class="sh-k">' + s.label + '</span>' + pOrigin(data, s, canPick) + '</div>';
      }).join('') + (hint ? '<p class="sh-sub">' + hint + '</p>' : ''), false) : '';

    var who = '<p class="sh-idwho sh-id-q"><span class="sh-idcls">' + pClass(data, canPick, className ? esc(className) : 'No class') +
      ' <span class="sh-idlv">level ' + level + '</span></span>' +
      (subclass ? '<span class="sh-idsub">' + subclassName(data, subclass) + missMark(data, 'subclass') + '</span>' : '') +
      (faction ? '<span class="sh-idsub">' + esc(faction) + '</span>' : '') + '</p>';
    var made = ORIGIN_SLOTS.filter(shows);
    var set = made.length ? '<dl class="sh-idset sh-id-q">' + made.map(function (s) {
      return '<div><dt>' + s.label + '</dt><dd>' + pOrigin(data, s, canPick) + '</dd></div>';
    }).join('') + '</dl>' : '';

    // The paper styles draw no portrait, so its Editor tab can't be the way in
    // there: the quiet word opens the Editor instead of the picker.
    var edHere = portraitSrc(data) && editorReady(data);
    var chip = edHere
      ? '<button type="button" class="sh-idpick sh-fq" data-cs-hero-editor aria-label="' + escAttr('Open the editor for ' + (data.name || 'this hero') + ': token, picture and effects') + '">Editor</button>'
      : data.canChangeImage ? '<button type="button" class="sh-idpick sh-fq" data-cs-change-image>Change picture</button>' : '';
    // On a phone the picks fold to one line that names them, so the numbers a
    // fight needs come first; wider, the wrapper does nothing.
    var brief = ORIGIN_SLOTS.filter(function (s) { return has(s.key); }).map(function (s) { return esc(originVal(data, s.key)); }).join(' \u00b7 ');
    return '<p class="sh-idline sh-id-l">' + line + '</p>' + who +
      (brief ? '<button type="button" class="sh-idfold" data-cs-idfold aria-expanded="false"><span>' + brief + '</span>' + fa('chevron-down') + '</button>' : '') +
      '<div class="sh-idrest">' + set + '</div>' + dashTodoTags(data, canPick) + pIdentityTodo(data, canPick) + choiceNotesHtml(data) +
      '<div class="sh-idrest">' + pTraits(data) + pWindow(data) +
      '<div class="sh-idmore">' + more + chip + (hint ? '<span class="sh-sub sh-idhint sh-fq' + (more ? ' sh-id-q' : '') + '">' + hint + '</span>' : '') + '</div></div>';
  }

  function pIdentity(data) {
    var name = data.name || 'Unnamed Hero';
    var tape = unfinishedTape(data);
    return '<section class="sh-id' + (tape ? ' is-unfin' : '') + '" aria-label="' + escAttr('Who ' + name + ' is') + '">' + tape +
      '<h2 class="sh-dname sh-dq">' + esc(name) + '</h2>' + dashProg(data) +
      '<div class="sh-idin" data-cs-idin>' + pIdentityInner(data) + '</div>' +
      '<div class="sh-fold" data-cs-pick-fold tabindex="-1"></div></section>';
  }

  // ── Vitals: Stamina, the heroic resource, Surges and Recoveries ───────────
  // The hero's player and the Director press one of these numbers to change
  // it: a box to type the new value with minus and plus beside it, and for
  // Stamina a damage or healing amount, for Recoveries one press that spends
  // one and heals. Anyone else sees the number alone.
  // uses lists what a change to the number is worked out from.
  var VT = {
    stamina: { field: 'stamina_current', label: 'Stamina', uses: ['stamina_current', 'stamina_temporary', 'stamina_max'] },
    hr: { field: 'heroic_resource_current', uses: ['heroic_resource_current'] },
    surges: { field: 'surges', label: 'Surges', uses: ['surges'] },
    rec: { field: 'recoveries', label: 'Recoveries', uses: ['recoveries', 'recoveries_max', 'stamina_current', 'stamina_max'] }
  };
  function vtLabel(data, k) { return k === 'hr' ? (f(data, 'heroic_resource_name', '') || 'Heroic Resource') : VT[k].label; }
  function vtShown(k, v) { return signed(v); }
  // Stamina stops at minus its Winded value (dead) and at its maximum, and
  // Recoveries at theirs. Some classes take their heroic resource below 0,
  // so it has no floor.
  function vtLimits(data, k) {
    var max = num(data, 'stamina_max', 0), winded = windedOf(data);
    if (k === 'stamina') return { min: winded > 0 ? -winded : null, max: max > 0 ? max : null };
    if (k === 'rec') { var rm = num(data, 'recoveries_max', 0); return { min: 0, max: rm > 0 ? rm : null }; }
    if (k === 'surges') return { min: 0, max: null };
    return { min: null, max: null };
  }
  function vtClamp(n, lim) {
    if (lim.min != null && n < lim.min) n = lim.min;
    if (lim.max != null && n > lim.max) n = lim.max;
    return n;
  }
  // A plus or minus (by), or a typed number (to), as the number it makes of
  // the hero in data.
  function vtMoved(data, mv) {
    return vtClamp(mv.to != null ? mv.to : num(data, VT[mv.k].field, 0) + mv.by, vtLimits(data, mv.k));
  }
  // vtHit is a hit (sign -1) or healing of n on the hero in data: the fields
  // it changes and what to say. A hit uses up temporary Stamina first. typed
  // is an amount entered in the temporary box and not saved yet, step a plus
  // or minus still waiting to save; null for neither.
  function vtHit(data, sign, n, typed, step) {
    var was = num(data, 'stamina_current', 0), from = step ? vtMoved(data, step) : was, lim = vtLimits(data, 'stamina');
    var had = typed == null ? tempOf(data) : typed, used = sign < 0 ? Math.min(had, n) : 0, left = had - used;
    var to = vtClamp(from + sign * (n - used), lim), patch = {};
    if (left !== tempOf(data)) patch.stamina_temporary = left;
    if (to !== was) patch.stamina_current = to;
    if (!Object.keys(patch).length) {
      return { none: sign < 0 && to === lim.min ? 'Stamina can\u2019t go lower.' : sign > 0 && to === lim.max ? 'Stamina is already full.' : 'Stamina is still ' + vtShown('stamina', to) + '.' };
    }
    return { patch: patch, done: (sign < 0 ? 'Took ' + n + ' damage' + (used ? ', ' + used + ' of it temporary' : '') + '. ' : 'Healed ' + n + '. ') +
      'Stamina is ' + vtShown('stamina', to) + (left ? ', plus ' + left + ' temporary' : '') + '.' };
  }
  function vtSpend(data, step) {
    var rec = step ? vtMoved(data, step) : num(data, 'recoveries', 0), max = num(data, 'stamina_max', 0);
    if (rec <= 0 || !(max > 0)) return { none: 'No Recoveries left.' };
    var to = vtClamp(num(data, 'stamina_current', 0) + Math.floor(max / 3), vtLimits(data, 'stamina'));
    return { patch: { recoveries: rec - 1, stamina_current: to }, done: 'Spent a Recovery. Stamina is ' + vtShown('stamina', to) + ', ' + (rec - 1) + ' Recoveries left.' };
  }
  // vtBack undoes one saved change: what it added or took, off the numbers
  // as they are now, so anyone else's change since then stays.
  function vtBack(data, before, after) {
    var patch = {};
    Object.keys(after).forEach(function (fk) {
      var k = Object.keys(VT).filter(function (x) { return VT[x].field === fk; })[0];
      var now = num(data, fk, 0), n = now + before[fk] - after[fk];
      n = k ? vtClamp(n, vtLimits(data, k)) : Math.max(0, n);
      if (n !== now) patch[fk] = n;
    });
    return patch;
  }
  // A whole number from what was typed, with a minus sign or an en dash for
  // negatives; null for anything else.
  function vtParse(s) {
    var t = String(s == null ? '' : s).replace(/[\u2212\u2013]/g, '-').replace(/\s+/g, '');
    return /^[+-]?\d+$/.test(t) ? Number(t) : null;
  }
  // The number as the sheet shows it; for an editor, a button that opens
  // the controls. inner holds the data-v span. Resting the pointer on it
  // also shows a minus and a plus either side, as Progression's numbers
  // have, that change it by one without opening anything; a touch screen
  // and the keyboard use the controls, which hold the same minus and plus.
  // Those quick buttons follow the Director's sheet history access, because
  // each press lands in that history and the campaign log.
  function vtNum(data, k, inner) {
    if (!progCanEdit(data)) return inner;
    var v = num(data, VT[k].field, 0), label = vtLabel(data, k), quick = !!data.sheetHistory;
    return '<span class="sh-vt-cell">' + (quick ? vtNudge(k, -1, label) : '') +
      '<button type="button" class="sh-vt num" data-cs-vt="' + k + '" aria-expanded="false" aria-label="' +
      escAttr(label + ', ' + vtShown(k, v) + '. Press to change it') + '">' + inner + '</button>' + (quick ? vtNudge(k, 1, label) : '') + '</span>';
  }
  function vtNudge(k, by, label) {
    return '<button type="button" class="sh-vt-nudge" tabindex="-1" data-cs-vt-nudge="' + by + '" data-k="' + k + '" aria-label="' +
      escAttr((by > 0 ? 'One more ' : 'One less ') + label) + '">' + (by > 0 ? '+' : '\u2212') + '</button>';
  }
  function vtPopHtml(data, k) {
    var v = num(data, VT[k].field, 0), label = vtLabel(data, k);
    var h = '<div class="sh-vt-pop" data-cs-vt-pop="' + k + '" role="group" aria-label="' + escAttr('Change ' + label) + '">' +
      '<div class="sh-vt-step">' +
        '<button type="button" class="sh-vt-pm" data-cs-vt-step="-1" aria-label="' + escAttr('One less ' + label) + '">\u2212</button>' +
        '<input class="sh-vt-in num" type="text" data-cs-vt-in value="' + signed(v) + '" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="' + escAttr(label) + '">' +
        '<button type="button" class="sh-vt-pm" data-cs-vt-step="1" aria-label="' + escAttr('One more ' + label) + '">+</button>' +
      '</div>';
    if (k === 'stamina') {
      h += '<div class="sh-vt-acts"><input class="sh-vt-amt num" type="text" data-cs-vt-amt inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="0" aria-label="Damage or healing">' +
        '<button type="button" class="sh-vt-act" data-cs-vt-hit="-1">Damage</button><button type="button" class="sh-vt-act" data-cs-vt-hit="1">Heal</button></div>' +
        '<label class="sh-vt-tmp"><span>Temporary</span><input class="sh-vt-amt num" type="text" data-cs-vt-tmp value="' + tempOf(data) + '" inputmode="numeric" enterkeyhint="done" autocomplete="off" aria-label="Temporary Stamina"></label>';
    } else if (k === 'rec') {
      var heal = Math.floor(num(data, 'stamina_max', 0) / 3);
      if (heal > 0) h += '<div class="sh-vt-acts"><button type="button" class="sh-vt-act" data-cs-vt-spend>Spend one, heal ' + heal + '</button></div>';
    }
    return h + '<p class="sh-vt-msg" role="status" aria-live="polite"></p></div>';
  }

  function pStamina(cur, max, winded, data) {
    var st = staminaState(cur, winded, max);
    var temp = tempOf(data), bar = barHtml('div', cur, max, winded, temp);
    var sub = winded > 0
      ? '<span class="sh-sub num">Winded ' + winded + ' · Dying at 0 · Dead at −' + winded + '</span>' : '';
    return '<div class="sh-v"><span class="sh-k">Stamina<span data-vt-state>' + (st ? ' <span class="sh-state ' + st[0] + '">' + st[1] + '</span>' : '') + '</span></span>' +
      '<div class="sh-big"><span class="sh-num">' + vtNum(data, 'stamina', '<span data-v="stamina">' + signed(cur) + '</span>') + ' <small>/ ' + max + '</small></span></div>' +
      bar + tempLine('sh-sub', temp) + sub + '</div>';
  }

  function pConditions(data) {
    return '<div class="sh-cond" data-cs-cond-host><span class="sh-k lbl">Conditions</span><span class="sh-cndl" data-cs-cond-chips>' + condChips(data) + '</span>' +
      (progCanEdit(data) ? '<button type="button" class="sh-link sh-cndgo" data-cs-cond aria-expanded="false">Change<span class="sh-sr"> conditions</span></button>' : '') + '</div>';
  }
  function condChips(data) {
    var conds = parseJson(f(data, 'conditions_json', ''), []);
    var chips = (Array.isArray(conds) ? conds : []).map(function (c) {
      var raw = (c && (c.name || c)) || '';
      var sev = (c && c.severity) || '';
      var cls = 'sh-cnd';
      if (/bleed|burn|dam|poison/i.test(raw + ' ' + sev)) cls += ' sh-cnd--danger';
      else if (/slow|weak|daz|frighten|restrain|prone|grab|taunt/i.test(raw + ' ' + sev)) cls += ' sh-cnd--warn';
      return '<span class="' + cls + '">' + esc(humanizeId(raw)) + '</span>';
    }).join('');
    return chips || '<span class="sh-sub">None</span>';
  }

  // The static combat scalars. Disengage, Size and Save show only when synced.
  function pStats(data) {
    function stat(label, key) {
      var v = f(data, key, null);
      return '<span>' + label + '<b>' + wasHtml(data, key) + ((v == null || v === '') ? '–' : esc(String(scalar(v)))) + bookMark(data, key) + '</b></span>';
    }
    var out = stat('Speed', 'speed') + stat('Stability', 'stability');
    if (isNum(data, 'disengage') || f(data, 'disengage', '') !== '') out += stat('Disengage', 'disengage');
    if (f(data, 'size', '') !== '') out += stat('Size', 'size');
    if (isNum(data, 'potency_weak') || isNum(data, 'potency_average') || isNum(data, 'potency_strong')) {
      var pv = function (k) { return '<b>' + (isNum(data, k) ? num(data, k, 0) : '–') + '</b>'; };
      out += '<span>Potency ' + pv('potency_weak') + ' · ' + pv('potency_average') + ' · ' + pv('potency_strong') + '</span>';
    }
    if (isNum(data, 'save_threshold')) {
      var sbl = saveBonusLine(data);
      out += '<span>Save<b>' + saveText(data) + bookMark(data, 'save_threshold') + '</b>' + (sbl ? ' <small class="num">' + sbl + '</small>' : '') + '</span>';
    }
    var modes = parseStrList(f(data, 'movement_types', '')).map(function (m) { return String(m).toLowerCase(); })
      .filter(function (m) { return m && m !== 'walk'; });
    var labels = modes.map(function (m) { return esc(humanizeId(m)); });
    if (num(data, 'movement_hover', 0)) labels.push('Hover');
    if (labels.length) out += '<span>Movement<b>' + labels.join(', ') + '</b></span>';
    return '<div class="sh-stats">' + out + '</div>';
  }

  function pTurn(data) {
    var cur = num(data, 'stamina_current', 0), max = num(data, 'stamina_max', 0);
    var winded = windedOf(data);
    var rec = num(data, 'recoveries', 0), recMax = num(data, 'recoveries_max', 0);
    var hrName = f(data, 'heroic_resource_name', '') || 'Heroic Resource';
    var pips = '';
    for (var i = 0; i < Math.min(recMax, 24); i++) pips += i < rec ? '●' : '○';
    var top = pStamina(cur, max, winded, data) +
      '<div class="sh-v"><span class="sh-k">' + esc(hrName) + '</span><span class="sh-num">' + vtNum(data, 'hr', '<span data-v="hr">' + signed(num(data, 'heroic_resource_current', 0)) + '</span>') + '</span><span class="sh-sub">Heroic resource</span></div>' +
      (isNum(data, 'surges') ? '<div class="sh-v"><span class="sh-k">Surges</span><span class="sh-num">' + vtNum(data, 'surges', '<span data-v="surges">' + num(data, 'surges', 0) + '</span>') + '</span></div>' : '') +
      '<div class="sh-v"><span class="sh-k">Recoveries</span><span class="sh-num">' + vtNum(data, 'rec', '<span data-v="rec">' + rec + '</span>') +
        (recMax ? ' <small>/ ' + wasHtml(data, 'recoveries_max') + recMax + '</small>' : '') + '</span>' +
        (pips ? '<span class="sh-pips" aria-hidden="true" data-vt-pips>' + pips + '</span>' : '') +
        (max > 0 ? '<span class="sh-sub">Catch Breath heals ' + Math.floor(max / 3) + '</span>' : '') + '</div>';
    return '<section class="sh-turn paper-pull sh-fq" data-sheet-section="turn" aria-label="This turn">' +
      '<div class="sh-turnhead">' + pullBtn('turn', '<span class="paper-kind">This turn</span>') + '</div>' +
      '<div class="sh-turn-top">' + top + '</div>' + pConditions(data) + pStats(data) + '</section>';
  }

  function pCharacteristics(data) {
    var cells = ['might', 'agility', 'reason', 'intuition', 'presence'].map(function (k) {
      var v = num(data, k, 0);
      return '<div><span>' + CHAR_LABELS[k] + '</span><b class="' + (v < 0 ? 'sh-neg' : '') + '">' + signedStat(v) + '</b></div>';
    }).join('');
    return '<section class="sh-o1 sh-fq" aria-label="Characteristics"><div class="paper-kind">Characteristics</div><div class="sh-chars">' + cells + '</div></section>';
  }

  // ── The abilities on the sheet's face ──────────────────────────────────────

  // This hero's own power-roll modifier for an ability: the highest of its
  // characteristics the hero has synced, or null when it has no roll.
  function heroBest(a, data) {
    var best = null;
    powerRollChars(a).forEach(function (k) {
      var key = String(k).toLowerCase();
      if (!isNum(data, key)) return;
      var v = num(data, key, 0);
      if (best == null || v > best) best = v;
    });
    return best;
  }

  // The three tier results as one phrase ("4 · 7 · 9 holy"), from the first
  // damage effect. Empty when the ability has no damage roll the sheet can work out.
  function heroTierVals(a, best) {
    var tiers = a && a.tiers;
    if (best == null || !Array.isArray(tiers)) return null;
    for (var i = 0; i < tiers.length; i++) {
      var eff = tiers[i];
      if (!eff || !eff.damage || !eff.damage.tier1) continue;
      var vals = [];
      for (var n = 1; n <= 3; n++) {
        var td = eff.damage['tier' + n];
        var v = td ? safeEvalArith(String(td.value == null ? '' : td.value).replace(/@chr/gi, String(best))) : null;
        if (v == null) return null;
        vals.push(v);
      }
      var types = Array.isArray(eff.damage.tier1.types) ? eff.damage.tier1.types.filter(Boolean).map(String) : [];
      return { vals: vals, types: types };
    }
    return null;
  }
  function heroResult(a, best) {
    var t = heroTierVals(a, best);
    return t ? t.vals.join(' · ') + (t.types.length ? ' ' + t.types.join('/') : '') : '';
  }

  // On a phone the three results sit under the name as three steps, so a long
  // name keeps the whole line. Each box says which roll it answers, after a
  // pause on hover and at once on a tap.
  var TIER_TIPS = ['Tier 1: a power roll of 11 or less', 'Tier 2: a power roll of 12 to 16', 'Tier 3: a power roll of 17 or more'];
  function tierBoxesHtml(t) {
    if (!t) return '';
    return '<span class="sx-tb">' + t.vals.map(function (v, i) {
      return '<span class="sx-tbx num" data-tip="' + escAttr(TIER_TIPS[i]) + '" data-tip-delay data-cs-tier>' +
        '<span class="sh-sr">' + esc(TIER_TIPS[i]) + ': </span>' + esc(String(v)) + '</span>';
    }).join('') + (t.types.length ? '<span class="sx-tbt">' + esc(t.types.join(', ')) + '</span>' : '') + '</span>';
  }

  // The first sentence of an ability's effect, short enough for one line.
  function effectSnippet(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().replace(/([.!?])\s.*$/, '$1');
    return t ? teaser(t, 70) : '';
  }

  // The rules text first, either side of the roll; the flavour line only
  // when Foundry sent no rules text at all.
  function abilityEffectText(a) {
    return cleanFoundryText(a.effectAfter) || cleanFoundryText(a.effectBefore) || (a.story ? cleanFoundryText(a.story) : '');
  }
  // Said wherever an ability arrives with no tiers and no effect text, so a
  // gap in what Foundry sent shows instead of a bare name.
  var NO_EFFECT_WORDS = 'No effect text synced yet.';
  var NO_EFFECT_TEXT = '<div class="ds-big__block ds-muted">' + NO_EFFECT_WORDS + '</div>';

  // One ability as a line that unfolds in place: name, the hero's own result,
  // and under it the distance and the main effect. The cost tag turns into the
  // reason when the hero cannot pay it.
  function abilityLine(a, data, idx) {
    var g = groupOf(a), kind = actionKind(a);
    var name = a.name || 'Untitled';
    var best = heroBest(a, data);
    var tv = heroTierVals(a, best);
    var result = heroResult(a, best);
    var dist = distanceLabel(a);
    var eff = abilityEffectText(a);
    var trig = a.trigger ? cleanFoundryText(a.trigger) : '';
    var cost = Number(a.cost) > 0 ? Number(a.cost) : 0;
    var have = num(data, 'heroic_resource_current', 0);
    var short = cost > 0 && cantPay(a, data);
    var tag = cost ? '<span class="sx-cost">' + esc(costLabel(a, data) + (short ? ', you have ' + signed(have) : '')) + '</span>' : '';
    var star = g === 'signature' ? '<span class="sx-star" role="img" aria-label="Signature">★</span>' : '';
    var one = effectSnippet(kind === 'triggered' && trig ? trig : eff);
    var meta = (result ? [dist, one] : [one]).filter(Boolean).join(' · ');
    var head = '<span class="sx-top"><b class="sx-name">' + star + esc(name) + tag + '</b>' +
      '<span class="sx-res num' + (tv ? ' sx-res-t' : '') + '">' + esc(result || dist) + '</span></span>' + tierBoxesHtml(tv) +
      (meta ? '<span class="sx-meta">' + esc(meta) + '</span>' : '') +
      (a.grantedFrom ? '<span class="sx-meta sx-from">from ' + esc(a.grantedFrom) + '</span>' : '');
    var tiers = tierLinesHtml(a, best);
    // The full card unfolds in the same line, in place of the short one, so it
    // appears where it was asked for. It is built when first asked for.
    var body = (idx >= 0 ? useBarHtml(a, data, idx) : '') + '<div data-cs-short>' + (tiers ? '<div class="sx-tiers">' + tiers + '</div>' : '') +
      (trig ? '<p class="sx-eff"><span class="ds-big__block-k">Trigger</span>' + refSynced(trig) + '</p>' : '') +
      (eff ? '<p class="sx-eff">' + refSynced(teaser(eff, 420)) + '</p>' : '') +
      ((!tiers && !cleanFoundryText(a.effectAfter) && !cleanFoundryText(a.effectBefore)) ? '<p class="sx-eff ds-muted">' + NO_EFFECT_WORDS + '</p>' : '') + '</div>' +
      (idx >= 0 ? '<div class="sx-full" data-cs-full hidden></div>' +
        '<button type="button" class="sh-link" data-cs-fullcard="' + idx + '" aria-expanded="false">Full card</button>' : '');
    return foldHtml('sx-line' + (short ? ' sx-no' : ''), head, body, false)
      .replace('data-sheet-fold', 'data-sheet-fold data-cs-line="' + escAttr(abilityKey(name)) + '"');
  }

  // Every kit Foundry synced details for, as raw values. When the kit field
  // names kits and every synced kit carries another name, the details are the
  // old kit's (the kit was picked here since the last sync), so none are used:
  // the old kit's numbers must never sit under the new kit's name.
  function kitDetailList(data) {
    var arr = parseJson(f(data, 'kit_details_json', ''), []);
    var list = (Array.isArray(arr) ? arr : arr && typeof arr === 'object' ? [arr] : [])
      .filter(function (k) { return k && typeof k === 'object'; });
    var named = kitFieldNames(data);
    if (!list.length && !foundryLinked(data)) return bookKits(named);
    if (!named.length || !list.length) return list;
    var lows = named.map(function (n) { return n.toLowerCase(); });
    var matches = list.some(function (k) {
      var n = String(k.name || '').trim().toLowerCase();
      return !n || n === 'kit' || n === 'new kit' || lows.indexOf(n) !== -1;
    });
    return matches ? list : [];
  }
  // The package's kits by name, in the shape Foundry syncs them.
  function bookKits(names) {
    return names.map(function (n) {
      var e = findEntry(editRefs['kits.json'], n), p = e && e.properties;
      if (!p) return null;
      var out = { name: String(e.name || n), stamina: p.stamina_bonus, speed: p.speed_bonus, stability: p.stability_bonus, disengage: p.disengage_bonus,
        meleeDistance: p.melee_distance_bonus, rangedDistance: p.ranged_distance_bonus };
      ['melee', 'ranged'].forEach(function (k) {
        var t = String(p[k + '_damage_bonus'] || '').split('/').map(Number);
        if (t.length === 3 && t.every(isFinite) && t.some(Boolean)) t.forEach(function (v, i) { out[k + 'DamageT' + (i + 1)] = v; });
      });
      return out;
    }).filter(Boolean);
  }
  // The kits the kit field names; a tactician's two are joined with commas.
  function kitFieldNames(data) {
    return String(originVal(data, 'kit') || '').split(',')
      .map(function (n) { return n.trim(); }).filter(Boolean);
  }
  // The kit field names a kit whose numbers this sheet doesn't have yet.
  function kitNumbersPending(data) {
    return kitFieldNames(data).length > 0 && !kitDetailList(data).length;
  }
  // What a kit with no numbers says: a kit picked since the last sync gets
  // them from a linked world's next sync; otherwise none were synced.
  function kitNoNumbers(data) {
    return kitNumbersPending(data) && foundryLinked(data) ? 'Its numbers arrive with the next Foundry sync.' : 'No kit details synced.';
  }

  // The kit bonuses the hero has, as one kit's raw values. A tactician's two
  // kits give, for each kind of bonus both carry, one kit's bonus until the
  // next respite, usually the higher (the book's Kits chapter): so each kind
  // is the higher one, a damage row coming whole from the kit with more.
  // `from` names the kit behind each bonus; `two` marks a pair.
  var KIT_FLAT = ['stamina', 'speed', 'stability', 'disengage', 'meleeDistance', 'rangedDistance'];
  function kitObject(data) {
    var list = kitDetailList(data);
    if (list.length < 2) return list[0] || null;
    // Hand-typed or imported details may hold "2" for 2.
    var numOf = function (v) {
      if (v == null || v === '' || typeof v === 'boolean') return null;
      var n = Number(v);
      return isFinite(n) ? n : null;
    };
    var out = {}, from = {};
    Object.keys(list[0]).forEach(function (key) { out[key] = list[0][key]; });
    out.name = list.map(function (k) { return String(k.name || '').trim(); }).filter(Boolean).join(', ');
    KIT_FLAT.forEach(function (key) {
      var best = null;
      list.forEach(function (k) {
        var v = numOf(k[key]);
        if (v != null && (best == null || v > numOf(best[key]))) best = k;
      });
      if (best) { out[key] = numOf(best[key]); from[key] = String(best.name || ''); }
    });
    ['melee', 'ranged'].forEach(function (p) {
      var keys = [p + 'DamageT1', p + 'DamageT2', p + 'DamageT3'];
      var best = null, bestSum = null;
      list.forEach(function (k) {
        var vals = keys.map(function (key) { return numOf(k[key]); });
        if (vals.every(function (v) { return v == null; })) return;
        var sum = vals.reduce(function (a, v) { return a + (v || 0); }, 0);
        if (best == null || sum > bestSum) { best = k; bestSum = sum; }
      });
      if (best) { keys.forEach(function (key) { out[key] = numOf(best[key]); }); from[p + 'Damage'] = String(best.name || ''); }
    });
    out.from = from;
    out.two = true;
    return out;
  }

  // The line under a pair of kits' bonuses, saying which one each kind is.
  var TWO_KIT_NOTE = 'Where both kits give the same kind of bonus, the higher one is shown. You may take the other kit\u2019s bonus instead until your next respite.';

  // A hero with no free strike synced still gets one line, worked out from
  // the kit: its distance and the kit's damage bonus per tier. The base damage
  // is Foundry's, so no total is invented here.
  function freeStrikeParts(data) {
    var k = kitObject(data) || {};
    var has = function (v) { return v != null && v !== '' && v !== 0; };
    var sets = [['Melee', 'melee', 'Melee 1'], ['Ranged', 'ranged', 'Ranged']].filter(function (p) {
      return has(k[p[1] + 'DamageT1']) || has(k[p[1] + 'DamageT2']) || has(k[p[1] + 'DamageT3']);
    });
    var set = sets[0] || ['Melee', 'melee', 'Melee 1'];
    var bonus = sets[0] ? [1, 2, 3].map(function (n) {
      var v = k[set[1] + 'DamageT' + n];
      return (typeof v === 'number') ? (v >= 0 ? '+' + v : String(v)) : '–';
    }).join(' · ') : '';
    var en = glossaryEntry('free-strike');
    var body = '<p class="sx-eff">' + (en && en.description ? refText(en.description) : 'The simplest weapon attack, most often made on someone else\u2019s turn when a rule allows it.') + '</p>' +
      (bonus ? '<p class="sx-eff ds-muted">Damage bonus from your kit at each tier: ' + esc(bonus) + '.</p>' : '');
    return { name: set[0] + ' free strike', dist: set[2], bonus: bonus, body: body };
  }
  function freeStrikeLine(data) {
    var p = freeStrikeParts(data);
    var head = '<span class="sx-top" data-cs-fs><b class="sx-name">' + p.name + '</b><span class="sx-res num">' +
      (p.bonus ? 'kit ' + esc(p.bonus) : '') + '</span></span><span class="sx-meta">' + esc(p.dist) + '</span>';
    return foldHtml('sx-line', head, p.body, false);
  }

  // Every hero's own abilities come first; the common ones follow as one fold.
  // It starts open, so a style that hides its heading simply lists them; the
  // quiet look shuts it when the sheet mounts.
  var COMMON_HEADS = { main: 'Every hero\u2019s main actions', maneuver: 'Every hero\u2019s maneuvers and moves', triggered: 'Every hero\u2019s triggered actions' };
  function commonFold(kind, list, data, all) {
    var head = '<span class="sx-std-n">' + esc(COMMON_HEADS[kind] || 'Every hero\u2019s actions') + '</span>' +
      '<span class="sx-std-c num">' + list.length + '</span>';
    return foldHtml('sx-std', head, list.map(function (a) { return abilityLine(a, data, all.indexOf(a)); }).join(''), true)
      .replace('<details ', '<details data-cs-common="' + kind + '" ');
  }

  function pAbilities(data) {
    var abilities = parseAbilities(data);
    var groups = { main: [], maneuver: [], triggered: [], free: [] };
    abilities.forEach(function (a) {
      if (a && typeof a === 'object') groups[actionKind(a)].push(a);
    });
    groups.main.sort(function (x, y) {
      var sx = groupOf(x) === 'signature' ? 0 : 1, sy = groupOf(y) === 'signature' ? 0 : 1;
      return (sx - sy) || ((Number(x.cost) || 0) - (Number(y.cost) || 0));
    });
    var html = ACTION_ORDER.map(function (k) {
      var own = groups[k].filter(function (a) { return !isCommonAbility(a); });
      var common = groups[k].filter(isCommonAbility);
      var lines = own.map(function (a) { return abilityLine(a, data, abilities.indexOf(a)); }).join('');
      if (common.length) lines += commonFold(k, common, data, abilities);
      if (k === 'free' && !lines) lines = freeStrikeLine(data);
      if (!lines) return '';
      var rolled = groups[k].some(function (a) { return heroBest(a, data) != null; });
      return '<div class="sx-grp"><div class="sx-h"><span class="paper-kind">' + ACTION_LABELS[k] + '</span>' +
        (rolled ? '<span class="sh-sub">tier 1 · 2 · 3</span>' : '') + '</div>' + lines + '</div>';
    }).join('');
    // The panel is the place to filter a long list, so it keeps a word of its own.
    var all = abilities.length ? '<button type="button" class="sh-link sx-all" data-sheet-open="abilities">All abilities</button>' : '';
    return '<section class="sh-band sh-abs sh-o2 sh-fq" aria-label="Abilities">' +
      (abilities.length ? '' : pEmpty('No abilities yet.')) + html + all + '</section>';
  }

  // Counts shown on the ledger lines. Each is a number or an escaped label.
  function treasureList(data) {
    var t = parseJson(f(data, 'treasures_json', ''), []);
    return Array.isArray(t) ? t : [];
  }
  function featureCount(data) {
    var n = 0;
    ['features_json', 'perks_json', 'titles_json'].forEach(function (k) {
      var a = parseJson(f(data, k, ''), []);
      if (Array.isArray(a)) n += a.length;
    });
    return n;
  }
  function skillLists(data) {
    var s = parseJson(f(data, 'skills_json', ''), []);
    return { skills: Array.isArray(s) ? s : [], langs: parseStrList(f(data, 'languages_json', '')) };
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function featuresLine(data) {
    var fc = featureCount(data);
    return fc ? plural(fc, 'feature', 'features') : 'None synced yet';
  }
  function skillsLine(data) {
    var sl = skillLists(data);
    return plural(sl.skills.length, 'skill', 'skills') + (sl.langs.length ? ' · ' + plural(sl.langs.length, 'language', 'languages') : '');
  }

  // The ledger lines for the panels that exist. Items is absent when the
  // host shows its own item list; Story is a permission gate, as before.
  function paperLedger(data) {
    var lines = [];
    if (!data.armoryItems) {
      var count = treasureList(data).length + invItems(data).length;
      var wealth = f(data, 'wealth', null);
      lines.push(['items', 'Items', plural(count, 'item', 'items') + (wealth != null ? ' · Wealth ' + esc(String(wealth)) : '')]);
    }
    lines.push(['features', 'Features', featuresLine(data)]);
    lines.push(['skills', 'Skills', skillsLine(data)]);
    lines.push(['kit', 'Kit', kitLedgerText(data)]);
    // With the Armory on, the hero's items live in the page's Items tab; this
    // row points there and stays hidden until that tab is on the page.
    if (data.armoryItems) lines.push(['items-go', 'Items', 'Pack and money, in the Items tab']);
    if (data.isGm || data.isOwner) lines.push(['notes', 'Story', 'Background' + (data.isGm ? ', GM lore' : '')]);
    return '<section class="sh-ledger sh-o3 sh-fq">' + lines.map(function (l) {
      if (l[0] === 'items-go') {
        return '<div class="paper-pull sh-golink" data-cs-items-row hidden><button type="button" class="sh-pullbtn" data-cs-go-items>' +
          '<span class="sh-nm">' + l[1] + '</span><span class="sh-ds">' + l[2] + '</span>' +
          '<span class="sh-pull">Go to items ' + fa('arrow-down') + '</span></button></div>';
      }
      return '<div class="paper-pull" data-sheet-section="' + l[0] + '">' +
        pullBtn(l[0], '<span class="sh-nm">' + l[1] + '</span><span class="sh-ds" data-ds="' + l[0] + '">' + l[2] + '</span>') + '</div>';
    }).join('') + '</section>';
  }

  // A damage-type entry as one phrase ("Fire 5"). Shared by the part and panel.
  function dmgEntryText(entry) {
    if (entry == null) return '';
    if (typeof entry === 'string') return entry;
    var type = entry.type ? String(entry.type) : '';
    var value = (entry.value != null && entry.value !== '') ? ' ' + String(entry.value) : '';
    return (type + value).trim();
  }
  function damageLists(data) {
    return {
      imm: toDamageEntries(f(data, 'immunities', '')).map(dmgEntryText).filter(Boolean),
      weak: toDamageEntries(f(data, 'weaknesses', '')).map(dmgEntryText).filter(Boolean),
      status: parseStrList(f(data, 'status_immunities', '')).map(humanizeId)
    };
  }

  // The ledger's Kit row: the kit's name, or why there is none.
  function kitLedgerText(data) {
    var kit = kitFacts(data);
    return kit.name ? esc(kit.name) : (noKitNote(data) ? 'Not used' : 'No kit equipped');
  }

  // The kit as the part and its panel both show it: a name, the melee and
  // ranged damage bonuses per tier, and the flat bonuses. Values are user
  // authored, so a non-numeric one is escaped rather than signed.
  function kitFacts(data) {
    var k = kitObject(data);
    var name = f(data, 'kit', '') || (k && k.name) || '';
    if (!k) return { name: name, grid: '', chips: [], note: '' };
    var has = function (v) { return v != null && v !== '' && v !== 0; };
    var fmt = function (v) { return (v == null || v === '') ? '–' : (v > 0 ? '+' + v : esc(String(v))); };
    var rows = '';
    [['Melee', 'melee'], ['Ranged', 'ranged']].forEach(function (pair) {
      var p = pair[1], t1 = k[p + 'DamageT1'], t2 = k[p + 'DamageT2'], t3 = k[p + 'DamageT3'];
      if (!(has(t1) || has(t2) || has(t3))) return;
      rows += '<span>' + pair[0] + '</span><span>' + fmt(t1) + '</span><span>' + fmt(t2) + '</span><span>' + fmt(t3) + '</span>';
    });
    var grid = rows
      ? '<div class="sh-kit num"><span class="sh-h">Damage bonus</span><span class="sh-h">T1</span><span class="sh-h">T2</span><span class="sh-h">T3</span>' + rows + '</div>'
      : '';
    var chips = [['Stamina', 'stamina'], ['Stability', 'stability'], ['Speed', 'speed'], ['Disengage', 'disengage']]
      .filter(function (b) { return has(k[b[1]]); })
      .map(function (b) { return '<span class="sh-chip">' + b[0] + ' ' + fmt(k[b[1]]) + '</span>'; });
    return { name: name, grid: grid, chips: chips, note: k.two && (grid || chips.length) ? TWO_KIT_NOTE : '' };
  }

  function pDamagePart(data) {
    var d = damageLists(data);
    var shown = function (v) {
      var t = toDamageEntries(v).map(dmgEntryText).filter(Boolean).join(' · ');
      return t || 'None';
    };
    var line = function (label, list, key) {
      return '<div class="sh-line"><span class="sh-k" style="display:inline">' + label + '</span> ' + wasHtml(data, key, shown) + (list.length ? esc(list.join(' · ')) : 'None') + '</div>';
    };
    return '<section class="sh-sec paper-pull sh-o4 sh-fq" data-sheet-section="damage" aria-label="Damage">' +
      pullBtn('damage', '<span class="paper-kind">Damage</span>') +
      line('Immunities', d.imm, 'immunities') + line('Weaknesses', d.weak, 'weaknesses') + (d.status.length ? line('Condition immunities', d.status) : '') + '</section>';
  }

  // Progression values are shown as the sheet has them; "–" when unset.
  var PROGRESS_KEYS = [['Victories', 'victories'], ['XP', 'xp'], ['Renown', 'renown'], ['Wealth', 'wealth']];
  function progValue(data, key) {
    var v = f(data, key, null);
    return (v == null || v === '') ? '–' : esc(String(v));
  }
  function pProgPart(data) {
    var cells = '<div><span class="sh-k">Level</span><b>' + num(data, 'level', 1) + '</b></div>' + PROGRESS_KEYS.map(function (p) {
      return '<div><span class="sh-k">' + p[0] + '</span><b data-pv="' + p[1] + '">' + progValue(data, p[1]) + '</b></div>';
    }).join('');
    return '<section class="sh-sec paper-pull sh-o5 sh-fq" data-sheet-section="progression" aria-label="Progression">' +
      pullBtn('progression', '<span class="paper-kind">Progression</span>') + '<div class="sh-dl">' + cells + '</div></section>';
  }

  function pFoot(data) {
    return '<footer class="sh-foot"><span><span class="only-paper">Tap any section to pull out the paper behind it.</span>' +
      '<span class="only-modern sh-fq">Select any section to open its panel.</span><span class="sh-dfoot sh-dq">Select any box to open its panel.</span></span>' +
      (foundryLinked(data) ? '<span>Synced with Foundry</span>' : '') + '</footer>';
  }

  // ── The computer dashboard ─────────────────────────────────────────────────
  // On a computer the quiet look is a dashboard: a header with the portrait
  // and name, one row of number boxes, skills, languages and the kit in a
  // narrow column, and one tabbed area for abilities, features, equipment and
  // story. Its pieces (sh-dq) are in the markup for every style and width and
  // only the quiet look's CSS on a sheet 820px or wider shows them (a narrower
  // one shows the portrait alone); the parts they replace there are marked
  // sh-fq. A style changed in the Customizer needs no redraw.

  var DASH_CHARS = ['might', 'agility', 'reason', 'intuition', 'presence'];
  var dashSeq = 0;

  // A dashboard row unfolds in place to its full card.
  function toggleDashRow(btn, abilities, data) {
    var item = btn.parentNode;
    var card = item && item.querySelector('.sh-dacard');
    if (!card) return;
    var open = card.hidden;
    var a = abilities[parseInt(btn.getAttribute('data-cs-dar'), 10)];
    if (open && !card.firstChild && a) card.innerHTML = dashAbCard(a, data, abilities.indexOf(a));
    card.hidden = !open;
    item.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  // How the reader left the dashboard: the tab, the ability filter, the
  // switch and the rows they opened (by name, since a save can reorder them).
  function dashViewOf(el) {
    var main = el.querySelector('[data-cs-dmain]');
    if (!main) return null;
    var abs = el.querySelector('[data-cs-dabs]');
    var tab = main.getAttribute('data-dtab');
    return {
      tab: tab === 'dock' ? 'abilities' : tab,
      filter: abs ? abs.getAttribute('data-dfilter') : null,
      afford: abs ? abs.hasAttribute('data-dafford') : true,
      lines: [].map.call(!el.querySelectorAll ? [] : el.querySelectorAll('details[data-cs-line][open]'), function (n) { return n.getAttribute('data-cs-line'); }),
      picks: !!el.querySelector('[data-cs-idfold][aria-expanded="true"]'),
      open: abs ? [].map.call(abs.querySelectorAll('.sh-dar[aria-expanded="true"] .sh-dan'), function (n) { return n.textContent; }) : []
    };
  }

  // That view outlives the page refreshing itself after a save. Chronicle
  // swaps the page's markup for a fresh copy, which ends this sheet and starts
  // a new one on a new element, so the view is kept by page for the moment in
  // between, and only used once.
  var keptViews = {};
  var KEEP_VIEW_MS = 15000;
  function keepDashView(el) {
    var v = el && el._csKey && el.querySelector ? dashViewOf(el) : null;
    if (v && v.tab) { v.at = Date.now(); v.h = el.offsetHeight || 0; keptViews[el._csKey] = v; return; }
    // A sheet swapped out before it drew passes the view it was given on.
    var k = el && el._csKey ? keptViews[el._csKey] : null;
    if (k) k.at = Date.now();
  }
  // The new element is empty until its data arrives, so it holds the old
  // sheet's height meanwhile and the page below does not jump up and back.
  function holdKeptHeight(el) {
    var k = el._csKey ? keptViews[el._csKey] : null;
    if (k && k.h && Date.now() - k.at < KEEP_VIEW_MS && el.style) el.style.minHeight = k.h + 'px';
  }
  function releaseHeight(el) {
    if (el && el.style && el.style.minHeight) el.style.minHeight = '';
  }
  // The view for a new drawing: the one on screen when the sheet is drawn
  // again in place, else the one kept when the page swapped it out.
  function dashViewToKeep(el) {
    var v = dashViewOf(el);
    if (v) return v;
    var k = el._csKey ? keptViews[el._csKey] : null;
    if (k) delete keptViews[el._csKey];
    return k && Date.now() - k.at < KEEP_VIEW_MS ? k : null;
  }
  function applyDashView(el, v, data) {
    if (!v) return;
    if (v.tab && v.tab !== 'abilities') setDashTab(el, v.tab);
    if (v.filter && v.filter !== 'all') setDashFilter(el, v.filter);
    if (v.lines && v.lines.length) [].forEach.call(el.querySelectorAll('details[data-cs-line]'), function (n) {
      if ( v.lines.indexOf(n.getAttribute('data-cs-line')) === -1) return;
      n.setAttribute('open', '');
      n.classList.add('is-in');
      var bar = n.querySelector('[data-cs-use]'), a = bar && parseAbilities(data)[parseInt(bar.getAttribute('data-cs-use'), 10)];
      if (a) drawUse(bar, a, data);
    });
    var picks = v.picks && el.querySelector('[data-cs-idfold]');
    if (picks) picks.setAttribute('aria-expanded', 'true');
    if (v.afford === false || v.afford === true) setDashAfford(el, v.afford);
    var abs = v.open && v.open.length ? el.querySelector('[data-cs-dabs]') : null;
    if (!abs) return;
    var abilities = parseAbilities(data);
    [].forEach.call(abs.querySelectorAll('.sh-dar'), function (btn) {
      var n = btn.querySelector('.sh-dan');
      if (n && v.open.indexOf(n.textContent) !== -1) toggleDashRow(btn, abilities, data);
    });
  }

  // The highest characteristic the hero has synced, or null with none.
  function topChar(data) {
    var top = null;
    DASH_CHARS.forEach(function (k) {
      if (!isNum(data, k)) return;
      var v = num(data, k, 0);
      if (top == null || v > top) top = v;
    });
    return top;
  }

  // Weak, average and strong potency: the synced values, else the rule the
  // pack's glossary states (highest characteristic minus 2, minus 1, as is).
  function potencyOf(data) {
    var keys = ['potency_weak', 'potency_average', 'potency_strong'];
    if (keys.some(function (k) { return isNum(data, k); })) {
      return keys.map(function (k) { return isNum(data, k) ? num(data, k, 0) : null; });
    }
    var top = topChar(data);
    return top == null ? null : [top - 2, top - 1, top];
  }

  // The skill's entry in the pack's skills file, whichever way it is spelled
  // ("Pick Lock", "pickLock", "pick-lock").
  function skillDef(id) {
    if (!skillDefs) return null;
    var s = String(id == null ? '' : id);
    return skillDefs[s.toLowerCase()] || skillDefs[slugify(s.replace(/([a-z])([A-Z])/g, '$1 $2'))] || null;
  }

  function dashSignal(n) { return (typeof n === 'number') ? signedStat(n) : esc(String(n)); }

  // The quiet look shows the portrait at every width. On a narrow sheet an
  // empty frame is left out for a viewer who can't add a picture (has-port),
  // since it would only push the stats further down.
  function dashPortrait(data) {
    if (data.inCreator) return '';
    var name = data.name || 'Unnamed Hero';
    var src = portraitSrc(data);
    var pic = src
      ? '<img data-cs-portrait src="' + escAttr(src) + '" alt="' + escAttr(name) + '"' + portraitAttrs(data, src) + '>'
      : '<span class="sh-port-ph" data-cs-portrait' + portraitAttrs(data, '') + '>' + fa('shield-halved') + '</span>';
    // Without the Editor, changing the picture is a quiet word under it.
    var chip = (data.canChangeImage && !(src && editorReady(data))) ? '<button type="button" class="sh-dpicchg sh-dq" data-cs-change-image>Change picture</button>' : '';
    var none = noTokenYet(data, src);
    return '<div class="sh-port sh-dport sh-dq">' + pic + (none ? NO_TOKEN_SLOT : '') + editorTab(data, src) + '</div>' + (none ? '<div class="cs-notoken-under">' + chip + NO_TOKEN_LINE + '</div>' : chip);
  }

  function dashProg(data) {
    var cells = [['Level', String(num(data, 'level', 1)), '']].concat(PROGRESS_KEYS.map(function (p) { return [p[0], progValue(data, p[1]), p[1]]; }));
    var sync = foundryLinked(data)
      ? '<p class="sh-dsync">' + fa('arrows-rotate') + ' Synced with Foundry. Class and level are set there.</p>' : '';
    return '<div class="sh-dprog sh-dq"><button type="button" class="sh-dprog-b" data-sheet-open="progression" aria-expanded="false">' +
      '<span class="sh-sr">Progression: </span><dl>' + cells.map(function (c) {
        return '<div><dt>' + c[0] + '</dt><dd class="num"' + (c[2] ? ' data-pv="' + c[2] + '"' : '') + '>' + c[1] + '</dd></div>';
      }).join('') + '</dl></button>' + sync + '</div>';
  }

  // A number box. With a stat key it is a button that opens the stat's small
  // card; die marks the five that roll, for a viewer who may roll them.
  // Marks a figure the sheet added up from the book, not one the hero holds.
  function bookMark(data, key) {
    return data.fromBook && data.fromBook[key] ? '<span class="sh-bookm" title="Added up from the rulebook">' + fa('book') + '<span class="sh-sr">, from the rulebook</span></span>' : '';
  }
  function dashBox(label, value, cls, stat, die, sub) {
    var inner = '<span class="sh-dk">' + label + '</span><span class="sh-dbig num">' + value + '</span>' +
      (sub ? '<span class="sh-dsub num">' + sub + '</span>' : '');
    if (!stat) return '<div class="sh-dbox' + (cls ? ' ' + cls : '') + '">' + inner + '</div>';
    return '<button type="button" class="sh-dbox sh-dstat' + (cls ? ' ' + cls : '') + '" data-cs-stat="' + stat + '" aria-haspopup="dialog" aria-expanded="false">' +
      inner + (die ? '<span class="sh-ddie">' + fa('dice') + '</span>' : '') + '</button>';
  }

  // A save is a d10 that has to reach the threshold. Foundry's save bonus is
  // added to the die, not to the threshold, so the sheet never prints the two
  // side by side ("6+ +1" read as nonsense): the threshold stands alone and the
  // bonus is said as part of the roll.
  function saveText(data) { return num(data, 'save_threshold', 6) + '+'; }

  // The bonus as Foundry reports it, '' for none. Foundry joins stacked
  // bonuses into one formula ("1 + 1"), so plain whole numbers are summed into
  // a number; anything else (dice) comes back as its text, without a leading +.
  function saveBonus(data) {
    var sb = f(data, 'save_bonus', '');
    var s = sb == null ? '' : String(scalar(sb)).replace(/−/g, '-').trim();
    if (/^[+-]?\s*\d+(\s*[+-]\s*\d+)*$/.test(s)) {
      var n = 0;
      s.replace(/\s+/g, '').replace(/[+-]?\d+/g, function (t) { n += Number(t); return t; });
      return n === 0 ? '' : n;
    }
    s = s.replace(/^\+\s*/, '');
    return s;
  }

  // "+1", "−1", or "+ 1d4" for a formula. Escaped.
  function saveBonusSigned(b) {
    if (typeof b === 'number') return signedStat(b);
    return /^[-−]/.test(b) ? '− ' + esc(b.replace(/^[-−]\s*/, '')) : '+ ' + esc(b);
  }

  // The roll a save makes: "d10", or "d10 + 1" with a bonus.
  function saveRollText(data) {
    var b = saveBonus(data);
    if (b === '') return 'd10';
    var sg = saveBonusSigned(b);
    return 'd10 ' + sg.charAt(0) + ' ' + sg.slice(1).replace(/^\s+/, '');
  }

  // The line under the threshold: "+1 to roll", '' with no bonus.
  function saveBonusLine(data) {
    var b = saveBonus(data);
    return b === '' ? '' : saveBonusSigned(b) + ' to roll';
  }

  // Features, titles and treasures whose text grants a bonus to saving
  // throws, so the card can say where the bonus comes from.
  var SAVE_BONUS_RE = /([+\-−]\s*\d+)\s+bonus to saving throws/i;
  function saveSources(data) {
    var b = saveBonus(data);
    if (b === '') return { rows: [], note: '' };
    var rows = [], sum = 0;
    ['features_json', 'titles_json', 'treasures_json'].forEach(function (k) {
      parseJson(f(data, k, ''), []).forEach(function (it) {
        if (!it || typeof it !== 'object') return;
        var text = String(it.description || '').replace(/<[^>]*>/g, ' ').replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, '$1');
        var m = SAVE_BONUS_RE.exec(text);
        if (!m || !it.name) return;
        var n = Number(m[1].replace(/\s+/g, '').replace(/^−/, '-'));
        rows.push([esc(String(it.name)), signedStat(n)]);
        sum += n;
      });
    });
    var note = '';
    if (typeof b !== 'number') note = '';
    else if (!rows.length) note = 'The sheet can’t name where it comes from, such as a feature, a title or a treasure.';
    else if (sum < b) note = 'The other ' + signedStat(b - sum) + ' comes from something the sheet can’t name, such as a treasure or an effect on the hero.';
    else if (sum > b) note = 'Not all of these count right now, so the sheet shows the ' + signedStat(b) + ' the hero has.';
    return { rows: rows, note: note };
  }

  // What the bonus means at the table: the lowest die face that ends the effect.
  function saveDieNote(data) {
    var b = saveBonus(data);
    if (typeof b !== 'number') return '';
    var need = num(data, 'save_threshold', 6) - b;
    if (need <= 1) return 'With the ' + signedStat(b) + ', any roll ends the effect.';
    if (need > 10) return 'With the ' + signedStat(b) + ', no roll of the die ends the effect.';
    return 'With the ' + signedStat(b) + ', the effect ends on a ' + need + ' or higher on the die.';
  }

  // The hero's movement modes beyond walking, as words.
  function moveModes(data) {
    var modes = parseStrList(f(data, 'movement_types', '')).map(function (m) { return String(m).toLowerCase(); })
      .filter(function (m) { return m && m !== 'walk'; });
    if (num(data, 'movement_hover', 0) && modes.indexOf('hover') === -1) modes.push('hover');
    return modes;
  }

  // A vitals box opens Rules at hand when pressed. For an editor the numbers
  // inside are buttons of their own, so the box is not one: its label opens
  // the rules instead.
  function vitalsBox(data, cls, inner) {
    if (!progCanEdit(data)) return '<button type="button" class="sh-dbox ' + cls + '" data-sheet-open="turn" aria-expanded="false">' + inner + '</button>';
    return '<div class="sh-dbox sh-dbox--vt ' + cls + '">' + inner + '</div>';
  }
  function dashLabel(data, html) {
    if (!progCanEdit(data)) return '<span class="sh-dk">' + html + '</span>';
    return '<button type="button" class="sh-dk sh-dk-open" data-sheet-open="turn" aria-expanded="false">' + html + '<span class="sh-sr">, rules at hand</span></button>';
  }

  function dashStamina(data) {
    var cur = num(data, 'stamina_current', 0), max = num(data, 'stamina_max', 0);
    var winded = windedOf(data);
    var rec = num(data, 'recoveries', 0), recMax = num(data, 'recoveries_max', 0);
    var st = staminaState(cur, winded, max);
    var temp = tempOf(data), bar = barHtml('span', cur, max, winded, temp);
    var dots = '';
    for (var i = 0; i < Math.min(recMax, 24); i++) dots += '<i' + (i < rec ? '' : ' class="off"') + '></i>';
    var subs = [];
    if (winded > 0) subs.push('<span class="sh-dsub num">Winded ' + winded + ' · Dying 0 · Dead −' + winded + '</span>');
    if (max > 0) subs.push('<span class="sh-dsub num">Catch Breath heals ' + Math.floor(max / 3) + '</span>');
    var stateHtml = '<span data-vt-state>' + (st ? ' <span class="sh-state ' + st[0] + '">' + st[1] + '</span>' : '') + '</span>';
    var inner = '<span class="sh-dstam-n">' + dashLabel(data, 'Stamina' + stateHtml) +
        '<span class="sh-dbig num">' + vtNum(data, 'stamina', '<span data-v="stamina">' + signed(cur) + '</span>') + ' <small>/ ' + wasHtml(data, 'stamina_max') + max + '</small></span></span>' +
      '<span class="sh-drec">' + dashLabel(data, 'Recoveries') + '<span class="sh-dbig num">' + vtNum(data, 'rec', '<span data-v="rec">' + rec + '</span>') +
        (recMax ? ' <small>/ ' + wasHtml(data, 'recoveries_max') + recMax + '</small>' : '') + '</span>' +
        (dots ? '<span class="sh-ddots" aria-hidden="true" data-vt-dots>' + dots + '</span>' : '') + '</span>' +
      '<span class="sh-dstam-b">' + bar + tempLine('sh-dsub', temp) + (subs.length ? '<span class="sh-dsubs">' + subs.join('') + '</span>' : '') + '</span>';
    return vitalsBox(data, 'sh-dstam', inner);
  }

  // Characteristics, the static combat numbers and Stamina, as one row of boxes.
  function dashBoxes(data) {
    var die = canRollStats(data);
    var chars = DASH_CHARS.map(function (k) {
      var v = num(data, k, 0);
      return dashBox(CHAR_LABELS[k], wasHtml(data, k) + '<span' + (v < 0 ? ' class="sh-neg"' : '') + '>' + signedStat(v) + '</span>', '', k, die);
    }).join('');
    var stat = function (label, key) {
      var v = f(data, key, null);
      return dashBox(label, wasHtml(data, key) + ((v == null || v === '') ? '–' : esc(String(scalar(v)))) + bookMark(data, key), '', key);
    };
    var combat = stat('Speed', 'speed') + stat('Stability', 'stability');
    if (isNum(data, 'disengage') || f(data, 'disengage', '') !== '') combat += stat('Disengage', 'disengage');
    if (f(data, 'size', '') !== '') combat += stat('Size', 'size');
    if (isNum(data, 'save_threshold')) combat += dashBox('Save', saveText(data) + bookMark(data, 'save_threshold'), '', 'save', false, saveBonusLine(data));
    var modes = moveModes(data).map(function (m) { return esc(humanizeId(m)); });
    if (modes.length) combat += dashBox('Moves', modes.join(', '), 'sh-dwords', 'moves');
    return '<section class="sh-dboxes sh-dq" aria-label="Characteristics, movement and Stamina">' +
      '<div class="sh-dchars">' + chars + '</div><div class="sh-dcombat">' + combat + '</div>' + dashStamina(data) + '</section>';
  }

  // ── Stat cards: pressing a number box ────────────────────────────────────
  // A characteristic's card rolls a test through Chronicle's own roll route,
  // the same request the Table makes, so the Table's notice and log read it as
  // a power roll. The other numbers' cards explain them. Only the hero's
  // player and the Director roll; anyone else gets the explanation.

  var STAT_LABELS = { speed: 'Speed', stability: 'Stability', disengage: 'Disengage', size: 'Size', save: 'Save', moves: 'Moves' };
  var STAT_RULES = { speed: 'speed', stability: 'stability', disengage: 'disengage', size: 'size', save: 'saving-throw' };
  var MOVE_RULES = { fly: 'fly', hover: 'hover', climb: 'climb-or-swim', swim: 'climb-or-swim', burrow: 'burrow', teleport: 'teleport' };
  var ROLL_STEPS = [[-2, 'Double bane', '2× bane'], [-1, 'Bane', 'Bane'], [0, 'Plain', 'Plain'], [1, 'Edge', 'Edge'], [2, 'Double edge', '2× edge']];
  var ROLL_NOTE = 'Goes to the Table. Everyone sees it.';

  function canRollStats(data) { return !!(data && data.campaignId && (data.isGm || data.isOwner)); }

  // The campaign's power roll (dice, edge, bane, tier breaks), read once per
  // campaign from the route the Table reads. null when the system declares
  // none or the read fails; a failed read is tried again next time.
  var powerRules = {};
  var powerRulesRead = {};
  function loadPowerRules(campaignId) {
    if (!campaignId || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve(null);
    if (powerRules[campaignId]) return powerRules[campaignId];
    var p = Chronicle.apiFetch('/campaigns/' + encodeURIComponent(campaignId) + '/rolls/power')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.declared) return null;
        var n = function (v) { v = Number(v); return isFinite(v) ? v : 0; };
        return { dice: j.dice || '2d10', edge: n(j.edge), bane: n(j.bane), tiers: [n((j.tiers || [])[0]), n((j.tiers || [])[1])], characteristics: j.characteristics || [] };
      })
      .catch(function () { return null; });
    powerRules[campaignId] = p;
    p.then(function (r) {
      if (r) powerRulesRead[campaignId] = r;
      else if (powerRules[campaignId] === p) delete powerRules[campaignId];
    });
    return p;
  }

  // "2d10+4" as the card prints it: "2d10 + 4", with a true minus.
  function formulaText(formula) {
    return String(formula).replace(/([+-])(\d+)$/, function (m, sign, n) { return ' ' + (sign === '-' ? '−' : '+') + ' ' + n; });
  }

  // The hero's abilities whose power roll uses this characteristic, by name.
  function rolledBy(data, key) {
    return parseAbilities(data).filter(function (a) {
      return a && powerRollChars(a).some(function (c) { return String(c).toLowerCase() === key; });
    }).map(function (a) { return String(a.name || '').replace(/\s*\([^)]*\)\s*$/, ''); }).filter(Boolean);
  }
  function namesSentence(names) {
    if (names.length > 4) names = names.slice(0, 3).concat([(names.length - 3) + ' more']);
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  // Where a number comes from, as far as the sheet can tell: the ancestry's
  // base and the kit's bonus. When those don't add up to the number shown,
  // the card says the rest comes from something it can't name.
  function statSources(data, key) {
    if (key !== 'speed' && key !== 'stability' && key !== 'disengage' && key !== 'size') return { rows: [], note: '' };
    var anc = findEntry(editRefs['ancestries.json'], originVal(data, 'ancestry'));
    var ap = (anc && anc.properties) || {};
    var ancName = anc ? String(anc.name || '') : '';
    if (key === 'size') {
      return { rows: anc && /^\d/.test(String(ap.size || '')) ? [['Ancestry', esc(ancName + ' ' + ap.size)]] : [], note: '' };
    }
    if (data.fromBook && data.fromBook[key]) {
      return { rows: bookFigure(data, key).rows, note: 'Added up from the rulebook. A feature, a title or a treasure that changes it isn\u2019t counted here.' };
    }
    var k = kitObject(data) || {};
    var kd = originDef(data, 'kit');
    var kp = (kd && kd.properties) || {};
    var kv = k[key];
    if (kv == null || kv === '') kv = kp[key + '_bonus'];
    var kitBonus = (kv == null || kv === '' || !isFinite(Number(kv))) ? null : Number(kv);
    var kitName = (k.from && k.from[key]) || kitNames(data)[0] || '';
    var rows = [], sum = 0;
    if (key === 'disengage') { rows.push(['Base', '1']); sum += 1; }
    else if (anc && ap[key] != null && isFinite(Number(ap[key]))) { rows.push(['Ancestry', esc(ancName) + ' ' + Number(ap[key])]); sum += Number(ap[key]); }
    if (kitName && kitBonus) { rows.push(['Kit', esc(kitName) + ' ' + signedStat(kitBonus)]); sum += kitBonus; }
    var shown = isNum(data, key) ? num(data, key, 0) : null;
    var note = '';
    // Without the ancestry's base there is no sum to compare against.
    var whole = key === 'disengage' || !!anc;
    if (whole && rows.length && shown != null && shown !== sum) {
      note = 'That makes ' + sum + '. The other ' + signedStat(shown - sum) + ' comes from something the sheet can’t name, such as a feature, a title or a treasure.';
    }
    if (!note && k.two && kitName && kitBonus) note = TWO_KIT_NOTE;
    return { rows: rows, note: note };
  }

  // The card's words for one stat. st carries what the card is doing: the
  // edge or bane picked, the rules once read, a result or an error.
  function statCardHtml(data, key, st) {
    var isChar = DASH_CHARS.indexOf(key) !== -1;
    var label = isChar ? CHAR_LABELS[key] : STAT_LABELS[key];
    var head, roll = '', body = '';
    if (isChar) {
      var v = num(data, key, 0);
      var pr = Chronicle && Chronicle.powerRoll;
      var rollable = canRollStats(data) && pr && typeof pr.plan === 'function' && (st.rules || !st.rulesTried);
      if (rollable && !st.rules) {
        // The campaign's rules are still on their way; the card keeps its shape.
        head = '<p class="sh-sc-h"><b>' + esc(label) + ' test</b></p>';
        roll = '<div class="sh-sc-go"><button type="button" class="sh-edsave sh-sc-roll" aria-disabled="true">Roll</button>' +
          '<span class="sh-sc-note">Getting the roll ready…</span></div>';
      } else if (rollable) {
        var plan = pr.plan(st.rules, label, v, st.step);
        var more = st.step >= 2 ? ' · a tier higher' : st.step <= -2 ? ' · a tier lower' : '';
        head = '<p class="sh-sc-h"><b>' + esc(label) + ' test</b> <span class="sh-sc-f num">' + esc(formulaText(plan.formula)) + more + '</span></p>';
        roll = '<div class="sh-sc-seg" role="group" aria-label="Edge or bane">' + ROLL_STEPS.map(function (s) {
          return '<button type="button" data-cs-sc-step="' + s[0] + '" aria-pressed="' + (st.step === s[0]) + '" aria-label="' + s[1] + '">' + s[2] + '</button>';
        }).join('') + '</div>' +
          '<div class="sh-sc-go"><button type="button" class="sh-edsave sh-sc-roll" data-cs-sc-roll' + (st.busy ? ' aria-disabled="true"' : '') + '>Roll</button>' +
          '<span class="sh-sc-note' + (st.error ? ' is-err' : st.result ? ' is-res' : '') + '">' +
          esc(st.error || (st.result ? st.result + '. In the Table’s log.' : ROLL_NOTE)) + '</span></div>';
      } else {
        head = '<p class="sh-sc-h"><b>' + esc(label) + ' ' + signedStat(v) + '</b></p>';
        if (canRollStats(data) && (st.rulesTried || !pr)) {
          roll = '<p class="sh-sc-note">' + (pr ? 'This campaign’s rolls couldn’t be read here. ' : '') + 'Roll it from the Table.</p>';
        }
      }
      var en = glossaryEntry(key);
      var names = rolledBy(data, key);
      body = (en ? '<p>' + refText(en.summary || en.description || '') + '</p>' : '') +
        (names.length ? '<p>' + esc(namesSentence(names)) + (names.length === 1 ? ' rolls it.' : ' roll it.') + '</p>' : '');
    } else {
      var val = key === 'save' ? saveText(data) : key === 'moves' ? '' : esc(String(scalar(f(data, key, '–'))));
      head = '<p class="sh-sc-h"><b>' + esc(label) + (val ? ' ' + val : '') + '</b>' +
        (key === 'save' ? ' <span class="sh-sc-f num">' + saveRollText(data) + '</span>' : '') + '</p>';
      if (key === 'moves') {
        var seen = {};
        body = moveModes(data).map(function (m) {
          var slug = MOVE_RULES[m];
          if (!slug || seen[slug]) return '';
          seen[slug] = true;
          var e = glossaryEntry(slug);
          return e ? '<p><b>' + esc(e.name || humanizeId(m)) + '.</b> ' + refText(e.summary || e.description || '') + '</p>' : '';
        }).join('');
      } else {
        var ge = glossaryEntry(STAT_RULES[key]);
        if (ge) body = '<p>' + refText(ge.summary || ge.description || '') + '</p>';
      }
      var src = key === 'save' ? saveSources(data) : statSources(data, key);
      if (src.rows.length) {
        body += '<dl class="sh-sc-src">' + src.rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd class="num">' + r[1] + '</dd>'; }).join('') + '</dl>';
      }
      if (src.note) body += '<p class="sh-sc-note">' + esc(src.note) + '</p>';
      if (key === 'save' && saveDieNote(data)) body += '<p>' + esc(saveDieNote(data)) + '</p>';
      if (!body) body = '<p class="sh-sc-note">The rules glossary has not loaded.</p>';
      // A save is a roll, just not one this sheet makes; the other boxes roll nothing.
      if (canRollStats(data)) {
        body += '<hr><p class="sh-sc-note">' + (key === 'save'
          ? 'This sheet doesn’t roll saves. Roll ' + saveRollText(data) + ' when an effect ends with a save.'
          : 'Nothing to roll here. The five characteristics above roll.') + '</p>';
      }
    }
    return '<span class="sh-sc-notch" aria-hidden="true"></span>' + head + roll + (roll && body ? '<hr>' : '') + (body ? '<div class="sh-sc-body">' + body + '</div>' : '');
  }

  // Hangs the card under its box, kept inside the row of boxes, with the
  // notch pointing at the box; Grow starts from the notch.
  function placeStatCard(card, btn, host) {
    var hr = host.getBoundingClientRect(), br = btn.getBoundingClientRect();
    var w = Math.min(340, hr.width);
    var left = Math.max(0, Math.min(br.left - hr.left - 6, hr.width - w));
    var notch = Math.max(14, Math.min(br.left - hr.left + br.width / 2 - left - 6, w - 26));
    card.style.width = w + 'px';
    card.style.left = left + 'px';
    card.style.top = (br.bottom - hr.top + 10) + 'px';
    card.style.setProperty('--sc-notch', notch + 'px');
    card.style.setProperty('--ox', (notch + 6) + 'px');
    card.style.setProperty('--oy', '0px');
  }

  // Pressing the Unfinished tape scrolls to the first red mark the reader can
  // see (each look hides the others' copies), focuses it and flashes it once.
  function goToMissing(btn) {
    var root = btn.closest('[data-sheet]') || btn.closest('.sh-id') || document;
    var marks = [].slice.call(root.querySelectorAll('.sh-miss')).filter(function (m) { return m.getClientRects().length > 0; });
    var first = marks[0];
    if (!first) return;
    var calm = reducedMotion();
    try { first.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' }); } catch (e) { first.scrollIntoView(); }
    try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); }
    first.classList.remove('is-found');
    void first.offsetWidth;
    first.classList.add('is-found');
    setTimeout(function () { first.classList.remove('is-found'); }, 1600);
  }

  function reducedMotion() {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        /^(calm|off)$/.test(document.documentElement.getAttribute('data-motion') || '');
    } catch (e) { return false; }
  }

  function attachStatCards(inst, el, data) {
    detachStatCards(inst, el);
    if (typeof document === 'undefined') return;
    // Read ahead for a viewer who may roll, so the first card opens ready.
    if (canRollStats(data) && el.querySelector('[data-cs-stat]')) loadPowerRules(data.campaignId);

    function draw() {
      var sc = inst._sc;
      if (!sc) return;
      var had = document.activeElement, step = had && had.getAttribute && had.getAttribute('data-cs-sc-step');
      var onRoll = had && had.hasAttribute && had.hasAttribute('data-cs-sc-roll');
      sc.inner.innerHTML = statCardHtml(data, sc.key, sc);
      var back = step != null ? sc.card.querySelector('[data-cs-sc-step="' + step + '"]') : onRoll ? sc.card.querySelector('[data-cs-sc-roll]') : null;
      if (back) back.focus({ preventScroll: true });
    }

    function close(refocus) {
      var sc = inst._sc;
      if (!sc) return;
      inst._sc = null;
      sc.btn.setAttribute('aria-expanded', 'false');
      sc.btn.removeAttribute('aria-controls');
      var card = sc.card;
      if (refocus && sc.btn.isConnected) sc.btn.focus({ preventScroll: true });
      // Closing is quicker than opening and only fades; Calm and Off end at once.
      if (!card.isConnected || reducedMotion()) { if (card.parentNode) card.parentNode.removeChild(card); return; }
      card.classList.add('is-closing');
      setTimeout(function () { if (card.parentNode) card.parentNode.removeChild(card); }, 90);
    }
    inst._closeStatCard = close;

    function open(btn, fromKeys) {
      var host = btn.closest('.sh-dboxes');
      if (!host) return;
      close(false);
      var key = btn.getAttribute('data-cs-stat');
      var card = document.createElement('div');
      card.className = 'sh-sc';
      card.id = 'sh-sc-' + (++dashSeq);
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', (CHAR_LABELS[key] || STAT_LABELS[key] || key));
      card.tabIndex = -1;
      var known = data.campaignId && (data.campaignId in powerRulesRead) ? powerRulesRead[data.campaignId] : undefined;
      var sc = inst._sc = { btn: btn, card: card, key: key, step: 0, rules: known || null, rulesTried: known !== undefined, busy: false, result: '', error: '', w: window.innerWidth };
      var isChar = DASH_CHARS.indexOf(key) !== -1;
      // The words are redrawn inside; the live region stays, so a result or
      // an error put into it is read out.
      card.innerHTML = '<div data-cs-sc-in></div><span class="sh-sr" role="status" data-cs-sc-live></span>';
      sc.inner = card.querySelector('[data-cs-sc-in]');
      sc.live = card.querySelector('[data-cs-sc-live]');
      sc.inner.innerHTML = statCardHtml(data, key, sc);
      host.appendChild(card);
      placeStatCard(card, btn, host);
      btn.setAttribute('aria-expanded', 'true');
      btn.setAttribute('aria-controls', card.id);
      // From the keyboard it appears at once; a press grows it out of the box.
      if (fromKeys) card.classList.add('is-open'); else growIn(card);
      var focus = function () {
        if (inst._sc !== sc) return;
        var r = card.querySelector('[data-cs-sc-roll]');
        (r || card).focus({ preventScroll: true });
      };
      focus();
      if (isChar && canRollStats(data) && !sc.rulesTried && Chronicle && Chronicle.powerRoll) {
        loadPowerRules(data.campaignId).then(function (rules) {
          if (inst._sc !== sc) return;
          sc.rules = rules;
          sc.rulesTried = true;
          var hadFocus = card.contains(document.activeElement);
          sc.inner.innerHTML = statCardHtml(data, key, sc);
          if (hadFocus) focus();
        });
      }
      // The ancestry and kit files name where Speed and the others come from.
      if (!isChar && key !== 'save' && key !== 'moves' && data.campaignId) {
        Promise.resolve(ensureEditRefs(data.campaignId, ['ancestries.json', 'kits.json'])).then(function () {
          if (inst._sc === sc) draw();
        });
      }
    }

    function roll() {
      var sc = inst._sc;
      var pr = Chronicle && Chronicle.powerRoll;
      if (!sc || sc.busy || !sc.rules || !pr) return;
      var p = pr.plan(sc.rules, CHAR_LABELS[sc.key], num(data, sc.key, 0), sc.step);
      sc.busy = true;
      sc.error = '';
      sc.live.textContent = '';
      draw();
      // characterId makes it this hero's roll: Chronicle checks the roller plays
      // the hero, and Foundry posts it as the hero's linked actor.
      var body = { formula: p.formula, label: p.label, mode: 'public' };
      if (data.entityId) body.characterId = String(data.entityId);
      Chronicle.apiFetch('/campaigns/' + encodeURIComponent(data.campaignId) + '/rolls', { method: 'POST', body: body })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (d) { return { ok: res.ok, d: d || {} }; });
        })
        .then(function (out) {
          if (!out.ok) throw { server: String(out.d.message || out.d.error || 'The roll didn’t go through. Try again.') };
          var read = typeof pr.read === 'function' ? pr.read(out.d, sc.rules) : null;
          sc.result = read ? pr.headline(read) : (out.d.total != null ? String(out.d.total) : 'Rolled');
          // Edge or bane is for one roll, as at the Table.
          sc.step = 0;
        })
        .catch(function (err) {
          // Only the server's own reason is shown; a failed request reads the same in every browser.
          sc.error = err && err.server ? err.server : 'The roll didn’t go through. Check your connection and try again.';
        })
        .then(function () {
          sc.busy = false;
          if (inst._sc !== sc) return;
          draw();
          sc.live.textContent = sc.error || (sc.result + '. In the Table’s log.');
        });
    }

    inst._onStatClick = function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var box = t.closest('[data-cs-stat]');
      if (box && el.contains(box)) {
        e.preventDefault();
        if (inst._sc && inst._sc.btn === box) close(false);
        else open(box, e.detail === 0);
        return;
      }
      var sc = inst._sc;
      if (!sc || !sc.card.contains(t)) return;
      var stepBtn = t.closest('[data-cs-sc-step]');
      if (stepBtn) {
        e.preventDefault();
        sc.step = parseInt(stepBtn.getAttribute('data-cs-sc-step'), 10) || 0;
        sc.result = '';
        sc.error = '';
        draw();
        return;
      }
      if (t.closest('[data-cs-sc-roll]')) { e.preventDefault(); roll(); }
    };
    el.addEventListener('click', inst._onStatClick);

    // Escape puts the card away before anything larger, and focus goes back
    // to the box it came from.
    inst._onStatKey = function (e) {
      if ((e.key !== 'Escape' && e.key !== 'Esc') || !inst._sc) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    el.addEventListener('keydown', inst._onStatKey, true);

    // A press anywhere else closes it, losing nothing.
    inst._onStatDown = function (e) {
      var sc = inst._sc;
      if (!sc || sc.card.contains(e.target) || sc.btn.contains(e.target)) return;
      close(false);
    };
    document.addEventListener('pointerdown', inst._onStatDown, true);

    // The card is placed for the layout it opened in, so a change of width
    // puts it away (a phone's bar sliding away on scroll changes only height).
    inst._onStatResize = function () { if (inst._sc && window.innerWidth !== inst._sc.w) close(false); };
    if (typeof window.addEventListener === 'function') window.addEventListener('resize', inst._onStatResize);

    // Tabbing out of the card closes it too.
    inst._onStatLeave = function (e) {
      var sc = inst._sc, to = e.relatedTarget;
      if (!sc || !to || sc.card.contains(to) || sc.btn === to) return;
      if (sc.card.contains(e.target) || sc.btn === e.target) close(false);
    };
    el.addEventListener('focusout', inst._onStatLeave);
  }

  function detachStatCards(inst, el) {
    if (inst._closeStatCard) inst._closeStatCard(false);
    if (inst._onStatClick) el.removeEventListener('click', inst._onStatClick);
    if (inst._onStatKey) el.removeEventListener('keydown', inst._onStatKey, true);
    if (inst._onStatLeave) el.removeEventListener('focusout', inst._onStatLeave);
    if (inst._onStatDown && typeof document !== 'undefined') document.removeEventListener('pointerdown', inst._onStatDown, true);
    if (inst._onStatResize && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('resize', inst._onStatResize);
    inst._sc = null;
    inst._onStatClick = inst._onStatKey = inst._onStatLeave = inst._onStatDown = inst._onStatResize = inst._closeStatCard = null;
  }

  function dashConditions(data) {
    var conds = parseJson(f(data, 'conditions_json', ''), []);
    return (Array.isArray(conds) ? conds : []).map(function (c) {
      return humanizeId((c && (c.name || c)) || '');
    }).filter(Boolean);
  }

  function condWords(data) { return esc(dashConditions(data).join(', ')) || 'None'; }

  // ── Conditions, set from the sheet ────────────────────────────────────────
  // The hero's player and the Director press the box and tap conditions on or
  // off; each tap saves. These are the ones the manifest's conditions field
  // takes, the book's nine first; Chronicle refuses a list holding any other.
  var COND_OPTIONS = ['bleeding', 'dazed', 'frightened', 'grabbed', 'prone', 'restrained', 'slowed', 'taunted', 'weakened',
    'burning', 'charmed', 'hidden', 'surprised'];
  function condId(c) { return String((c && (c.name || c)) || '').trim().toLowerCase(); }
  function condIds(fields) {
    var v = parseJson(fields && fields.conditions_json, []), seen = {};
    return (Array.isArray(v) ? v : []).map(condId)
      .filter(function (c) { if (COND_OPTIONS.indexOf(c) === -1 || seen[c]) return false; seen[c] = true; return true; });
  }
  // The hero's list with one condition put on or taken off. Everything else in
  // it stays as it was stored: Foundry keeps conditions this list doesn't offer.
  function condPut(stored, c, on) {
    var v = parseJson(stored, []), list = (Array.isArray(v) ? v : []).filter(function (x) { return condId(x) !== c; });
    return JSON.stringify(on ? list.concat([c]) : list);
  }
  // What keeps a player from saving the list: Chronicle takes only plain
  // conditions the system lists from them, and any list from the Director.
  function condStuck(data, stored) {
    if (data.isGm) return '';
    var v = parseJson(stored, []);
    var odd = (Array.isArray(v) ? v : []).filter(function (x) { return typeof x !== 'string' || COND_OPTIONS.indexOf(condId(x)) === -1; })[0];
    return odd == null ? '' : 'This hero also has ' + humanizeId(condId(odd) || 'something else') + ', which only the Director can change here, so the Director has to set the others too.';
  }
  function condCardHtml(data, note) {
    var on = condIds(data.fields);
    var rules = on.map(function (c) {
      var en = glossaryEntry(c);
      return en ? '<p><b>' + esc(en.name || humanizeId(c)) + '.</b> ' + refText(en.summary || en.description || '') + '</p>' : '';
    }).join('');
    return '<span class="sh-sc-notch" aria-hidden="true"></span><p class="sh-sc-h"><b>Conditions</b> <span class="sh-sc-f">Tap to put on or take off</span></p>' +
      '<div class="sh-cdp" role="group" aria-label="Conditions">' + COND_OPTIONS.map(function (c) {
        return '<button type="button" class="sh-cdb" data-cs-cond-set="' + c + '" aria-pressed="' + (on.indexOf(c) !== -1) + '">' + esc(humanizeId(c)) + '</button>';
      }).join('') + '</div>' +
      (note ? '<p class="sh-sc-note is-err" role="alert">' + esc(note) + '</p>' : '') +
      (rules ? '<hr><div class="sh-sc-body">' + rules + '</div>' : '') +
      '<p class="sh-cdmore"><button type="button" class="sh-link" data-sheet-open="turn" aria-expanded="false">All the rules at hand</button></p>';
  }
  function detachConditions(inst, el) {
    if (inst._closeCond) inst._closeCond(false);
    if (inst._onCondClick) el.removeEventListener('click', inst._onCondClick);
    if (inst._onCondKey) el.removeEventListener('keydown', inst._onCondKey, true);
    if (inst._onCondDown && typeof document !== 'undefined') document.removeEventListener('pointerdown', inst._onCondDown, true);
    inst._cd = inst._closeCond = inst._onCondClick = inst._onCondKey = inst._onCondDown = null;
  }

  function attachConditions(inst, el, data) {
    detachConditions(inst, el);
    if (typeof document === 'undefined' || !progCanEdit(data)) return;
    function paint(note) {
      [].forEach.call(el.querySelectorAll('[data-cs-cond-v]'), function (n) { n.innerHTML = condWords(data); });
      [].forEach.call(el.querySelectorAll('[data-cs-cond-chips]'), function (n) { n.innerHTML = condChips(data); });
      var cd = inst._cd;
      if (!cd) return;
      var at = document.activeElement, id = at && at.getAttribute && at.getAttribute('data-cs-cond-set');
      cd.card.innerHTML = condCardHtml(data, note);
      var back = id && cd.card.querySelector('[data-cs-cond-set="' + id + '"]');
      if (back) back.focus({ preventScroll: true });
    }
    // The sheet shows the last list Chronicle had with the taps on their way
    // put on top, so a tap that fails takes only itself back.
    var base = data.fields.conditions_json, taps = [];
    function show(note) {
      data.fields.conditions_json = taps.reduce(function (list, t) { return condPut(list, t.c, t.on); }, base);
      paint(note);
    }
    function toggle(c) {
      var tap = { c: c, on: condIds(data.fields).indexOf(c) === -1 }, saved;
      if (!taps.length) base = data.fields.conditions_json;
      taps.push(tap);
      show();
      // The hero is read again first, so a condition someone else put on in
      // the meantime stays. Saves go one at a time, in the order tapped.
      var mine = (el._csVtChain || Promise.resolve()).then(function () { return readFields(data); }).then(function (fresh) {
        // A list no longer sent can't be added to without losing it.
        if (fresh.conditions_json == null && condIds({ conditions_json: base }).length) throw new Error('save 409');
        var stuck = condStuck(data, fresh.conditions_json);
        if (stuck) throw { stuck: stuck };
        saved = condPut(fresh.conditions_json, c, tap.on);
        return saveFields(data, { conditions_json: saved });
      });
      inst._condLeft = (inst._condLeft || 0) + 1;
      el._csVtChain = mine.then(null, function () {});
      function over() { inst._condLeft--; taps.splice(taps.indexOf(tap), 1); }
      mine.then(function () {
        over();
        base = saved;
        show();
        wroteHere(inst, el);
      }, function (err) {
        over();
        var w = progWhy(progFailKind(err)), why = humanizeId(c) + ' wasn\u2019t saved. ' + (err && err.stuck ? err.stuck : w.why + '. ' + w.fix);
        show(why);
        if (!inst._cd && Chronicle.notify) Chronicle.notify(why, 'error');
      });
    }
    function close(refocus) {
      var cd = inst._cd;
      if (!cd) return;
      inst._cd = null;
      cd.btn.setAttribute('aria-expanded', 'false');
      if (refocus && cd.btn.isConnected) cd.btn.focus({ preventScroll: true });
      if (cd.card.parentNode) cd.card.parentNode.removeChild(cd.card);
    }
    inst._closeCond = close;
    function open(btn, fromKeys) {
      var host = btn.closest('[data-cs-cond-host]');
      if (!host) return;
      var card = document.createElement('div');
      card.className = 'sh-sc sh-cdc';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', 'Conditions');
      card.tabIndex = -1;
      card.innerHTML = condCardHtml(data);
      host.appendChild(card);
      placeStatCard(card, btn, host);
      btn.setAttribute('aria-expanded', 'true');
      inst._cd = { btn: btn, card: card };
      if (fromKeys) card.classList.add('is-open'); else growIn(card);
      card.focus({ preventScroll: true });
    }
    inst._onCondClick = function (e) {
      var t = e.target, btn = t && t.closest ? t.closest('[data-cs-cond]') : null;
      if (btn && el.contains(btn)) {
        e.preventDefault();
        var mine = inst._cd && inst._cd.btn === btn;
        close(false);
        if (!mine) open(btn, e.detail === 0);
        return;
      }
      if (!inst._cd || !inst._cd.card.contains(t)) return;
      var set = t.closest('[data-cs-cond-set]');
      if (set) toggle(set.getAttribute('data-cs-cond-set'));
      else if (t.closest('[data-sheet-open]')) close(false);
    };
    el.addEventListener('click', inst._onCondClick);
    inst._onCondKey = function (e) {
      if ((e.key !== 'Escape' && e.key !== 'Esc') || !inst._cd) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    el.addEventListener('keydown', inst._onCondKey, true);
    inst._onCondDown = function (e) {
      if (inst._cd && !inst._cd.card.contains(e.target) && !inst._cd.btn.contains(e.target)) close(false);
    };
    document.addEventListener('pointerdown', inst._onCondDown, true);
  }

  // The resource, surges, potency, damage and conditions: what a player looks
  // at while choosing an ability, so they sit directly above the list.
  function dashUnder(data) {
    var hrName = f(data, 'heroic_resource_name', '') || 'Heroic Resource';
    var top = topChar(data);
    var pot = potencyOf(data);
    var out = vitalsBox(data, 'sh-dres', dashLabel(data, esc(hrName)) +
      '<span class="sh-dbig num">' + vtNum(data, 'hr', '<span data-v="hr">' + signed(num(data, 'heroic_resource_current', 0)) + '</span>') + '</span><span class="sh-dsub">Heroic resource</span>');
    if (isNum(data, 'surges')) {
      out += vitalsBox(data, 'sh-dsurge', dashLabel(data, 'Surges') +
        '<span class="sh-dbig num">' + vtNum(data, 'surges', '<span data-v="surges">' + num(data, 'surges', 0) + '</span>') + '</span>' +
        (top != null && top > 0 ? '<span class="sh-dsub">+' + top + ' damage each</span>' : ''));
    }
    if (pot) {
      var pv = function (v) { return v == null ? '–' : String(v); };
      out += '<button type="button" class="sh-dbox sh-dpot" data-sheet-open="turn" aria-expanded="false"><span class="sh-dk">Potency</span>' +
        '<span class="sh-dpotv num"><b>' + pv(pot[0]) + '</b><b>' + pv(pot[1]) + '</b><b>' + pv(pot[2]) + '</b>' +
        '<span>Weak</span><span>Average</span><span>Strong</span></span></button>';
    }
    var d = damageLists(data);
    var shown = function (v) { return toDamageEntries(v).map(dmgEntryText).filter(Boolean).join(' · ') || 'None'; };
    out += '<button type="button" class="sh-dbox sh-ddmg" data-sheet-open="damage" aria-expanded="false"><span class="sh-dk">Damage</span><dl class="sh-dkv">' +
      '<dt>Immune</dt><dd>' + wasHtml(data, 'immunities', shown) + (d.imm.length ? esc(d.imm.join(' · ')) : 'None') + '</dd>' +
      '<dt>Weak to</dt><dd>' + wasHtml(data, 'weaknesses', shown) + (d.weak.length ? esc(d.weak.join(' · ')) : 'None') + '</dd>' +
      (d.status.length ? '<dt>Never</dt><dd>' + esc(d.status.join(' · ')) + '</dd>' : '') + '</dl></button>';
    var cond = '<span class="sh-dk">Conditions</span><span class="sh-dval" data-cs-cond-v>' + condWords(data) + '</span>';
    out += progCanEdit(data)
      ? '<div class="sh-dbox sh-dcond"><button type="button" class="sh-cdopen" data-cs-cond aria-expanded="false">' + cond + '</button></div>'
      : '<button type="button" class="sh-dbox sh-dcond" data-sheet-open="turn" aria-expanded="false">' + cond + '</button>';
    return '<section class="sh-dunder sh-dq" data-cs-cond-host aria-label="Resources and defenses">' + out + '</section>';
  }

  // Skills grouped as the official sheet groups them, the largest group first.
  // wide adds what each skill covers under its name, for the Skills tab.
  function dashSkillGroups(data, wide) {
    var sl = skillLists(data);
    if (!sl.skills.length) return pEmpty('No trained skills.');
    var buckets = {};
    sl.skills.forEach(function (s) {
      var id = String(s == null ? '' : s);
      var g = SKILL_TO_GROUP[id.replace(/[\s-]+/g, '').toLowerCase()] || 'other';
      (buckets[g] = buckets[g] || []).push(id);
    });
    var groups = SKILL_GROUPS.map(function (g) { return { label: g.label, list: buckets[g.key] || [] }; })
      .concat([{ label: 'Other', list: buckets.other || [] }])
      .filter(function (g) { return g.list.length; });
    groups.sort(function (a, b) { return b.list.length - a.list.length; });
    groups.forEach(function (g) { g.list.sort(function (x, y) { return humanizeId(x).localeCompare(humanizeId(y)); }); });
    return groups.map(function (g) {
      return '<p class="sh-dgrp">' + esc(g.label) + '<small>' + g.list.length + '</small></p><ul class="sh-drows">' +
        g.list.map(function (id) {
          var d = skillDef(id);
          var words = d ? (d.summary || d.description || '') : '';
          var tip = (!wide && words) ? ' data-tip="' + escAttr(words) + '" tabindex="0"' : '';
          return '<li' + tip + '>' + esc(humanizeId(id)) + (wide && words ? '<span>' + esc(words) + '</span>' : '') + '</li>';
        }).join('') + '</ul>';
    }).join('');
  }

  function dashLanguages(data) {
    var langs = skillLists(data).langs.map(function (l) { return humanizeId(l); });
    return langs.length ? '<p class="sh-dplain">' + esc(langs.join(', ')) + '</p>' : pEmpty('None yet.');
  }

  // The kit's numbers as label and value rows. Values are user authored, so a
  // number is signed and anything else escaped.
  function dashKitRows(data) {
    var k = kitObject(data);
    if (!k) return '';
    var has = function (v) { return v != null && v !== '' && v !== 0; };
    var rows = [];
    if (has(k.stamina)) rows.push(['Stamina', dashSignal(k.stamina) + (typeof k.stamina === 'number' ? ' per echelon' : '')]);
    [['Speed', 'speed'], ['Stability', 'stability'], ['Disengage', 'disengage']].forEach(function (p) {
      if (has(k[p[1]])) rows.push([p[0], dashSignal(k[p[1]])]);
    });
    [['Melee damage', 'melee'], ['Ranged damage', 'ranged']].forEach(function (p) {
      var t = [k[p[1] + 'DamageT1'], k[p[1] + 'DamageT2'], k[p[1] + 'DamageT3']];
      if (t.some(has)) rows.push([p[0], t.map(function (v) { return (v == null || v === '') ? '–' : dashSignal(v); }).join(' / ')]);
    });
    [['Melee distance', 'meleeDistance'], ['Ranged distance', 'rangedDistance']].forEach(function (p) {
      if (has(k[p[1]])) rows.push([p[0], dashSignal(k[p[1]])]);
    });
    if (!rows.length) return '';
    return '<dl class="sh-dkit">' + rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd class="num">' + r[1] + '</dd></div>'; }).join('') + '</dl>';
  }

  function dashKitName(data) {
    return kitNames(data).join(', ');
  }
  // Every kit the hero carries: the kit field's names (a tactician's two are
  // stored joined with commas) and any other kit Foundry synced details for,
  // so a second kit set in Foundry shows even when the field names one.
  function kitNames(data) {
    var out = [];
    var add = function (n) {
      n = String(n || '').trim();
      if (n && !out.some(function (x) { return x.toLowerCase() === n.toLowerCase(); })) out.push(n);
    };
    kitFieldNames(data).forEach(add);
    kitDetailList(data).forEach(function (k) {
      var n = k && String(k.name || '').trim();
      if (n && n.toLowerCase() !== 'kit' && n.toLowerCase() !== 'new kit') add(n);
    });
    return out;
  }

  function dashRailInner(data) {
    var sl = skillLists(data);
    var kit = dashKitName(data);
    var kitRows = dashKitRows(data);
    var unused = noKitNote(data);
    return '<section class="sh-dcard"><h3 class="sh-dh">Skills<small>' + sl.skills.length + '</small></h3>' + dashSkillGroups(data, false) +
        '<p class="sh-dmore"><button type="button" class="sh-link" data-sheet-open="skills" aria-expanded="false">What each one covers</button></p></section>' +
      '<section class="sh-dcard"><h3 class="sh-dh">Languages<small>' + sl.langs.length + '</small></h3>' + dashLanguages(data) + '</section>' +
      '<section class="sh-dcard"><h3 class="sh-dh">Kit' + (kit ? '<small>' + esc(kit) + '</small>' : unused ? '<small>Not used</small>' : '') + '</h3>' +
        (kit ? '<div class="sh-dkitw">' + kitWords(data, 'sh-dplain') + '</div>' : '') +
        (unused ? noKitHtml(unused, 'sh-dplain') : kit || kitRows ? kitRows || pEmpty(kitNoNumbers(data)) : pEmpty('No kit equipped.')) +
        (kit ? '<p class="sh-dmore"><button type="button" class="sh-link" data-sheet-open="kit" aria-expanded="false">Kit details</button></p>' : '') + '</section>';
  }

  // The tabs the hero has. Story is a permission gate, as the panel is; Skills
  // is a tab only while the sheet is too narrow for the left column.
  function dashTabList(data) {
    var own = parseAbilities(data).filter(function (a) { return a && typeof a === 'object' && !isEveryHero(a); }).length;
    var list = [
      { id: 'abilities', label: 'Abilities', n: own },
      { id: 'skills', label: 'Skills', n: skillLists(data).skills.length, narrow: true },
      { id: 'features', label: 'Features', n: featureCount(data) },
      { id: 'equipment', label: 'Equipment' }
    ];
    list.push({ id: 'story', label: 'Story' });
    return list;
  }

  // The Equipment tab's kit part, on its own so a kit pick redraws it
  // without touching the docked Items piece beside it.
  function dashEquipKit(data) {
    var kit = dashKitName(data);
    var rows = dashKitRows(data);
    var unused = noKitNote(data);
    return '<h3 class="sh-dsec">' + (kit ? 'Kit: ' + esc(kit) : unused ? 'Kit: not used' : 'Kit') + '</h3>' +
      (kit ? '<div class="sh-dkitw sh-dpw">' + kitWords(data, 'sh-dpara') + '</div>' : '') +
      (unused ? noKitHtml(unused, 'sh-dpara') : kit || rows ? (rows || pEmpty(kitNoNumbers(data))) : pEmpty('No kit equipped.')) +
      (kit ? '<p class="sh-dmore"><button type="button" class="sh-link" data-sheet-open="kit" aria-expanded="false">Kit details</button></p>' : '');
  }

  function dashEquipment(data) {
    var out = '<div data-cs-dkit>' + dashEquipKit(data) + '</div>';
    // With the Armory on, a host that docks takes its Items piece into the
    // slot (the hero's pack and money); one that doesn't leaves the pointer
    // to the page's Items tab, which the CSS hides behind a filled slot.
    if (data.armoryItems) {
      out += '<div class="sh-dslot" data-sheet-dock-piece="items"><h3 class="sh-dsec">Pack and money</h3></div>' +
        '<div class="sh-dslotfb"><h3 class="sh-dsec">Items</h3><p class="sh-dpara">Pack and money live in the page’s Items tab.</p>' +
        '<p class="sh-dmore" data-cs-items-row hidden><button type="button" class="sh-link" data-cs-go-items>Go to items ' + fa('arrow-down') + '</button></p></div>';
    } else {
      out += '<h3 class="sh-dsec">Items</h3><div class="sh-dlist">' + pItemsPanel(data) + '</div>';
    }
    return out;
  }

  function dashPaneHtml(id, data) {
    // The Skills tab stands in for the left column, so it keeps the way into
    // the Skills panel, where skills and languages are chosen.
    if (id === 'skills') return dashSkillGroups(data, true) + '<h3 class="sh-dsec">Languages</h3>' + dashLanguages(data) +
      '<p class="sh-dmore"><button type="button" class="sh-link" data-sheet-open="skills" aria-expanded="false">What each one covers</button></p>';
    if (id === 'features') return '<div class="sh-dlist">' + pFeaturesPanel(data) + '</div>';
    if (id === 'equipment') return dashEquipment(data);
    // Where the hero comes from is for every reader; the backstory and GM
    // lore under it keep the panel's gates.
    if (id === 'story') {
      return '<h3 class="sh-dsec">Where they come from</h3>' + originRows(data) +
        (data.isGm || data.isOwner ? '<div class="sh-dlist sh-dnotes">' + pNotesPanel(data, true) + '</div>' : '');
    }
    return '';
  }

  function dashTabs(data, uid) {
    return '<div class="sh-dtabs sh-dq" role="tablist" aria-label="Sheet sections">' + dashTabList(data).map(function (t) {
      var on = t.id === 'abilities';
      return '<button type="button" role="tab" class="sh-dtab' + (t.narrow ? ' sh-dnarrow' : '') + '" id="cs-dt-' + uid + '-' + t.id + '"' +
        ' aria-controls="cs-dp-' + uid + '-' + t.id + '" aria-selected="' + on + '" tabindex="' + (on ? '0' : '-1') + '" data-cs-dtab="' + t.id + '">' +
        t.label + (t.n != null ? '<small class="num">' + t.n + '</small>' : '') + '</button>';
    }).join('') + '<span class="sh-dhost" data-sheet-dock-tabs></span></div>';
  }

  function dashPanes(data, uid) {
    return dashTabList(data).filter(function (t) { return t.id !== 'abilities'; }).map(function (t) {
      return '<div class="sh-dpane sh-dq" role="tabpanel" id="cs-dp-' + uid + '-' + t.id + '" aria-labelledby="cs-dt-' + uid + '-' + t.id + '"' +
        ' data-dpane="' + t.id + '" data-cs-dpane-body="' + t.id + '">' + dashPaneHtml(t.id, data) + '</div>';
    }).join('');
  }

  // The slim strip that follows the reader down the list once the boxes have
  // scrolled away. It repeats what is on the boxes, so it is hidden from
  // assistive technology and holds nothing to press.
  function dashPin(data) {
    var cur = num(data, 'stamina_current', 0), max = num(data, 'stamina_max', 0);
    var winded = windedOf(data);
    var hrName = f(data, 'heroic_resource_name', '') || 'Heroic Resource';
    var src = portraitSrc(data);
    var rec = num(data, 'recoveries', 0), recMax = num(data, 'recoveries_max', 0);
    var box = function (k, label, cls) {
      return '<span class="sh-dpin-v num' + (cls || '') + '"><span class="sh-dk">' + label + '</span><span class="sh-dpin-n">' + vtNum(data, k, '<span data-v="' + k + '">' + (k === 'stamina' ? signed(cur) : k === 'rec' ? rec : signed(num(data, VT[k].field, 0))) + '</span>') +
        (k === 'stamina' ? ' <small>/ ' + max + '</small>' : k === 'rec' && recMax ? ' <small>/ ' + recMax + '</small>' : '') + '</span>' +
        (k === 'stamina' ? barHtml('span', cur, max, winded, tempOf(data)) : '') + '</span>';
    };
    return '<div class="sh-dpin sh-dq" role="group" aria-label="Numbers in play"><div class="sh-dpin-in">' +
      (src ? '<span class="sh-dpin-port" aria-hidden="true"><img src="' + escAttr(src) + '" alt=""></span>' : '') +
      '<span class="sh-dpin-who" aria-hidden="true">' + esc(data.name || 'Unnamed Hero') + '</span>' +
      box('stamina', 'Stamina', ' sh-dpin-st') + box('hr', esc(hrName)) + (isNum(data, 'surges') ? box('surges', 'Surges') : '') + box('rec', 'Recoveries', ' sh-dpin-rec') +
      '</div></div>';
  }

  // ── The dashboard's ability lists ──────────────────────────────────────────

  // Each group has its own columns, as Foundry's sheet does: main actions and
  // free strikes show damage, maneuvers what they do, triggered actions their
  // trigger.
  var DASH_AB_LABELS = { main: 'Main action', maneuver: 'Maneuver', triggered: 'Triggered action', free: 'Free strike' };
  var TIER_BANDS = ['≤11', '12–16', '17+'];
  var TIER_MOST = ['11 or less', '12 to 16', '17 or more'];

  function abCost(a) { return Number(a && a.cost) > 0 ? Number(a.cost) : 0; }

  // The dashboard counts the Free Strike main action, which every hero has,
  // with the other common moves; the face keeps it where it always was.
  function isEveryHero(a) {
    if (isCommonAbility(a)) return true;
    var c = String((a && a.category) || '').toLowerCase();
    return !!a && !abCost(a) && c !== 'signature' && c !== 'heroic' && c !== 'freestrike' &&
      String(a.name || '').trim().toLowerCase() === 'free strike';
  }
  function heroHave(data) { return num(data, 'heroic_resource_current', 0); }
  // A Talent can spend clarity they don't have, down to minus (1 + Reason)
  // (the Heroes book's Talent; book/chapters/classes.yaml says the same). An
  // ability that forbids negative clarity keeps the plain limit.
  function isClarity(data) {
    return String(f(data, 'heroic_resource_name', '') || '').trim().toLowerCase() === 'clarity' ||
      String(f(data, 'class', '') || '').trim().toLowerCase() === 'talent';
  }
  function clarityFloor(data) { return Math.max(0, 1 + num(data, 'reason', 0)); }
  var NO_NEGATIVE = /can(?:'|\u2019|no)?t\s+use\s+this\s+ability\s+if\s+doing\s+so\s+would\s+(?:cause\s+you\s+to\s+)?have\s+negative\s+clarity/i;
  // Every text the ability carries, as plain words: Foundry's is HTML, with
  // tags, entities and line breaks anywhere in a sentence.
  function abilityWords(v, out, depth) {
    if (depth > 4 || v == null) return out;
    if (typeof v === 'string') out.push(cleanFoundryText(v));
    else if (typeof v === 'object') Object.keys(v).forEach(function (k) { abilityWords(v[k], out, depth + 1); });
    return out;
  }
  function forbidsNegative(a) { return NO_NEGATIVE.test(abilityWords(a, [], 0).join(' ')); }
  // The most this ability's cost may be right now.
  function heroReach(a, data) {
    var have = heroHave(data);
    if (!isClarity(data) || (a && forbidsNegative(a))) return have;
    return have + clarityFloor(data);
  }
  // Only a cost can be out of reach: a free ability is always there, even
  // when the resource has gone below zero.
  function cantPay(a, data) { var c = abCost(a); return c > 0 && c > heroReach(a, data); }
  // What the hero can pay with, as the switch and the fold line say it:
  // "Only what 3 Wrath pays for", or for a Talent who may go below zero
  // "Only what 2 Clarity pays for, down to −3". Every viewer reads it, so it
  // never says "you".
  function payWords(data, lead) {
    var have = signed(heroHave(data)) + ' ' + heroResName(data);
    var floor = isClarity(data) ? clarityFloor(data) : 0;
    var below = floor ? ', down to \u2212' + floor : '';
    if (lead === 'only') return 'Only what ' + have + ' pays for' + below;
    return 'cost over ' + have + (floor ? ', even down to \u2212' + floor : '');
  }
  // A count as the sheet prints it: a true minus sign below zero.
  function signed(n) { return n < 0 ? '\u2212' + (-n) : String(n); }
  // An opened ability's cost line, by the same reach as the list: a Talent
  // who may go below zero is told where the cost leaves them, and is short
  // only past the floor.
  function payLine(a, data) {
    var c = abCost(a), have = heroHave(data), reach = heroReach(a, data), short = c > reach;
    var head = 'Costs ' + esc(costLabel(a, data)) + '. You have ' + signed(have);
    var tail;
    if (reach > have) tail = short ? ' and can go down to \u2212' + (reach - have) + ', so ' + (c - reach) + ' short.' :
      (c > have ? ', so you\u2019d go to \u2212' + (c - have) + '.' : '.');
    else tail = short ? ', so ' + (c - have) + ' short.' : '.';
    return '<p class="sh-dpay' + (short ? ' is-short' : '') + '">' + head + tail + '</p>';
  }
  function heroResName(data) { return f(data, 'heroic_resource_name', '') || 'Heroic Resource'; }

  // The first sentence of a text, whole, for the line under a row's name.
  function firstSentence(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    var m = t.match(/^(.+?[.!?])(\s|$)/);
    return teaser(m ? m[1] : t, 320);
  }

  function dashAbCost(a, data) {
    if (groupOf(a) === 'signature') return '<span class="sh-dac is-sig">Signature</span>';
    var c = abCost(a), have = heroHave(data);
    if (!c) return '<span class="sh-dac"></span>';
    return '<span class="sh-dac num">' + esc(costLabel(a, data)) +
      (cantPay(a, data) ? '<span class="sh-sr">, you have ' + signed(have) + '</span>' : '') + '</span>';
  }

  // The hero's tier results. A main action with no power roll says so, so an
  // empty cell is never read as missing data.
  function dashAbResult(a, data, kind) {
    var r = heroResult(a, heroBest(a, data));
    if (r) {
      // The numbers stay on one line; the damage types wrap under them.
      var m = r.match(/^([-\d.]+(?: · [-\d.]+)*)(?: (.+))?$/);
      var nums = m ? m[1] : r, types = m && m[2] ? m[2] : '';
      return '<span class="sh-dadm num"><span class="sh-dadm-n">' + esc(nums).replace(/ · /g, '<i aria-hidden="true">·</i>') + '</span>' +
        (types ? ' <small>' + esc(types) + '</small>' : '') + '</span>';
    }
    if (kind === 'main' && !powerRollChars(a).length) return '<span class="sh-dadm is-none">No roll</span>';
    return '<span class="sh-dadm"></span>';
  }

  // One ability as one line; it unfolds in place to the full card, which is
  // built when first asked for.
  function dashAbRow(a, data, kind, idx, uid) {
    var short = cantPay(a, data);
    var dist = distanceLabel(a), tgt = kind === 'free' ? '' : targetLabel(a);
    var note = '';
    if (kind === 'triggered' && a.trigger) note = '<span class="sh-danote"><b>Trigger</b> ' + esc(firstSentence(cleanFoundryText(a.trigger))) + '</span>';
    else if (kind === 'maneuver') {
      var one = firstSentence(abilityEffectText(a));
      if (one) note = '<span class="sh-danote">' + esc(one) + '</span>';
    }
    if (a.grantedFrom) note += '<span class="sh-danote sh-dafrom">from ' + esc(a.grantedFrom) + '</span>';
    var id = 'cs-da-' + uid + '-' + idx;
    return '<div class="sh-dai' + (short ? ' is-short' : '') + '">' +
      '<button type="button" class="sh-dar" aria-expanded="false" aria-controls="' + id + '" data-cs-dar="' + idx + '">' +
        '<span class="sh-dan">' + esc(a.name || 'Untitled') + '</span>' + (kind === 'free' ? '<span></span>' : dashAbCost(a, data)) +
        '<span class="sh-dad">' + esc(dist) + '</span><span class="sh-dat">' + esc(tgt) + '</span>' +
        dashAbResult(a, data, kind) + '<span class="sh-dachev" aria-hidden="true">' + fa('chevron-down') + '</span>' + note +
      '</button><div class="sh-dacard" id="' + id + '" hidden></div></div>';
  }

  // A hero with no free strike synced still gets its line, from the kit, with
  // its card already written.
  function dashFreeStrikeRow(data, uid) {
    var p = freeStrikeParts(data);
    var id = 'cs-da-' + uid + '-free';
    return '<div class="sh-dai">' +
      '<button type="button" class="sh-dar" aria-expanded="false" aria-controls="' + id + '" data-cs-dar="-1">' +
        '<span class="sh-dan">' + esc(p.name) + '</span><span></span><span class="sh-dad">' + esc(p.dist) + '</span><span class="sh-dat"></span>' +
        '<span class="sh-dadm num">' + (p.bonus ? 'kit ' + esc(p.bonus) : '') + '</span>' +
        '<span class="sh-dachev" aria-hidden="true">' + fa('chevron-down') + '</span>' +
      '</button><div class="sh-dacard is-one" id="' + id + '" hidden><div class="sh-darules">' + p.body + '</div></div></div>';
  }

  // ── Using an ability from its own card ────────────────────────────────────
  // Roll and pay in one press: the roll goes to the Table as the stat cards'
  // tests do, and only once it lands is the cost taken, so a failed roll
  // never costs anything. What each ability's bar holds (edge or bane, the
  // last result) is kept by hero and name, so a redraw doesn't lose it.
  var useStates = {};
  function useState(a, data) {
    var k = String(data.entityId || '') + '/' + abilityKey(a.name);
    return useStates[k] || (useStates[k] = { step: 0, busy: false, tier: 0, result: '', paid: '', error: '' });
  }
  function canUse(a, data) {
    return !!a && canRollStats(data) && !!(Chronicle && Chronicle.powerRoll) && (heroBest(a, data) != null || abCost(a) > 0);
  }
  function edgeSegHtml(step, attr) {
    return '<div class="sh-sc-seg" role="group" aria-label="Edge or bane">' + ROLL_STEPS.map(function (s) {
      return '<button type="button" ' + attr + '="' + s[0] + '" aria-pressed="' + (step === s[0]) + '" aria-label="' + s[1] + '">' + s[2] + '</button>';
    }).join('') + '</div>';
  }
  function useBarHtml(a, data, idx) {
    return canUse(a, data) ? '<div class="sh-use" data-cs-use="' + idx + '"><div data-cs-use-in>' + useInner(a, data) + '</div><span class="sh-sr" role="status" data-cs-use-live></span></div>' : '';
  }
  function useInner(a, data) {
    var st = useState(a, data), rolls = heroBest(a, data) != null, cost = abCost(a);
    var short = cost > 0 && cantPay(a, data);
    var pays = cost > 0 && !short && progCanEdit(data);
    var what = rolls ? 'Roll' : 'Use';
    var label = pays ? what + ', pay ' + costLabel(a, data) : rolls ? (cost ? 'Roll without paying' : 'Roll') : '';
    var note = st.error ? '<span class="sh-sc-note is-err">' + esc(st.error) + '</span>'
      : st.result || st.paid ? '<span class="sh-sc-note is-res">' + esc([st.result, st.paid].filter(Boolean).join('. ')) + '.' +
          (st.undo ? ' <button type="button" class="sh-link" data-cs-use-undo>Undo the cost</button>' : '') + '</span>'
      : rolls ? '<span class="sh-sc-note">' + esc(ROLL_NOTE) + '</span>' : '';
    return (rolls ? edgeSegHtml(st.step, 'data-cs-use-step') : '') +
      '<div class="sh-sc-go">' + (label ? '<button type="button" class="' + (cost && !pays ? 'sh-vt-act sh-use-bare' : 'sh-edsave sh-sc-roll') + '" data-cs-use-go' + (st.busy ? ' aria-disabled="true"' : '') + '>' + esc(label) + '</button>' : '') +
      note + '</div>';
  }

  // Redraws what depends on the resource after it changes: open bars and
  // cost lines, which rows are out of reach, and the lines that fold them.
  function paintUse(el, data) {
    if (!el || !el.querySelectorAll) return;
    var all = parseAbilities(data);
    [].forEach.call(el.querySelectorAll('[data-cs-use]'), function (bar) {
      var a = all[parseInt(bar.getAttribute('data-cs-use'), 10)];
      if (a) drawUse(bar, a, data);
    });
    var own = all.filter(function (a) { return a && typeof a === 'object' && !isEveryHero(a); });
    [].forEach.call(el.querySelectorAll('.sh-dar[data-cs-dar]'), function (b) {
      var a = all[parseInt(b.getAttribute('data-cs-dar'), 10)];
      if (a && b.parentNode) b.parentNode.classList.toggle('is-short', cantPay(a, data));
    });
    [].forEach.call(el.querySelectorAll('[data-cs-dafford]'), function (b) {
      b.hidden = !own.some(function (a) { return cantPay(a, data); });
      var w = b.querySelector('[data-cs-dafford-w]');
      if (w) w.innerHTML = affordWords(own, data);
    });
    [].forEach.call(el.querySelectorAll('[data-cs-cut]'), function (n) {
      var kind = n.parentNode.getAttribute('data-dgroup'), open = n.parentNode.classList.contains('is-all');
      n.innerHTML = dashCut(sortOwn(kind, own.filter(function (a) { return actionKind(a) === kind; })), data);
      var b = open && n.querySelector('[data-cs-dshow]');
      if (b) { b.setAttribute('aria-expanded', 'true'); b.textContent = 'Fold them away'; }
    });
  }
  // One bar, its cost line and the tier the last roll landed on. Focus stays
  // on the control it was on.
  function drawUse(bar, a, data) {
    var st = useState(a, data), inn = bar.querySelector('[data-cs-use-in]');
    var act = document.activeElement, sel = null;
    if (inn && act && inn.contains(act)) {
      sel = act.hasAttribute('data-cs-use-step') ? '[data-cs-use-step="' + act.getAttribute('data-cs-use-step') + '"]' : '[data-cs-use-go]';
    }
    if (inn) inn.innerHTML = useInner(a, data);
    var back = sel && inn.querySelector(sel);
    if (back) back.focus({ preventScroll: true });
    var host = bar.closest('.sh-dacard,.fold-in');
    if (!host) return;
    var pay = host.querySelector('[data-cs-payline]');
    if (pay) pay.innerHTML = payLine(a, data);
    [].forEach.call(host.querySelectorAll('.sh-dtier > div,.sx-tiers > .ds-tr'), function (row) {
      var n = [].indexOf.call(row.parentNode.children, row) + 1;
      row.classList.toggle('is-hit', n === st.tier);
    });
  }

  function attachUse(inst, el, data) {
    if (!canRollStats(data)) return;
    function bars(a) {
      var all = parseAbilities(data);
      return [].filter.call(el.querySelectorAll('[data-cs-use]'), function (b) {
        var x = all[parseInt(b.getAttribute('data-cs-use'), 10)];
        return x && abilityKey(x.name) === abilityKey(a.name);
      });
    }
    function draw(a, aloud) {
      bars(a).forEach(function (b) {
        drawUse(b, a, data);
        var live = b.querySelector('[data-cs-use-live]');
        if (live && aloud) live.textContent = aloud;
      });
    }
    function pay(a, st) {
      if (!inst._vt || !inst._vt.pay) { st.busy = false; st.error = st.result + '. The cost wasn\u2019t taken.'; draw(a); return; }
      var res = heroResName(data), cost = costLabel(a, data);
      inst._vt.pay(a, {
        landed: function (got, before) {
          st.busy = false;
          st.paid = 'Paid ' + cost + ', ' + signed(got.left) + ' left';
          st.undo = { before: before, patch: got.patch };
          draw(a, [st.result, st.paid].filter(Boolean).join('. ') + '.');
        },
        fell: function (o) {
          st.busy = false;
          st.error = (st.result ? st.result + '. ' : '') + (o.none ? o.none : o.unsure
            ? 'The answer was lost, so the cost may have been paid. Check your ' + res + ' before you pay again.'
            : o.why + ', so nothing was paid. ' + o.fix);
          draw(a, st.error);
        }
      });
    }
    // What was paid is kept as numbers, not as a way to put it back, so an
    // Undo pressed after a redraw goes through the sheet on screen.
    function unpay(a) {
      var st = useState(a, data), undo = st.undo, paid = st.paid;
      if (!undo || st.busy || !inst._vt || !inst._vt.unpay) return;
      st.undo = null;
      st.busy = true;
      st.paid = 'Putting the cost back';
      draw(a);
      inst._vt.unpay(undo, {
        landed: function () {
          st.busy = false;
          st.paid = '';
          if (!st.result) st.result = 'The cost is put back';
          draw(a, 'The cost is put back.');
        },
        fell: function (o) {
          st.busy = false;
          if (o.why) { st.undo = undo; st.paid = 'The cost wasn\u2019t put back: ' + o.why + '. ' + paid; }
          else st.paid = o.none ? '' : 'The answer was lost, so check your ' + heroResName(data);
          draw(a, st.paid ? st.paid + '.' : 'Nothing left to put back.');
        }
      });
    }
    function go(a) {
      var st = useState(a, data), pr = Chronicle.powerRoll, best = heroBest(a, data);
      if (st.busy) return;
      var pays = abCost(a) > 0 && !cantPay(a, data) && progCanEdit(data);
      st.busy = true;
      st.tier = 0;
      st.result = st.paid = st.error = '';
      st.undo = null;
      if (best == null) { draw(a); if (pays) pay(a, st); else { st.busy = false; draw(a); } return; }
      draw(a);
      loadPowerRules(data.campaignId).then(function (rules) {
        if (!rules) throw { server: 'This campaign\u2019s rolls couldn\u2019t be read here. Roll it from the Table.' };
        var p = pr.plan(rules, 'Power roll', best, st.step);
        var body = { formula: p.formula, label: p.label, mode: 'public', characterId: String(data.entityId || '') };
        // Only a main action can be a critical hit; the server judges the dice.
        if (actionKind(a) === 'main' || actionKind(a) === 'free') body.critTags = ['main-action'];
        return Chronicle.apiFetch('/campaigns/' + encodeURIComponent(data.campaignId) + '/rolls', { method: 'POST', body: body }).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (d) {
            if (!res.ok) throw { server: String((d && (d.message || d.error)) || 'The roll didn\u2019t go through. Try again.') };
            var read = typeof pr.read === 'function' ? pr.read(d, rules) : null;
            st.tier = read ? read.tier : 0;
            st.result = read ? pr.headline(read) : d.total != null ? String(d.total) : 'Rolled';
            st.step = 0;
          });
        });
      }).then(function () {
        if (pays) { draw(a); pay(a, st); return; }
        st.busy = false;
        draw(a, st.result + '. In the Table\u2019s log.');
      }, function (err) {
        st.busy = false;
        st.error = err && err.server ? err.server : 'The roll didn\u2019t go through. Check your connection and try again.';
        draw(a, st.error);
      });
    }
    inst._onUseClick = function (e) {
      var t = e.target, bar = t && t.closest ? t.closest('[data-cs-use]') : null;
      if (!bar || !el.contains(bar)) return;
      var a = parseAbilities(data)[parseInt(bar.getAttribute('data-cs-use'), 10)];
      if (!a) return;
      var st = useState(a, data), step = t.closest('[data-cs-use-step]');
      if (step) {
        st.step = parseInt(step.getAttribute('data-cs-use-step'), 10) || 0;
        st.tier = 0;
        st.result = st.paid = st.error = '';
        st.undo = null;
        draw(a);
      } else if (t.closest('[data-cs-use-undo]')) unpay(a);
      else if (t.closest('[data-cs-use-go]')) go(a);
    };
    el.addEventListener('click', inst._onUseClick);
  }

  // The full card: the rules as written on the left, and on the right the
  // same ability worked out for this hero (the roll, how often each tier comes
  // up, the results with potency filled in) and whether they can pay for it.
  function dashAbCard(a, data, idx) {
    var best = heroBest(a, data);
    var you = '';
    if (best != null) {
      var odds = tierOdds(best);
      var most = odds.indexOf(Math.max.apply(null, odds));
      var pot = potencyOf(data);
      var landed = useState(a, data).tier;
      var rows = '';
      for (var n = 1; n <= 3; n++) {
        var txt = tierFragments(a, n, best);
        if (pot) {
          txt = txt.replace(/<\s*(WEAK|AVERAGE|STRONG)\b/g, function (m, w) {
            var v = pot[{ WEAK: 0, AVERAGE: 1, STRONG: 2 }[w]];
            return v == null ? m : '< ' + v;
          });
        }
        rows += '<div' + (landed === n ? ' class="is-hit"' : '') + '><dt class="num">' + TIER_BANDS[n - 1] + '<small>' + odds[n - 1] + ' in 100</small></dt>' +
          '<dd>' + (txt ? refSynced(txt) : '<span class="ds-muted">—</span>') + '</dd></div>';
      }
      you += '<p class="sh-droll num">2d10 ' + (best < 0 ? '− ' + (-best) : '+ ' + best) +
          '<span>most often ' + TIER_MOST[most] + '</span></p>' +
        '<div class="sh-dodds" aria-hidden="true">' + odds.map(function (o) { return '<i style="flex:' + o + '"></i>'; }).join('') + '</div>' +
        '<dl class="sh-dtier">' + rows + '</dl>';
    }
    if (abCost(a)) you += '<div data-cs-payline>' + payLine(a, data) + '</div>';
    else if (groupOf(a) === 'signature') you += '<p class="sh-dpay">A signature ability. It costs nothing.</p>';
    you += useBarHtml(a, data, idx);
    var who = esc(firstName(data.name));
    return '<div class="sh-darules">' + (abilityRulesHtml(a) || fallbackBodyHtml(a)) + '</div>' +
      (you ? '<div class="sh-dyou"><h4>For ' + who + '</h4>' + you + '</div>' : '');
  }

  function sortOwn(kind, list) {
    if (kind === 'free') return list;
    return list.slice().sort(function (x, y) {
      var sx = groupOf(x) === 'signature' ? 0 : 1, sy = groupOf(y) === 'signature' ? 0 : 1;
      return (sx - sy) || (abCost(x) - abCost(y)) || String(x.name || '').localeCompare(String(y.name || ''));
    });
  }

  // A group of rows under its own column headings. What the hero cannot pay
  // for folds into one line that still names each and its cost.
  function dashAbGroup(kind, list, data, all, uid) {
    var rolled = (kind === 'main' || kind === 'free') &&
      (!list.length || list.some(function (a) { return !!heroResult(a, heroBest(a, data)); }));
    var cols = kind === 'free' ? '<span></span><span>Distance</span><span></span>' : '<span>Cost</span><span>Distance</span><span>Target</span>';
    var rows = list.length
      ? list.map(function (a) { return dashAbRow(a, data, kind, all.indexOf(a), uid); }).join('')
      : dashFreeStrikeRow(data, uid);
    return '<section class="sh-dag" data-dgroup="' + kind + '">' +
      '<div class="sh-dagh"><h3>' + DASH_AB_LABELS[kind] + (list.length ? '<small class="num">' + list.length + '</small>' : '') + '</h3>' +
        '<span class="sh-dcols" aria-hidden="true">' + cols + '</span>' +
        (rolled ? '<span class="sh-dtiers num" aria-hidden="true">Damage at ≤11 · 12–16 · 17+</span>' : '<span></span>') + '</div>' +
      rows + '<div data-cs-cut>' + dashCut(list, data) + '</div></section>';
  }
  // The line that names what a group folds away, and its cost. Redrawn alone
  // when the resource changes.
  function dashCut(list, data) {
    var short = list.filter(function (a) { return cantPay(a, data); });
    if (!short.length) return '';
    return '<p class="sh-dcut"><span class="sh-dcut-lead">' + short.length + (short.length < list.length ? ' more' : '') +
          ' ' + esc(payWords(data)) + '</span><span class="sh-dcut-names">' +
        short.map(function (a, i) {
          return '<span class="sh-dcut-nm">' + esc(a.name || 'Untitled') + ' <b class="num">' + abCost(a) + '</b>' +
            (i < short.length - 1 ? '<span class="sh-dsep" aria-hidden="true">·</span>' : '') + '</span>';
        }).join(' ') + '</span>' +
        '<button type="button" class="sh-link" data-cs-dshow aria-expanded="false">Show them</button></p>';
  }

  // The moves every hero has, as one paragraph of names. A name unfolds that
  // move's card under the paragraph.
  function dashEvery(common, all, uid) {
    if (!common.length) return '';
    var list = common.slice().sort(function (x, y) { return String(x.name || '').localeCompare(String(y.name || '')); });
    var id = 'cs-de-' + uid;
    return '<section class="sh-devery" data-dgroup="every">' +
      '<h3>Every hero can<small class="num">' + list.length + '</small></h3><p>' +
      list.map(function (a, i) {
        return '<span class="sh-devit"><button type="button" class="sh-link" data-cs-devery="' + all.indexOf(a) + '" aria-expanded="false" aria-controls="' + id + '">' +
          esc(a.name || 'Untitled') + '</button>' + (i < list.length - 1 ? '<span class="sh-dsep" aria-hidden="true">·</span>' : '') + '</span>';
      }).join(' ') + '</p><div class="sh-dacard sh-devcard" id="' + id + '" hidden></div></section>';
  }

  // The filter row picks one group or all of them; the switch at its end
  // folds away what the current heroic resource cannot pay for. It is only
  // there when something costs more than the hero has.
  function affordWords(own, data) {
    return esc(payWords(data, 'only')) + '<small class="num">' + own.filter(function (a) { return !cantPay(a, data); }).length + ' of ' + own.length + '</small>';
  }
  // With nothing to spend yet, folding would hide most of a hero's abilities
  // before the fight starts, so the switch begins off.
  function startsFolded(data) { return heroHave(data) > 0; }
  function dashAbFilter(groups, common, own, data) {
    var can = own.filter(function (a) { return !cantPay(a, data); }).length;
    var btn = function (id, label, n, on) {
      return '<button type="button" data-cs-dfilt="' + id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label +
        (n ? '<small class="num">' + n + '</small>' : '') + '</button>';
    };
    var out = btn('all', 'All', own.length, true);
    groups.forEach(function (g) { out += btn(g.kind, DASH_AB_LABELS[g.kind], g.list.length, false); });
    if (common.length) out += btn('every', 'Every hero', common.length, false);
    out += '<button type="button" class="sh-dafford" role="switch" aria-checked="' + (startsFolded(data) ? 'true' : 'false') + '" data-cs-dafford' + (can < own.length ? '' : ' hidden') + '>' +
      '<span data-cs-dafford-w>' + affordWords(own, data) + '</span><span class="sh-dsw" aria-hidden="true"></span></button>';
    return '<div class="sh-dfilt" role="group" aria-label="Show abilities">' + out + '</div>';
  }

  // The dashboard's Abilities tab. The face's list stays for phones and the
  // paper styles; this one shows only on the dashboard.
  function dashAbilities(data, uid) {
    var all = parseAbilities(data);
    var objs = all.filter(function (a) { return a && typeof a === 'object'; });
    var own = objs.filter(function (a) { return !isEveryHero(a); });
    var common = objs.filter(isEveryHero);
    var groups = ACTION_ORDER.map(function (k) {
      return { kind: k, list: sortOwn(k, own.filter(function (a) { return actionKind(a) === k; })) };
    }).filter(function (g) { return g.list.length || (g.kind === 'free' && own.length); });
    var body = objs.length
      ? dashAbFilter(groups, common, own, data) +
        groups.map(function (g) { return dashAbGroup(g.kind, g.list, data, all, uid); }).join('') +
        dashEvery(common, all, uid)
      : pEmpty('No abilities yet.');
    return '<section class="sh-dabs sh-dq" data-cs-dabs data-dfilter="all"' + (startsFolded(data) ? ' data-dafford' : '') + '>' + body + '</section>';
  }

  // ── What each origin is: words from the pack's own files ───────────────────

  // The files that say what a hero's kit and origins are. They are read at
  // mount with the rest, so the words are there on first paint.
  var ORIGIN_FILES = { kit: 'kits.json', ancestry: 'ancestries.json', culture: 'cultures.json', career: 'careers.json', class: 'classes.json', complication: 'complications.json' };
  var ORIGIN_LABELS = { ancestry: 'Ancestry', culture: 'Culture', career: 'Career', class: 'Class', complication: 'Complication' };
  var NO_DESC = 'No description yet.';

  function originName(data, kind) {
    if (kind === 'kit') return kitNames(data)[0] || '';
    // A complication still named for its empty Foundry item is no choice.
    if (kind === 'complication') return originVal(data, kind);
    return String(f(data, kind, '') || '').trim();
  }
  // The pack's entry for the hero's kit or origin, or null when the name is
  // not in the file (a homebrew name, or a file that did not load).
  function originDef(data, kind) {
    var name = originName(data, kind);
    return name ? originEntry(editRefs[ORIGIN_FILES[kind]], name) : null;
  }
  // The paragraph: the entry's description, else its summary, else nothing.
  function originText(entry) {
    return entry ? String(entry.description || entry.summary || '').trim() : '';
  }
  function originPara(entry, cls) {
    var t = originText(entry);
    return t ? '<p class="' + cls + '">' + refText(t) + '</p>' : pEmpty(NO_DESC);
  }

  // A class that uses no kit (kits 0 in the pack, a subclass's own count
  // winning, as the creator reads it) leaves the kit as "Not used" with the
  // pack's note, not as a choice still to make. A kit the hero has anyway
  // still shows, and an unknown class says nothing.
  function noKitNote(data) {
    if (dashKitName(data)) return '';
    var cls = originDef(data, 'class');
    var p = (cls && cls.properties) || {};
    var sub = String(f(data, 'subclass', '') || '').trim().toLowerCase();
    var own = sub && Array.isArray(p.subclasses) ? p.subclasses.filter(function (x) {
      var n = String(x && x.name || '').trim().toLowerCase();
      return n && (n === sub || n.indexOf(sub) !== -1 || sub.indexOf(n) !== -1);
    })[0] : null;
    var src = own && typeof own.kits === 'number' ? own : p;
    if (src.kits !== 0) return '';
    return String(src.kit_note || p.kit_note || 'This class uses no kit.');
  }
  function noKitHtml(note, cls) {
    return '<p class="' + (cls || 'sh-sub') + ' sh-nokit">' + esc(note) + '</p>';
  }

  // The kit in words: what it is, what it puts in the hero's hands (the
  // pack's own sentence), and its signature ability by name. The numbers
  // stay where they are.
  function kitWords(data, cls) {
    var names = kitNames(data);
    return names.map(function (name) {
      var e = originEntry(editRefs[ORIGIN_FILES.kit], name);
      var p = (e && e.properties) || {};
      var sig = p.signature_ability && p.signature_ability.name ? String(p.signature_ability.name) : '';
      return (names.length > 1 ? '<p class="' + cls + '"><b>' + esc(name) + '</b></p>' : '') + originPara(e, cls) +
        (p.equipment ? '<p class="' + cls + '">' + refText(String(p.equipment)) + '</p>' : '') +
        (sig ? '<p class="' + cls + '">Signature ability: <b>' + esc(sig) + '</b></p>' : '');
    }).join('');
  }

  // Where the hero comes from, one row per origin: the name, what it is, and
  // a word that opens its long entry. A choice not made yet says so. The
  // class row keeps to its first paragraph; its panel has the rest.
  function subclassLabel(t) {
    t = String(t || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Subclass';
  }
  // The hero's subclass picks, each with the class entry's own words for it.
  // A class that takes several (a conduit's two domains) stores them in one
  // field joined with commas; a name the pack does not know keeps a null def.
  function subclassPicks(data) {
    var raw = String(f(data, 'subclass', '') || '').trim();
    if (!raw) return [];
    var cls = originDef(data, 'class');
    var list = cls && cls.properties && Array.isArray(cls.properties.subclasses) ? cls.properties.subclasses : [];
    return raw.split(/\s*,\s*/).filter(Boolean).map(function (name) {
      var key = name.toLowerCase();
      var def = list.filter(function (x) { return String(x && x.name || '').trim().toLowerCase() === key; })[0] || null;
      return { name: name, def: def };
    });
  }
  function subclassDescribed(data) {
    return subclassPicks(data).some(function (p) { return p.def && (p.def.description || p.def.summary); });
  }
  // A one-line hint for a hover: each pick's short summary.
  function subclassHint(data) {
    return subclassPicks(data).map(function (p) {
      return p.def && p.def.summary ? p.name + ': ' + p.def.summary : '';
    }).filter(Boolean).join(' ');
  }
  function subclassRules(data) {
    return subclassPicks(data).map(function (p) {
      var d = p.def ? String(p.def.description || p.def.summary || '').trim() : '';
      var lead = p.def && p.def.summary && p.def.description ? '<p>' + refText(String(p.def.summary)) + '</p>' : '';
      return '<div class="rule"><b>' + esc(p.name) + '</b>' + (d ? lead + '<p>' + refText(d) + '</p>' : pEmpty(NO_DESC)) + '</div>';
    }).join('');
  }
  var ORIGIN_MORE = { ancestry: 'Its traits', culture: 'What it gave', career: 'What it gave', class: 'All of it', subclass: 'Its rules', complication: 'Its story' };

  // A complication's benefit and drawback, as the pack words them: most
  // entries have the two apart, a few as one passage. A campaign's own
  // complication may have neither, and then its description stands in.
  function complicationTerms(entry) {
    var p = (entry && entry.properties) || {};
    var str = function (v) { return typeof v === 'string' ? v.trim() : ''; };
    // Only a Director's read still holds the list of hidden details; the
    // label says which part players do not see.
    var hid = Array.isArray(p.director_only) ? p.director_only : [];
    var lab = function (word, key) { return hid.indexOf(key) >= 0 ? word + ' (hidden from players)' : word; };
    if (str(p.benefit) || str(p.drawback)) return [[lab('Benefit', 'benefit'), str(p.benefit)], [lab('Drawback', 'drawback'), str(p.drawback)]];
    if (str(p.benefit_and_drawback)) return [['Benefit and drawback', str(p.benefit_and_drawback)]];
    return [];
  }
  function complicationBody(entry) {
    var terms = complicationTerms(entry).filter(function (t) { return t[1]; });
    if (!terms.length) return originPara(entry, 'sh-orig-p');
    return terms.map(function (t) {
      return '<p class="sh-orig-p"><b>' + esc(t[0]) + '.</b> ' + refText(t[1]) + '</p>';
    }).join('');
  }
  function originRow(label, name, body, kind) {
    return '<div class="sh-orig"><span class="sh-k">' + esc(label) + '</span>' +
      '<div class="sh-orig-b"><b' + (name ? '' : ' class="sh-orig-none"') + '>' + esc(name || 'Still to choose') + '</b>' + body + '</div>' +
      (kind ? '<button type="button" class="sh-link sh-orig-more" data-sheet-open="origin-' + kind + '" aria-expanded="false">' + ORIGIN_MORE[kind] +
        '<span class="sh-sr"> about ' + esc(name) + '</span></button>' : '') +
    '</div>';
  }
  // Another player reading this hero sees where they come from by name only,
  // the Director's call: the hero's own player, a Scribe and the Director
  // also get each origin's words and its panel.
  function originsBrief(data) {
    return !data.isGm && !data.isOwner && !data.canEditIdentity;
  }

  // Inside a panel the rows open nothing: a panel opened from a panel closes
  // its own way back.
  function originRows(data, inPanel) {
    var brief = originsBrief(data);
    var rows = ['ancestry', 'culture', 'career', 'class'].map(function (kind) {
      var name = originName(data, kind);
      var e = originDef(data, kind);
      var t = originText(e);
      if (kind === 'class') t = t.split('\n')[0].trim();
      var body = !name ? pEmpty('Not chosen yet.') : brief ? '' : t ? '<p class="sh-orig-p">' + refText(t) + '</p>' : pEmpty(NO_DESC);
      return originRow(ORIGIN_LABELS[kind], name, body, e && !inPanel && !brief ? kind : '');
    });
    var cls = originDef(data, 'class');
    var subType = cls && cls.properties && cls.properties.subclass_type ? String(cls.properties.subclass_type) : '';
    var sub = String(f(data, 'subclass', '') || '').trim();
    if (sub || subType) {
      var subBody = !sub ? pEmpty('Not chosen yet.') : brief ? '' : subclassPicks(data).map(function (p) {
        var t = p.def ? String(p.def.summary || p.def.description || '').trim() : '';
        return t ? '<p class="sh-orig-p">' + (subclassPicks(data).length > 1 ? '<b>' + esc(p.name) + ':</b> ' : '') + refText(t) + '</p>' : '';
      }).join('') || pEmpty(NO_DESC);
      rows.push(originRow(subclassLabel(subType), sub, subBody, subclassDescribed(data) && !inPanel && !brief ? 'subclass' : ''));
    }
    // The complication is optional, so it has a row only once there is one.
    var comp = originName(data, 'complication');
    if (comp) {
      var ce = originDef(data, 'complication');
      rows.push(originRow(ORIGIN_LABELS.complication, comp, brief ? '' : ce ? complicationBody(ce) : pEmpty(NO_DESC), ce && !inPanel && !brief ? 'complication' : ''));
    }
    return '<div class="sh-whence">' + rows.join('') + '</div>';
  }

  // The long entry for one origin, as its own panel: the words, then what it
  // gives, read straight from the pack's entry.
  function originFacts(rows) {
    var shown = rows.filter(function (r) { return r[1] != null && r[1] !== ''; });
    return shown.length ? '<dl class="sh-ofacts">' + shown.map(function (r) {
      return '<div><dt>' + esc(r[0]) + '</dt><dd>' + refText(String(r[1])) + '</dd></div>';
    }).join('') + '</dl>' : '';
  }
  function originTraits(label, list, withCost) {
    if (!Array.isArray(list) || !list.length) return '';
    return '<div class="lf-grp"><span class="sh-k">' + esc(label) + '</span>' + list.map(function (t) {
      return '<div class="rule"><b>' + esc(t && t.name || '') + (withCost && t.cost != null ? ' <small>' + esc(String(t.cost)) + (String(t.cost) === '1' ? ' point' : ' points') + '</small>' : '') + '</b>' +
        (t && t.description ? '<p>' + refText(String(t.description)) + '</p>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function originPanelHtml(data, kind) {
    var e = originDef(data, kind);
    if (!e) return '';
    var p = e.properties || {};
    var out = '<div class="lf-grp">' + originPara(e, 'sh-orig-p') + '</div>';
    if (kind === 'ancestry') {
      out += originFacts([['Size', p.size], ['Speed', p.speed], ['Stability', p.stability], ['Ancestry points', p.ancestry_points]]) +
        originTraits('Signature trait', p.signature_traits, false) + originTraits('Traits to buy', p.purchased_traits, true);
    } else if (kind === 'career') {
      out += originFacts([['Skills', p.skills], ['Languages', p.languages], ['Perk', p.perk], ['Project points', p.project_points]]);
      if (Array.isArray(p.questions) && p.questions.length) {
        out += '<div class="lf-grp"><span class="sh-k">Questions</span><ul class="sh-oq">' +
          p.questions.map(function (q) { return '<li>' + refText(String(q)) + '</li>'; }).join('') + '</ul></div>';
      }
    } else if (kind === 'class') {
      var res = p.heroic_resource ? String(p.heroic_resource).charAt(0).toUpperCase() + String(p.heroic_resource).slice(1) : '';
      var sub = String(f(data, 'subclass', '') || '').trim();
      out += originFacts([['Heroic resource', res], ['Primary characteristics', p.primary_characteristics_display],
        ['Starting Stamina', p.starting_stamina != null ? p.starting_stamina + (p.stamina_per_level != null ? ', +' + p.stamina_per_level + ' per level' : '') : ''],
        ['Recoveries', p.recoveries], ['Skills', p.skills]]);
      if (sub) {
        out += '<div class="lf-grp"><span class="sh-k">' + esc(subclassLabel(p.subclass_type)) + '</span>' + subclassRules(data) + '</div>';
      }
    } else if (kind === 'complication') {
      out += originFacts(complicationTerms(e).concat([['Special', p.special]]));
    } else if (kind === 'culture') {
      out += originFacts([['Language', p.language], ['Environment', p.environment], ['Organization', p.organization], ['Upbringing', p.upbringing],
        ['Skills', p.skill_options], ['Quick build', p.skill_options_quick_build]]);
    }
    return out;
  }

  // ── Panels (the papers pulled out from behind a part) ──────────────────────

  function glossaryEntry(slug) {
    return (refRenderer && refRenderer.getEntry) ? refRenderer.getEntry(slug) : null;
  }
  // One rules entry from the package glossary; empty when the glossary has no
  // such term, so a missing entry never leaves a blank heading.
  function pRule(entry, on) {
    if (!entry) return '';
    return '<div class="rule' + (on ? ' on' : '') + '"><b>' + esc(entry.name || entry.slug || '') +
      (on ? ' <span class="sh-on">on now</span>' : '') + '</b><p>' + refText(entry.description || '') + '</p></div>';
  }
  function pRuleGroup(label, slugs, on) {
    var rules = slugs.map(function (s) { return pRule(glossaryEntry(s), on); }).join('');
    return rules ? '<div class="lf-grp"><span class="sh-k">' + esc(label) + '</span>' + rules + '</div>' : '';
  }

  function pTurnPanel(data) {
    var conds = parseJson(f(data, 'conditions_json', ''), []);
    var onNow = (Array.isArray(conds) ? conds : []).map(function (c) {
      return slugify(humanizeId((c && (c.name || c)) || ''));
    }).filter(Boolean);
    var html = pRuleGroup('On ' + firstName(data.name) + ' now', onNow, true) +
      pRuleGroup('Stamina', ['winded', 'dying', 'temporary-stamina']) +
      pRuleGroup('On your turn', ['catch-breath', 'recovery', 'save-ends', 'potency']);
    return html || pEmpty('The rules glossary has not loaded.');
  }

  function pTreasure(t) {
    var name = esc((t && t.name) || 'Treasure');
    var ech = (t && t.echelon) ? ' <span class="sh-lvl">E' + esc(String(t.echelon)) + '</span>' : '';
    var qN = Number(t && t.quantity);
    var qty = (qN > 1) ? ' <span class="sh-q">×' + qN + '</span>' : '';
    var kws = (Array.isArray(t && t.keywords) && t.keywords.length)
      ? '<p class="sh-sub">' + t.keywords.map(function (k) { return esc(String(k)); }).join(' · ') + '</p>' : '';
    var desc = cleanFoundryText(t && t.description);
    if (!desc && !kws) return '<div class="ft ft-flat">' + name + ech + qty + '</div>';
    return foldHtml('', name + ech + qty, kws + (desc ? '<p>' + refSynced(desc) + '</p>' : ''), false);
  }
  function pTreasureGroups(list) {
    var buckets = {};
    list.forEach(function (t) { var c = String((t && t.category) || 'other').toLowerCase(); (buckets[c] = buckets[c] || []).push(t); });
    var grp = function (label, b) { return '<div class="lf-grp"><span class="sh-k">' + esc(label) + '</span>' + b.map(pTreasure).join('') + '</div>'; };
    var html = TREASURE_CATS.map(function (c) { return buckets[c.key] && buckets[c.key].length ? grp(c.label, buckets[c.key]) : ''; }).join('');
    Object.keys(buckets).forEach(function (k) {
      if (!TREASURE_CATS.some(function (c) { return c.key === k; })) html += grp(humanizeId(k), buckets[k]);
    });
    return html;
  }

  function pItemRow(it, cid) {
    var entity = it.entity || it;
    var name = esc(entity.name || 'Item');
    var href = (entity.id && cid) ? '/campaigns/' + cid + '/entities/' + entity.id : '';
    var label = href ? '<a class="sh-link" href="' + escAttr(href) + '">' + name + '</a>' : name;
    var qty = (it.metadata && it.metadata.quantity) ? ' <span class="sh-q num">× ' + esc(String(it.metadata.quantity)) + '</span>' : '';
    var equipped = (it.metadata && it.metadata.equipped) ? '<span class="sh-chip">equipped</span>' : '';
    return '<li class="it-li"><div class="it-row"><span>' + label + qty + '</span>' + equipped + '</div></li>';
  }

  function pItemsPanel(data) {
    var treasures = treasureList(data);
    var items = invItems(data);
    var html = '';
    if (treasures.length) html += pTreasureGroups(treasures);
    if (items.length) html += '<ul class="lf-list">' + items.map(function (it) { return pItemRow(it, data.campaignId); }).join('') + '</ul>';
    if (!html) html = pEmpty('Nothing carried yet.');
    var wealth = f(data, 'wealth', null);
    return html + (wealth != null
      ? '<div class="lf-money"><span>Wealth <b class="num">' + esc(String(wealth)) + '</b></span><small>Draw Steel uses Wealth instead of coins.</small></div>' : '');
  }

  // layerOf names the layer that added a feature, or '' for the hero's own.
  function layerOf(data, ft) {
    var d = data && data.layerDiff && data.layerDiff.features_json;
    if (!d || !ft) return '';
    for (var i = 0; i < d.added.length; i++) {
      var e = d.added[i].entry;
      if (e && typeof e === 'object' && e.name === ft.name && (e.dsid || '') === (ft.dsid || '')) return d.added[i].by;
    }
    return '';
  }

  // A layer's tag on a feature it added; the preview's own is in the
  // preview colour, since the player does not have it yet.
  function layerTag(data, by) {
    if (!by) return '';
    var pv = data && data.preview && data.preview.add && data.preview.add.name === by;
    return ' <span class="sh-layer sh-layer-sm' + (pv ? ' sh-layer-pv' : '') + '">' + (pv ? '<span class="sh-sr">Preview: </span>' : '') + esc(by) + '</span>';
  }

  function pFeatureFold(ft, data) {
    ft = featureOf(ft);
    var name = esc((ft && ft.name) || 'Feature') + layerTag(data, layerOf(data, ft));
    var lvl = (ft && ft.level) ? ' <span class="sh-lvl">L' + esc(String(ft.level)) + '</span>' : '';
    var desc = cleanFoundryProse(ft && ft.description);
    if (!desc) return '<div class="ft ft-flat">' + name + lvl + '</div>';
    return foldHtml('', name + lvl, '<p class="ft-desc">' + refSynced(desc) + '</p>', false);
  }
  function pFeatureGroup(label, list, data) {
    if (!list || !list.length) return '';
    return '<div class="lf-grp"><span class="sh-k">' + esc(label) + '</span>' + list.map(function (ft) { return pFeatureFold(ft, data); }).join('') + '</div>';
  }

  // The hero's own features a layer set aside, struck through, so the
  // Director and player can see what the transformation took away. While
  // the Director previews taking a layer off, what it added is listed as
  // coming off with it.
  function pSetAside(data) {
    var d = data && data.layerDiff && data.layerDiff.features_json;
    var pv = data && data.preview, out = '';
    if (d && d.removed.length) {
      out += '<div class="lf-grp"><span class="sh-k">Set aside by a transformation</span>' + d.removed.map(function (r) {
        return '<div class="ft ft-flat"><s class="sh-was">' + esc(Layers.entryName(r.entry) || 'Feature') + '</s>' + layerTag(data, r.by) + '</div>';
      }).join('') + '</div>';
    }
    var was = pv && pv.remove && pv.diff.features_json;
    var going = was ? was.added.filter(function (a) { return a.by === pv.remove.name; }) : [];
    if (going.length) {
      out += '<div class="lf-grp"><span class="sh-k">Coming off with ' + esc(pv.remove.name || 'the layer') + ' · preview</span>' + going.map(function (a) {
        return '<div class="ft ft-flat"><s class="sh-was sh-was-pv">' + esc(a.label || Layers.entryName(a.entry) || 'Feature') + '</s></div>';
      }).join('') + '</div>';
    }
    return out;
  }

  // Perks are the one list in Features the sheet lets a viewer change, and
  // only when Foundry does not own them.
  function pFeaturesPanel(data) {
    return pFeaturesBody(data) + (canEditLists(data) ? '<div class="lf-grp">' + edOpen('perks', 'Choose perks') + '</div>' : '');
  }

  function pFeaturesBody(data) {
    var feats = parseJson(f(data, 'features_json', ''), []);
    var extra = pFeatureGroup('Perks', parseJson(f(data, 'perks_json', ''), []), data) +
      pFeatureGroup('Titles', parseJson(f(data, 'titles_json', ''), []), data) + pSetAside(data);
    if (Array.isArray(feats) && feats.length) {
      var origins = FEATURE_ORIGINS.map(function (o) {
        var nm = f(data, o.field, '');
        return { key: o.key, lname: String(nm).toLowerCase(), slug: slugify(nm) };
      }).filter(function (o) { return o.lname; });
      var buckets = {};
      feats.forEach(function (ft) { var g = classifyFeature(ft, origins); (buckets[g] = buckets[g] || []).push(ft); });
      var placed = FEATURE_GROUP_ORDER.filter(function (k) { return k !== 'other' && buckets[k]; });
      // With nothing placed, one flat list is more honest than a lone "Features" group.
      if (!placed.length) return pFeatureGroup('Features', feats, data) + extra;
      return FEATURE_GROUP_ORDER.map(function (k) { return pFeatureGroup(FEATURE_GROUP_LABELS[k], buckets[k], data); }).join('') + extra;
    }
    return extra || pEmpty('No features yet.');
  }

  function skillTipAttr(id) {
    var d = skillDefs && skillDefs[String(id).toLowerCase()];
    return (d && d.description) ? ' data-tip="' + escAttr(d.description) + '" tabindex="0"' : '';
  }
  // The picker's link says what is owed while skills are still to pick.
  function skillsOpenLabel(data) {
    var n = skillsLeft(data);
    return n ? 'Pick ' + n + ' more skill' + (n === 1 ? '' : 's') : 'Choose skills and languages';
  }
  function pSkillsPanel(data) {
    var sl = skillLists(data);
    var html = '';
    if (sl.skills.length) {
      var buckets = {};
      sl.skills.forEach(function (s) {
        var id = String(s == null ? '' : s);
        (buckets[SKILL_TO_GROUP[id.toLowerCase()] || 'other'] = buckets[SKILL_TO_GROUP[id.toLowerCase()] || 'other'] || []).push(id);
      });
      var grp = function (label, list) {
        if (!list || !list.length) return '';
        return '<div class="lf-grp"><span class="sh-k">' + esc(label) + '</span><div class="skills">' +
          list.map(function (id) { return '<span class="sh-chip"' + skillTipAttr(id) + '>' + esc(humanizeId(id)) + '</span>'; }).join('') + '</div></div>';
      };
      html += SKILL_GROUPS.map(function (g) { return grp(g.label, buckets[g.key]); }).join('') + grp('Other', buckets.other);
    }
    if (sl.langs.length) {
      html += '<div class="lf-grp"><span class="sh-k">Languages</span><div class="skills">' +
        sl.langs.map(function (l) { return '<span class="sh-chip">' + esc(humanizeId(l)) + '</span>'; }).join('') + '</div></div>';
    }
    return (html || pEmpty('No trained skills.')) +
      (canEditSkills(data) ? '<div class="lf-grp">' + edOpen('skills', skillsOpenLabel(data)) + '</div>' : '');
  }

  // About is who the hero is in a line: pronouns, gender and what they look
  // like, all optional, written in the hero creator or here, any time. Age,
  // height and weight come from the Foundry sheet when a world is linked.
  var UNIT_SHORT = { inches: 'in', feet: 'ft', pounds: 'lbs', centimeters: 'cm', meters: 'm', kilograms: 'kg' };
  function measure(data, key) {
    var v = f(data, key, null);
    if (v == null || v === '') return '';
    var u = String(f(data, key + '_units', '') || '');
    return String(v) + (u ? ' ' + (UNIT_SHORT[u] || u) : '');
  }
  function pAbout(data) {
    var who = [f(data, 'pronouns', ''), f(data, 'gender', '')].map(function (v) { return String(v || '').trim(); }).filter(Boolean);
    var looks = String(f(data, 'appearance', '') || '').trim();
    var age = String(f(data, 'age', '') || '').trim();
    var body = [age ? 'Age ' + age : '', measure(data, 'height'), measure(data, 'weight')].filter(Boolean);
    var edit = data.canEditIdentity && data.campaignId
      ? edOpen('about', who.length || looks ? 'Edit' : 'Add pronouns, gender and looks') : '';
    if (!who.length && !looks && !body.length && !edit) return '';
    return '<div class="lf-grp"><span class="sh-k">About</span> ' + edit +
      (who.length ? '<p class="lf-text">' + esc(who.join(' · ')) + '</p>' : '') +
      (body.length ? '<p class="lf-text">' + esc(body.join(' · ')) + '</p>' : '') +
      (looks ? '<p class="lf-text">' + esc(cleanFoundryText(looks)) + '</p>' : '') +
      (!who.length && !looks && !body.length ? pEmpty('Nothing about them yet.') : '') + '</div>';
  }

  var ABOUT_SHORT_MAX = 60;
  var ABOUT_LOOKS_MAX = 2000;

  function edAboutHtml(data) {
    var v = function (k) { return escAttr(String(f(data, k, '') || '')); };
    return '<div class="sh-ed" data-cs-ed-form="about">' +
      '<label class="sh-k" for="cs-ed-pronouns">Pronouns</label>' +
      '<input type="text" id="cs-ed-pronouns" class="sh-edin" data-cs-ed-about="pronouns" maxlength="' + ABOUT_SHORT_MAX + '" value="' + v('pronouns') + '" placeholder="she/her, he/him, they/them…" autocomplete="off">' +
      '<label class="sh-k" for="cs-ed-gender">Gender</label>' +
      '<input type="text" id="cs-ed-gender" class="sh-edin" data-cs-ed-about="gender" maxlength="' + ABOUT_SHORT_MAX + '" value="' + v('gender') + '" autocomplete="off">' +
      '<label class="sh-k" for="cs-ed-appearance">What they look like</label>' +
      '<textarea id="cs-ed-appearance" class="sh-edta" data-cs-ed-about="appearance" rows="3" maxlength="' + ABOUT_LOOKS_MAX + '">' + esc(String(f(data, 'appearance', '') || '')) + '</textarea>' +
      edBar('Save') + '</div>';
  }

  // The story is read in place: the first lines show and "Keep reading"
  // unfolds the rest below them, so the panel stays the one scroll box.
  // Paragraph breaks survive through pre-line; a lead cut mid-paragraph
  // ends on a sentence.
  // Where a panel body scrolls to so a jump word's anchor sits at its top: null when the body has nothing to scroll,
  // and never past the body's end.
  function jumpTop(boxTop, anchorTop, scrollTop, scrollHeight, clientHeight) {
    var room = scrollHeight - clientHeight;
    if (!(room > 0)) return null;
    return Math.max(0, Math.min(room, Math.round(anchorTop - boxTop + scrollTop)));
  }

  function storySplit(prose) {
    var paras = String(prose).split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
    var lead = [], len = 0, i = 0;
    while (i < paras.length && (i === 0 || len < 280)) { lead.push(paras[i]); len += paras[i].length; i++; }
    var rest = paras.slice(i);
    if (!rest.length && lead.length === 1 && lead[0].length > 420) {
      var one = lead[0], cut = one.slice(0, 320).search(/[.!?…]["'”’)]*\s[^.!?]*$/);
      var at = cut > 120 ? one.indexOf(' ', cut) : one.indexOf(' ', 320);
      if (at > 0 && at < one.length - 40) { lead = [one.slice(0, at)]; rest = [one.slice(at + 1)]; }
    }
    return { lead: lead, rest: rest };
  }

  function storyParas(list) {
    return list.map(function (p) { return '<p class="sn-p">' + refSynced(p) + '</p>'; }).join('');
  }

  function storyHtml(prose) {
    var sp = storySplit(prose);
    var out = storyParas(sp.lead);
    if (sp.rest.length) {
      out += '<details class="sn-more" data-sheet-fold><summary class="sh-link">Keep reading</summary>' +
        '<div class="fold-body"><div class="fold-in" data-move="fold">' + storyParas(sp.rest) +
        '<button type="button" class="sh-link sn-less" data-cs-story-less>Show less</button></div></div></details>';
    }
    return out;
  }

  // inPane leaves out the jump words, which scroll a panel's own body.
  function pNotesPanel(data, inPane) {
    var notes = f(data, 'backstory', '') || f(data, 'notes', '');
    var edit = data.canEditIdentity && data.campaignId
      ? edOpen('backstory', notes ? 'Edit' : 'Write your backstory') : '';
    var jump = data.isGm && !inPane
      ? '<p class="sn-jump"><button type="button" class="sh-link" data-cs-jump="story-bg">Background</button>' +
        '<span aria-hidden="true"> · </span><button type="button" class="sh-link" data-cs-jump="story-gm">GM lore</button></p>'
      : '';
    var origins = inPane ? '' : '<div class="lf-grp"><span class="sh-k">Where they come from</span>' + originRows(data, true) + '</div>';
    var out = jump + origins + pAbout(data) + '<div class="lf-grp sn-story" data-cs-anchor="story-bg"><span class="sh-k">Background</span> ' + edit + (notes
      ? storyHtml(cleanFoundryProse(notes))
      : pEmpty('No backstory yet.')) + '</div>';
    if (data.isGm) {
      // GM notes arrive as Foundry/editor HTML, so they get the same cleaning
      // as the backstory; the line breaks survive through pre-line.
      var gm = cleanFoundryProse(f(data, 'gm_notes', ''));
      var gmEdit = data.campaignId ? ' ' + edOpen('gmlore', gm ? 'Edit' : 'Write GM lore') : '';
      out += '<div class="lf-grp" data-cs-anchor="story-gm"><span class="sh-k">GM lore <span class="sh-seal">GM only</span></span>' + gmEdit +
        (gm ? '<p class="lore">' + refText(gm) + '</p>' : pEmpty('No GM notes.')) + '</div>';
    }
    return out;
  }

  // Every ability in the open group is a fold, so a hero with several of a
  // kind sees all of them at once and opens the ones they want. The header
  // carries what a player scans for; the body is the full rules card.
  function abilityMeta(a) {
    var t = String((a && a.type) || '');
    var bits = [t ? humanizeId(t.replace(/([A-Z])/g, ' $1')) : '', distanceLabel(a), powerRollLabel(a)].filter(Boolean);
    return bits.join(' · ');
  }
  // The whole rules card, then the same card worked out for this hero.
  function fullCardHtml(a, data) {
    var forHero = forHeroHtml(a, data);
    return '<div class="ab-rules">' + (abilityRulesHtml(a) || fallbackBodyHtml(a)) + '</div>' +
      (forHero ? '<div class="ds-big__sec ds-big__sec--for">For ' + esc(firstName(data.name)) + '</div>' + forHero : '');
  }
  function pAbilityFold(a, data, open) {
    var g = groupOf(a);
    var name = (a && a.name) || 'Untitled';
    var cost = costLabel(a, data);
    var meta = abilityMeta(a);
    var head = '<span class="ab-head"><span class="ab-name">' + esc(name) + '</span>' +
      (g === 'signature' ? '<span class="ds-card__sig">Sig</span>' : '') +
      (cost ? '<span class="ds-card__cost">' + esc(cost) + '</span>' : '') + '</span>' +
      (meta ? '<span class="ab-meta">' + esc(meta) + '</span>' : '');
    var body = fullCardHtml(a, data);
    return '<details class="ft ab-fold' + (open ? ' is-in' : '') + '" data-sheet-fold data-ds-row data-ds-name="' + escAttr(name) + '"' + (open ? ' open' : '') + '>' +
      '<summary>' + head + '</summary><div class="fold-body"><div class="fold-in" data-move="fold">' + body + '</div></div></details>';
  }

  function pAbilitiesPanel(data) {
    var abilities = parseAbilities(data);
    if (!abilities.length) return pEmpty('No abilities yet.');
    var groups = { signature: [], heroic: [], maneuver: [] };
    abilities.forEach(function (a) { groups[groupOf(a)].push(a); });
    var active = GROUP_ORDER.filter(function (g) { return groups[g].length; })[0] || 'signature';
    var tabs = GROUP_ORDER.map(function (g) {
      var on = g === active;
      return '<button type="button" role="tab" class="ds-tab' + (on ? ' ds-tab--on' : '') + '" id="ds-tab-' + g + '"' +
        ' aria-selected="' + (on ? 'true' : 'false') + '" tabindex="' + (on ? '0' : '-1') + '" data-ds-tab="' + g + '">' +
        esc(GROUP_LABELS[g]) + ' <em>' + groups[g].length + '</em></button>';
    }).join('');
    var tools = abilities.length >= 10
      ? '<div class="ds-rail__tools ab-tools"><input type="text" class="ds-rail__filter" data-ds-filter placeholder="Filter abilities…" aria-label="Filter abilities" autocomplete="off"></div>'
      : '';
    var lists = GROUP_ORDER.map(function (g) {
      var list = groups[g].slice().sort(function (x, y) { return (Number(x.cost) || 0) - (Number(y.cost) || 0); });
      var rows = list.length
        ? list.map(function (a, i) { return pAbilityFold(a, data, g === active && i === 0); }).join('')
        : pEmpty('None yet.');
      return '<div class="ds-ab-grp ab-list' + (g === active ? '' : ' ds-ab-grp--off') + '" data-ds-grp="' + g + '" role="tabpanel" aria-labelledby="ds-tab-' + g + '">' + rows + '</div>';
    }).join('');
    return '<div class="ds-tabs" role="tablist" aria-label="Ability groups">' + tabs + '</div>' + tools + lists +
      '<p class="sh-sub sh-empty" data-ds-no-match hidden>No matching abilities.</p>';
  }

  function pKitPanel(data) {
    var k = kitFacts(data);
    if (!k.name && !k.grid && !k.chips.length) {
      var unused = noKitNote(data);
      return unused ? '<div class="lf-grp"><span class="sh-k">Kit</span><div class="sh-kit-name">Not used</div>' + noKitHtml(unused) + '</div>' : pEmpty('No kit equipped.');
    }
    return '<div class="lf-grp"><span class="sh-k">Kit</span><div class="sh-kit-name" style="font-size:19px">' + esc(k.name || 'Kit') + '</div>' +
      (k.name ? '<div class="sh-kitw">' + kitWords(data, 'sh-orig-p') + '</div>' : '') + '</div>' +
      (k.grid || k.chips.length
        ? '<div class="lf-grp"><span class="sh-k">Bonuses</span>' + k.grid + (k.chips.length ? '<div class="sh-line" style="margin-top:8px">' + k.chips.join('') + '</div>' : '') +
          (k.note ? '<p class="sh-sub">' + esc(k.note) + '</p>' : '') + '</div>'
        : pEmpty(kitNoNumbers(data)));
  }

  function pDamagePanel(data) {
    var d = damageLists(data);
    var grp = function (label, list) {
      return '<div class="lf-grp"><span class="sh-k">' + label + '</span>' +
        (list.length ? list.map(function (x) { return '<div class="rule dmg"><b>' + esc(x) + '</b></div>'; }).join('') : pEmpty('None.')) + '</div>';
    };
    return grp('Immunities', d.imm) + grp('Weaknesses', d.weak) + (d.status.length ? grp('Condition immunities', d.status) : '') +
      pRuleGroup('How it works', ['damage-immunity', 'damage-weakness']) + pEmpty('Read only. Set in Foundry.');
  }

  // ── Progression: the game's moments ───────────────────────────────────────
  // The hero's player and the Director change Victories, XP, Renown and
  // Wealth here: one press adds a victory, one press banks them at a respite,
  // and any number can be corrected by typing. Level stays Foundry's, since a
  // level-up walks through new choices there. Chronicle takes these four from
  // the hero's owner only as whole numbers from 0, so nothing else is sent.
  var PROG_LABEL = { victories: 'Victories', xp: 'XP', renown: 'Renown', wealth: 'Wealth' };
  var PROG_MAX = 1e9;

  function progState() { return { editing: null, draft: '', bad: null, row: {}, pend: {}, seq: {}, err: {}, bank: 'idle', bankErr: '', banked: 0, tally: null, bump: {}, fly: {}, dirty: {} }; }

  function progCanEdit(data) { return !!(data && (data.isOwner || data.isGm) && data.campaignId && data.entityId); }

  // A stored value as a whole number from 0, or null when unset or unreadable.
  function progNum(data, key) {
    var v = scalar(f(data, key, null));
    if (v == null || v === '') return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n === Math.floor(n) ? n : null;
  }

  // What the panel shows: a value on its way to Chronicle, else the saved one.
  function progShown(data, st, key) {
    if (st && st.tally && Object.prototype.hasOwnProperty.call(st.tally.show, key)) return st.tally.show[key];
    if (st && st.pend && Object.prototype.hasOwnProperty.call(st.pend, key)) return st.pend[key];
    return progNum(data, key);
  }

  // A typed value is taken only as digits making a whole number from 0, so a
  // sign, a fraction or a word is refused before anything is sent.
  function progTyped(text) {
    var t = String(text == null ? '' : text).trim();
    if (!/^\d+$/.test(t)) return null;
    var n = Number(t);
    return n <= PROG_MAX ? n : null;
  }

  // The respite written out before the press: Victories go to 0 and XP grows
  // by them.
  function progRespite(data, st) {
    var v = progShown(data, st, 'victories') || 0, x = progShown(data, st, 'xp') || 0;
    return { victories: v, xp: x, xpAfter: x + v };
  }

  // Banking sends the new totals, never "add 2", so banking here and taking a
  // respite in Foundry can't count the same victories twice.
  function progBankPatch(data, st) {
    var r = progRespite(data, st);
    return r.victories > 0 ? { victories: 0, xp: r.xpAfter } : null;
  }

  function progAddPatch(data, st) {
    var v = progShown(data, st, 'victories') || 0;
    return v < PROG_MAX ? { victories: v + 1 } : null;
  }

  // Undo puts both totals back in one save, as they were before banking.
  function progUndoPatch(before) {
    return { victories: Number(before.victories) || 0, xp: Number(before.xp) || 0 };
  }

  // Banking waits while Victories or XP is still on its way to Chronicle.
  function progHeld(st) { return /^(saving|slow)$/.test(st.row.victories || '') || /^(saving|slow)$/.test(st.row.xp || ''); }

  function progPlural(n) { return n + (n === 1 ? ' victory' : ' victories'); }

  function progHint(data, key) {
    return {
      victories: 'One per fight or challenge won', xp: 'Grows when victories are banked',
      renown: 'Set it when the Director awards renown', wealth: 'Set it when ' + firstName(data.name) + '’s fortunes change'
    }[key];
  }

  // A failed save says why and how to fix it. A refusal is not a lost
  // connection, so it asks for a reload instead.
  function progWhy(kind) {
    return kind === 'refused'
      ? { why: 'Chronicle didn’t take it', fix: 'Reload the page to get the latest numbers, then try again.' }
      : { why: 'Chronicle didn’t answer', fix: 'Check your connection, then try again.' };
  }

  function progText(n) { return n == null ? '–' : String(n); }

  function progStep(key, by, label) {
    return '<button type="button" class="sh-pg-step" tabindex="-1" data-cs-pg-step="' + by + '" data-k="' + key + '" data-f="step' + (by > 0 ? 'up' : 'down') + '-' + key + '"' +
      ' aria-label="' + (by > 0 ? 'Add one to ' : 'Take one from ') + label + '">' + (by > 0 ? '+' : '−') + '</button>';
  }

  function progAddBtn(st) {
    return '<button type="button" class="sh-pg-add" data-cs-pg-add data-f="addv"' + (st && st.bankBusy ? ' aria-disabled="true"' : '') + '>Add a victory</button>';
  }

  // One number's row. A reader sees the number only; an editor sees it as a
  // button that turns into a box to type in, with the row's state under the
  // label.
  function progRow(data, st, key, edit, extra) {
    var label = PROG_LABEL[key], shown = progText(progShown(data, st, key)), rs = st.row[key] || '';
    var sub = '';
    if (edit) {
      if (st.bad === key) sub = '<small class="sh-pg-bad" id="cs-pg-bad-' + key + '">Type a whole number, 0 or more.</small>';
      else if (rs === 'saved') sub = '<small class="sh-pg-ok">' + fa('check') + ' Saved</small>';
      else if (rs === 'slow') sub = '<small>Saving…</small>';
      else sub = '<small>' + esc(progHint(data, key)) + '</small>';
    }
    var cell;
    if (!edit) cell = '<b class="sh-pg-ro num">' + shown + '</b>';
    else if (st.editing === key) {
      cell = '<input class="sh-pg-in num" type="text" data-cs-pg-in="' + key + '" data-f="in-' + key + '" value="' + escAttr(st.draft) + '"' +
        ' inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" autocomplete="off" aria-label="' + label + '"' +
        (st.bad === key ? ' aria-invalid="true" aria-describedby="cs-pg-bad-' + key + '"' : '') + '>';
      // Minus and plus float over whatever is beside the box, so the row
      // never moves; they stay out of the tab order (arrow keys step too).
      cell = '<span class="sh-pg-cell">' + progStep(key, -1, label) + cell + progStep(key, 1, label) + '</span>';
    } else {
      cell = '<button type="button" class="sh-pg-val" data-cs-pg-edit="' + key + '" data-f="val-' + key + '" aria-label="' + label + ', ' + shown + '. Press to correct it"' +
        (st.bankBusy && (key === 'victories' || key === 'xp') ? ' aria-disabled="true"' : '') + '>' +
        '<span class="num" data-cs-pg-n="' + key + '">' + shown + '</span></button>';
    }
    var err = '';
    if (rs === 'error') {
      var was = progNum(data, key), w = progWhy(st.err[key]);
      err = '<div class="sh-pg-err" role="alert"><b>Not saved.</b> ' + w.why + ', so ' + label + ' is still ' + progText(was) + ' there. ' + w.fix +
        '<span class="sh-pg-acts"><button type="button" class="sh-link" data-cs-pg-retry="' + key + '" data-f="retry-' + key + '">Try again</button>' +
        '<button type="button" class="sh-link" data-cs-pg-revert="' + key + '" data-f="revert-' + key + '">' + (was == null ? 'Put it back' : 'Put back ' + was) + '</button></span></div>';
    }
    return '<div class="sh-pg-row' + (rs === 'error' || st.bad === key ? ' is-err' : '') + '" data-cs-pg-row="' + key + '">' +
      '<div class="sh-pg-lbl"><b>' + label + '</b>' + sub + '</div><div class="sh-pg-ctl' + (edit && !extra ? ' sh-pg-room' : '') + (st.editing === key ? ' is-open' : '') + '">' + cell + (edit && extra ? extra : '') + '</div>' + err + '</div>';
  }

  // The respite box: what will happen, written out before the press. While
  // the numbers count across it keeps showing the sum it started from.
  function progBank(data, st) {
    var r = progRespite(data, st), t = st.tally;
    var v0 = t ? t.v0 : r.victories, x0 = t ? t.x0 : r.xp;
    var out = '<div class="sh-pg-bank"><b class="sh-pg-bank-h">Finished a respite?</b>' +
      '<p class="sh-pg-bank-p">Each victory becomes 1 XP, and Victories go back to 0.</p>';
    if (v0 > 0) {
      var busy = st.bank === 'working', held = !!t || progHeld(st);
      out += '<p class="sh-pg-eq num"><span aria-hidden="true"><i>Victories</i>' + v0 + '<em>→</em>0</span><span aria-hidden="true"><i>XP</i>' + x0 + '<em>→</em>' + (x0 + v0) + '</span>' +
        '<span class="sh-sr">Victories ' + v0 + ' becomes 0, and XP ' + x0 + ' becomes ' + (x0 + v0) + '.</span></p>' +
        '<button type="button" class="sh-edsave sh-pg-go" data-cs-pg-bank data-f="bank"' + (busy ? ' data-working' : '') + (busy || held ? ' aria-disabled="true"' : '') + '>' +
        (busy ? 'Banking…' : 'Bank ' + progPlural(v0) + ' into XP') + '</button>';
    } else {
      out += '<p class="sh-pg-none">' + (st.banked ? 'Banked ' + progPlural(st.banked) + '. XP is ' + r.xp + '.' : 'No victories to bank yet.') + '</p>';
    }
    if (st.bank === 'error') {
      var w = progWhy(st.bankErr);
      out += '<div class="sh-pg-err" role="alert"><b>Not banked.</b> ' + w.why + ', so Victories is still ' + progText(progNum(data, 'victories')) +
        ' and XP still ' + progText(progNum(data, 'xp')) + '. ' + w.fix +
        '<span class="sh-pg-acts"><button type="button" class="sh-link" data-cs-pg-bank data-f="bank-retry">Try again</button></span></div>';
    }
    return out + '</div>';
  }

  function progFoot(data, edit) {
    var lines = [];
    if (!edit) lines.push('<span>' + esc((data.name || 'This hero') + '’s player and the Director change these.') + '</span>');
    else {
      if (foundryLinked(data)) lines.push(fa('arrows-rotate') + '<span>Changes reach Foundry on the next sync.</span>');
      if (data.isOwner && !data.isGm) lines.push(fa('bell') + '<span>Your Director is told when you change these.</span>');
    }
    return lines.length ? '<div class="sh-pg-foot">' + lines.map(function (l) { return '<p>' + l + '</p>'; }).join('') + '</div>' : '';
  }

  // st is the panel's live state; the template is drawn without one. The
  // body is redrawn on every change, the live region beside it never is, so
  // a screen reader hears each message once.
  function pProgPanel(data, st) {
    return '<div class="sh-pg" data-cs-pg><div data-cs-pg-body>' + progBody(data, st || progState()) + '</div>' +
      '<p class="sh-sr" role="status" aria-live="polite" data-cs-pg-live></p></div>';
  }

  function progBody(data, st) {
    var edit = progCanEdit(data);
    var add = progAddBtn(st);
    return '<div class="lf-grp"><span class="sh-k">Now</span><div class="sh-pg-lv"><span class="sh-pg-lbl"><b>Level</b></span><b class="sh-pg-ro num">' + esc(String(num(data, 'level', 1))) + '</b></div>' +
      '<p class="sh-pg-note">' + (foundryLinked(data) ? 'A level-up starts in Foundry, where it walks you through the new choices.'
        : 'Chronicle doesn\u2019t walk you through a level-up yet.') + '</p></div>' +
      '<div class="lf-grp"><span class="sh-k">Earned in play</span>' + progRow(data, st, 'victories', edit, add) + progRow(data, st, 'xp', edit) +
      (edit ? progBank(data, st) : '') + '</div>' +
      '<div class="lf-grp"><span class="sh-k">Standing</span>' + progRow(data, st, 'renown', edit) + progRow(data, st, 'wealth', edit) +
      (edit ? '<p class="sh-pg-note">Press any number to correct it.</p>' : '') + '</div>' +
      progFoot(data, edit);
  }

  // Every panel the sheet can open, in ledger order. Items and Notes exist
  // only when their part does.
  function paperPanels(data) {
    var name = data.name || 'Unnamed Hero';
    var list = [
      { id: 'turn', title: 'Rules at hand', kind: 'This turn', html: pTurnPanel(data) },
      { id: 'abilities', title: 'Abilities', kind: name, html: pAbilitiesPanel(data) },
      { id: 'kit', title: 'Kit', kind: name, html: pKitPanel(data) },
      { id: 'damage', title: 'Damage', kind: name, html: pDamagePanel(data) },
      { id: 'progression', title: 'Progression', kind: name, html: pProgPanel(data) }
    ];
    if (!data.armoryItems) list.push({ id: 'items', title: 'Items', kind: name, html: pItemsPanel(data) });
    list.push({ id: 'features', title: 'Features', kind: name, html: pFeaturesPanel(data) });
    list.push({ id: 'skills', title: 'Skills', kind: name, html: pSkillsPanel(data) });
    if (data.isGm || data.isOwner) list.push({ id: 'notes', title: 'Story', kind: name, size: 'tall', html: pNotesPanel(data) });
    ['ancestry', 'culture', 'career', 'class', 'complication'].forEach(function (kind) {
      var e = originDef(data, kind);
      if (e) list.push({ id: 'origin-' + kind, title: e.name, kind: ORIGIN_LABELS[kind], html: originPanelHtml(data, kind) });
    });
    if (subclassDescribed(data)) {
      var cdef = originDef(data, 'class');
      list.push({ id: 'origin-subclass', title: String(f(data, 'subclass', '')).trim(),
        kind: subclassLabel(cdef && cdef.properties && cdef.properties.subclass_type),
        html: '<div class="lf-grp">' + subclassRules(data) + '</div>' });
    }
    return list;
  }

  // ── Editors: backstory, bought traits, skills, languages and perks ─────────
  // Each opens inline under a quiet word, never a modal. The form is plain
  // DOM; Save reads it back, so nothing is kept in state between redraws.

  // The reference lists the editors read, keyed by file ("ancestries.json").
  var editRefs = {};

  function ensureEditRefs(campaignId, files) {
    return Promise.all(files.map(function (file) {
      if (editRefs[file] && editRefs[file].length) return null;
      var field = ownEntryField(file);
      return Promise.all([loadRefFile(campaignId, file), field ? loadOwnEntries(campaignId, field) : []]).then(function (r) {
        // The campaign's own entries go first, so a homemade complication
        // named like a printed one shows the campaign's text.
        editRefs[file] = r[1].concat(r[0]);
      });
    }));
  }

  // The character field whose campaign entries join a pack file, or ''.
  function ownEntryField(file) {
    for (var k in ORIGIN_FILES) if (ORIGIN_FILES[k] === file) return k;
    return '';
  }

  // The campaign's own entries for a field, as the viewer may read them:
  // Chronicle drops Directors-only entries and every detail the Director
  // hid (director_only) before a player gets them. Shaped like pack entries;
  // their description is the server's cleaned HTML, read here as plain text.
  // A viewer the route refuses gets none.
  var ownCache = {};
  function loadOwnEntries(campaignId, field) {
    if (!campaignId || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve([]);
    var key = campaignId + '/' + field;
    if (ownCache[key]) return ownCache[key];
    var p = Chronicle.apiFetch('/campaigns/' + encodeURIComponent(campaignId) + '/system-entries?fieldKey=' + encodeURIComponent(field))
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (body) {
        var list = body && Array.isArray(body.entries) ? body.entries : [];
        return list.filter(function (e) { return e && e.name && (!e.status || e.status === 'accepted'); }).map(function (e) {
          return { slug: e.slug, name: e.name, summary: e.summary || '', description: htmlText(e.description), properties: e.properties || {}, own: true };
        });
      })
      .catch(function () { return []; });
    ownCache[key] = p;
    return p;
  }
  function htmlText(html) {
    if (!html) return '';
    if (typeof DOMParser === 'undefined') return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    var doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    return String(doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // The files each editor needs; ancestries are read at mount because the
  // identity band shows the bought traits on first paint.
  var EDIT_FILES = {
    traits: ['ancestries.json'],
    skills: ['skills.json', 'languages.json', 'classes.json', 'careers.json', 'cultures.json', 'culture-aspects.json', 'kits.json', 'ancestries.json'],
    perks: ['perks.json', 'careers.json', 'cultures.json', 'kits.json']
  };
  // Read at mount: the granted abilities show on the face.
  var GRANT_FILES = ['abilities.json', 'perks.json', 'titles.json', 'treasures.json'];

  // The viewer may change the hero's sheet choices; with a Foundry world
  // linked, Foundry owns perks, so those stay read-only there.
  function canEditLists(data) { return !!data.canEditIdentity && !foundryLinked(data) && !!data.campaignId; }
  // Skills and languages are picked in Chronicle even on a linked hero: the
  // module writes them into the actor's sets, and Foundry sends them back only
  // when they or an item change there, so a pick made here is not undone.
  function canEditSkills(data) { return !!data.canEditIdentity && !!data.campaignId; }

  function ancestryOf(data) {
    return findEntry(editRefs['ancestries.json'], f(data, 'ancestry', ''));
  }

  function edBar(label) {
    return '<p class="sh-ed-msg sh-sub" role="alert" data-cs-ed-msg></p>' +
      '<div class="sh-ed-bar"><button type="button" class="sh-edsave" data-cs-ed-save>' + esc(label || 'Save') + '</button>' +
      '<button type="button" class="sh-link" data-cs-ed-cancel>Cancel</button></div>';
  }

  // The quiet word that opens an editor, with the host it fills.
  function edOpen(kind, label, extra) {
    return '<span class="sh-edwrap" data-cs-ed-scope><button type="button" class="sh-link sh-edopen" data-cs-ed-open="' + kind + '"' +
      ' aria-expanded="false">' + esc(label) + '</button>' + (extra || '') +
      '<div class="sh-edhost" data-cs-ed-host="' + kind + '"></div></span>';
  }

  // Backstory is plain text. A hero synced from Foundry holds HTML there, so
  // the box opens with its readable text rather than the tags.
  function backstoryDraft(data) {
    var raw = String(f(data, 'backstory', '') || f(data, 'notes', ''));
    return /<\/?[a-z][^>]*>/i.test(raw) ? cleanFoundryProse(raw) : raw;
  }

  var BACKSTORY_MAX = 20000;

  function edBackstoryHtml(data) {
    return '<div class="sh-ed" data-cs-ed-form="backstory"><label class="sh-k" for="cs-ed-backstory">Backstory</label>' +
      '<textarea id="cs-ed-backstory" class="sh-edta" data-cs-ed-ta rows="8" maxlength="' + BACKSTORY_MAX + '">' + esc(backstoryDraft(data)) + '</textarea>' +
      edBar('Save') + '</div>';
  }

  // GM lore is the gm_notes field, which only a GM is ever handed; Foundry's
  // director notes arrive as HTML, so the box opens on their readable text.
  var GMLORE_MAX = 20000;
  function edGmLoreHtml(data) {
    var raw = String(f(data, 'gm_notes', ''));
    var draft = /<\/?[a-z][^>]*>/i.test(raw) ? cleanFoundryProse(raw) : raw;
    return '<div class="sh-ed" data-cs-ed-form="gmlore"><label class="sh-k" for="cs-ed-gmlore">GM lore</label>' +
      '<textarea id="cs-ed-gmlore" class="sh-edta" data-cs-ed-ta rows="8" maxlength="' + GMLORE_MAX + '">' + esc(draft) + '</textarea>' +
      edBar('Save') + '</div>';
  }

  // The player's time to change their picks: a line over a thin bar that
  // runs down as the days go, with the way into the builder. Once the time is
  // up the bar is empty and the line offers to ask the Director for more;
  // after asking it says the ask waits. Without times set it is the line
  // alone. Only the hero's player is sent it.
  function pWindow(data) {
    var w = data.heroWindow;
    if (!w || !w.lock) return '';
    var inner = windowInner(w.lock, w.builder);
    return inner ? '<div class="sh-win" data-cs-win>' + inner + '</div>' : '';
  }

  function windowInner(l, builder) {
    var label, act, frac = 0, now = Date.now();
    var until = l.until ? Date.parse(l.until) : NaN, from = l.from ? Date.parse(l.from) : NaN;
    if (l.open) {
      if (!builder) return '';
      var ms = until - now;
      label = !l.ruled || isNaN(until) ? 'You can change your picks'
        : ms < 864e5 ? 'Less than a day left to change your picks'
        : Math.ceil(ms / 864e5) + ' days left to change your picks';
      frac = isNaN(until) ? 1 : !isNaN(from) && until > from ? Math.min(1, Math.max(0.04, ms / (until - from))) : 1;
      act = '<a class="sh-link" href="' + esc(builder) + '">Open in the builder</a>';
    } else if (l.asked) {
      label = 'You asked for more time on ' + esc(windowDay(l.asked));
      act = '<span class="sh-winwait">Waiting for your Director</span>';
    } else {
      label = 'Your picks are set for now';
      act = '<button type="button" class="sh-link" data-cs-ask-time>Ask for more time</button>';
    }
    var bar = l.ruled ? '<div class="sh-winbar" aria-hidden="true"><span style="width:' + (frac * 100).toFixed(1) + '%"></span></div>' : '';
    return '<div class="sh-winrow"><span class="sh-winlabel">' + label + '</span>' + act + '</div>' + bar;
  }

  function windowDay(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); } catch (e) { return d.toDateString(); }
  }

  // Sends the player's ask for more time, then redraws the line from what
  // Chronicle says the hero's window is now.
  function askMoreTime(btn, data) {
    var box = btn.closest('[data-cs-win]');
    if (!box || btn.disabled || !data || !data.campaignId || !data.entityId) return;
    btn.disabled = true;
    var url = '/campaigns/' + encodeURIComponent(data.campaignId) + '/entities/' + encodeURIComponent(data.entityId) + '/hero-changes/ask';
    Chronicle.apiFetch(url, { method: 'POST' }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (b) {
        if (!res.ok || !b.lock) throw new Error(b.message || 'Your ask could not be sent. Try again.');
        return b;
      });
    }).then(function (b) {
      data.heroWindow = { lock: b.lock, builder: data.heroWindow && data.heroWindow.builder };
      box.innerHTML = windowInner(b.lock, null);
    }).catch(function (e) {
      btn.disabled = false;
      if (Chronicle.notify) Chronicle.notify(e.message, 'error');
    });
  }

  // The traits a hero bought, and the quiet word to change them. Nothing
  // shows for a viewer who may not edit, or an ancestry with nothing to buy.
  function pTraits(data) {
    if (!data.canEditIdentity || !data.campaignId) return '';
    var buy = ancestryPurchase(ancestryOf(data));
    if (!buy) return '';
    var costs = {};
    buy.traits.forEach(function (t) { costs[t.name.toLowerCase()] = t.cost; });
    var bought = boughtTraits(data);
    var list = bought.length
      ? '<ul class="sh-trl">' + bought.map(function (n) {
          var c = costs[n.toLowerCase()];
          return '<li>' + esc(n) + (c != null ? ' <span class="sh-sub">' + c + (c === 1 ? ' point' : ' points') + '</span>' : '') + '</li>';
        }).join('') + '</ul>'
      : '<p class="sh-sub">No traits bought yet.</p>';
    return '<div class="sh-traits"><span class="sh-k">Ancestry traits</span>' + list +
      edOpen('traits', bought.length ? 'Change traits' : 'Choose traits') + '</div>';
  }

  function traitsSpent(buy, names) {
    var costs = {};
    buy.traits.forEach(function (t) { costs[t.name.toLowerCase()] = t.cost; });
    return names.reduce(function (n, x) { return n + (costs[String(x).toLowerCase()] || 0); }, 0);
  }

  function edTraitsHtml(data) {
    var buy = ancestryPurchase(ancestryOf(data));
    if (!buy) return '';
    var have = boughtTraits(data).map(function (n) { return n.toLowerCase(); });
    var rows = buy.traits.map(function (t, i) {
      var id = 'cs-ed-tr' + i;
      return '<div class="sh-opt"><input type="checkbox" id="' + id + '" data-cs-opt="traits" data-cost="' + t.cost + '" value="' + escAttr(t.name) + '"' +
        (have.indexOf(t.name.toLowerCase()) >= 0 ? ' checked' : '') + '>' +
        '<label for="' + id + '"><span class="sh-opt-n">' + esc(t.name) + '</span> <span class="sh-sub">' + t.cost + (t.cost === 1 ? ' point' : ' points') + '</span>' +
        (t.description ? '<span class="sh-sub sh-opt-d">' + esc(teaser(cleanFoundryText(t.description), 140)) + '</span>' : '') + '</label></div>';
    }).join('');
    return '<div class="sh-ed" data-cs-ed-form="traits" data-budget="' + buy.budget + '"><div class="sh-edlist">' + rows + '</div>' +
      '<p class="sh-ed-total" aria-live="polite" data-cs-ed-total>' + traitsTotalText(buy.budget, traitsSpent(buy, have)) + '</p>' +
      edBar('Save') + '</div>';
  }

  function traitsTotalText(budget, spent) {
    return spent > budget
      ? spent + ' of ' + budget + ' points — over budget by ' + (spent - budget)
      : spent + ' of ' + budget + ' points';
  }

  // What the hero's culture, career and kit give for one list (skills,
  // languages or perks): their own rule text, and the names the data suggests.
  function grantRows(data, kind) {
    var rows = [];
    [['Culture', 'culture', 'cultures.json'], ['Career', 'career', 'careers.json'], ['Kit', 'kit', 'kits.json']].forEach(function (o) {
      var name = f(data, o[1], '');
      var entry = findEntry(editRefs[o[2]], name);
      // A hero made before cultures were whole entries may hold one aspect
      // ("Urban environment") as their culture; it grants its own skill.
      if (!entry && o[1] === 'culture') entry = findEntry(editRefs['culture-aspects.json'], name);
      var g = grantsFor(entry)[kind];
      if (name && (g.text || g.quick.length)) rows.push({ label: o[0], name: name, text: g.text, quick: g.quick });
    });
    if (kind === 'skills') return classSkillRows(data).concat(rows);
    return rows;
  }

  // The skills the class, its subclass picks and the ancestry's traits give,
  // as rule text rows above the culture's and career's: the book's sentence
  // for each, so the player sees every source the count adds up.
  function classSkillRows(data) {
    var rows = [], cls = originDef(data, 'class');
    if (cls) {
      var g = grantsFor(cls).skills;
      if (g.text || g.quick.length) rows.push({ label: 'Class', name: cls.name, text: g.text, quick: g.quick });
    }
    var said = false;
    subclassPicks(data).forEach(function (s) {
      var d = s.def ? String(s.def.description || '') : '';
      var m = d.match(/Skill group: (\w+)/i) || d.match(/You (?:have|gain) (?:the \w[\w ]* skill|a skill from the \w+ group)/i);
      if (!m || said) return;
      said = true;
      var text = m[0].indexOf('Skill group') === 0 ? 'One skill from the ' + m[1].toLowerCase() + ' skill group (one for all your domains).' : m[0] + '.';
      rows.push({ label: 'Subclass', name: s.name, text: text, quick: [] });
    });
    var anc = originDef(data, 'ancestry'), ap = (anc && anc.properties) || {};
    var bought = parseJson(f(data, 'ancestry_choices_json', ''), []);
    bought = Array.isArray(bought) ? bought.map(function (x) { return String(x).toLowerCase(); }) : [];
    var traits = (Array.isArray(ap.signature_traits) ? ap.signature_traits : []).concat(
      (Array.isArray(ap.purchased_traits) ? ap.purchased_traits : []).filter(function (t) { return t && bought.indexOf(String(t.name || '').toLowerCase()) !== -1; }));
    traits.forEach(function (t) {
      var m = t && String(t.description || '').match(/You have one skill of your choice from the \w+ skill group/i);
      if (m) rows.push({ label: 'Ancestry', name: anc.name + ' · ' + t.name, text: m[0] + '.', quick: [] });
    });
    return rows;
  }

  function grantsHtml(data, kind) {
    var rows = grantRows(data, kind);
    if (!rows.length) return '';
    return '<ul class="sh-grants">' + rows.map(function (r) {
      return '<li><span class="sh-k">' + esc(r.label) + ' · ' + esc(r.name) + '</span> ' + (r.text ? esc(r.text) : '') +
        (r.quick.length ? ' <span class="sh-sub">Suggested: ' + esc(r.quick.join(', ')) + '</span> ' +
          '<button type="button" class="sh-link" data-cs-ed-quick="' + kind + '" data-names="' + escAttr(JSON.stringify(r.quick)) + '">Use the suggested picks</button>' : '') +
        '</li>';
    }).join('') + '</ul>';
  }

  // The skills the hero's career and ancestry give outright, each with every
  // source that gives it. Foundry keeps these on the career or ancestry item,
  // so the editor shows them as held and offers no box to untick.
  function grantedSkills(data) {
    var cat = editRefs['skills.json'] || [];
    var out = [], byId = {};
    [['career', 'careers.json'], ['ancestry', 'ancestries.json']].forEach(function (o) {
      var name = f(data, o[0], '');
      var entry = name ? findEntry(editRefs[o[1]], name) : null;
      var id = entry ? fixedSkill(grantsFor(entry).skills.text, cat) : null;
      if (!id) return;
      var k = id.toLowerCase();
      if (!byId[k]) { byId[k] = { id: id, sources: [] }; out.push(byId[k]); }
      byId[k].sources.push({ kind: o[0], name: entry.name || name });
    });
    return out;
  }

  function grantSourceText(sources) {
    return 'from ' + sources.map(function (s) { return s.name + ' ' + s.kind; }).join(' and ');
  }

  // A free skill's row: ticked and greyed, its source under the name, and no
  // control, so there is nothing to focus or untick.
  function givenRow(g, label) {
    return '<div class="sh-opt sh-opt-given" data-cs-given-skill="' + escAttr(g.id) + '">' +
      '<span class="sh-given-tick" aria-hidden="true"></span>' +
      '<span class="sh-given-l"><span class="sh-sr">Ticked, </span><span class="sh-opt-n">' + esc(label) + '</span>' +
      '<span class="sh-sub sh-opt-d">' + esc(grantSourceText(g.sources)) + '</span></span></div>';
  }

  // How to lose a free skill: change what gives it.
  function givenNote(list, labelOf) {
    if (!list.length) return '';
    var kinds = {};
    list.forEach(function (g) { g.sources.forEach(function (s) { kinds[s.kind] = true; }); });
    var what = kinds.career && kinds.ancestry ? 'the career or ancestry' : kinds.career ? 'the career' : 'the ancestry';
    var lead = list.length === 1 ? 'To lose ' + labelOf(list[0].id) : 'To lose a skill marked “from …”';
    return '<p class="sh-sub sh-given-note">' + esc(lead + ', change ' + what + ', then untick it.') + '</p>';
  }

  // The skills picker's running count against what the hero's picks give.
  function skillsTallyText(want, have) {
    if (!want) return '';
    if (have < want) return (want - have) + ' left to pick';
    if (have === want) return 'All ' + want + ' picked';
    return have + ' picked; your choices give ' + want;
  }
  function skillsTally(form) {
    var out = form && form.querySelector('[data-cs-ed-left]');
    if (!out) return;
    var have = form.querySelectorAll('input[data-cs-opt="skills"]:checked,[data-cs-given-skill]').length;
    out.textContent = skillsTallyText(Number(out.getAttribute('data-want')) || 0, have);
  }

  function optBox(kind, id, value, label, checked, hint) {
    return '<div class="sh-opt"><input type="checkbox" id="' + id + '" data-cs-opt="' + kind + '" value="' + escAttr(value) + '"' + (checked ? ' checked' : '') + '>' +
      '<label for="' + id + '"><span class="sh-opt-n">' + esc(label) + '</span>' + (hint ? '<span class="sh-sub sh-opt-d">' + esc(hint) + '</span>' : '') + '</label></div>';
  }

  // The hero's list as plain names: a perk Foundry wrote is an object.
  function listNames(data, key) {
    var raw = parseJson(f(data, key, ''), []);
    if (!Array.isArray(raw)) raw = parseStrList(raw);
    return cleanList(raw.map(function (x) { return x && typeof x === 'object' ? x.name : x; }));
  }

  function edSkillsHtml(data) {
    var cat = editRefs['skills.json'] || [];
    var have = {};
    listNames(data, 'skills_json').forEach(function (s) { have[s.toLowerCase()] = s; });
    var given = grantedSkills(data), givenBy = {};
    given.forEach(function (g) { givenBy[g.id.toLowerCase()] = g; });
    function labelOf(id) { var e = findEntry(cat, id); return e ? e.name : humanizeId(id); }
    var used = {};
    var groups = SKILL_GROUPS.map(function (g) {
      var boxes = g.ids.map(function (id) {
        used[id.toLowerCase()] = true;
        var gv = givenBy[id.toLowerCase()];
        return gv ? givenRow(gv, labelOf(id)) : optBox('skills', 'cs-ed-sk-' + id, id, labelOf(id), !!have[id.toLowerCase()], '');
      }).join('');
      return '<fieldset class="sh-edset"><legend class="sh-k">' + esc(g.label) + '</legend><div class="sh-edcols">' + boxes + '</div></fieldset>';
    }).join('');
    var rest = Object.keys(have).concat(Object.keys(givenBy)).filter(function (k, i, all) { return !used[k] && all.indexOf(k) === i; });
    var want = skillsWanted(data);
    var picked = Object.keys(have).concat(Object.keys(givenBy)).filter(function (k, i, all) { return all.indexOf(k) === i; }).length;
    if (rest.length) {
      groups += '<fieldset class="sh-edset"><legend class="sh-k">Other</legend><div class="sh-edcols">' + rest.map(function (k, i) {
        return givenBy[k] ? givenRow(givenBy[k], labelOf(givenBy[k].id)) : optBox('skills', 'cs-ed-skx-' + i, have[k], humanizeId(have[k]), true, '');
      }).join('') + '</div></fieldset>';
    }
    return '<div class="sh-ed" data-cs-ed-form="skills">' + grantsHtml(data, 'skills') + groups + givenNote(given, labelOf) +
      '<p class="sh-k">Languages</p>' + grantsHtml(data, 'languages') + languageBoxes(data) +
      '<div class="sh-ed-foot">' + (want ? '<p class="sh-ed-left" data-cs-ed-left data-want="' + want + '" aria-live="polite">' + esc(skillsTallyText(want, picked)) + '</p>' : '') +
      edBar('Save') + '</div></div>';
  }

  // Languages are chips plus one search box. A name from languages.json keeps
  // the list's spelling; a name the list lacks (or any, when the list did not
  // load) stays as typed, so saving never drops one.
  var LANG_SHOWN = 6;
  function langName(e) { return e && e.name ? String(e.name) : ''; }
  function langGroup(e) { return String((e && e.properties && e.properties.group) || ''); }

  // The list's own spelling of a name, or the name unchanged.
  function languageSpelling(list, name) {
    var low = String(name).toLowerCase(), found = null;
    (list || []).some(function (e) { if (langName(e).toLowerCase() === low) { found = langName(e); return true; } return false; });
    return found || String(name);
  }

  // Rows the search offers for typed text: up to LANG_SHOWN listed languages
  // not yet chosen (names starting with the text first), then an "add your
  // own" row unless the text is already a listed or chosen name.
  function languageMatches(list, have, typed) {
    var text = String(typed == null ? '' : typed).trim();
    if (!text) return [];
    var needle = text.toLowerCase(), chosen = {}, listed = {};
    (have || []).forEach(function (n) { chosen[String(n).toLowerCase()] = true; });
    var hits = [], starts = [];
    (list || []).forEach(function (e) {
      var n = langName(e), low = n.toLowerCase();
      if (!n) return;
      listed[low] = true;
      if (chosen[low] || low.indexOf(needle) === -1) return;
      (low.indexOf(needle) === 0 ? starts : hits).push({ name: n, group: langGroup(e), own: false });
    });
    var rows = starts.concat(hits).slice(0, LANG_SHOWN);
    if (!listed[needle] && !chosen[needle]) rows.push({ name: text, group: '', own: true });
    return rows;
  }

  function langChipHtml(name) {
    return '<li class="sh-lchip" data-cs-lang-chip="' + escAttr(name) + '"><span>' + esc(name) + '</span>' +
      '<button type="button" class="sh-lchip-x" data-cs-lang-rm aria-label="' + escAttr('Remove ' + name) + '">\u2715</button></li>';
  }

  // Ids carry the list's own id so two open sheets never share one.
  function langRowsHtml(rows, active, listId) {
    return rows.map(function (r, i) {
      return '<li role="option" id="' + escAttr((listId || 'cs-lang-list') + '-o-' + i) + '" class="sh-lang-o" data-cs-lang-add="' + escAttr(r.name) + '" aria-selected="' + (i === active ? 'true' : 'false') + '">' +
        (r.own ? 'Add \u201c' + esc(r.name) + '\u201d as your own language' : esc(r.name) + (r.group ? '<span class="sh-lang-g">' + esc(r.group) + '</span>' : '')) + '</li>';
    }).join('');
  }

  var langSeq = 0;
  function languageBoxes(data) {
    var lid = 'cs-lang-' + (++langSeq);
    var cat = editRefs['languages.json'] || [];
    var chips = [], seen = {};
    listNames(data, 'languages_json').forEach(function (n) {
      var name = languageSpelling(cat, n);
      if (!seen[name.toLowerCase()]) { seen[name.toLowerCase()] = true; chips.push(name); }
    });
    return '<div class="sh-lang" data-cs-lang><ul class="sh-chips" data-cs-lang-chips aria-label="Your languages">' + chips.map(langChipHtml).join('') + '</ul>' +
      '<div class="sh-lang-box"><input type="text" id="' + lid + '-q" class="sh-edin" data-cs-lang-q role="combobox" aria-label="Add a language" aria-autocomplete="list" ' +
      'aria-expanded="false" aria-controls="' + lid + '-list" placeholder="Add a language" maxlength="64" autocomplete="off">' +
      '<ul id="' + lid + '-list" class="sh-lang-list" role="listbox" aria-label="Matching languages" hidden></ul></div></div>';
  }

  function edPerksHtml(data) {
    var cat = (editRefs['perks.json'] || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var have = {}, known = {};
    listNames(data, 'perks_json').forEach(function (n) { have[n.toLowerCase()] = n; });
    var boxes = cat.map(function (e, i) {
      known[String(e.name).toLowerCase()] = true;
      return optBox('perks', 'cs-ed-pk-' + i, e.name, e.name, !!have[String(e.name).toLowerCase()], e.summary || '');
    }).join('');
    boxes += Object.keys(have).filter(function (k) { return !known[k]; }).map(function (k, i) {
      return optBox('perks', 'cs-ed-pkx-' + i, have[k], have[k], true, '');
    }).join('');
    return '<div class="sh-ed" data-cs-ed-form="perks">' + grantsHtml(data, 'perks') +
      '<div class="sh-edlist">' + (boxes || '<p class="sh-sub">The perk list did not load. Close this and open it again.</p>') + '</div>' + edBar('Save') + '</div>';
  }

  // collectEditor reads a form back into the fields it saves, or says why it
  // cannot be saved. The server checks the same limits again.
  function collectEditor(kind, root, data) {
    function checked(name) {
      return [].map.call(root.querySelectorAll('input[data-cs-opt="' + name + '"]'), function (n) { return n.checked ? n.value : null; }).filter(Boolean);
    }
    if (kind === 'about') {
      var patch = {}, problem = '';
      ['pronouns', 'gender', 'appearance'].forEach(function (k) {
        var n = root.querySelector('[data-cs-ed-about="' + k + '"]');
        var val = n ? String(n.value || '').trim() : '';
        var max = k === 'appearance' ? ABOUT_LOOKS_MAX : ABOUT_SHORT_MAX;
        if (val.length > max) problem = problem || 'That can be at most ' + max + ' characters.';
        patch[k] = val;
      });
      return problem ? { problem: problem } : { patch: patch };
    }
    if (kind === 'backstory') {
      var ta = root.querySelector('[data-cs-ed-ta]');
      var text = ta ? ta.value : '';
      if (text.length > BACKSTORY_MAX) return { problem: 'The backstory can be at most ' + BACKSTORY_MAX + ' characters.' };
      return { patch: { backstory: text } };
    }
    if (kind === 'gmlore') {
      if (!data.isGm) return { problem: 'Only the GM can change the GM lore.' };
      var gta = root.querySelector('[data-cs-ed-ta]');
      var lore = gta ? gta.value : '';
      if (lore.length > GMLORE_MAX) return { problem: 'The GM lore can be at most ' + GMLORE_MAX + ' characters.' };
      return { patch: { gm_notes: lore } };
    }
    if (kind === 'traits') {
      var buy = ancestryPurchase(ancestryOf(data));
      if (!buy) return { problem: 'This ancestry has no traits to buy.' };
      var names = checked('traits');
      var spent = traitsSpent(buy, names);
      if (spent > buy.budget) return { problem: traitsTotalText(buy.budget, spent) + '.' };
      return { patch: { ancestry_choices_json: JSON.stringify(names) } };
    }
    if (kind === 'skills') {
      // A free skill has no box but is still saved, in page order, so the
      // stored list stays what the Foundry sync has always read.
      var skills = cleanList([].map.call(root.querySelectorAll('input[data-cs-opt="skills"],[data-cs-given-skill]'), function (n) {
        var given = n.getAttribute ? n.getAttribute('data-cs-given-skill') : null;
        return given || (n.checked ? n.value : null);
      }).filter(Boolean));
      var langNames = [].map.call(root.querySelectorAll('[data-cs-lang-chip]'), function (n) {
        return n.getAttribute('data-cs-lang-chip');
      });
      // A name still in the search box when Save is pressed is kept, as the old comma box kept it.
      var typed = root.querySelector('[data-cs-lang-q]');
      if (typed && typed.value && String(typed.value).trim()) langNames.push(languageSpelling(editRefs['languages.json'] || [], String(typed.value).trim()));
      var langs = cleanList(langNames.filter(Boolean));
      var bad = listProblem(skills, 'skills') || listProblem(langs, 'languages');
      return bad ? { problem: bad } : { patch: { skills_json: JSON.stringify(skills), languages_json: JSON.stringify(langs) } };
    }
    if (kind === 'perks') {
      var perks = cleanList(checked('perks'));
      var pb = listProblem(perks, 'perks');
      return pb ? { problem: pb } : { patch: { perks_json: JSON.stringify(perks) } };
    }
    return { problem: 'Nothing to save.' };
  }

  // ── Changes drawer ─────────────────────────────────────────────────────────
  // The Director's way to put a transformation on: a Changes tab under the
  // identity panel opens a drawer of presets. Picking one turns the sheet
  // into the preview (old values struck in the preview colour), the preset's
  // choices sit in the drawer, and nothing is stored until Push. A layer
  // already on is a tick box; unticking previews the hero without it.
  // Only a Director whom Chronicle lets change the page sees the drawer.

  // Numbers the Director may correct by hand: Foundry works them out with
  // the hero's old traits, and only the Director knows what a lost trait
  // gave (Staying Power adds recoveries, for one).
  var TF_ADJUST = [['recoveries_max', 'Recoveries'], ['stamina_max', 'Stamina'], ['speed', 'Speed'], ['stability', 'Stability']];
  var TF_MAX_CHANGES = 40;

  function plainRules(s) {
    return String(s == null ? '' : s).replace(/\{@\w+ ([^}|]+)(?:\|([^}]+))?\}/g, function (m, a, b) { return b || a; });
  }

  function tfState() { return { open: false, add: null, remove: null, pick: {}, keep: {}, adjust: {}, busy: false, msg: '', err: '', saving: false, saveName: '' }; }

  // A canon preset is named after its Draw Steel entry; one of the
  // Director's own after the Workshop recipe that holds it.
  function presetSource(p) { return p.own ? 'homebrew:' + p.recipeId : 'drawsteel:' + p.slug; }

  // ownPreset reads one Workshop recipe as a preset: its transformation
  // part holds the whole layer. null for a recipe without a usable one.
  function ownPreset(recipe) {
    var parts = (recipe && recipe.doc && Array.isArray(recipe.doc.parts)) ? recipe.doc.parts : [];
    var part = parts.filter(function (x) { return x && x.kind === 'transformation'; })[0];
    var d = part && part.data;
    if (!recipe.id || !d || !Array.isArray(d.changes) || !d.changes.length) return null;
    return { slug: 'own-' + recipe.id, own: true, recipeId: String(recipe.id), name: d.name || recipe.name || 'Transformation',
      summary: d.note || 'Saved in the Homebrew Workshop.', source: 'Homebrew Workshop', properties: { changes: d.changes } };
  }

  // The recipe "Save as my preset" stores: one Director-only part holding
  // the layer as previewed, and no rules yet (the Workshop adds those).
  function presetRecipe(name, layer) {
    return { name: name, doc: { rules: [], parts: [{ key: 'layer', kind: 'transformation', label: name, see: 'director',
      data: { name: name, source: 'homebrew', note: layer.note, changes: layer.changes } }] } };
  }
  function pointsChoice(p) {
    var cs = (p && p.properties && p.properties.choices) || [];
    for (var i = 0; i < cs.length; i++) if (cs[i] && cs[i].kind === 'points') return cs[i];
    return null;
  }
  function isPreviousLife(t) { return /^previous life/i.test(String((t && t.name) || '')); }

  // originEntry finds the entry a hero's stored origin name leads to in a
  // kind's data file, in the order Chronicle resolves a name: the campaign's
  // entry of that name, the rewrite a printed name stands for
  // (standsForName), an entry's old name (oldNames), then the package's own.
  // Names match ignoring case first; only when nothing answers are accents
  // ignored too, as the server does. A slug is tried last, for names stored
  // as slugs. An older Chronicle's file has no origin keys and reads as the
  // package alone.
  function originEntry(list, name) {
    var all = Array.isArray(list) ? list : [];
    var want = String(name == null ? '' : name).trim();
    if (!want) return null;
    function low(v) { return String(v == null ? '' : v).trim().toLowerCase(); }
    function bare(v) {
      var t = low(v);
      return typeof t.normalize === 'function' ? t.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : t;
    }
    function find(same) {
      var tests = [
        function (a) { return a.origin && same(a.name); },
        function (a) { return a.origin === 'rewritten' && a.standsForName && same(a.standsForName); },
        function (a) { return a.origin && Array.isArray(a.oldNames) && a.oldNames.some(same); },
        function (a) { return !a.origin && same(a.name); }
      ];
      for (var t = 0; t < tests.length; t++) {
        for (var i = 0; i < all.length; i++) {
          if (all[i] && tests[t](all[i])) return all[i];
        }
      }
      return null;
    }
    var w = low(want), wb = bare(want), slug = slugify(want);
    return find(function (v) { return low(v) === w; }) ||
      find(function (v) { return bare(v) === wb; }) ||
      all.filter(function (a) { return a && a.slug === slug; })[0] || null;
  }

  // The traits the hero has from their own ancestry, each with its point
  // cost when it is a purchased trait of that ancestry in the Draw Steel
  // data (only those can be kept with Previous Life); 0 means it cannot be.
  function oldAncestryTraits(data, ancestries) {
    var own = data.ownFields || data.fields || {};
    var anc = own.ancestry;
    if (!anc) return [];
    var origins = [{ key: 'ancestry', lname: String(anc).toLowerCase(), slug: slugify(anc) }];
    var entry = originEntry(ancestries, anc);
    var costs = {};
    ((entry && entry.properties && entry.properties.purchased_traits) || []).forEach(function (t) { costs[String(t.name).toLowerCase()] = Number(t.cost) || 0; });
    var feats = parseJson(own.features_json, []);
    return (Array.isArray(feats) ? feats : []).filter(function (ft) { return ft && ft.name && classifyFeature(ft, origins) === 'ancestry'; })
      .map(function (ft) { return { name: String(ft.name), cost: costs[String(ft.name).toLowerCase()] || 0 }; });
  }

  // presetLayer turns a preset and the Director's choices into the layer
  // Push stores, so stored changes are final. problems are reasons Push is
  // held back (too many points spent).
  function presetLayer(preset, data, st, ancestries) {
    var pr = preset.properties || {};
    var changes = (pr.changes || []).map(function (c) { return JSON.parse(JSON.stringify(c)); });
    var notes = [], problems = [], spent = 0, budget = 0;
    var ch = pointsChoice(preset);
    var prev = {};
    if (ch) {
      budget = Number(ch.budget) || 0;
      (ch.traits || []).forEach(function (t) {
        if (isPreviousLife(t)) { prev[Number(t.cost) || 0] = t; return; }
        if (!st.pick[t.name]) return;
        spent += Number(t.cost) || 0;
        changes.push({ field: 'features_json', op: 'append', label: t.name,
          value: { name: t.name, dsid: preset.slug + '-' + slugify(t.name), type: 'ancestry', description: plainRules(t.description) } });
      });
    }
    if (pr.replaces_ancestry_traits) {
      oldAncestryTraits(data, ancestries).forEach(function (t) {
        var pl = t.cost && prev[t.cost];
        if (pl && st.keep[t.name]) {
          spent += t.cost;
          notes.push(pl.name + ' keeps ' + t.name + '.');
          changes.push({ field: 'features_json', op: 'append', label: 'Previous Life: ' + t.name,
            value: { name: 'Previous Life: ' + t.name, dsid: preset.slug + '-previous-life', type: 'ancestry', description: plainRules(pl.description) } });
          return;
        }
        changes.push({ field: 'features_json', op: 'remove', value: t.name, label: t.name });
      });
    }
    TF_ADJUST.forEach(function (a) {
      var n = parseInt(st.adjust[a[0]], 10);
      if (n && isFinite(n)) changes.push({ field: a[0], op: 'add', value: n, label: 'Set by the Director' });
    });
    if (ch && spent > budget) problems.push('That spends ' + spent + ' of ' + budget + ' ancestry points.');
    if (changes.length > TF_MAX_CHANGES) problems.push('That is more than ' + TF_MAX_CHANGES + ' changes; Chronicle keeps at most that many in one layer.');
    return {
      layer: { name: String(preset.name || 'Transformation').slice(0, 80), source: presetSource(preset), note: notes.join(' ').slice(0, 1000), changes: changes },
      spent: spent, budget: budget, problems: problems
    };
  }

  // The preview the sheet draws for the drawer's state, or null.
  function tfPreview(data, st) {
    var tf = data.tf;
    if (!tf || !st) return null;
    if (st.remove) {
      var on = tf.layers.filter(function (l) { return l.id === st.remove; })[0];
      return on ? { remove: on } : null;
    }
    var p = st.add && tf.presets.filter(function (x) { return x.slug === st.add; })[0];
    return p ? { add: presetLayer(p, data, st, tf.ancestries).layer } : null;
  }

  // The preset's choices, in the drawer under the preset list.
  function tfChoicesHtml(data, preset, st, built) {
    var tf = data.tf, pr = preset.properties || {}, first = firstName(data.name || 'The hero');
    var ch = pointsChoice(preset), out = '';
    if (ch) {
      var rows = (ch.traits || []).filter(function (t) { return !isPreviousLife(t); }).map(function (t) {
        return '<label class="sh-tf-opt"><input type="checkbox" data-tf-pick="' + escAttr(t.name) + '"' + (st.pick[t.name] ? ' checked' : '') + '> ' +
          '<span><b>' + esc(t.name) + '</b> <span class="sh-sub">' + esc(String(t.cost)) + ' pt</span></span></label>';
      }).join('');
      var hasPrev = (ch.traits || []).some(isPreviousLife);
      var old = pr.replaces_ancestry_traits ? oldAncestryTraits(data, tf.ancestries) : [];
      var oldName = (data.ownFields || {}).ancestry || 'the old ancestry';
      var keep = old.map(function (t) {
        if (hasPrev && t.cost) {
          return '<label class="sh-tf-opt"><input type="checkbox" data-tf-keep="' + escAttr(t.name) + '"' + (st.keep[t.name] ? ' checked' : '') + '> ' +
            '<span><b>' + esc(t.name) + '</b> <span class="sh-sub">' + t.cost + ' pt · Previous Life</span></span></label>';
        }
        return '<div class="sh-tf-opt sh-tf-lost"><s class="sh-was">' + esc(t.name) + '</s> <span class="sh-sub">set aside</span></div>';
      }).join('');
      var over = built.spent > built.budget;
      out += '<fieldset class="sh-tf-choice"><legend>' + esc(preset.name) + ' asks · ancestry points <b class="' + (over ? 'sh-neg' : '') + '">' +
        built.spent + ' of ' + built.budget + '</b></legend>' +
        (ch.note ? '<p class="sh-sub">' + esc(ch.note) + '</p>' : '') + rows +
        (keep ? '<span class="sh-k">From ' + esc(oldName) + '</span>' + keep : '') + '</fieldset>';
    }
    var adj = TF_ADJUST.map(function (a) {
      var v = st.adjust[a[0]] || '';
      return '<label class="sh-tf-adj"><span>' + a[1] + '</span><input type="number" step="1" min="-99" max="99" inputmode="numeric" data-tf-adj="' + a[0] + '" value="' + escAttr(String(v)) + '" placeholder="0" aria-label="' + escAttr('Change ' + a[1] + ' by') + '"></label>';
    }).join('');
    var moved = TF_ADJUST.some(function (a) { return parseInt(st.adjust[a[0]], 10); });
    out += '<details class="sh-tf-choice sh-tf-nums"' + (moved || pr.replaces_ancestry_traits ? ' open' : '') + '><summary>Numbers to check</summary><p class="sh-sub">' +
      (pr.replaces_ancestry_traits
        ? 'Foundry worked out ' + esc(first) + '’s numbers with the traits being set aside. If one of them changed a number (Staying Power adds recoveries), change it by that much here.'
        : 'If this changes a number the preset does not, change it by that much here.') +
      '</p><div class="sh-tf-adjs">' + adj + '</div></details>';
    (pr.notes || []).forEach(function (n) { out += '<p class="sh-sub sh-tf-note">' + fa('circle-info') + ' ' + esc(n) + '</p>'; });
    return out;
  }

  // pChanges is the Changes tab and its drawer, '' for anyone who may not
  // change the hero's layers or when no layer data loaded.
  function pChanges(data) {
    var tf = data.tf, st = data.tfState || tfState();
    if (!tf || !tf.canEdit || !data.isGm) return '';
    var first = firstName(data.name || 'The hero');
    var id = 'sh-tf-' + slugify(data.entityId || 'hero');
    var tab = '<div class="sh-tf-tabrow"><button type="button" class="sh-tf-tab" data-tf="tab" aria-expanded="' + (st.open ? 'true' : 'false') + '" aria-controls="' + id + '">' +
      'Changes' + (tf.layers.length ? ' · ' + tf.layers.length : '') + '</button></div>';
    if (!st.open) return '<section class="sh-tf" aria-label="Changes">' + tab + '</section>';

    var onRows = tf.layers.map(function (l) {
      return '<label class="sh-tf-on"><input type="checkbox" data-tf-on="' + escAttr(l.id) + '"' + (st.remove === l.id ? '' : ' checked') + (st.busy ? ' disabled' : '') + '> ' +
        '<b>' + esc(l.name || 'Layer') + '</b><span class="sh-sub">untick to take it off</span></label>';
    }).join('');
    var onSources = tf.layers.map(function (l) { return l.source; });
    var avail = tf.presets.filter(function (p) { return p && p.slug && onSources.indexOf(presetSource(p)) < 0; });
    function rows(list) {
      return list.map(function (p) {
        return '<button type="button" class="sh-tf-row" data-tf-p="' + escAttr(p.slug) + '" aria-pressed="' + (st.add === p.slug ? 'true' : 'false') + '" data-name="' + escAttr(String(p.name || '').toLowerCase()) + '"' + (st.busy ? ' disabled' : '') + '>' +
          '<b>' + esc(p.name || p.slug) + '</b><span class="sh-sub">' + esc(p.summary || '') + '</span><span class="sh-tf-mk">' + (p.own ? 'Yours' : 'Draw Steel') + '</span></button>';
      }).join('');
    }
    var canon = avail.filter(function (p) { return !p.own; }), own = avail.filter(function (p) { return p.own; });
    var find = avail.length > 8 ? '<input type="search" class="sh-tf-find" data-tf-find placeholder="Find a preset" aria-label="Find a preset">' : '';
    var presetsHtml = avail.length
      ? find + (canon.length ? '<span class="sh-k">From Draw Steel · ready to use</span><div class="sh-tf-list">' + rows(canon) + '</div>' : '') +
        (own.length ? '<span class="sh-k">Your own · kept in the Homebrew Workshop</span><div class="sh-tf-list">' + rows(own) + '</div>' : '')
      : (tf.presets.length ? '<p class="sh-sub">Every preset is already on ' + esc(first) + '.</p>' : '<p class="sh-sub">The presets did not load. Reload the page to try again.</p>');

    var preset = st.add && tf.presets.filter(function (p) { return p.slug === st.add; })[0];
    var built = preset ? presetLayer(preset, data, st, tf.ancestries) : null;
    var removing = st.remove && tf.layers.filter(function (l) { return l.id === st.remove; })[0];
    var bar = '';
    if (built || removing) {
      var what = built ? first + ' as ' + preset.name : first + ' without ' + (removing.name || 'the layer');
      var block = built && built.problems.length;
      var canSave = built && !preset.own && tf.canSave;
      var saveRow = canSave && st.saving
        ? '<div class="sh-tf-save"><label><span>Preset name</span><input type="text" maxlength="80" data-tf-name value="' + escAttr(st.saveName) + '"></label>' +
          '<button type="button" class="sh-tf-btn sh-tf-pri" data-tf="save-go"' + (block || st.busy ? ' disabled' : '') + '>Save</button>' +
          '<button type="button" class="sh-tf-btn" data-tf="save-cancel"' + (st.busy ? ' disabled' : '') + '>Cancel</button></div>'
        : '';
      bar = saveRow + '<div class="sh-tf-bar"><span>Previewing ' + esc(what) + '. Only you see this.</span>' +
        (block ? '<span class="sh-tf-err" role="alert">' + esc(built.problems.join(' ')) + '</span>' : '') +
        '<span class="sh-tf-sp"></span>' +
        (canSave && !st.saving ? '<button type="button" class="sh-tf-btn" data-tf="save"' + (block || st.busy ? ' disabled' : '') + '>Save as my preset</button>' : '') +
        '<button type="button" class="sh-tf-btn" data-tf="discard"' + (st.busy ? ' disabled' : '') + '>Discard</button>' +
        '<button type="button" class="sh-tf-btn sh-tf-pri" data-tf="push"' + (block || st.busy ? ' disabled' : '') + '>' +
        (st.busy ? 'Saving…' : (built ? 'Push to ' + esc(first) : 'Take it off')) + '</button></div>';
    }
    var msg = st.err ? '<p class="sh-tf-msg sh-tf-err" role="alert">' + esc(st.err) + '</p>'
      : (st.msg ? '<p class="sh-tf-msg" role="status">' + esc(st.msg) + '</p>' : '');
    return '<section class="sh-tf" aria-label="Changes">' + tab +
      '<div class="sh-tf-drawer" id="' + id + '">' +
      (onRows ? '<span class="sh-k">On ' + esc(first) + ' now</span>' + onRows : '') +
      '<span class="sh-k">Add a change</span>' + presetsHtml +
      (built ? tfChoicesHtml(data, preset, st, built) : '') + bar + msg + '</div></section>';
  }

  // The preset's quick build, ticked when a preset is first picked.
  function quickPicks(preset) {
    var ch = pointsChoice(preset), out = {};
    ((ch && ch.quick_build) || []).forEach(function (n) { out[n] = true; });
    return out;
  }

  // The sheet is drawn from data, so the drawer redraws it whole; focus and
  // the page's scroll stay where they were.
  function tfRerender(inst, el, data, focus) {
    var y = typeof window !== 'undefined' ? window.scrollY : 0;
    data.tfState = inst._tf;
    withLayers(data, data.tf.layers, tfPreview(data, inst._tf));
    detachListeners(inst, el);
    mountPaper(inst, el, data);
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, y);
    if (!focus) return;
    var hit = Array.prototype.filter.call(el.querySelectorAll('[' + focus.attr + ']'), function (n) { return n.getAttribute(focus.attr) === focus.val; })[0];
    if (hit && hit.focus) hit.focus({ preventScroll: true });
  }

  // A fixed sentence per refusal; the server's own text is never shown.
  function tfError(res) {
    var s = res && res.status;
    if (s === 403) return 'Chronicle says you may not change this hero. Nothing changed.';
    if (s === 400 || s === 422) return 'Chronicle refused this change as too large or not well formed. Nothing changed.';
    if (s === 404) return 'The Transformations add-on is off for this campaign, or the page or layer is gone. Nothing changed.';
    return 'Could not reach Chronicle. Nothing changed; try again.';
  }

  function tfPush(inst, el, data) {
    var st = inst._tf, tf = data.tf, first = firstName(data.name || 'The hero');
    var base = '/campaigns/' + encodeURIComponent(data.campaignId);
    var req;
    if (st.remove) {
      var gone = tf.layers.filter(function (l) { return l.id === st.remove; })[0];
      if (!gone) return;
      req = function () {
        return Chronicle.apiFetch(base + '/layers/' + encodeURIComponent(gone.id), { method: 'DELETE' }).then(function (res) {
          if (!res.ok) throw res;
          tf.layers = tf.layers.filter(function (l) { return l !== gone; });
          return (gone.name || 'The layer') + ' is off. ' + first + ' is exactly as before.';
        });
      };
    } else {
      var preset = tf.presets.filter(function (p) { return p.slug === st.add; })[0];
      if (!preset) return;
      var built = presetLayer(preset, data, st, tf.ancestries);
      if (built.problems.length) {
        st.err = built.problems.join(' ');
        tfRerender(inst, el, data, { attr: 'data-tf', val: 'push' });
        return;
      }
      req = function () {
        return Chronicle.apiFetch(base + '/pages/' + encodeURIComponent(data.entityId) + '/layers', { method: 'POST', body: built.layer }).then(function (res) {
          if (!res.ok) throw res;
          return res.json().then(function (saved) {
            tf.layers = tf.layers.concat([saved && saved.id ? saved : built.layer]);
            return built.layer.name + ' is on ' + first + '’s sheet, and their player sees it now.';
          });
        });
      };
    }
    st.busy = true;
    st.msg = st.err = '';
    tfRerender(inst, el, data, { attr: 'data-tf', val: 'push' });
    req().then(function (msg) {
      wroteHere(inst, el);
      st.busy = false;
      st.add = st.remove = null;
      st.msg = msg;
      tfRerender(inst, el, data, { attr: 'data-tf', val: 'tab' });
    }, function (res) {
      st.busy = false;
      st.err = tfError(res);
      tfRerender(inst, el, data, { attr: 'data-tf', val: 'push' });
    });
  }

  // tfSave keeps the preview as one of the Director's own presets, in a new
  // Workshop recipe, and keeps previewing it from there.
  function tfSave(inst, el, data) {
    var st = inst._tf, tf = data.tf;
    var preset = tf.presets.filter(function (p) { return p.slug === st.add; })[0];
    var name = String(st.saveName || '').trim().slice(0, 80);
    if (!preset) return;
    if (!name) { st.err = 'Give the preset a name.'; tfRerender(inst, el, data, { attr: 'data-tf', val: 'save-go' }); return; }
    var built = presetLayer(preset, data, st, tf.ancestries);
    if (built.problems.length) { st.err = built.problems.join(' '); tfRerender(inst, el, data, { attr: 'data-tf', val: 'save-go' }); return; }
    st.busy = true; st.msg = st.err = '';
    tfRerender(inst, el, data, { attr: 'data-tf', val: 'save-go' });
    Chronicle.apiFetch('/campaigns/' + encodeURIComponent(data.campaignId) + '/homebrew/recipes', { method: 'POST', body: presetRecipe(name, built.layer) })
      .then(function (res) {
        if (!res.ok) throw res;
        return res.json();
      }).then(function (recipe) {
        wroteHere(inst, el);
        var mine = ownPreset(recipe);
        st.busy = false; st.saving = false;
        if (mine) {
          tf.presets = tf.presets.concat([mine]);
          st.add = mine.slug; st.pick = {}; st.keep = {}; st.adjust = {};
        }
        st.msg = 'Saved as “' + name + '” in the Homebrew Workshop, under Your own here. A rule there can offer it to you, when a clock fills for one.';
        tfRerender(inst, el, data, { attr: 'data-tf', val: 'push' });
      }, function (res) {
        st.busy = false;
        st.err = res && res.status === 422
          ? 'The Workshop would not keep it; a recipe may already be called “' + name + '”. Try another name.'
          : tfError(res);
        tfRerender(inst, el, data, { attr: 'data-tf-name', val: '' });
      });
  }

  function attachChanges(inst, el, data) {
    if (!data.tf || !data.tf.canEdit || !data.isGm) return;
    if (!inst._tf) inst._tf = tfState();
    var st = inst._tf;
    function again(attr, val) { tfRerender(inst, el, data, attr ? { attr: attr, val: val } : null); }
    function clear() { st.msg = ''; st.err = ''; }
    inst._onTfClick = function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-tf],[data-tf-p]') : null;
      if (!t || !el.contains(t) || st.busy) return;
      if (t.hasAttribute('data-tf-p')) {
        var slug = t.getAttribute('data-tf-p');
        clear();
        if (st.add === slug) st.add = null;
        else {
          var p = data.tf.presets.filter(function (x) { return x.slug === slug; })[0];
          st.add = slug; st.remove = null; st.pick = quickPicks(p); st.keep = {}; st.adjust = {};
        }
        again('data-tf-p', slug);
        return;
      }
      var a = t.getAttribute('data-tf');
      if (a === 'tab') {
        // Closing the drawer puts an unpushed preview away with it.
        st.open = !st.open;
        if (!st.open) { st.add = st.remove = null; clear(); }
        again('data-tf', 'tab');
      } else if (a === 'discard') {
        st.add = st.remove = null; clear();
        again('data-tf', 'tab');
      } else if (a === 'push') {
        tfPush(inst, el, data);
      } else if (a === 'save') {
        var sp = data.tf.presets.filter(function (x) { return x.slug === st.add; })[0];
        st.saving = true; st.saveName = sp ? sp.name + ' (yours)' : ''; clear();
        again('data-tf-name', '');
        var box = el.querySelector('[data-tf-name]');
        if (box && box.focus) { box.focus(); if (box.select) box.select(); }
      } else if (a === 'save-cancel') {
        st.saving = false; clear();
        again('data-tf', 'save');
      } else if (a === 'save-go') {
        tfSave(inst, el, data);
      }
    };
    inst._onTfChange = function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || !el.contains(t) || st.busy) return;
      var k;
      if ((k = t.getAttribute('data-tf-on')) != null) {
        clear();
        st.remove = t.checked ? null : k;
        if (!t.checked) st.add = null;
        again('data-tf-on', k);
      } else if ((k = t.getAttribute('data-tf-pick')) != null) {
        st.pick[k] = !!t.checked; again('data-tf-pick', k);
      } else if ((k = t.getAttribute('data-tf-keep')) != null) {
        st.keep[k] = !!t.checked; again('data-tf-keep', k);
      }
    };
    // Typing in a number box or the find line changes no markup: a number
    // is drawn when the box is left (or on Enter), and finding filters the
    // rows in place, so typing keeps its focus.
    inst._onTfInput = function (e) {
      var t = e.target, k;
      if (!t || !t.getAttribute) return;
      if (t.hasAttribute('data-tf-name')) { st.saveName = String(t.value || ''); return; }
      if ((k = t.getAttribute('data-tf-adj')) != null) {
        var n = parseInt(t.value, 10);
        st.adjust[k] = isFinite(n) ? Math.max(-99, Math.min(99, n)) : 0;
        inst._tfAdjDirty = true;
        return;
      }
      if (!t.hasAttribute('data-tf-find')) return;
      var q = String(t.value || '').trim().toLowerCase();
      Array.prototype.forEach.call(el.querySelectorAll('.sh-tf-row'), function (r) { r.hidden = !!q && r.getAttribute('data-name').indexOf(q) < 0; });
    };
    // Leaving a changed number box redraws the sheet with focus where it
    // went. While a press is still down that waits until the press is over:
    // redrawing the button under it (Push, often) would drop the click.
    inst._onTfLeave = function (e) {
      if (!inst._tfAdjDirty || !e.target || !e.target.hasAttribute || !e.target.hasAttribute('data-tf-adj')) return;
      inst._tfAdjDirty = false;
      var to = tfFocusKey(e.relatedTarget);
      var go = function () { if (inst._tf === st) tfRerender(inst, el, data, to); };
      if (inst._tfDown) inst._tfPending = go; else go();
    };
    inst._onTfKey = function (e) {
      if (e.key !== 'Enter' || !inst._tfAdjDirty || !e.target.hasAttribute || !e.target.hasAttribute('data-tf-adj')) return;
      e.preventDefault();
      inst._tfAdjDirty = false;
      again('data-tf-adj', e.target.getAttribute('data-tf-adj'));
    };
    inst._onTfDown = function () { inst._tfDown = true; };
    inst._onTfUp = function () {
      setTimeout(function () {
        inst._tfDown = false;
        var go = inst._tfPending;
        inst._tfPending = null;
        if (go) go();
      }, 0);
    };
    el.addEventListener('click', inst._onTfClick);
    el.addEventListener('change', inst._onTfChange);
    el.addEventListener('input', inst._onTfInput);
    el.addEventListener('focusout', inst._onTfLeave);
    el.addEventListener('keydown', inst._onTfKey);
    el.addEventListener('pointerdown', inst._onTfDown, true);
    document.addEventListener('pointerup', inst._onTfUp, true);
    document.addEventListener('pointercancel', inst._onTfUp, true);
  }

  // The drawer control a node is, as the attribute and value a redraw
  // finds it by again, or null.
  function tfFocusKey(node) {
    if (!node || !node.getAttribute) return null;
    var attrs = ['data-tf', 'data-tf-p', 'data-tf-on', 'data-tf-pick', 'data-tf-keep', 'data-tf-adj'];
    for (var i = 0; i < attrs.length; i++) {
      var v = node.getAttribute(attrs[i]);
      if (v != null) return { attr: attrs[i], val: v };
    }
    return null;
  }

  // tfFromAddress opens the drawer on one of the Director's own presets
  // when the page was opened with ?transform=<recipe>, as a Workshop rule's
  // "Put the transformation on the hero" does. null when there is nothing
  // to open; a preset already on the hero opens the drawer saying so.
  function tfFromAddress(data, search) {
    var m = /[?&]transform=([^&#]+)/.exec(String(search || ''));
    if (!m || !data.tf) return null;
    var rid = decodeURIComponent(m[1]);
    var p = data.tf.presets.filter(function (x) { return x.own && x.recipeId === rid; })[0];
    var st = Object.assign(tfState(), { open: true });
    if (!p) { st.err = 'That preset is not in the Homebrew Workshop any more.'; return st; }
    if (data.tf.layers.some(function (l) { return l.source === presetSource(p); })) {
      st.msg = p.name + ' is already on ' + firstName(data.name || 'the hero') + '.';
      return st;
    }
    st.add = p.slug;
    return st;
  }

  // putOnFromRule is the browser half of the Workshop's "Put the
  // transformation on the hero": it opens the hero the rule was set off on,
  // with the preset previewed, so the Director looks before pressing Push.
  function putOnFromRule(ctx) {
    var run = (ctx && ctx.run) || {};
    if (!run.scope) return 'Nothing to put it on: this rule was not set off from a hero’s page.';
    var url = '/campaigns/' + encodeURIComponent(ctx.campaignId) + '/entities/' + encodeURIComponent(run.scope) +
      '?transform=' + encodeURIComponent(run.recipeId || '');
    if (typeof window !== 'undefined' && window.location) window.location.assign(url);
    return 'Opening the hero with the transformation previewed; press Push there to put it on.';
  }

  // loadTransformData reads what the drawer needs: the presets (Director
  // data) and the ancestries, to price the traits a Revenant may keep.
  // A failure is an empty list, and the drawer says the presets did not load.
  function loadTransformData(cid) {
    if (!cid || !Chronicle || typeof Chronicle.apiFetch !== 'function') return Promise.resolve({ presets: [], ancestries: [] });
    var base = '/campaigns/' + encodeURIComponent(cid) + '/systems/drawsteel/data/';
    function get(file) {
      return Chronicle.apiFetch(base + file).then(function (r) { return r.ok ? r.json() : []; })
        .then(function (a) { return Array.isArray(a) ? a : []; }, function () { return []; });
    }
    return Promise.all([get('transformations.json'), get('ancestries.json'), loadOwnPresets(cid)]).then(function (r) {
      return { presets: r[0].concat(r[2].presets), ancestries: r[1], canSave: r[2].canSave };
    });
  }

  // loadOwnPresets reads the Director's own presets: every Workshop recipe
  // with a transformation part. canSave is false when the Workshop did not
  // answer, so the drawer offers no Save it cannot keep.
  function loadOwnPresets(cid) {
    var base = '/campaigns/' + encodeURIComponent(cid) + '/homebrew/recipes';
    return Chronicle.apiFetch(base).then(function (r) { return r.ok ? r.json() : null; }).then(function (b) {
      if (!b) return { presets: [], canSave: false };
      var list = Array.isArray(b) ? b : (Array.isArray(b.data) ? b.data : []);
      var withLayer = list.filter(function (x) { return x && x.id && Array.isArray(x.partKinds) && x.partKinds.indexOf('transformation') >= 0; });
      return Promise.all(withLayer.map(function (x) {
        return Chronicle.apiFetch(base + '/' + encodeURIComponent(x.id)).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
      })).then(function (recipes) {
        return { presets: recipes.map(function (x) { return x ? ownPreset(x) : null; }).filter(Boolean), canSave: true };
      });
    }).catch(function () { return { presets: [], canSave: false }; });
  }

  // The page's tab bar is outside the widget; the sheet only presses the
  // tab's own button, and does nothing when the page has no Items tab.
  function itemsTabButton() {
    var b = document.querySelector('[data-widget="page-tabs"] [data-pt-tab="items"]');
    return b && !b.hidden ? b : null;
  }
  function goToItemsTab() {
    var b = itemsTabButton();
    if (!b) return;
    b.click();
    var pane = document.getElementById('pt-pane-items');
    if (pane && pane.scrollIntoView) pane.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  }
  // The row appears once the tab does; the tab bar settles after the sheet.
  function showItemsRow(el) {
    var rows = [].slice.call(el.querySelectorAll('[data-cs-items-row]'));
    if (!rows.length) return;
    var tries = 0;
    (function look() {
      if (!el.isConnected || !rows[0].isConnected) return;
      if (itemsTabButton()) { rows.forEach(function (r) { r.hidden = false; }); return; }
      if (++tries < 10) setTimeout(look, 400);
    })();
  }

  function paperSheetHtml(data) {
    var name = data.name || 'Unnamed Hero';
    var templates = paperPanels(data).map(function (p) {
      return '<template data-sheet-panel="' + p.id + '" data-title="' + escAttr(p.title) + '" data-kind="' + escAttr(p.kind) + '"' + (p.size ? ' data-size="' + escAttr(p.size) + '"' : '') + '>' + p.html + '</template>';
    }).join('');
    var uid = ++dashSeq;
    var sheet = '<article class="paper sh-sheet" aria-label="' + escAttr(name + "'s sheet") + '">' +
      pHead(data) + '<header class="sh-top' + (!data.inCreator && (portraitSrc(data) || data.canChangeImage) ? ' has-port' : '') + '">' + dashPortrait(data) + pIdentity(data) + '</header>' +
      pChanges(data) + dashPin(data) + dashBoxes(data) + pTurn(data) +
      '<div class="sh-dgrid"><aside class="sh-drail sh-dq" aria-label="Skills, languages and kit" data-cs-drail>' + dashRailInner(data) + '</aside>' +
      '<div class="sh-dmain" data-cs-dmain data-dtab="abilities">' + dashUnder(data) + dashTabs(data, uid) +
      '<div class="sh-body" id="cs-dp-' + uid + '-abilities"><div class="sh-col">' + pAbilities(data) + dashAbilities(data, uid) + paperLedger(data) + '</div>' +
      '<div class="sh-col">' + pCharacteristics(data) + pDamagePart(data) + pProgPart(data) + '</div></div>' + dashPanes(data, uid) +
      '<div class="sh-dhostp sh-dq" data-sheet-dock-panes></div></div></div>' +
      pFoot(data) + '</article>';
    return '<div class="sh-root" data-sheet>' +
      '<div class="sh-settle paper-settle" data-move="settle"><div class="sh-folio" data-sheet-folio><div class="paper-stack sh-stack">' + sheet + '</div></div></div>' +
      templates + '</div>';
  }

  // ── Paper interactions ─────────────────────────────────────────────────────

  // The panel body is a fresh clone each time a panel opens, so anything
  // interactive inside it is wired from sheet:panel-ready, never at mount.
  function attachPaperPanels(inst, el, root) {
    inst._onPanelReady = function (e) {
      var d = e.detail || {};
      inst._panelBody = d.body || null;
      inst._panelId = d.id || null;
      if (d.id === 'abilities' && inst._selectFirst) inst._selectFirst();
    };
    inst._onPanelClose = function () { inst._panelBody = null; inst._panelId = null; };
    root.addEventListener('sheet:panel-ready', inst._onPanelReady);
    root.addEventListener('sheet:close', inst._onPanelClose);

    // Escape steps back one layer at a time (pin, then an expanded ability
    // card, then the panel). The engine closes the panel on Escape, so this
    // listens first, in the capture phase, and stops the event when it has
    // a smaller layer to put away.
    inst._onPaperKey = function (e) {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      // Escape in an open editor puts the editor away, not the panel; any
      // other key is left alone so typing in a box is never taken over.
      var ed = e.target && e.target.closest ? e.target.closest('[data-cs-ed-scope]') : null;
      if (ed && inst._closeEditor) { e.preventDefault(); e.stopPropagation(); inst._closeEditor(ed, true); return; }
      var big = inst._panelBody && inst._panelBody.querySelector ? inst._panelBody.querySelector('[data-ds-collapse]') : null;
      if (big && inst._collapse) { e.preventDefault(); e.stopPropagation(); inst._collapse(parseInt(big.getAttribute('data-ds-collapse'), 10)); }
    };
    el.addEventListener('keydown', inst._onPaperKey, true);
  }

  // Chronicle's motion levels: Calm fades only, Off shows the end, and a
  // device asking for less motion is Off.
  function progMotion() {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'off';
      var r = document.documentElement, m = r.getAttribute('data-motion') || '';
      if (m === 'off') return 'off';
      if (m === 'calm' || r.getAttribute('data-view-motion') === 'calm' || r.hasAttribute('data-cz-reduce')) return 'calm';
    } catch (e) { return 'off'; }
    return 'full';
  }

  // A refusal (4xx) is told apart from a save that never arrived.
  function progFailKind(err) { return /^save 4\d\d$/.test(String(err && err.message)) ? 'refused' : 'lost'; }

  // The Progression panel's wiring. Its body is cloned afresh on every open,
  // so everything is delegated from el and finds the open body each time.
  // Only the rows that changed are drawn again, so a press on another row
  // is never lost under a redraw.
  function attachProgression(inst, el, data) {
    var st = inst._pg = progState();
    if (!progCanEdit(data)) return;
    function body() {
      var b = inst._panelBody;
      return b && b.isConnected && inst._panelId === 'progression' ? b.querySelector('[data-cs-pg-body]') : null;
    }
    function find(b, fk) { return fk ? b.querySelector('[data-f="' + fk + '"]') : null; }
    // Swaps one part for its new drawing, keeping focus, and the caret in a
    // box being typed in, where they were.
    function swap(b, sel, html) {
      var old = b.querySelector(sel);
      if (!old) return;
      var a = document.activeElement, fk = a && old.contains(a) ? a.getAttribute('data-f') : null;
      var caret = fk && a.tagName === 'INPUT' ? [a.selectionStart, a.selectionEnd] : null;
      var tmp = document.createElement('div');
      tmp.innerHTML = html;
      // Taking out a focused box fires focusout; that is not the reader leaving it.
      st.swapping = true;
      try { old.parentNode.replaceChild(tmp.firstChild, old); } finally { st.swapping = false; }
      var n = find(b, fk);
      if (!n) return;
      n.focus({ preventScroll: true });
      if (caret && n.setSelectionRange) n.setSelectionRange(caret[0], caret[1]);
    }
    function mark() { for (var i = 0; i < arguments.length; i++) st.dirty[arguments[i]] = true; }
    function flush() {
      var b = body(), d = st.dirty;
      st.dirty = {};
      if (!b) return;
      ['victories', 'xp', 'renown', 'wealth'].forEach(function (k) {
        if (d[k]) swap(b, '[data-cs-pg-row="' + k + '"]', progRow(data, st, k, true, k === 'victories' ? progAddBtn(st) : ''));
      });
      if (d.bank) swap(b, '.sh-pg-bank', progBank(data, st));
      var bump = st.bump || {};
      st.bump = {};
      Object.keys(bump).forEach(function (k) {
        var n = b.querySelector('[data-cs-pg-n="' + k + '"]');
        if (n && n.textContent !== bump[k] && Chronicle.sheetMotion && Chronicle.sheetMotion.land) Chronicle.sheetMotion.land(n, bump[k]);
      });
    }
    function focusF(fk, select) {
      var b = body(), n = b && find(b, fk);
      if (!n) return;
      n.focus({ preventScroll: true });
      if (select && n.select) n.select();
    }
    function say(text) {
      var b = inst._panelBody, l = b && b.isConnected ? b.querySelector('[data-cs-pg-live]') : null;
      if (!l) return;
      l.textContent = '';
      setTimeout(function () { l.textContent = text; }, 40);
    }
    progActions(inst, el, data, st, { mark: mark, flush: flush, focusF: focusF, say: say, body: body });
  }

  // The sheet's own progression numbers, and the template the panel opens
  // from, follow a save even while the panel is put away.
  function progPaintSheet(el, data, keys) {
    keys.forEach(function (k) {
      var txt = progText(progNum(data, k));
      [].forEach.call(el.querySelectorAll('[data-pv="' + k + '"]'), function (n) {
        var before = n.textContent;
        if (before === txt) return;
        n.textContent = txt;
        if (Chronicle.sheetMotion && Chronicle.sheetMotion.land) Chronicle.sheetMotion.land(n, before);
      });
    });
    var tpl = el.querySelector('template[data-sheet-panel="progression"]');
    if (tpl) tpl.innerHTML = pProgPanel(data);
  }

  function progActions(inst, el, data, st, ui) {
    if (!progCanEdit(data)) return;
    var busy = function (k) { return st.bankBusy && (k === 'victories' || k === 'xp'); };
    // One number goes to Chronicle at a time; a newer value pressed while
    // one is on its way is sent when that one lands, so the last press wins.
    function save(k) {
      if (st.fly[k]) return;
      var n = st.pend[k], patch = {};
      patch[k] = n;
      st.fly[k] = true;
      st.row[k] = 'saving';
      ui.mark(k, 'bank');
      var slow = setTimeout(function () { if (st.row[k] === 'saving') { st.row[k] = 'slow'; ui.mark(k); ui.flush(); } }, 300);
      saveFields(data, patch).then(function () {
        clearTimeout(slow);
        st.fly[k] = false;
        wroteHere(inst, el);
        data.fields[k] = n;
        progPaintSheet(el, data, [k]);
        if (st.pend[k] !== n) { save(k); ui.flush(); return; }
        delete st.pend[k];
        st.row[k] = 'saved';
        ui.mark(k, 'bank');
        ui.flush();
        ui.say(PROG_LABEL[k] + ' saved: ' + n + '.');
        setTimeout(function () { if (st.row[k] === 'saved') { st.row[k] = ''; ui.mark(k); ui.flush(); } }, 1400);
      }, function (err) {
        clearTimeout(slow);
        st.fly[k] = false;
        st.row[k] = 'error';
        st.err[k] = progFailKind(err);
        ui.mark(k, 'bank');
        ui.flush();
      });
    }
    function setVal(k, n) {
      st.bump[k] = progText(progShown(data, st, k));
      st.pend[k] = n;
      st.bad = null;
      st.banked = 0;
      ui.mark(k, 'bank');
      save(k);
    }
    function startEdit(k) {
      if (busy(k)) return;
      var n = progShown(data, st, k);
      if (st.bad && st.bad !== k) ui.mark(st.bad);
      st.editing = k;
      st.bad = null;
      st.draft = n == null ? '' : String(n);
      ui.mark(k);
      ui.flush();
      ui.focusF('in-' + k, true);
    }
    // Enter keeps a refused value in the box to fix; leaving the box puts the
    // number back and leaves the reason under its name. An empty box changes
    // nothing.
    function commit(k, byEnter) {
      if (st.editing !== k) return;
      var raw = String(st.draft).trim(), n = progTyped(raw), cur = progShown(data, st, k);
      if (n === null && raw !== '') {
        st.bad = k;
        if (!byEnter) st.editing = null;
        ui.mark(k);
        ui.say(PROG_LABEL[k] + ' not changed. Type a whole number, 0 or more.');
        return;
      }
      st.editing = null;
      st.bad = null;
      ui.mark(k);
      if (n !== null && n !== cur) setVal(k, n);
    }
    function cancel(k) {
      st.editing = null;
      st.bad = null;
      ui.mark(k);
      ui.flush();
      ui.focusF('val-' + k);
    }
    progWire(inst, el, data, st, ui, { save: save, setVal: setVal, startEdit: startEdit, commit: commit, cancel: cancel, busy: busy });
  }

  // The count across after banking, like a game's end-of-match tally: at
  // most five steps inside 400ms, in Full motion only. Each step grows the
  // new number in from 70%, transform and opacity only.
  function progTally(st, ui, before, done) {
    var v0 = before.victories, x0 = before.xp;
    if (progMotion() !== 'full' || !ui.body()) { done(false); return; }
    var steps = Math.min(v0, 5), ms = Math.min(140, Math.floor(400 / steps)), i = 0;
    var ease = '';
    try { ease = getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim(); } catch (e) { ease = ''; }
    st.tally = { v0: v0, x0: x0, show: { victories: v0, xp: x0 } };
    (function tick() {
      i++;
      var left = Math.round(v0 - v0 * i / steps);
      st.tally.show = { victories: left, xp: x0 + v0 - left };
      ui.mark('victories', 'xp', 'bank');
      ui.flush();
      var b = ui.body();
      ['victories', 'xp'].forEach(function (k) {
        var n = b && b.querySelector('[data-cs-pg-n="' + k + '"]');
        if (n && n.animate) n.animate([{ transform: 'scale(.7)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: ms, easing: ease || 'ease-out' });
      });
      if (i < steps) setTimeout(tick, ms); else setTimeout(function () { done(true); }, ms);
    })();
  }

  function progWire(inst, el, data, st, ui, act) {
    function shownBoth() { return { victories: progNum(data, 'victories') || 0, xp: progNum(data, 'xp') || 0 }; }
    // Focus moves only when the bank button took it with it, never away from
    // something the reader went on to.
    function lost() {
      var a = document.activeElement;
      return !a || a === document.body || a.getAttribute('data-f') === 'bank';
    }
    function bank() {
      var patch = progBankPatch(data, st);
      if (st.bankBusy || progHeld(st) || !patch) return;
      var r = progRespite(data, st), before = { victories: r.victories, xp: r.xp };
      st.bankBusy = true;
      st.bank = 'idle';
      ui.mark('victories', 'xp', 'bank');
      ui.flush();
      // The working look waits 300ms, so a quick save never flickers it.
      var slow = setTimeout(function () { if (st.bankBusy) { st.bank = 'working'; ui.mark('bank'); ui.flush(); } }, 300);
      saveFields(data, patch).then(function () {
        clearTimeout(slow);
        wroteHere(inst, el);
        data.fields.victories = 0;
        data.fields.xp = patch.xp;
        delete st.pend.victories; delete st.pend.xp;
        st.row.victories = st.row.xp = '';
        st.bank = 'idle';
        progTally(st, ui, before, function (counted) {
          st.tally = null;
          st.bankBusy = false;
          st.banked = before.victories;
          st.row.victories = st.row.xp = 'saved';
          setTimeout(function () {
            ['victories', 'xp'].forEach(function (k) { if (st.row[k] === 'saved') { st.row[k] = ''; ui.mark(k); } });
            ui.flush();
          }, 1400);
          // A count across has already shown the change; otherwise the
          // numbers land the way the sheet's style shows a change.
          if (!counted) {
            st.bump.victories = String(before.victories);
            st.bump.xp = String(before.xp);
          }
          ui.mark('victories', 'xp', 'bank');
          ui.flush();
          progPaintSheet(el, data, ['victories', 'xp']);
          if (lost()) ui.focusF('val-xp');
          var msg = 'Banked ' + progPlural(before.victories) + '. XP is ' + patch.xp + '.';
          if (Chronicle.notify) Chronicle.notify(msg, 'success', { undo: function () { undo(before); } });
          else ui.say(msg);
        });
      }, function (err) {
        clearTimeout(slow);
        st.bankBusy = false;
        st.bank = 'error';
        st.bankErr = progFailKind(err);
        ui.mark('victories', 'xp', 'bank');
        ui.flush();
        if (lost()) ui.focusF('bank-retry');
      });
    }
    function undo(before) {
      var patch = progUndoPatch(before), was = shownBoth();
      saveFields(data, patch).then(function () {
        wroteHere(inst, el);
        st.bump.victories = String(was.victories);
        st.bump.xp = String(was.xp);
        data.fields.victories = patch.victories;
        data.fields.xp = patch.xp;
        delete st.pend.victories; delete st.pend.xp;
        st.banked = 0;
        st.bank = 'idle';
        ui.mark('victories', 'xp', 'bank');
        ui.flush();
        progPaintSheet(el, data, ['victories', 'xp']);
        ui.say('Put back. Victories is ' + patch.victories + ' and XP ' + patch.xp + '.');
      }, function (err) {
        var w = progWhy(progFailKind(err));
        var msg = 'Not undone. ' + w.why + ', so Victories is still ' + was.victories + ' and XP still ' + was.xp +
          '. Press each number in Progression to set them back to ' + patch.victories + ' and ' + patch.xp + '.';
        if (Chronicle.notify) Chronicle.notify(msg, 'error'); else ui.say(msg);
      });
    }
    progListen(inst, el, data, st, ui, act, bank);
  }

  function progListen(inst, el, data, st, ui, act, bank) {
    var mine = function (t) { var b = ui.body(); return !!(b && t && b.contains(t)); };
    // A step changes the box's text only; the save comes when the box is
    // left or Enter is pressed, as for typing.
    var step = function (k, by) {
      var box = k && st.editing === k ? ui.body().querySelector('[data-cs-pg-in="' + k + '"]') : null;
      if (!box) return;
      var n = /^\s*\d+\s*$/.test(box.value) ? Number(box.value) : progNum(data, k) || 0;
      box.value = st.draft = String(Math.max(0, n + by));
      box.focus();
    };
    inst._onPgClick = function (e) {
      var t = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!t || !mine(t) || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
      var k;
      if (t.hasAttribute('data-cs-pg-step')) { step(t.getAttribute('data-k'), Number(t.getAttribute('data-cs-pg-step'))); return; }
      if (t.hasAttribute('data-cs-pg-add')) {
        var p = !act.busy('victories') && progAddPatch(data, st);
        if (p) act.setVal('victories', p.victories);
      } else if (t.hasAttribute('data-cs-pg-bank')) bank();
      else if ((k = t.getAttribute('data-cs-pg-edit'))) { act.startEdit(k); return; }
      else if ((k = t.getAttribute('data-cs-pg-retry'))) { act.save(k); ui.focusF('val-' + k); }
      else if ((k = t.getAttribute('data-cs-pg-revert'))) {
        st.bump[k] = progText(progShown(data, st, k));
        delete st.pend[k];
        st.row[k] = '';
        ui.mark(k, 'bank');
        ui.flush();
        ui.focusF('val-' + k);
        return;
      } else return;
      ui.flush();
    };
    // Capture, so Escape in a box puts the box away before the sheet engine
    // takes it as "close the panel". Only Enter and Escape are read, and only
    // in the box, so typing is never taken over.
    inst._onPgKey = function (e) {
      var t = e.target, k = t && t.getAttribute ? t.getAttribute('data-cs-pg-in') : null;
      if (!k || !mine(t)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(k, e.key === 'ArrowUp' ? 1 : -1); return; }
      if (e.key === 'Enter') { e.preventDefault(); act.commit(k, true); ui.flush(); if (st.editing !== k) ui.focusF('val-' + k); }
      else if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); act.cancel(k); }
    };
    inst._onPgInput = function (e) {
      var k = e.target && e.target.getAttribute ? e.target.getAttribute('data-cs-pg-in') : null;
      if (k && st.editing === k) st.draft = e.target.value;
    };
    // Leaving the box keeps what was typed; switching to another window
    // leaves it open. While a pointer is down the redraw waits for its
    // click, which a redraw under it would swallow.
    inst._onPgLeave = function (e) {
      var k = e.target && e.target.getAttribute ? e.target.getAttribute('data-cs-pg-in') : null;
      if (!k || st.editing !== k || st.swapping) return;
      if (!e.relatedTarget && document.hasFocus && !document.hasFocus()) return;
      act.commit(k, false);
      if (!st.ptr) setTimeout(ui.flush, 0);
    };
    inst._onPgDown = function (e) { if (mine(e.target)) st.ptr = true; };
    // Pressing a step must not take focus from the box, which would save it.
    inst._onPgStepDown = function (e) { if (e.target && e.target.closest && e.target.closest('[data-cs-pg-step]') && mine(e.target)) e.preventDefault(); };
    inst._onPgUp = function () {
      if (!st.ptr) return;
      setTimeout(function () { st.ptr = false; ui.flush(); }, 0);
    };
    el.addEventListener('click', inst._onPgClick);
    el.addEventListener('keydown', inst._onPgKey, true);
    el.addEventListener('input', inst._onPgInput);
    el.addEventListener('focusout', inst._onPgLeave);
    el.addEventListener('pointerdown', inst._onPgDown, true);
    el.addEventListener('mousedown', inst._onPgStepDown);
    document.addEventListener('pointerup', inst._onPgUp, true);
    document.addEventListener('pointercancel', inst._onPgUp, true);
  }

  // ── Marks: what a Homebrew rule (a played card) changed on a number ────────
  // The Director and the hero's owner see "+5 Second wind" beside a number a
  // rule moved, with the card, who played it and Undo behind it. The server
  // decides what is listed and what may be undone; the sheet only asks, and
  // only for a viewer who already edits these numbers. Chronicle's own
  // helpers draw the mark when this page loaded them, so it looks like the
  // Attributes block's; otherwise a plain copy of it is drawn here. Any
  // failure is no mark.
  var MARK_AT = {
    stamina_current: { v: 'stamina', host: '.sh-v, .sh-dstam-n' },
    recoveries: { v: 'rec', host: '.sh-v, .sh-drec' },
    heroic_resource_current: { v: 'hr', host: '.sh-v, .sh-dres' },
    surges: { v: 'surges', host: '.sh-v, .sh-dsurge' },
    conditions_json: { row: '.sh-cond,.sh-dcond' }
  };

  function markSigned(n) {
    n = Number(n) || 0;
    return (n < 0 ? '−' : '+') + String(Math.round(Math.abs(n) * 100) / 100);
  }
  function markCard(source) { return String(source || '').replace(/^card:\s*/i, '').replace(/^Homebrew:\s*/i, ''); }

  // One entry per field, newest change first. A change that moved two fields
  // is under both; one with no marks is left out.
  function markGroup(changes) {
    var out = {};
    (Array.isArray(changes) ? changes : []).forEach(function (c) {
      if (!c || !c.id) return;
      (Array.isArray(c.marks) ? c.marks : []).forEach(function (m) {
        if (!m || !m.field) return;
        var g = out[m.field] || (out[m.field] = { field: m.field, label: m.label || m.field, items: [], net: 0, condition: false });
        if (m.condition) g.condition = true; else g.net += Number(m.by) || 0;
        g.items.push({ id: c.id, card: markCard(c.source), isCard: /^card:/i.test(c.source || ''), by: Number(m.by) || 0,
          condition: m.condition || '', who: c.by || '', at: c.at, lines: Array.isArray(c.lines) ? c.lines : [], canUndo: !!c.canUndo });
      });
    });
    return out;
  }

  // "+5 Second wind": the net move (or the condition) and the newest card.
  function markWords(g) {
    if (!g || !g.items.length) return '';
    var top = g.items[0];
    var what = g.condition && !g.net ? (String(top.condition).charAt(0).toUpperCase() + String(top.condition).slice(1)) : markSigned(g.net);
    return top.card ? what + ' ' + top.card : what;
  }

  function markAgo(at) {
    var t = Date.parse(at);
    if (!isFinite(t)) return '';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
  }

  function markCss() {
    if (document.getElementById('ds-cs-marks-css')) return;
    var s = document.createElement('style');
    s.id = 'ds-cs-marks-css';
    // Over a number the mark is taken out of flow in the box's corner (left of
    // the right-aligned Recoveries), so the
    // number never moves; in the conditions row it is one more item.
    s.textContent = [
      '.cs-mk { position:absolute; top:2px; right:2px; z-index:3; max-width:70%; display:flex; justify-content:flex-end; }',
      '.cs-mk--n { top:28px; max-width:50%; }',
      '.cs-mk--l { top:26px; right:auto; left:0; max-width:58%; justify-content:flex-start; }',
      '.cs-mk:focus-within, .cs-mk:has(.sm-detail), .cs-mk:has(.cs-mk-d) { z-index:60; }',
      '.cs-mk--row { position:relative; top:auto; right:auto; max-width:100%; display:inline-flex; }',
      '.cs-mk .sm-detail { left:auto; right:0; width:min(20rem, 84vw); text-align:left; }',
      '.cs-mk--row .sm-detail { left:0; right:auto; }',
      '.cs-mk-b { display:inline-flex; align-items:center; gap:6px; max-width:100%; min-height:24px; padding:0 2px; border:0; background:none; font:inherit; font-size:12px; line-height:1; color:var(--paper-mute, var(--color-text-muted, #6b7280)); cursor:pointer; white-space:nowrap; }',
      '.cs-mk-b:hover, .cs-mk-b[aria-expanded="true"] { color:var(--paper-ink, var(--color-text-primary, #111827)); }',
      '.cs-mk-b:focus-visible, .cs-mk-u:focus-visible { outline:2px solid var(--paper-accent, var(--color-accent, #2563eb)); outline-offset:2px; border-radius:4px; }',
      '.cs-mk-bar { flex:none; width:3px; height:10px; border-radius:1px; background:currentColor; }',
      '.cs-mk-t { min-width:0; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums; }',
      '.cs-mk-d { position:absolute; z-index:50; right:0; top:100%; margin-top:4px; width:min(20rem, 84vw); padding:12px; border:1px solid var(--paper-edge, var(--color-border, #d1d5db)); border-radius:10px; background:var(--paper-bg, var(--color-card-bg, #fff)); color:var(--paper-ink, var(--color-text-body, #111827)); box-shadow:0 6px 20px rgba(0,0,0,.18); font-size:14px; line-height:1.5; white-space:normal; text-align:left; }',
      '.cs-mk--row .cs-mk-d, .cs-mk--l .cs-mk-d { left:0; right:auto; }',
      '.cs-mk--l .sm-detail { left:0; right:auto; }',
      '.cs-mk-d p { margin:0; overflow-wrap:anywhere; }',
      '.cs-mk-q { margin-top:2px !important; font-size:12.5px; color:var(--paper-mute, var(--color-text-muted, #6b7280)); }',
      '.cs-mk-u { margin-top:6px; min-height:28px; padding:0 2px; border:0; background:none; font:inherit; font-weight:500; color:var(--paper-accent, var(--color-accent, #2563eb)); cursor:pointer; }',
      '.cs-mk-u:disabled { opacity:.45; cursor:default; }',
      '.cs-mk-e { color:rgb(var(--color-bad-rgb, 185 28 28)); font-size:12.5px; }',
      '@media (max-width: 639px), (pointer: coarse) { .cs-mk-b, .cs-mk-u { min-height:44px; } .cs-mk:not(.cs-mk--row) .cs-mk-b { margin-block:-10px; } }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function markEl(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // The plain mark, used only when Chronicle's own is not on the page. Every
  // word the server sent goes in through textContent.
  function markPlain(g, opts) {
    var frag = document.createDocumentFragment();
    var said = markWords(g);
    var b = markEl('button', 'cs-mk-b');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-label', 'Changed by a card: ' + said + '. Show what happened');
    b.appendChild(markEl('span', 'cs-mk-bar'));
    var t = markEl('span', 'cs-mk-t', said);
    t.title = said;
    b.appendChild(t);
    frag.appendChild(b);
    var panel = null, err = null;
    function onDoc(ev) { if (panel && !panel.contains(ev.target) && !b.contains(ev.target)) close(false); }
    function onKey(ev) { if (ev.key === 'Escape' && panel) { ev.stopPropagation(); close(true); } }
    function close(refocus) {
      if (!panel) return;
      panel.remove();
      panel = null;
      document.removeEventListener('mousedown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
      b.setAttribute('aria-expanded', 'false');
      opts.onToggle(false);
      if (refocus) b.focus({ preventScroll: true });
    }
    function open() {
      if (panel) return;
      panel = markEl('div', 'cs-mk-d');
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'What changed ' + g.label);
      g.items.forEach(function (it, i) {
        var box = markEl('div', '');
        if (i) box.style.cssText = 'margin-top:10px;padding-top:10px;border-top:1px solid var(--paper-edge, var(--color-border, #d1d5db))';
        var line = it.lines.filter(Boolean).join(' ') || (it.condition || markSigned(it.by));
        box.appendChild(markEl('p', '', line));
        var from = [it.card, it.who ? 'played by ' + it.who : '', markAgo(it.at)].filter(Boolean).join(' · ');
        if (from) box.appendChild(markEl('p', 'cs-mk-q', from));
        if (it.canUndo) {
          var u = markEl('button', 'cs-mk-u', 'Undo');
          u.type = 'button';
          u.setAttribute('aria-label', 'Undo ' + line);
          u.addEventListener('click', function () { opts.onUndo(it.id, u, out); });
          box.appendChild(u);
        }
        panel.appendChild(box);
      });
      err = markEl('p', 'cs-mk-e');
      err.setAttribute('role', 'alert');
      err.hidden = true;
      panel.appendChild(err);
      b.parentNode.appendChild(panel);
      b.setAttribute('aria-expanded', 'true');
      document.addEventListener('mousedown', onDoc, true);
      document.addEventListener('keydown', onKey, true);
      opts.onToggle(true);
    }
    b.addEventListener('click', function () { if (panel) close(false); else open(); });
    var out = { frag: frag, open: open, detach: function () { document.removeEventListener('mousedown', onDoc, true); document.removeEventListener('keydown', onKey, true); }, setError: function (m) { if (err) { err.textContent = m || ''; err.hidden = !m; } } };
    if (opts.open) open();
    return out;
  }

  var MARK_EVENT = 'chronicle:deck-effects-changed';

  function markUndo(st, runId, btn, built) {
    var C = Chronicle, SM = C.sheetMarks;
    var item = null;
    Object.keys(st.groups || {}).forEach(function (k) {
      st.groups[k].items.forEach(function (i) { if (i.id === runId) item = i; });
    });
    btn.disabled = true;
    built.setError('');
    var told = function () { document.dispatchEvent(new CustomEvent(MARK_EVENT, { detail: { heroId: st.hero } })); };
    var url = '/campaigns/' + encodeURIComponent(st.campaign) + '/homebrew/runs/' + encodeURIComponent(runId) + '/undo';
    var run = SM && SM.undo ? SM.undo(st.campaign, runId, st.hero)
      : C.apiFetch(url, { method: 'POST', body: {} }).then(function (r) { told(); if (!r.ok) throw new Error(''); });
    run.then(function () {
      st.open = '';
      if (C.notify) C.notify(item && item.isCard ? 'Undone. The card stays where it is.' : 'Undone.', 'success');
    }, function (e) {
      btn.disabled = false;
      built.setError(SM && SM.words ? SM.words(e) : 'That did not go through. Check your connection and try again.');
    });
  }

  // Draws every mark again from the last list: one per field, on the box
  // that holds that number (every copy of it, so the dashboard and the turn
  // panel agree).
  function paintMarks(el, st) {
    [].forEach.call(el.querySelectorAll('[data-cs-mk]'), function (n) { n.remove(); });
    (st.builds || []).forEach(function (b) { if (b.detach) b.detach(); });
    st.builds = [];
    st.groups = markGroup(st.changes);
    var SM = Chronicle.sheetMarks;
    Object.keys(MARK_AT).forEach(function (field) {
      var g = st.groups[field], at = MARK_AT[field];
      if (!g || !g.items.length) return;
      var hosts = [];
      if (at.row) hosts = [].slice.call(el.querySelectorAll(at.row));
      else [].forEach.call(el.querySelectorAll('[data-v="' + at.v + '"]'), function (n) {
        var h = n.closest(at.host);
        if (h && hosts.indexOf(h) < 0) hosts.push(h);
      });
      hosts.forEach(function (host, i) {
        var wrap = markEl('span', 'cs-mk' + (at.row ? ' cs-mk--row' : host.classList.contains('sh-drec') ? ' cs-mk--l' : field === 'stamina_current' ? '' : ' cs-mk--n'));
        wrap.setAttribute('data-cs-mk', field);
        if (!at.row && window.getComputedStyle(host).position === 'static') host.style.position = 'relative';
        var o = {
          open: i === 0 && st.open === field,
          onToggle: function (on) { if (on) st.open = field; else if (st.open === field) st.open = ''; },
          onUndo: function (id, btn, built) { markUndo(st, id, btn, built); }
        };
        var built = SM && SM.build ? SM.build(SM.group(st.changes)[field], o) : markPlain(g, o);
        st.builds.push(built);
        wrap.appendChild(built.frag);
        host.appendChild(wrap);
      });
    });
  }

  function readMarks(el, st) {
    return Chronicle.apiFetch('/campaigns/' + encodeURIComponent(st.campaign) + '/homebrew/sheet-changes?hero=' + encodeURIComponent(st.hero))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (el._csMk !== st) return;
        var changes = d && Array.isArray(d.changes) ? d.changes : [];
        var sig = changes.map(function (c) { return c && (c.id + (c.canUndo ? '!' : '')); }).join(',');
        if (sig === st.sig) return;
        st.sig = sig;
        st.changes = changes;
        paintMarks(el, st);
      })
      .catch(function () {
        if (el._csMk !== st || !st.sig) return;
        st.sig = '';
        st.changes = [];
        paintMarks(el, st);
      });
  }

  // Called by every draw of the sheet. A redraw puts the last list's marks
  // back at once, then asks again.
  function attachMarks(inst, el, data) {
    if (!progCanEdit(data) || !Chronicle || typeof Chronicle.apiFetch !== 'function' || typeof document === 'undefined') return;
    var st = el._csMk;
    if (!st || st.hero !== data.entityId || st.campaign !== data.campaignId) {
      stopMarks(el);
      st = el._csMk = { hero: data.entityId, campaign: data.campaignId, changes: [], sig: '', open: '', groups: {}, timer: 0, onChange: null };
    }
    markCss();
    if (!st.onChange) {
      st.onChange = function (e) {
        var h = e && e.detail && e.detail.heroId;
        if (!el.isConnected) { stopMarks(el); return; }
        if (h && h !== st.hero) return;
        readMarks(el, st);
        // A rule runs a moment after the play that set it off.
        clearTimeout(st.timer);
        st.timer = setTimeout(function () { readMarks(el, st); }, 1000);
      };
      document.addEventListener(MARK_EVENT, st.onChange);
    }
    paintMarks(el, st);
    readMarks(el, st);
  }

  function stopMarks(el) {
    var st = el._csMk;
    if (!st) return;
    clearTimeout(st.timer);
    (st.builds || []).forEach(function (b) { if (b.detach) b.detach(); });
    if (st.onChange) document.removeEventListener(MARK_EVENT, st.onChange);
    el._csMk = null;
  }

  // The vitals controls (see VT). One set is open at a time, under the number
  // pressed; a press outside, Escape, or the number again puts it away. Each
  // change saves at once, as Progression's do; minus and plus wait for a
  // short pause so a run of presses is one save. Everything but a typed
  // number is a change to whatever the hero has when it saves, so what the
  // Director or Foundry did since the page last read is kept.
  function attachVitals(inst, el, data) {
    if (!progCanEdit(data)) return;
    var vt = inst._vt = { open: null, btn: null, timer: null };
    function pop() { return vt.btn && vt.btn.isConnected ? el.querySelector('[data-cs-vt-pop]') : null; }
    function cur(k) { return num(data, VT[k].field, 0); }
    // Changes still on their way, oldest first. aim is a number with all of
    // them made, so a quick second press builds on the first.
    vt.ops = [];
    function ahead() {
      var h = { fields: Object.create(data.fields) };
      vt.ops.forEach(function (op) {
        var p = op.make(h).patch;
        if (p) Object.keys(p).forEach(function (fk) { h.fields[fk] = p[fk]; });
      });
      return h;
    }
    function aimTemp() { return tempOf(ahead()); }
    function aim(k) { return num(ahead(), VT[k].field, 0); }
    // A box holding what the sheet put there, not something typed since.
    function put(box, v) { box.value = v; box.defaultValue = v; }
    function untouched(box) { return box.value === box.defaultValue; }
    function say(text, err) {
      var m = pop() && pop().querySelector('.sh-vt-msg');
      // A save that fails after the controls closed still says so.
      if (!m) { if (err && Chronicle.notify) Chronicle.notify(text.replace(/<[^>]+>/g, '').replace(/\s*Try again$/, ''), 'error'); return; }
      m.className = 'sh-vt-msg' + (err ? ' is-err' : '');
      m.innerHTML = text;
    }
    // Minus and plus grey out at a limit; the box shows the number to change.
    function sync(k, v) {
      var p = pop();
      if (!p) return;
      var lim = vtLimits(data, k), inp = p.querySelector('[data-cs-vt-in]');
      if (inp && (document.activeElement !== inp || untouched(inp)) && inp.value !== signed(v)) put(inp, signed(v));
      [].forEach.call(p.querySelectorAll('[data-cs-vt-step]'), function (b) {
        var d = Number(b.getAttribute('data-cs-vt-step'));
        b.disabled = d < 0 ? (lim.min != null && v <= lim.min) : (lim.max != null && v >= lim.max);
      });
      var tb = p.querySelector('[data-cs-vt-tmp]');
      if (tb && (document.activeElement !== tb || untouched(tb))) put(tb, String(aimTemp()));
      var sp = p.querySelector('[data-cs-vt-spend]');
      if (sp) sp.disabled = aim('rec') <= 0;
    }
    function close(focus) {
      // Minus and plus still waiting for their pause save now.
      if (vt.timer) { clearTimeout(vt.timer); vt.timer = null; if (vt.pending) vt.pending(); }
      vt.pending = null;
      var p = el.querySelector('[data-cs-vt-pop]');
      if (p) {
        var host = p.closest('.sh-dpin-v,.sh-v,.sh-drec,.sh-dbox');
        if (host) host.classList.remove('is-vt-open', 'is-vt-end');
        p.remove();
      }
      if (vt.btn) {
        vt.btn.setAttribute('aria-expanded', 'false');
        if (focus && vt.btn.isConnected) vt.btn.focus();
      }
      vt.open = null;
      vt.btn = null;
    }
    function open(btn) {
      var k = btn.getAttribute('data-cs-vt');
      close(false);
      var host = btn.closest('.sh-dpin-v,.sh-v,.sh-drec,.sh-dbox');
      if (!host) return;
      host.insertAdjacentHTML('beforeend', vtPopHtml(data, k));
      host.classList.add('is-vt-open');
      // Controls that would run past their row's right edge open leftward.
      var box = (host.parentElement && host.parentElement.closest('.sh-dbox,.sh-turn-top,[data-sheet]')) || el, pp = host.querySelector('[data-cs-vt-pop]');
      host.classList.toggle('is-vt-end', host.getBoundingClientRect().left + pp.offsetWidth > box.getBoundingClientRect().right);
      btn.setAttribute('aria-expanded', 'true');
      vt.open = k;
      vt.btn = btn;
      sync(k, cur(k));
      var inp = host.querySelector('[data-cs-vt-in]');
      if (inp) { inp.focus(); inp.select(); }
    }
    // Every copy of a number on the sheet follows a save: the turn panel, the
    // dashboard boxes, the Stamina bar and state, the recovery dots.
    // A change shows at once; one that doesn't save puts the old number back.
    function paint() {
      var seen = vt.ops.length ? ahead() : data;
      var cur = function (k) { return num(seen, VT[k].field, 0); };
      var c = cur('stamina'), max = num(data, 'stamina_max', 0), winded = windedOf(data);
      var rec = cur('rec'), recMax = num(data, 'recoveries_max', 0), st = staminaState(c, winded, max);
      var txt = { stamina: signed(c), hr: signed(cur('hr')), surges: String(cur('surges')), rec: String(rec) };
      Object.keys(txt).forEach(function (k) {
        [].forEach.call(el.querySelectorAll('[data-v="' + k + '"]'), function (n) {
          var before = n.textContent;
          if (before === txt[k]) return;
          n.textContent = txt[k];
          if (Chronicle.sheetMotion && Chronicle.sheetMotion.land) Chronicle.sheetMotion.land(n, before);
        });
      });
      [].forEach.call(el.querySelectorAll('[data-cs-vt]'), function (b) {
        var k = b.getAttribute('data-cs-vt');
        b.setAttribute('aria-label', vtLabel(data, k) + ', ' + vtShown(k, cur(k)) + '. Press to change it');
      });
      var temp = tempOf(seen);
      if (max > 0) {
        var b = barParts(c, max, winded, temp);
        [].forEach.call(el.querySelectorAll('.sh-bar'), function (n) {
          var own = n.querySelector('span'), t = n.querySelector('.t'), w = n.querySelector('.w');
          if (own) own.style.width = b.cur + '%';
          if (t) { t.style.left = b.cur + '%'; t.style.width = b.temp + '%'; t.hidden = !temp; }
          if (w) w.style.left = b.winded + '%';
        });
      }
      [].forEach.call(el.querySelectorAll('[data-vt-tmp]'), function (n) { n.textContent = temp + ' temporary'; n.hidden = !temp; });
      [].forEach.call(el.querySelectorAll('[data-vt-state]'), function (n) {
        n.innerHTML = st ? ' <span class="sh-state ' + st[0] + '">' + st[1] + '</span>' : '';
      });
      var pips = '';
      for (var i = 0; i < Math.min(recMax, 24); i++) pips += i < rec ? '\u25cf' : '\u25cb';
      [].forEach.call(el.querySelectorAll('[data-vt-pips]'), function (n) { n.textContent = pips; });
      [].forEach.call(el.querySelectorAll('[data-vt-dots]'), function (n) {
        [].forEach.call(n.children, function (d, j) { d.className = j < rec ? '' : 'off'; });
      });
      if (vt.run) showRun();
      paintUse(el, data);
    }
    vt.pay = function (a, opts) {
      change('hr', function (h) {
        var from = num(h, VT.hr.field, 0), cost = abCost(a), patch = {};
        if (cost > heroReach(a, h)) return { none: 'The ' + heroResName(data) + ' was spent meanwhile, so nothing was paid.' };
        patch[VT.hr.field] = from - cost;
        return { patch: patch, left: from - cost };
      }, opts);
    };
    vt.unpay = function (paid, opts) { change('hr', putBack('hr', paid.before, paid.patch), opts); };
    // For a caller that shows the outcome itself: fell hears { none } when
    // nothing was to be done, { why, fix } when nothing was saved, and
    // { unsure } when the answer was lost and the hero can't be read again.
    var VT_READ = ['stamina_current', 'stamina_temporary', 'stamina_max', 'winded', 'heroic_resource_current', 'surges', 'recoveries', 'recoveries_max'];
    // A field a transformation changes keeps the value the sheet shows. So
    // does one that is no longer sent, as when the Director hides it; a change
    // that needs it is refused, since it would count from 0.
    function took(k, fields) {
      function gone(fk) { return isNum(data, fk) && !isNum({ fields: fields }, fk); }
      // A book figure was never on the hero, so it isn't missing from it.
      function booked(fk) { return !!(data.fromBook && data.fromBook[fk]) && !isNum({ fields: fields }, fk); }
      if (VT[k].uses.some(function (fk) { return gone(fk) && !booked(fk); })) throw new Error('save 409');
      VT_READ.forEach(function (fk) { if (!gone(fk) && !Layers.changed(data.layerDiff, fk)) data.fields[fk] = fields[fk]; });
    }
    function wrote(patch) {
      Object.keys(patch).forEach(function (fk) {
        data.fields[fk] = patch[fk];
        if (data.fromBook) delete data.fromBook[fk];
      });
    }
    function putBack(k, before, patch) {
      return function (h) {
        var p = vtBack(h, before, patch);
        if (!Object.keys(p).length) return { none: 'Nothing left to put back.' };
        return { patch: p, done: 'Put back. ' + esc(vtLabel(data, k)) + ' ' + vtShown(k, num({ fields: p }, VT[k].field, num(h, VT[k].field, 0))) + '.' };
      };
    }
    // change saves what make says of the hero: { patch, done, toast }, or
    // { none } with the reason nothing changes. Unless opts.exact, for a typed
    // number, the hero is read again first and make works from that. opts.undo
    // offers to take the change back once saved: in the controls' line when
    // they are open, else in a toast. done goes into that line as HTML, so
    // callers pass it escaped.
    function change(k, make, opts) {
      opts = opts || {};
      var op = { make: make }, got, before = {};
      vt.ops.push(op);
      // The open controls show the number on its way, so minus and plus
      // pressed before a slow save lands step from it, not from the old one.
      if (vt.open) sync(vt.open, aim(vt.open));
      paint();
      var slow = setTimeout(function () { say('Saving\u2026'); }, 300);
      function land() {
        vt.ops.splice(vt.ops.indexOf(op), 1);
        clearTimeout(slow);
        paint();
        if (vt.open) sync(vt.open, aim(vt.open));
      }
      // One save at a time, in the order made, so a later change always lands
      // last. The line is the mount's, so a redraw doesn't start a second one.
      var mine = (el._csVtChain || Promise.resolve()).then(function () {
        return opts.exact ? null : readFields(data).then(function (now) { took(k, now); });
      }).then(function () {
        // A save whose answer never came may have landed: then it isn't made twice.
        var lost = opts.lost;
        if (lost && Object.keys(lost.patch).every(function (fk) { return num(data, fk, 0) === lost.patch[fk]; })) {
          got = lost.got;
          before = lost.before;
          return null;
        }
        got = make(data);
        if (got.none) return null;
        Object.keys(got.patch).forEach(function (fk) { before[fk] = num(data, fk, 0); });
        op.sent = true;
        return saveFields(data, got.patch).then(function () {
          wrote(got.patch);
          wroteHere(inst, el);
        });
      });
      el._csVtChain = mine.then(null, function () {});
      mine.then(function () {
        land();
        if (got.none) { if (opts.fell) opts.fell({ none: got.none }); else say(got.none, !pop()); return; }
        if (opts.landed) { opts.landed(got, before); return; }
        var done = got.done || 'Saved';
        if (!opts.undo) { say(done); return; }
        var back = function () {
          // Once only: a second press would take the change off twice.
          if (!back) return;
          back = vt.undo = null;
          change(k, putBack(k, before, got.patch));
        };
        if (pop()) {
          vt.undo = back;
          say(done + ' <button type="button" class="sh-link" data-cs-vt-undo>Undo</button>');
        } else if (Chronicle.notify) {
          Chronicle.notify(got.toast || done, 'success', { undo: back });
        }
      }, function (err) {
        land();
        var kind = progFailKind(err), w = progWhy(kind);
        if (opts.fell) {
          if (!op.sent || kind !== 'lost') { opts.fell(w); return; }
          // The save may have landed though its answer was lost, so the hero
          // is read again before anything is said about it.
          readFields(data).then(function (now) {
            if (Object.keys(got.patch).every(function (fk) { return num({ fields: now }, fk, 0) === got.patch[fk]; })) {
              wrote(got.patch);
              wroteHere(inst, el);
              paint();
              opts.landed(got, before);
            } else opts.fell(w);
          }, function () { opts.fell({ unsure: true }); });
          return;
        }
        say('<b>Not saved.</b> ' + w.why + ', so ' + esc(vtLabel(data, k)) + ' is still ' + esc(vtShown(k, cur(k))) + '. ' + w.fix +
          ' <button type="button" class="sh-link" data-cs-vt-retry>Try again</button>', true);
        vt.retry = function () {
          vt.retry = null;
          change(k, make, { exact: opts.exact, undo: opts.undo, lost: op.sent && kind === 'lost' ? { patch: got.patch, got: got, before: before } : opts.lost });
        };
      });
    }
    // step is vtMoved's: a typed number, or what plus and minus add up to.
    function saveStep(step) {
      change(step.k, function (h) {
        var n = vtMoved(h, step), patch = {};
        patch[VT[step.k].field] = n;
        if (n === num(h, VT[step.k].field, 0)) return { none: esc(vtLabel(data, step.k)) + ' is ' + vtShown(step.k, n) + '.' };
        return { patch: patch, done: step.to != null ? 'Saved' : 'Saved. ' + esc(vtLabel(data, step.k)) + ' is ' + vtShown(step.k, n) + '.' };
      }, { exact: step.to != null });
    }
    function setTo(step, wait) {
      var h = ahead(), n = vtMoved(h, step);
      sync(step.k, n);
      var inp = pop() && pop().querySelector('[data-cs-vt-in]');
      // Selected, so typing next replaces the stepped number rather than adding to it.
      if (inp) { put(inp, signed(n)); if (document.activeElement === inp) inp.select(); }
      clearTimeout(vt.timer);
      vt.timer = null;
      vt.step = wait ? step : null;
      var go = function () {
        vt.timer = null;
        vt.pending = null;
        vt.step = null;
        if (vtMoved(ahead(), step) !== aim(step.k)) saveStep(step);
      };
      if (wait) { vt.pending = go; vt.timer = setTimeout(go, 450); } else go();
    }
    // Minus and plus in the controls change the hero's number, whatever it is
    // by then; pressed after typing one, they change the typed number.
    function stepBy(k, d) {
      var inp = pop().querySelector('[data-cs-vt-in]'), n = untouched(inp) ? null : vtParse(inp.value);
      var was = n != null ? { k: k, to: n } : vt.step || { k: k, by: 0 }, h = ahead();
      var to = vtClamp(vtMoved(h, was) + d, vtLimits(h, k));
      setTo(was.to != null ? { k: k, to: to } : { k: k, by: to - num(h, VT[k].field, 0) }, true);
    }
    function typed(k) {
      var inp = pop() && pop().querySelector('[data-cs-vt-in]');
      if (!inp) return;
      var n = vtParse(inp.value);
      if (n == null) { say('Type a whole number.', true); return; }
      setTo({ k: k, to: n }, false);
    }
    // Damage, Heal and Spend start from the number minus and plus are still
    // waiting to save, and take that save over, so neither change is lost.
    function fold(k) {
      var step = vt.timer && vt.open === k ? vt.step : null;
      if (vt.timer) { clearTimeout(vt.timer); vt.timer = null; vt.pending = null; vt.step = null; }
      return step;
    }
    // The amount typed in the temporary box: null when nothing new is typed,
    // false when it is not a number to save.
    function tempTyped() {
      var b = pop() && pop().querySelector('[data-cs-vt-tmp]');
      if (!b || untouched(b)) return null;
      var n = vtParse(b.value);
      return n == null || n < 0 ? false : n === aimTemp() ? null : n;
    }
    function setTemp(quiet) {
      var n = tempTyped();
      if (n === false) { if (!quiet) say('Type a whole number, 0 or more.', true); return; }
      if (n == null) return;
      put(pop().querySelector('[data-cs-vt-tmp]'), String(n));
      change('stamina', function () {
        return { patch: { stamina_temporary: n }, done: 'Temporary Stamina is ' + n + '.' };
      }, { exact: true, undo: true });
    }
    function hit(sign) {
      var p = pop(), amt = p && p.querySelector('[data-cs-vt-amt]');
      var n = amt ? vtParse(amt.value) : null;
      if (n == null || n <= 0) { say('Type how much first.', true); if (amt) amt.focus(); return; }
      // A new amount typed in the temporary box counts.
      var typedTemp = tempTyped(), temp = typedTemp === false ? null : typedTemp, step = fold('stamina');
      if (amt) amt.value = '';
      change('stamina', function (h) { return vtHit(h, sign, n, temp, step); }, { undo: true });
    }
    function spend() {
      var step = fold('rec');
      if (vtSpend(ahead(), step).none) return;
      change('rec', function (h) { return vtSpend(h, step); }, { undo: true });
    }
    // A run of minus or plus presses on the number itself shows at once and
    // saves as one change after a short pause, with Undo in a toast that
    // takes the whole run back.
    function showRun() {
      var k = vt.run.k, n = vtMoved(ahead(), vt.run);
      [].forEach.call(el.querySelectorAll('[data-v="' + k + '"]'), function (b) {
        b.textContent = k === 'surges' || k === 'rec' ? String(n) : signed(n);
      });
    }
    function flushRun() {
      clearTimeout(vt.runTimer);
      vt.runTimer = null;
      var r = vt.run;
      vt.run = null;
      if (!r || !r.by) return;
      change(r.k, function (h) {
        var from = num(h, VT[r.k].field, 0), to = vtMoved(h, r), patch = {};
        if (to === from) return { none: esc(vtLabel(data, r.k)) + ' is ' + vtShown(r.k, to) + '.' };
        patch[VT[r.k].field] = to;
        var line = vtLabel(data, r.k) + ' ' + vtShown(r.k, from) + ' \u2192 ' + vtShown(r.k, to);
        // The controls' line is HTML and the toast is text; the label is the
        // hero's own resource name, so it is escaped for the HTML one.
        return { patch: patch, done: esc(line), toast: line };
      }, { undo: true });
    }
    vt.flushRun = flushRun;
    function nudge(k, by) {
      if (vt.open) close(false);
      if (vt.run && vt.run.k !== k) flushRun();
      if (!vt.run) vt.run = { k: k, by: 0 };
      var h = ahead();
      vt.run.by = vtClamp(vtMoved(h, vt.run) + by, vtLimits(h, k)) - num(h, VT[k].field, 0);
      showRun();
      clearTimeout(vt.runTimer);
      vt.runTimer = setTimeout(flushRun, 450);
    }
    inst._onVtClick = function (e) {
      var t = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!t || !el.contains(t) || t.disabled) return;
      if (t.hasAttribute('data-cs-vt-nudge')) {
        nudge(t.getAttribute('data-k'), Number(t.getAttribute('data-cs-vt-nudge')));
        return;
      }
      if (t.hasAttribute('data-cs-vt')) {
        if (vt.btn === t) close(true); else open(t);
        return;
      }
      if (!vt.open || !pop() || !pop().contains(t)) return;
      if (t.hasAttribute('data-cs-vt-step')) {
        stepBy(vt.open, Number(t.getAttribute('data-cs-vt-step')));
      }
      else if (t.hasAttribute('data-cs-vt-hit')) hit(Number(t.getAttribute('data-cs-vt-hit')));
      else if (t.hasAttribute('data-cs-vt-spend')) spend();
      else if (t.hasAttribute('data-cs-vt-retry') && vt.retry) vt.retry();
      else if (t.hasAttribute('data-cs-vt-undo') && vt.undo) vt.undo();
    };
    // Capture, so Escape puts the controls away before the sheet engine takes
    // it as "close the panel".
    inst._onVtKey = function (e) {
      if (!vt.open || !pop() || !pop().contains(e.target)) return;
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.key !== 'Enter') return;
      if (e.target.hasAttribute('data-cs-vt-in')) { e.preventDefault(); typed(vt.open); }
      else if (e.target.hasAttribute('data-cs-vt-tmp')) { e.preventDefault(); setTemp(false); }
      else if (e.target.hasAttribute('data-cs-vt-amt')) { e.preventDefault(); say('Press Damage or Heal.'); }
    };
    // Typing a new number saves the minus or plus still waiting first; the
    // typed number then waits for Enter, and Damage meanwhile uses the saved one.
    // Entering the box selects its number, so what is typed replaces it.
    inst._onVtFocus = function (e) {
      var t = e.target;
      if (!t || !t.hasAttribute || !t.hasAttribute('data-cs-vt-in')) return;
      t.select();
      vt.selUp = t;
    };
    inst._onVtUp = function (e) {
      if (vt.selUp && e.target === vt.selUp) e.preventDefault();
      vt.selUp = null;
    };
    inst._onVtInput = function (e) {
      if (!vt.timer || !e.target || !e.target.hasAttribute || !e.target.hasAttribute('data-cs-vt-in')) return;
      clearTimeout(vt.timer); vt.timer = null;
      var go = vt.pending; vt.pending = null;
      if (go) go();
    };
    inst._onVtOutside = function (e) {
      if (!vt.open) return;
      var p = pop();
      if ((p && p.contains(e.target)) || (vt.btn && vt.btn.contains(e.target))) return;
      // Another number: its click swaps the controls over. Closing here would
      // move it out from under the pointer before the click lands.
      var other = e.target && e.target.closest ? e.target.closest('[data-cs-vt]') : null;
      if (other && el.contains(other)) return;
      var box = p && p.querySelector('[data-cs-vt-in]');
      if (box && !untouched(box) && vtParse(box.value) != null && vtParse(box.value) !== aim(vt.open) && !vt.timer) typed(vt.open);
      setTemp(true);
      close(false);
    };
    el.addEventListener('click', inst._onVtClick);
    el.addEventListener('keydown', inst._onVtKey, true);
    el.addEventListener('input', inst._onVtInput);
    el.addEventListener('focusin', inst._onVtFocus);
    el.addEventListener('mouseup', inst._onVtUp);
    document.addEventListener('pointerdown', inst._onVtOutside, true);
  }

  // Grow is the contract's move for something drawn out of the thing pressed:
  // the style supplies the look, Calm and Off are enforced by Chronicle.
  function growIn(node) {
    if (!node) return;
    node.setAttribute('data-move', 'grow');
    void node.offsetWidth;
    node.classList.add('is-open');
  }

  // A portrait URL that no longer loads (a moved Foundry file) shows the
  // placeholder instead of the browser's broken image and alt text.
  function portraitFallback(el) {
    var img = el.querySelector('.sh-port img[data-cs-portrait]');
    if (!img) return;
    function swap() {
      if (!img.parentNode) return;
      var ph = document.createElement('span');
      ph.className = 'sh-port-ph';
      ph.setAttribute('data-cs-portrait', '');
      ph.innerHTML = fa('shield-halved');
      img.parentNode.replaceChild(ph, img);
    }
    if (img.complete && !img.naturalWidth && img.getAttribute('src')) swap();
    else img.addEventListener('error', swap);
  }

  // detachListeners takes off everything a mount put on el, so the
  // Changes drawer can redraw the sheet without doubling its listeners.
  function detachListeners(inst, el) {
    [['click', '_onAbilityClick'], ['keydown', '_onAbilityKey'], ['input', '_onAbilityInput'],
      ['mouseover', '_onTipShow'], ['focusin', '_onTipShow'], ['mouseout', '_onTipHide'], ['focusout', '_onTipHide'],
      ['click', '_onTfClick'], ['change', '_onTfChange'], ['change', '_onEdChange'], ['click', '_onLangClick'], ['input', '_onLangEv'], ['focusout', '_onLangEv'], ['mousedown', '_onLangEv'], ['input', '_onTfInput'], ['focusout', '_onTfLeave'], ['keydown', '_onTfKey'],
      ['chronicle:sheet-dock-open', '_onDockOpen'],
      ['click', '_onPgClick'], ['input', '_onPgInput'], ['focusout', '_onPgLeave'], ['click', '_onVtClick']].forEach(function (p) {
      if (inst[p[1]]) el.removeEventListener(p[0], inst[p[1]]);
    });
    if (inst._onPaperKey) el.removeEventListener('keydown', inst._onPaperKey, true);
    if (inst._onLangEv) el.removeEventListener('keydown', inst._onLangEv, true);
    if (inst._onTipTap) el.removeEventListener('click', inst._onTipTap, true);
    dropTips(inst);
    if (inst._onPgKey) el.removeEventListener('keydown', inst._onPgKey, true);
    if (inst._onVtKey) el.removeEventListener('keydown', inst._onVtKey, true);
    if (inst._onVtInput) el.removeEventListener('input', inst._onVtInput);
    if (inst._onVtFocus) el.removeEventListener('focusin', inst._onVtFocus);
    if (inst._onVtUp) el.removeEventListener('mouseup', inst._onVtUp);
    if (inst._onVtOutside && typeof document !== 'undefined') document.removeEventListener('pointerdown', inst._onVtOutside, true);
    // A run of minus and plus presses still waiting saves now rather than being lost.
    if (inst._vt && inst._vt.flushRun) inst._vt.flushRun();
    if (inst._vt) clearTimeout(inst._vt.timer);
    if (inst._onPgDown) el.removeEventListener('pointerdown', inst._onPgDown, true);
    if (inst._onPgStepDown) el.removeEventListener('mousedown', inst._onPgStepDown);
    if (inst._onPgUp && typeof document !== 'undefined') {
      document.removeEventListener('pointerup', inst._onPgUp, true);
      document.removeEventListener('pointercancel', inst._onPgUp, true);
    }
    detachStatCards(inst, el);
    if (inst._onUseClick) el.removeEventListener('click', inst._onUseClick);
    inst._onUseClick = null;
    detachConditions(inst, el);
    // The portrait menu sits on the body, so a redraw would leave it behind.
    if (inst._closePortraitMenu) inst._closePortraitMenu(false);
    if (inst._dashIo) inst._dashIo.disconnect();
    if (inst._dashRo) inst._dashRo.disconnect();
    if (inst._dashMo) inst._dashMo.disconnect();
    if (inst._onTfDown) el.removeEventListener('pointerdown', inst._onTfDown, true);
    if (inst._onTfUp && typeof document !== 'undefined') {
      document.removeEventListener('pointerup', inst._onTfUp, true);
      document.removeEventListener('pointercancel', inst._onTfUp, true);
    }
    ['_onAbilityClick', '_onAbilityKey', '_onAbilityInput', '_onTipShow', '_onTipHide', '_onTipTap', '_tipReset', '_onTipScroll', '_onTipOutside', '_onTfClick', '_onTfChange', '_onEdChange', '_onTfInput',
      '_onLangEv', '_onLangClick', '_onTfLeave', '_onTfKey', '_onTfDown', '_onTfUp', '_onDockOpen',
      '_onPaperKey', '_onPanelReady', '_onPanelClose', '_panelBody', '_panelId', '_closeEditor', '_dashIo', '_dashRo', '_dashMo',
      '_onPgClick', '_onPgKey', '_onPgInput', '_onPgLeave', '_onPgDown', '_onPgStepDown', '_onPgUp', '_onVtClick', '_onVtKey', '_onVtInput', '_onVtFocus', '_onVtUp', '_onVtOutside', '_vt', '_pmenu', '_closePortraitMenu'].forEach(function (k) { inst[k] = null; });
  }

  // The quiet look has a heading on the common-abilities fold, so it starts
  // shut there; the paper styles have none and list them.
  function quietLook(root) {
    var st = root.getAttribute('data-sheet-style');
    return !st || st === 'modern';
  }
  function shutCommonFolds(root, kept) {
    [].forEach.call(root.querySelectorAll('[data-cs-common]'), function (d) {
      var k = d.getAttribute('data-cs-common');
      var open = kept && (k in kept) ? kept[k] : !quietLook(root);
      if (!open) { d.removeAttribute('open'); d.classList.remove('is-in'); }
    });
  }

  // The filter shows one group of abilities, or all of them.
  function setDashFilter(el, id) {
    var box = el.querySelector('[data-cs-dabs]');
    if (!box || !box.querySelector('[data-cs-dfilt="' + id + '"]')) return null;
    box.setAttribute('data-dfilter', id);
    [].forEach.call(box.querySelectorAll('[data-cs-dfilt]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-cs-dfilt') === id ? 'true' : 'false');
    });
    [].forEach.call(box.querySelectorAll('[data-dgroup]'), function (g) {
      g.hidden = !(id === 'all' || g.getAttribute('data-dgroup') === id);
    });
    return box;
  }

  // The switch folds away, or brings back greyed, what the hero cannot pay for.
  function setDashAfford(el, on) {
    var box = el.querySelector('[data-cs-dabs]');
    var sw = box && box.querySelector('[data-cs-dafford]');
    if (!box) return null;
    if (on) box.setAttribute('data-dafford', ''); else box.removeAttribute('data-dafford');
    if (sw) sw.setAttribute('aria-checked', on ? 'true' : 'false');
    return box;
  }

  // setDashTab opens one of the dashboard's tabs; null when the sheet has no
  // such tab (Story is a permission gate). 'dock' opens the host's pane area
  // and leaves none of the sheet's own tabs selected, since the host's tab is.
  // Opening one of its own tells the host, which then lets go of its tab.
  function setDashTab(el, id) {
    var main = el.querySelector('[data-cs-dmain]');
    var sel = id === 'dock' ? '[data-sheet-dock-panes]' : '[data-cs-dtab="' + id + '"]';
    if (!main || !main.querySelector(sel)) return null;
    main.setAttribute('data-dtab', id);
    [].forEach.call(main.querySelectorAll('[data-cs-dtab]'), function (b) {
      var on = b.getAttribute('data-cs-dtab') === id;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    if (id !== 'dock') dockSay(el.querySelector('[data-sheet]') || el, 'chronicle:sheet-tab', { tab: id });
    return main;
  }

  // ── the host dock ──────────────────────────────────────────────────
  // While the dashboard's tab row is on screen, the page's own pieces
  // (Chronicle's Trackers, Notes, Files and the rest) can join it: the row
  // holds an empty [data-sheet-dock-tabs] for their tabs, the tab area an
  // empty [data-sheet-dock-panes] for their panes, and Equipment a
  // [data-sheet-dock-piece="items"] for the hero's pack and money. The root
  // wears data-sheet-dock="open" and says chronicle:sheet-dock while the
  // slots are there, and chronicle:sheet-undock, synchronously, just before
  // they go (a redraw, a phone-width sheet, destroy), so the host can take
  // its nodes back before they are wiped. The host opens one of its tabs by
  // saying chronicle:sheet-dock-open from inside the slot. Contract:
  // Chronicle's docs/system-package-rendering.md.
  function dockSay(node, name, detail) {
    if (!node || typeof node.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    node.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail || null }));
  }
  function syncDock(el, on) {
    var root = el.querySelector ? el.querySelector('[data-sheet]') : null;
    on = !!on && !!root && !!root.querySelector('[data-sheet-dock-tabs]') && !!root.querySelector('[data-sheet-dock-panes]');
    var was = el._csDock || null;
    if (on && was === root) return;
    if (!on && !was) return;
    if (was) {
      el._csDock = null;
      was.removeAttribute('data-sheet-dock');
      // A root already gone from the page says it from the mount instead.
      dockSay(was.isConnected === false ? el : was, 'chronicle:sheet-undock');
      var main = el.querySelector('[data-cs-dmain]');
      if (main && main.getAttribute('data-dtab') === 'dock') setDashTab(el, 'abilities');
    }
    if (on) {
      el._csDock = root;
      root.setAttribute('data-sheet-dock', 'open');
      dockSay(root, 'chronicle:sheet-dock');
    }
  }
  // The sheet's content width, as the dashboard's container query reads it.
  function dashWide(el) {
    var sheet = el.querySelector('.sh-sheet'), root = el.querySelector('[data-sheet]');
    if (!sheet || !root || !quietLook(root) || typeof getComputedStyle !== 'function') return false;
    var cs = getComputedStyle(sheet);
    return sheet.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) >= DASH_AT;
  }

  // The widths dashCss's container queries switch at, read from the same box.
  var DASH_AT = 820, DASH_RAIL_AT = 1100;

  // Chronicle's page hooks: the quiet look asks for the wider column, and
  // while the dashboard prints the hero's name the page header stops
  // showing it too. Paper styles keep their 920px page.
  function syncPageHooks(root, dash) {
    if (quietLook(root)) root.setAttribute('data-sheet-wide', '');
    else root.removeAttribute('data-sheet-wide');
    if (dash) root.setAttribute('data-sheet-names-page', '');
    else root.removeAttribute('data-sheet-names-page');
  }

  // Follows the sheet's width so the tabs stay true to what is drawn: the
  // Abilities list is a tab panel only on the dashboard, and once the left
  // column shows, the Skills tab is hidden, so an open Skills tab gives way
  // to Abilities rather than leaving no visible tab selected.
  function attachDashWidth(inst, el) {
    if (inst._dashRo) { inst._dashRo.disconnect(); inst._dashRo = null; }
    if (inst._dashMo) { inst._dashMo.disconnect(); inst._dashMo = null; }
    var sheet = el.querySelector('.sh-sheet'), root = el.querySelector('[data-sheet]');
    var body = el.querySelector('[data-cs-dmain] > .sh-body');
    if (!sheet || !root || !body || typeof ResizeObserver !== 'function') return;
    var tab = body.id.replace('cs-dp-', 'cs-dt-');
    var lastW = 0;
    // A style switch changes the look without a redraw or a resize.
    if (typeof MutationObserver === 'function') {
      inst._dashMo = new MutationObserver(function () {
        syncPageHooks(root, quietLook(root) && lastW >= DASH_AT);
        syncDock(el, quietLook(root) && lastW >= DASH_AT);
      });
      inst._dashMo.observe(root, { attributes: true, attributeFilter: ['data-sheet-style'] });
    }
    syncPageHooks(root, false);
    inst._dashRo = new ResizeObserver(function (entries) {
      var w = lastW = entries[entries.length - 1].contentRect.width;
      var dash = quietLook(root) && w >= DASH_AT;
      syncPageHooks(root, dash);
      syncDock(el, dash);
      if (dash) { body.setAttribute('role', 'tabpanel'); body.setAttribute('aria-labelledby', tab); }
      else { body.removeAttribute('role'); body.removeAttribute('aria-labelledby'); }
      var main = el.querySelector('[data-cs-dmain]');
      if (dash && w >= DASH_RAIL_AT && main && main.getAttribute('data-dtab') === 'skills') setDashTab(el, 'abilities');
    });
    inst._dashRo.observe(sheet);
  }

  // The pinned strip shows once the number boxes have scrolled out of the
  // box the page scrolls in (Chronicle's main column, else the window).
  function attachDashPin(inst, el) {
    if (inst._dashIo) { inst._dashIo.disconnect(); inst._dashIo = null; }
    attachDashWidth(inst, el);
    var sheet = el.querySelector('.sh-sheet'), boxes = el.querySelector('.sh-dboxes');
    if (!sheet || !boxes || typeof IntersectionObserver !== 'function') return;
    var scroller = null;
    for (var n = sheet.parentElement; n && n !== document.body; n = n.parentElement) {
      var oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.clientHeight) { scroller = n; break; }
    }
    // Sticky offsets count from inside the scroll box's padding; the strip
    // belongs at its very top edge.
    var pad = scroller ? parseFloat(getComputedStyle(scroller).paddingTop) || 0 : 0;
    if (pad) sheet.style.setProperty('--sh-stick', -pad + 'px');
    inst._dashIo = new IntersectionObserver(function (entries) {
      var en = entries[entries.length - 1];
      var top = en.rootBounds ? en.rootBounds.top : 0;
      var gone = !en.isIntersecting && en.boundingClientRect.height > 0 && en.boundingClientRect.bottom <= top + 1;
      if (gone) sheet.classList.add('is-pinned'); else sheet.classList.remove('is-pinned');
    }, { root: scroller });
    inst._dashIo.observe(boxes);
  }

  // still: a refresh of a sheet already on screen, drawn without the
  // entrance, since fading the whole sheet in again reads as a reload.
  // The control focus is on, named by its data attributes, so a redraw can
  // hand focus to its new self instead of dropping it at the top of the page.
  function focusToKeep(el) {
    var a = typeof document !== 'undefined' ? document.activeElement : null;
    if (!a || !a.attributes || !el.contains || !el.contains(a)) return '';
    return [].filter.call(a.attributes, function (t) { return /^data-(cs|sheet)-/.test(t.name); }).map(function (t) {
      return '[' + t.name + '="' + t.value.replace(/["\\]/g, '\\$&') + '"]';
    }).join('');
  }
  function giveFocus(el, sel) {
    var at = document.activeElement;
    if (!sel || (at && at !== document.body)) return;
    var to = [].filter.call(el.querySelectorAll(sel), function (n) { return n.getClientRects().length > 0; })[0];
    if (to) to.focus({ preventScroll: true });
  }

  function mountPaper(inst, el, data, still) {
    var sm = Chronicle.sheetMotion, focus = still ? focusToKeep(el) : '';
    if (el._csSurfaceCleanup) { try { el._csSurfaceCleanup(); } catch (e) {} el._csSurfaceCleanup = null; }
    inst._paper = true;
    // A fold the reader opened or shut stays that way when the sheet is drawn again.
    var kept = null;
    [].forEach.call(el.querySelectorAll('[data-cs-common]'), function (d) {
      (kept = kept || {})[d.getAttribute('data-cs-common')] = d.classList.contains('is-in');
    });
    var keptView = dashViewToKeep(el);
    syncDock(el, false);
    el.innerHTML = paperSheetHtml(data);
    // The settle plays from its class; taken off before the first style
    // pass, it never starts.
    if (still) [].forEach.call(el.querySelectorAll('.paper-settle'), function (n) { n.classList.remove('paper-settle'); });
    applyDashView(el, keptView, data);
    appendBlockSlots(el, data);
    var root = el.querySelector('[data-sheet]');
    if (typeof sm.rescan === 'function') sm.rescan();
    if (root) sm.mount(root);
    if (root) shutCommonFolds(root, kept);
    portraitFallback(el);
    movePortrait(el, data);
    attachInteractions(inst, el, data);
    if (root) attachPaperPanels(inst, el, root);
    if (root) attachProgression(inst, el, data);
    attachVitals(inst, el, data);
    attachMarks(inst, el, data);
    attachTooltips(inst, el);
    attachChanges(inst, el, data);
    attachDashPin(inst, el);
    attachStatCards(inst, el, data);
    attachUse(inst, el, data);
    attachConditions(inst, el, data);
    showItemsRow(el);
    // Docked again in the same task as the redraw, so the page never paints
    // its pieces back under the sheet in between.
    syncDock(el, dashWide(el));
    if (focus) giveFocus(el, focus);
  }

  function mountSheet(inst, el, data, still) {
    inst._paper = false;
    syncDock(el, false);
    releaseHeight(el);
    if (paperAvailable()) { mountPaper(inst, el, data, still); return; }
    // The dynamic-surface frame is a core widget loaded before system widgets,
    // so this is belt-and-suspenders — degrade gracefully rather than throw if
    // it is somehow absent.
    if (!Chronicle.surface || !Chronicle.surface.mount) {
      renderError(el, 'Dynamic surface unavailable.');
      return;
    }
    if (el._csSurfaceCleanup) { try { el._csSurfaceCleanup(); } catch (e) {} el._csSurfaceCleanup = null; }
    el.innerHTML = '';
    Chronicle.surface.mount(el, buildSchema(data));
    appendBlockSlots(el, data);
    attachInteractions(inst, el, data);
    attachTooltips(inst, el);
    if (!still) playEntrance(el);
  }

  // ── API fetch fallback (embed without data attributes) ───

  function fetchEntity(cid, eid) {
    var url = '/api/v1/campaigns/' + encodeURIComponent(cid) + '/entities/' + encodeURIComponent(eid);
    return Chronicle.apiFetch(url).then(function (res) {
      if (!res.ok) {
        return res.json().then(
          function (b) { throw new Error((b && b.message) ? b.message : 'Could not load character.'); },
          function () { throw new Error('Could not load character.'); }
        );
      }
      return res.json();
    });
  }

  function renderError(el, message) {
    releaseHeight(el);
    el.innerHTML = '<div class="cs-empty">' +
      '<div class="cs-empty-icon">&#9888;</div>' +
      '<div class="cs-empty-title">Character unavailable</div>' +
      '<div class="cs-empty-desc">' + esc(message) + '</div>' +
    '</div>';
  }

  // ── styles ─────────────────────────────────────────────────────────

  // showPicture opens a picture full size over the page and never leaves it:
  // the picture on a dim, closed by its button, Escape or a click outside,
  // with focus back where it was. It fades in; Off and reduced motion show it
  // at once.
  var _picView = null;
  function showPicture(src, name, from) {
    if (_picView || !src || typeof document === 'undefined') return;
    var box = document.createElement('div');
    box.className = 'ds-picview';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', name ? name + ', full picture' : 'Full picture');
    var root = document.documentElement, still = root.getAttribute('data-motion') === 'off' ||
      !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (still) box.className += ' is-still';
    box.innerHTML = '<img class="ds-picview-img" alt="' + escAttr(name || '') + '" src="' + escAttr(src) + '">' +
      '<button type="button" class="ds-picview-x" aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
    var close = function () {
      if (!_picView) return;
      _picView = null;
      document.removeEventListener('keydown', onKey, true);
      if (box.parentNode) box.parentNode.removeChild(box);
      if (from && from.isConnected && from.focus) from.focus();
    };
    var onKey = function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); box.querySelector('.ds-picview-x').focus(); }
    };
    box.addEventListener('click', function (e) {
      if (e.target === box || e.target.closest('.ds-picview-x')) close();
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    _picView = { close: close };
    box.querySelector('.ds-picview-x').focus();
  }

  // The portrait menu sits on the page body, outside either sheet's scope, so
  // both style sets carry it. Rows have words, so no icons; it grows out of
  // the portrait and keeps still under reduced motion.
  var PORTRAIT_MENU_CSS = [
    '.ds-pmenu { position:fixed; z-index:60; min-width:220px; max-width:min(300px, calc(100vw - 16px)); padding:4px; box-sizing:border-box; border:1px solid var(--color-border,#e5e7eb); border-radius:var(--shape-r-ctl,8px); background:var(--color-card-bg,#fff); color:var(--color-text-primary,#111827); box-shadow:var(--elev-hover,0 6px 16px -4px rgba(0,0,0,.12)); font-size:14px; line-height:1.35; text-align:left; transform-origin:top left; animation:ds-pmenu-in var(--dur-everyday,120ms) var(--ease-out,ease-out) both; }',
    '@keyframes ds-pmenu-in { from { opacity:0; transform:scale(.96); } }',
    '@media (prefers-reduced-motion: reduce) { .ds-pmenu { animation:none; } }',
    // In the dark the menu is a shade lighter than the page it floats on.
    '.dark .ds-pmenu { background:color-mix(in srgb,var(--color-card-bg,#1f2937) 93%,#fff); border-color:rgb(255 255 255 / .12); box-shadow:0 2px 5px rgb(0 0 0 / .3),0 8px 20px rgb(0 0 0 / .55); }',
    '.ds-picview { position:fixed; inset:0; z-index:var(--z-modal,9999); display:flex; align-items:center; justify-content:center; padding:24px; box-sizing:border-box; background:rgb(10 10 20 / .78); animation:ds-picview-in var(--dur-standard,200ms) var(--ease-out,ease-out) both; cursor:zoom-out; }',
    '.ds-picview.is-still { animation:none; }',
    '@keyframes ds-picview-in { from { opacity:0; } }',
    '@media (prefers-reduced-motion: reduce) { .ds-picview { animation:none; } }',
    '.ds-picview-img { display:block; max-width:100%; max-height:100%; object-fit:contain; border-radius:var(--shape-r-panel,12px); box-shadow:0 24px 60px -20px rgb(0 0 0 / .6); cursor:default; }',
    '.ds-picview-x { position:absolute; top:12px; right:12px; width:40px; height:40px; display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:50%; background:rgb(255 255 255 / .14); color:#fff; font-size:18px; cursor:pointer; }',
    '.ds-picview-x:hover { background:rgb(255 255 255 / .24); }',
    '.ds-picview-x:focus-visible { outline:2px solid #fff; outline-offset:2px; }',
    '.ds-pmenu-row { display:block; width:100%; margin:0; padding:7px 10px; border:0; border-radius:var(--shape-r-small,6px); background:none; color:inherit; font:inherit; text-align:left; cursor:pointer; }',
    '.ds-pmenu-row:hover, .ds-pmenu-row:focus-visible { background:var(--color-bg-tertiary,#f3f4f6); outline:none; }',
    '.ds-pmenu-row:focus-visible { box-shadow:inset 2px 0 0 var(--color-accent,#6366f1); }',
    '.ds-pmenu-row > span { display:grid; gap:1px; }',
    '.ds-pmenu-label { font-weight:600; }',
    '.ds-pmenu-row small { font-size:12.5px; color:var(--color-text-muted,#646b78); }',
    '[data-cs-portrait-menu] { cursor:pointer; } [data-cs-portrait-menu]:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; }',
    '.cs-notoken { position:absolute; right:5px; top:5px; z-index:1; width:38px; height:38px; border-radius:50%; display:grid; place-items:center; text-align:center; font-size:8.5px; line-height:1.1; font-weight:600; color:#fff; border:1.5px dashed rgb(255 255 255 / .75); background:rgb(15 17 21 / .55); pointer-events:none; }',
    '.cs-notoken-line { margin:6px 0 0; max-width:16em; font-size:11.5px; line-height:1.4; color:var(--color-text-secondary,#4b5563); }',
    // The Editor tab hides below the portrait's clipped bottom edge, rises on
    // hover or focus, and stays up where nothing hovers.
    ':is(.cs-port,[data-sheet] .sh-port) button.cs-edtab { position:absolute; z-index:3; left:50%; right:auto; top:auto; bottom:0; transform:none; translate:-50% 100%; display:block; padding:5px 12px 7px; margin:0; border:1px solid var(--paper-edge,var(--color-border,#e5e7eb)); border-bottom:0; border-radius:8px 8px 0 0; background:var(--paper-cut,var(--color-card-bg,#fff)); color:var(--paper-ink,var(--color-text-primary,#111827)); font:700 calc(10.5px * var(--ts,1))/1.2 var(--paper-ui-font,inherit); letter-spacing:.12em; text-transform:uppercase; white-space:nowrap; cursor:pointer; box-shadow:0 -6px 16px -8px rgb(0 0 0 / .45); transition:translate 260ms cubic-bezier(.23,1,.32,1), color 150ms; }',
    ':is(.cs-port,[data-sheet] .sh-port) button.cs-edtab::after { content:""; position:absolute; left:12px; right:12px; bottom:3px; height:2px; border-radius:2px; background:var(--paper-accent,var(--color-accent,#6366f1)); scale:0 1; transition:scale 260ms cubic-bezier(.23,1,.32,1) 60ms; }',
    ':is(.cs-port,[data-sheet] .sh-port):hover button.cs-edtab, :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab:focus-visible { translate:-50% 0; }',
    ':is(.cs-port,[data-sheet] .sh-port):hover button.cs-edtab::after, :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab:focus-visible::after { scale:1 1; }',
    ':is(.cs-port,[data-sheet] .sh-port) button.cs-edtab:hover { color:var(--paper-accent,var(--color-accent,#6366f1)); }',
    ':is(.cs-port,[data-sheet] .sh-port) button.cs-edtab:focus-visible { outline:2px solid var(--paper-accent,var(--color-accent,#6366f1)); outline-offset:-4px; }',
    '@media (hover:none), (pointer:coarse) { :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab { translate:-50% 0; padding:9px 16px 11px; } :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab::after { scale:1 1; } }',
    '@media (prefers-reduced-motion:reduce) { :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab, :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab::after { transition:none !important; } }',
    'html[data-motion="off"] :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab, html[data-motion="off"] :is(.cs-port,[data-sheet] .sh-port) button.cs-edtab::after { transition:none; }'
  ];

  function injectStyles() {
    if (document.getElementById('ds-character-sheet-styles')) return;
    var css = [
      // ── Base (the frame's .cs-surface owns layout; we only set type/color) ──
      '.ds-sheet { font-family:Inter,system-ui,-apple-system,sans-serif; font-size:14px; color:var(--color-text-primary,#111827); }',
      // Sheet ACCENT (the "highlight"). Scoped to the sheet and driven by an
      // overridable var so an owner-page setting can recolor it by setting
      // --ds-accent / --ds-accent-rgb on .ds-sheet — no CSS change needed.
      // Default = violet.
      '.ds-sheet { --color-accent: var(--ds-accent, #a855f7); --color-accent-rgb: var(--ds-accent-rgb, 168,85,247); }',
      // Vitals composite: stamina/recoveries/HR/roll on the left, the
      // characteristics grid on the right (stacks on narrow widths).
      '.cs-subhead { font-size:10px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; color:var(--color-text-muted,#9ca3af); margin-bottom:8px; }',
      '.cs-statline { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:12px; }',
      '.cs-statline-label { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.03em; color:var(--color-text-secondary,#6b7280); }',
      '.cs-dots, .cs-hr-pips { letter-spacing:2px; font-size:13px; color:var(--color-accent,#a855f7); }',
      '.cs-pips-count { margin-left:8px; font-size:12px; font-weight:600; color:var(--color-text-secondary,#6b7280); letter-spacing:normal; font-variant-numeric:tabular-nums; }',
      '.cs-pips-empty { color:var(--color-text-muted,#9ca3af); }',
      '.cs-box[data-box-pinned] .cs-box__caret { display:none; }',
      '.cs-box[data-box-pinned] .cs-box__toggle { cursor:default; }',
      // Collapsible boxes read as clickable (DDB-style).
      // A subtle accent lift on hover + a pointer/clickable head signal "open me";
      // pinned boxes (always-open) are exempt. Purely additive over the frame chrome.
      '.cs-box:not([data-box-pinned]) { transition:box-shadow 160ms ease, border-color 160ms ease; }',
      '.cs-box:not([data-box-pinned]):hover { box-shadow:0 2px 16px rgba(var(--color-accent-rgb,168,85,247),0.10); border-color:rgba(var(--color-accent-rgb,168,85,247),0.28); }',
      '.cs-box:not([data-box-pinned]) > .cs-box__head { cursor:pointer; transition:background 140ms ease; }',
      '.cs-box:not([data-box-pinned]) > .cs-box__head:hover { background:rgba(var(--color-accent-rgb,168,85,247),0.05); }',
      '.cs-box:not([data-box-pinned]) > .cs-box__head:hover .cs-box__caret { color:var(--color-accent,#a855f7); }',
      '.cs-box__caret { transition:transform 200ms cubic-bezier(.4,0,.2,1), color 140ms ease; }',
      '.cs-ability-row:active { transform:translateY(0.5px); }',
      '.cs-level-badge { display:inline-flex; align-items:center; padding:2px 10px; border-radius:9999px; font-size:12px; font-weight:600; background:var(--color-accent,#6366f1); color:#fff; }',
      // ── Identity band (headless pinned box) ──
      '.cs-box[data-box-key="ds-identity"] > .cs-box__head { display:none; }',
      '.cs-box[data-box-key="ds-identity"] > .cs-box__body { padding:16px 16px 22px; }',
      '.cs-id { display:flex; gap:18px; align-items:flex-start; }',
      '.cs-port { position:relative; flex:none; width:128px; }', '.cs-port.has-edtab { overflow:hidden; border-radius:12px; }',
      '.cs-portrait { display:block; width:128px; height:128px; border-radius:12px; object-fit:cover; box-sizing:border-box; border:2px solid var(--color-border,#e5e7eb); background:var(--color-bg-tertiary,#f3f4f6); }',
      '.cs-portrait-placeholder { display:flex; align-items:center; justify-content:center; color:var(--color-text-muted,#9ca3af); font-size:32px; }',
      '[data-cs-portrait][data-cs-change-image], [data-cs-portrait-view] { cursor:pointer; } [data-cs-portrait][data-cs-change-image]:focus-visible, [data-cs-portrait-view]:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; }',
      '.cs-port-chip { position:absolute; left:50%; bottom:-10px; transform:translateX(-50%); display:inline-flex; align-items:center; gap:5px; height:24px; padding:0 10px; border-radius:9999px; border:1px solid var(--color-border,#e5e7eb); background:var(--color-card-bg,#fff); color:var(--color-text-primary,#111827); font:inherit; font-size:11.5px; font-weight:600; white-space:nowrap; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.12); }',
      '.cs-port-chip:hover, .cs-port-chip:focus-visible { border-color:var(--color-accent,#a855f7); color:var(--color-accent,#a855f7); outline:none; }',
      '.cs-id-main { flex:1; min-width:0; }',
      '.cs-id-orig { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px 12px; }',
      '.cs-id-slot { min-width:0; display:flex; flex-direction:column; align-items:flex-start; }',
      '.cs-id-k { display:block; font-size:10px; font-weight:700; letter-spacing:0.07em; text-transform:uppercase; color:var(--color-text-muted,#9ca3af); }',
      '.cs-id-val { font-size:14px; font-weight:600; color:var(--color-text-primary,#111827); padding:3px 0; overflow-wrap:anywhere; }',
      '.cs-id-unset { font-weight:500; color:var(--color-text-muted,#9ca3af); }',
      '.cs-id-pick { display:inline-flex; align-items:center; gap:6px; max-width:100%; margin-left:-6px; padding:3px 6px; border:1px solid transparent; border-radius:7px; background:transparent; color:var(--color-text-primary,#111827); font:inherit; font-size:14px; font-weight:600; text-align:left; cursor:pointer; }',
      '.cs-id-pick:hover, .cs-id-pick[aria-expanded="true"] { background:rgba(var(--color-accent-rgb,168,85,247),0.12); border-color:rgba(var(--color-accent-rgb,168,85,247),0.35); color:var(--color-accent,#a855f7); }',
      '.cs-id-pick:focus-visible { outline:2px solid var(--color-accent,#a855f7); outline-offset:2px; background:rgba(var(--color-accent-rgb,168,85,247),0.12); }',
      '.cs-id-chev { flex:none; width:6px; height:6px; margin:-3px 2px 0 0; border-right:2px solid currentColor; border-bottom:2px solid currentColor; transform:rotate(45deg); opacity:0.55; }',
      '.cs-id-pick:hover .cs-id-chev, .cs-id-pick:focus-visible .cs-id-chev, .cs-id-pick[aria-expanded="true"] .cs-id-chev { opacity:1; }',
      '.cs-id-fixed { display:flex; flex-wrap:wrap; align-items:center; gap:6px 18px; margin-top:12px; padding-top:10px; border-top:1px solid var(--color-border-light,var(--color-border,#e5e7eb)); }',
      '.cs-id-ro { display:inline-flex; align-items:baseline; gap:7px; }',
      '.cs-id-ro .cs-id-val { padding:0; }',
      '.cs-id-hint { display:inline-flex; align-items:center; gap:5px; font-size:11.5px; color:var(--color-text-muted,#9ca3af); }',
      '.cs-rules { display:grid; gap:4px; margin:8px 0 0; }',
      '.cs-rules p { margin:0; font-size:11.5px; color:var(--color-text-muted,#9ca3af); }',
      '.cs-id-fold:empty { display:none; }',
      '.cs-id-fold { margin:4px 16px 14px; }',
      '@keyframes ag-land-fallback { 0% { background:rgba(var(--color-accent-rgb,168,85,247),0.28); } 100% { background:transparent; } }',
      '.cs-id .ag-landed { animation:ag-land-fallback 1.1s ease-out; border-radius:6px; }',
      // ── Vitals strip + characteristics ──
      '.cs-vitals { display:grid; grid-template-columns:minmax(0,2fr) repeat(3,minmax(0,1fr)); gap:14px 22px; align-items:start; }',
      '.cs-vit { display:flex; flex-direction:column; gap:6px; min-width:0; }',
      '.cs-vit-v { font-size:18px; font-weight:700; color:var(--color-text-primary,#111827); font-variant-numeric:tabular-nums; line-height:1.1; }',
      '.cs-vit-v small { font-size:12px; font-weight:600; color:var(--color-text-muted,#9ca3af); margin-left:3px; }',
      '.cs-vit .cs-dots { letter-spacing:1px; font-size:11px; }',
      '.cs-box[data-box-key="ds-characteristics"] .cs-stat-row { gap:8px; }',
      '.cs-box[data-box-key="ds-characteristics"] .cs-stat { padding:11px 3px; }',
      '.cs-box[data-box-key="ds-characteristics"] .cs-stat-label { font-size:10px; }',
      '.cs-box[data-box-key="ds-characteristics"] .cs-stat-value { font-size:22px; }',
      // ── Ability tabs ──
      '.ds-tabs { display:flex; flex-wrap:wrap; gap:2px; padding:3px; border-radius:9px; background:var(--color-bg-tertiary,#f3f4f6); width:max-content; max-width:100%; margin-bottom:12px; }',
      '.ds-tab { display:inline-flex; align-items:center; gap:6px; border:0; border-radius:7px; padding:5px 12px; background:transparent; color:var(--color-text-secondary,#6b7280); font:inherit; font-size:13px; font-weight:600; cursor:pointer; transition:background 120ms ease, color 120ms ease; }',
      '.ds-tab:focus-visible { outline:2px solid var(--color-accent,#a855f7); outline-offset:1px; }',
      '.ds-tab--on { background:var(--color-card-bg,#fff); color:var(--color-text-primary,#111827); box-shadow:0 1px 2px rgba(0,0,0,0.14); }',
      '.ds-tab em { font-style:normal; font-size:11px; color:var(--color-text-muted,#9ca3af); font-variant-numeric:tabular-nums; }',
      '.ds-ab-grp--off { display:none; }',
      // The frame's columns wrap by min-width; below this width force a single
      // column in DOM order so the phone order never depends on wrapping.
      '@media (max-width:1000px) {',
      '  .ds-sheet .cs-row { flex-direction:column; }',
      '  .ds-sheet .cs-row > .cs-col { flex:none !important; width:100%; }',
      '}',
      '@media (max-width:760px) { .cs-id-orig { grid-template-columns:repeat(2,minmax(0,1fr)); } }',
      '@media (max-width:640px) {',
      '  .cs-vitals { grid-template-columns:repeat(3,minmax(0,1fr)); }',
      '  .cs-vitals .cs-vit:first-child { grid-column:1 / -1; }',
      '}',
      '@media (max-width:480px) {',
      '  .cs-id { flex-direction:column; align-items:stretch; gap:20px; }',
      '  .cs-port, .cs-portrait { width:96px; }',
      '  .cs-portrait { height:96px; }',
      '}',
      // ── Bars (stamina, heroic resource) ──
      '.cs-bar-wrap { display:flex; flex-direction:column; gap:4px; }',
      '.cs-bar-label { display:flex; justify-content:space-between; align-items:baseline; font-size:13px; font-weight:600; color:var(--color-text-body,#374151); }',
      '.cs-bar-value { font-variant-numeric:tabular-nums; color:var(--color-text-primary,#111827); }',
      '.cs-bar { position:relative; height:10px; background:var(--color-bg-tertiary,#f3f4f6); border-radius:9999px; overflow:hidden; }',
      '.cs-bar-fill { height:100%; background:linear-gradient(90deg,#059669,#10b981); border-radius:9999px; transition:width 200ms ease; }',
      '.cs-bar-fill.cs-bar-danger { background:#dc2626; }',
      '.cs-bar-fill.cs-bar-accent { background:var(--color-accent,#6366f1); }',
      '.cs-bar-threshold { position:absolute; top:-2px; bottom:-2px; width:2px; background:var(--color-text-muted,#9ca3af); }',
      '.cs-bar-sub { font-size:11px; color:var(--color-text-muted,#9ca3af); }',
      // ── Chips ──
      '.cs-chip-row { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }',
      '.cs-chip-row:first-child { margin-top:0; }',
      '.cs-chip { display:inline-flex; flex-direction:column; padding:6px 10px; border-radius:8px; background:var(--color-bg-tertiary,#f3f4f6); min-width:0; }',
      '.cs-chip-label { font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-secondary,#6b7280); }',
      '.cs-chip-value { font-size:14px; font-weight:600; color:var(--color-text-primary,#111827); font-variant-numeric:tabular-nums; }',
      '.cs-chip-pill { display:inline-flex; flex-direction:row; align-items:center; padding:2px 10px; border-radius:9999px; font-size:12px; font-weight:500; background:rgba(var(--color-accent-rgb,99,102,241),0.1); color:var(--color-accent,#6366f1); }',
      '.cs-chip-warn { background:rgba(239,68,68,0.1); color:#b91c1c; }',
      // ── Characteristics ──
      '.cs-stat-row { display:grid; grid-template-columns:repeat(5,1fr); gap:6px; }',
      '.cs-stat { display:flex; flex-direction:column; align-items:center; gap:4px; padding:9px 3px; border-radius:9px; border:1px solid var(--color-border-light,#f3f4f6); background:var(--color-bg-primary,#f9fafb); }',
      '.cs-stat-label { font-size:9px; font-weight:600; text-transform:uppercase; letter-spacing:0.01em; color:var(--color-text-secondary,#6b7280); }',
      '.cs-stat-value { font-size:19px; font-weight:700; line-height:1; font-variant-numeric:tabular-nums; }',
      '.cs-stat-positive .cs-stat-value { color:#047857; }',
      '.cs-stat-negative .cs-stat-value { color:#b91c1c; }',
      '.cs-stat-zero .cs-stat-value { color:var(--color-text-secondary,#6b7280); }',
      // ── Damage ──
      '.cs-damage-row { display:flex; gap:10px; align-items:flex-start; padding:6px 0; border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.cs-damage-row:last-child { border-bottom:none; }',
      '.cs-damage-label { font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-secondary,#6b7280); width:100px; flex-shrink:0; padding-top:4px; }',
      '.cs-damage-list { display:flex; flex-wrap:wrap; gap:6px; flex:1; }',
      // ── Abilities: bare "Option D" master–detail (monochrome + one violet accent) ──
      '.ds-md { display:flex; gap:14px; align-items:flex-start; }',
      // master rail — a plain grouped list
      // capped scroll area so a long list (a full kit + every universal maneuver)
      // never shoves the detail pane down; x hidden, y auto.
      '.ds-rail { flex:0 0 218px; min-width:0; border:1px solid var(--color-border,#e5e7eb); border-radius:11px; overflow:hidden auto; max-height:none; background:var(--color-bg-primary,#f9fafb); }',
      // sticky filter (long lists only) — type to narrow the rows.
      '.ds-rail__tools { position:sticky; top:0; z-index:2; padding:8px; background:var(--color-bg-primary,#f9fafb); border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-rail__filter { width:100%; box-sizing:border-box; padding:6px 9px; border:1px solid var(--color-border,#e5e7eb); border-radius:7px; background:var(--color-bg-tertiary,#f3f4f6); color:var(--color-text-primary,#111827); font:inherit; font-size:12.5px; }',
      '.ds-rail__filter::placeholder { color:var(--color-text-muted,#9ca3af); }',
      '.ds-rail__filter:focus { outline:none; border-color:var(--color-accent,#a855f7); box-shadow:0 0 0 2px rgba(var(--color-accent-rgb,168,85,247),0.18); }',
      '.ds-rail__empty { padding:14px; text-align:center; font-size:12px; color:var(--color-text-muted,#9ca3af); }',
      // Group label is a collapse toggle button (caret + label + count). Given
      // a background/radius/heavier weight so it reads as a distinct SECTION
      // header rather than another row in the list.
      // the chevron itself is the "collapsible" affordance — sized and colored to
      // read as a control, not decorative text.
      // while filtering, force groups open so a match in a collapsed group shows;
      // rows that do not match and groups with zero matches are hidden.
      '.ds-ab-grp--filtering .ds-ab-grp__rows { display:block; }',
      '.ds-li--hidden { display:none; }',
      '.ds-ab-grp--empty { display:none; }',
      '.ds-ab-grp--off.ds-ab-grp--filtering:not(.ds-ab-grp--empty) { display:block; }',
      '.ds-li { display:flex; align-items:center; gap:8px; width:100%; text-align:left; padding:8px 13px; background:none; border:0; border-top:1px solid var(--color-border-light,#f3f4f6); font:inherit; font-size:13px; color:var(--color-text-secondary,#6b7280); cursor:pointer; transition:background 120ms ease, color 120ms ease; }',
      '.ds-li:hover { background:rgba(var(--color-accent-rgb,168,85,247),0.05); color:var(--color-text-primary,#111827); }',
      '.ds-li:focus-visible { outline:2px solid var(--color-accent,#a855f7); outline-offset:-2px; }',
      '.ds-li__nm { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',
      '.ds-li__c { margin-left:auto; flex:none; font-weight:600; font-size:12px; color:var(--color-text-muted,#9ca3af); font-variant-numeric:tabular-nums; }',
      '.ds-li--sel { color:var(--color-text-primary,#111827); font-weight:600; background:rgba(var(--color-accent-rgb,168,85,247),0.09); box-shadow:inset 2px 0 0 var(--color-accent,#a855f7); }',
      '.ds-li--sel .ds-li__c { color:var(--color-accent,#a855f7); }',
      '.ds-li--dim { color:var(--color-text-muted,#9ca3af); }',
      // detail pane
      '.ds-pane { flex:1; min-width:0; }',
      '.ds-pane__empty { border:1px dashed var(--color-border,#e5e7eb); border-radius:11px; padding:38px 20px; text-align:center; color:var(--color-text-muted,#9ca3af); }',
      '.ds-pane__empty-t { font-weight:700; font-size:14px; color:var(--color-text-secondary,#6b7280); margin-bottom:3px; }',
      '.ds-pane__empty-d { font-size:12.5px; }',
      '.ds-muted { color:var(--color-text-muted,#9ca3af); }',
      // the small BARE card (narrow — addresses "too wide"; whole card clickable)
      '.ds-card { max-width:420px; border:1px solid var(--color-border,#e5e7eb); border-radius:11px; background:var(--color-bg-primary,#f9fafb); padding:11px 14px; cursor:pointer; transition:transform 160ms cubic-bezier(.4,0,.2,1), box-shadow 160ms ease, border-color 160ms ease; }',
      '.ds-card:hover, .ds-card:focus-visible { transform:translateY(-3px); box-shadow:0 14px 30px -14px rgba(var(--color-accent-rgb,168,85,247),0.5); border-color:rgba(var(--color-accent-rgb,168,85,247),0.5); outline:none; }',
      '.ds-card__h { display:flex; align-items:center; gap:8px; margin-bottom:7px; }',
      '.ds-card__nm { font-size:15px; font-weight:700; color:var(--color-text-primary,#111827); }',
      '.ds-card__sig { flex:none; font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:#fff; background:var(--color-accent,#a855f7); padding:2px 7px; border-radius:9999px; }',
      '.ds-card__cost { margin-left:auto; flex:none; font-size:11px; font-weight:600; color:var(--color-text-secondary,#6b7280); }',
      '.ds-tr { display:flex; gap:11px; padding:3px 0; font-size:13px; line-height:1.45; }',
      '.ds-tr__b { flex:none; min-width:46px; font-weight:700; color:var(--color-text-muted,#9ca3af); font-variant-numeric:tabular-nums; }',
      '.ds-tr__t { color:var(--color-text-body,#374151); }',
      '.ds-card__line { display:flex; gap:10px; padding:3px 0; font-size:13px; color:var(--color-text-body,#374151); }',
      '.ds-card__k { flex:none; min-width:74px; font-weight:700; font-size:10px; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-muted,#9ca3af); padding-top:2px; }',
      '.ds-card__eff { font-size:13px; line-height:1.5; color:var(--color-text-body,#374151); padding:3px 0; }',
      '.ds-card__hint { font-size:11px; font-weight:600; color:var(--color-accent,#a855f7); margin-top:7px; opacity:0; transition:opacity 150ms ease; }',
      '.ds-card:hover .ds-card__hint, .ds-card:focus-visible .ds-card__hint { opacity:0.9; }',
      // the grown BIG card — two sections, width-constrained
      '.ds-big { max-width:520px; border:1px solid rgba(var(--color-accent-rgb,168,85,247),0.4); border-radius:12px; overflow:hidden; background:var(--color-bg-primary,#f9fafb); box-shadow:0 18px 44px -26px rgba(var(--color-accent-rgb,168,85,247),0.55); }',
      '.ds-big__h { display:flex; align-items:center; gap:9px; padding:11px 15px; background:linear-gradient(90deg,var(--color-accent,#a855f7),#7c3aed); color:#fff; cursor:pointer; }',
      '.ds-big__h:hover .ds-big__x { opacity:1; transform:scale(1.08); }',
      '.ds-big__x { transition:opacity 140ms ease, transform 140ms ease; }',
      '.ds-big__nm { font-size:16px; font-weight:800; }',
      '.ds-big__meta { margin-left:auto; font-size:11px; font-weight:700; opacity:0.92; }',
      '.ds-big__x { flex:none; background:none; border:0; color:#fff; opacity:0.8; cursor:pointer; font:inherit; font-size:13px; line-height:1; padding:2px 0 2px 4px; }',
      '.ds-big__x:hover { opacity:1; }',
      '.ds-big__sec { font-size:9px; font-weight:700; letter-spacing:0.07em; text-transform:uppercase; color:var(--color-text-muted,#9ca3af); background:var(--color-bg-tertiary,#f3f4f6); padding:7px 15px; border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__sec--for { border-top:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__n { color:var(--color-accent,#a855f7); margin-right:5px; }',
      '.ds-big__kw { display:flex; flex-wrap:wrap; gap:6px; padding:10px 15px; border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__kw span { font-size:9px; text-transform:uppercase; letter-spacing:0.03em; background:var(--color-bg-tertiary,#f3f4f6); border:1px solid var(--color-border-light,#f3f4f6); color:var(--color-text-secondary,#6b7280); padding:2px 8px; border-radius:9999px; }',
      '.ds-big__stats { display:flex; border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__stat { flex:1; padding:8px 15px; border-right:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__stat:last-child { border-right:0; }',
      '.ds-big__sk { display:block; font-size:9px; text-transform:uppercase; letter-spacing:0.04em; color:var(--color-text-muted,#9ca3af); }',
      '.ds-big__sv { display:block; font-weight:700; font-size:12.5px; color:var(--color-text-primary,#111827); margin-top:1px; }',
      '.ds-big__flavor { padding:9px 15px; font-size:12.5px; font-style:italic; line-height:1.5; color:var(--color-text-secondary,#6b7280); border-bottom:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__ladder { display:flex; flex-direction:column; }',
      '.ds-big__tier { display:flex; gap:12px; align-items:flex-start; padding:8px 15px; font-size:13px; line-height:1.5; border-top:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__tier--t1 { box-shadow:inset 3px 0 0 rgba(var(--color-accent-rgb,168,85,247),0.35); }',
      '.ds-big__tier--t2 { box-shadow:inset 3px 0 0 rgba(var(--color-accent-rgb,168,85,247),0.6); }',
      '.ds-big__tier--t3 { box-shadow:inset 3px 0 0 var(--color-accent,#a855f7); }',
      '.ds-big__tb { flex:none; min-width:48px; font-weight:700; color:var(--color-text-muted,#9ca3af); font-variant-numeric:tabular-nums; }',
      '.ds-big__tt { color:var(--color-text-body,#374151); }',
      '.ds-big__block { padding:9px 15px; font-size:12.5px; line-height:1.5; color:var(--color-text-body,#374151); border-top:1px solid var(--color-border-light,#f3f4f6); }',
      '.ds-big__block-k { font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-accent,#a855f7); margin-right:6px; }',
      // section ② — "For <hero>" computed odds
      '.ds-for { padding:11px 15px 14px; background:rgba(var(--color-accent-rgb,168,85,247),0.06); }',
      '.ds-for__roll { font-size:13px; color:var(--color-text-body,#374151); margin-bottom:9px; }',
      '.ds-for__roll b { color:var(--color-text-primary,#111827); }',
      '.ds-for__tier { font-weight:800; color:var(--color-accent,#a855f7); }',
      '.ds-for__bar { display:flex; height:9px; border-radius:9999px; overflow:hidden; background:var(--color-bg-tertiary,#f3f4f6); margin-bottom:7px; }',
      '.ds-for__bar i { display:block; height:100%; }',
      '.ds-for__o1 { background:rgba(var(--color-accent-rgb,168,85,247),0.32); }',
      '.ds-for__o2 { background:rgba(var(--color-accent-rgb,168,85,247),0.6); }',
      '.ds-for__o3 { background:var(--color-accent,#a855f7); }',
      '.ds-for__key { display:flex; gap:14px; font-size:11px; color:var(--color-text-secondary,#6b7280); }',
      '.ds-for__key b { color:var(--color-text-primary,#111827); }',
      '.ds-sw { display:inline-block; width:8px; height:8px; border-radius:2px; margin-right:5px; vertical-align:middle; }',
      '.ds-sw--1 { background:rgba(var(--color-accent-rgb,168,85,247),0.32); }',
      '.ds-sw--2 { background:rgba(var(--color-accent-rgb,168,85,247),0.6); }',
      '.ds-sw--3 { background:var(--color-accent,#a855f7); }',
      '.ds-for__sub { font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-muted,#9ca3af); margin:10px 0 4px; }',
      // responsive — stack the rail above the pane; cards fill width (tap reveals below)
      '@media (max-width:680px) {',
      '  .ds-md { flex-direction:column; }',
      '  .ds-rail { flex:1 1 auto; width:100%; }',
      '  .ds-card, .ds-big { max-width:none; }',
      '}',
      // ── Tags ──
      '.cs-tag { display:inline-block; padding:1px 8px; border-radius:9999px; font-size:11px; font-weight:500; background:var(--color-bg-tertiary,#f3f4f6); color:var(--color-text-secondary,#6b7280); }',
      '.cs-tag-level { background:rgba(var(--color-accent-rgb,99,102,241),0.1); color:var(--color-accent,#6366f1); }',
      // ── Features ──
      '.cs-feature-group { margin-top:12px; }',
      '.cs-feature-group:first-child { margin-top:0; }',
      '.cs-feature-group-title { font-size:13px; font-weight:600; color:var(--color-text-secondary,#6b7280); margin:0 0 8px; text-transform:uppercase; letter-spacing:0.05em; }',
      '.cs-feature-list { display:flex; flex-direction:column; gap:8px; }',
      '.cs-feature { background:var(--color-bg-primary,#f9fafb); border:1px solid var(--color-border-light,#f3f4f6); border-radius:8px; padding:0; overflow:hidden; }',
      '.cs-feature-header { display:flex; align-items:center; gap:8px; margin-bottom:4px; }',
      '.cs-feature-name { font-weight:600; font-size:14px; }',
      '.cs-feature-source { font-size:12px; color:var(--color-text-muted,#9ca3af); margin-bottom:4px; }',
      '.cs-feature-desc { font-size:13px; line-height:1.55; color:var(--color-text-body,#374151); padding:0 12px 11px; max-height:260px; overflow-y:auto; }',
      // native <details> feature accordion — collapses a long feature list, no JS.
      '.cs-feature__sum { display:flex; align-items:center; gap:8px; padding:10px 12px; cursor:pointer; list-style:none; }',
      '.cs-feature__sum::-webkit-details-marker { display:none; }',
      '.cs-feature__sum:hover { background:rgba(var(--color-accent-rgb,168,85,247),0.05); }',
      '.cs-feature__sum:focus-visible { outline:2px solid var(--color-accent,#a855f7); outline-offset:-2px; }',
      '.cs-feature__caret { margin-left:auto; font-size:9px; color:var(--color-text-muted,#9ca3af); transition:transform 160ms ease; }',
      '.cs-feature[open] .cs-feature__caret { transform:rotate(180deg); color:var(--color-accent,#a855f7); }',
      '.cs-feature--flat { padding:10px 12px; display:flex; align-items:center; gap:8px; }',
      // ── Inventory ──
      '.cs-inventory-list { list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:6px; }',
      '.cs-inventory-item { padding:8px 10px; background:var(--color-bg-primary,#f9fafb); border-radius:6px; font-size:13px; }',
      '.cs-inventory-link { color:var(--color-accent,#6366f1); text-decoration:none; }',
      '.cs-inventory-link:hover { text-decoration:underline; }',
      // ── Background (teaser in the box) ──
      '.cs-bg__teaser { font-size:13px; line-height:1.6; color:var(--color-text-secondary,#6b7280); margin:0 0 10px; }',
      '.cs-bg__read { display:inline-flex; align-items:center; gap:5px; background:none; border:0; padding:0; cursor:pointer; font:inherit; font-size:13px; font-weight:600; color:var(--color-accent,#6366f1); }',
      '.cs-bg__read:hover { text-decoration:underline; }',
      // ── Background reading view (overlay) — typeset lore page, theme-aware ──
      '.cs-overlay__panel--reading { max-width:min(96vw,1080px); width:100%; max-height:94vh; min-height:min(88vh,600px); padding:44px clamp(24px,7vw,110px) 56px; background:radial-gradient(120% 80% at 50% 0%,#fbf7ee,#f1e9db); border:1px solid #e7ddc7; color:#2c271e; }',
      '.cs-overlay__panel--reading.cs-reading-dark { background:#16191f; border-color:#232831; color:#ece7da; }',
      '.cs-reading__back { display:inline-flex; align-items:center; gap:5px; background:none; border:0; padding:0; margin-bottom:16px; cursor:pointer; font:inherit; font-size:12px; font-weight:600; color:#7c3aed; }',
      '.cs-reading-dark .cs-reading__back { color:#bda6f4; }',
      '.cs-reading__eyebrow { font-size:11px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:#b0915c; text-align:center; }',
      '.cs-reading-dark .cs-reading__eyebrow { color:#cdb06b; }',
      '.cs-reading__title { font-family:Georgia,"Iowan Old Style","Times New Roman",serif; font-size:32px; font-weight:700; text-align:center; margin:4px 0 24px; color:#211c14; }',
      '.cs-reading-dark .cs-reading__title { color:#f7f1e3; }',
      '.cs-reading__body { font-family:Georgia,"Iowan Old Style","Times New Roman",serif; font-size:17px; line-height:1.95; max-width:600px; margin:0 auto; white-space:pre-wrap; overflow-wrap:anywhere; }',
      '.cs-reading__body::first-letter { float:left; font-family:Georgia,serif; font-weight:700; font-size:52px; line-height:0.72; padding:7px 10px 0 0; color:#7c3aed; }',
      '.cs-reading-dark .cs-reading__body::first-letter { color:#bda6f4; }',
      // ── Block slots: hidden while empty ──
      '.cs-slot:empty { display:none; }',
      // ── Empty / error ──
      '.cs-empty { text-align:center; padding:48px 16px; }',
      '.cs-empty-icon { width:48px; height:48px; border-radius:9999px; background:var(--color-bg-tertiary,#f3f4f6); display:inline-flex; align-items:center; justify-content:center; margin-bottom:12px; font-size:20px; color:var(--color-text-muted,#9ca3af); }',
      '.cs-empty-title { font-size:18px; font-weight:600; color:var(--color-text-primary,#111827); margin:0 0 4px; }',
      '.cs-empty-desc { font-size:14px; color:var(--color-text-secondary,#6b7280); max-width:24rem; margin:0 auto; }',
      // Muted placeholder shown by a section that has no data yet, so the
      // sheet always shows its full structure instead of collapsing.
      '.cs-placeholder { color:var(--color-text-muted,#9ca3af); font-size:13px; font-style:italic; padding:6px 2px; }',
      // ── Combat panel ──
      '.cs-cond-row { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }',
      '.cs-cond { display:inline-flex; align-items:center; padding:2px 9px; border-radius:9999px; font-size:11px; font-weight:600; background:var(--color-bg-tertiary,#f3f4f6); color:var(--color-text-secondary,#6b7280); }',
      '.cs-cond--danger { background:rgba(220,38,38,0.12); color:#dc2626; }',
      '.cs-cond--warn { background:rgba(217,119,6,0.14); color:#b45309; }',
      // Potency strip (weak / avg / strong thresholds).
      '.cs-pot-strip { display:flex; align-items:center; gap:10px; margin-top:10px; flex-wrap:wrap; }',
      '.cs-pot-strip__label { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-muted,#9ca3af); }',
      '.cs-pot { display:inline-flex; align-items:center; gap:5px; }',
      '.cs-pot__k { font-size:10px; text-transform:uppercase; letter-spacing:0.03em; color:var(--color-text-muted,#9ca3af); }',
      '.cs-pot__v { font-size:13px; font-weight:700; color:var(--color-text-primary,#111827); font-variant-numeric:tabular-nums; }',
      // ── Skills (grouped chips) ──
      '.cs-skill-grp { margin-top:10px; }',
      '.cs-skill-grp:first-child { margin-top:0; }',
      '.cs-skill-grp__label { font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--color-text-muted,#9ca3af); margin-bottom:5px; }',
      '.cs-skill-list { display:flex; flex-wrap:wrap; gap:5px; }',
      '.cs-skill { display:inline-block; padding:2px 9px; border-radius:9999px; font-size:11.5px; font-weight:500; background:rgba(var(--color-accent-rgb,168,85,247),0.10); color:var(--color-text-body,#374151); border:1px solid rgba(var(--color-accent-rgb,168,85,247),0.18); }',
      '.cs-skill--lang { background:var(--color-bg-tertiary,#f3f4f6); border-color:var(--color-border-light,#f3f4f6); color:var(--color-text-secondary,#6b7280); }',
      // generic definition tooltip (skill chips, ability-keyword badges) — cursor
      // affordance only; the floating card itself is .ds-tipbox (a real,
      // JS-positioned DOM node — see attachTooltips), not a CSS ::after popover,
      // so it can escape ancestor overflow:hidden and clamp to the viewport.
      '.ds-sheet [data-tip] { cursor:help; }',
      // Glossary refs (.ds-ref) ship their own CSS-only ::after popover from
      // reference-renderer.js (shared by other widgets — left alone there). On
      // the character sheet it is superseded by the same .ds-tipbox mechanism
      // (attachTooltips reads [data-ref-tip] too), so it's suppressed here —
      // otherwise both would show. Selector specificity wins regardless of
      // stylesheet injection order (two classes beat reference-renderer's one).
      '.ds-sheet .ds-ref:hover::after, .ds-sheet .ds-ref:focus-visible::after { content:none; }',
      '.ds-tipbox { box-sizing:border-box; position:fixed; z-index:9999; width:max-content; max-width:280px; white-space:normal; padding:8px 11px; border-radius:8px; font-size:11.5px; font-weight:500; line-height:1.45; color:#f1f5f9; background:#1e293b; border:1px solid rgba(var(--color-accent-rgb,168,85,247),0.45); box-shadow:0 10px 28px -8px rgba(0,0,0,0.55); pointer-events:none; opacity:0; visibility:hidden; }',
      '.ds-tipbox--measuring { left:-9999px; top:-9999px; }',
      '.ds-tipbox--visible { visibility:visible; opacity:1; }',
      // movement modes (Combat) — DM-relevant non-walk movement.
      '.cs-move-modes { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:10px; }',
      '.cs-move-mode { display:inline-block; padding:2px 9px; border-radius:9999px; font-size:11px; font-weight:600; background:rgba(var(--color-accent-rgb,168,85,247),0.12); color:var(--color-accent,#a855f7); }',
      // treasures (Inventory) — keyword line + quantity badge on the accordion.
      '.cs-treasure__qty { font-size:11px; font-weight:600; color:var(--color-text-muted,#9ca3af); margin-left:2px; }',
      '.cs-treasure__kws { padding:0 12px 6px; font-size:10px; text-transform:uppercase; letter-spacing:0.03em; color:var(--color-text-muted,#9ca3af); }',
      // ── Kit (stat box: damage tier mini-ladder + bonus chips) ──
      '.cs-kit-name { font-size:14px; font-weight:700; color:var(--color-text-primary,#111827); margin-bottom:8px; }',
      '.cs-kit-dmg { border:1px solid var(--color-border-light,#f3f4f6); border-radius:9px; overflow:hidden; margin-bottom:10px; }',
      '.cs-kit-dmg__head, .cs-kit-row { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 10px; font-size:12px; }',
      '.cs-kit-dmg__head { background:var(--color-bg-tertiary,#f3f4f6); font-size:9px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--color-text-muted,#9ca3af); }',
      '.cs-kit-row { border-top:1px solid var(--color-border-light,#f3f4f6); }',
      '.cs-kit-row__k { font-weight:600; color:var(--color-text-secondary,#6b7280); }',
      '.cs-kit-dist { font-weight:500; color:var(--color-text-muted,#9ca3af); font-size:11px; }',
      '.cs-kit-tiers, .cs-kit-tierhead { display:flex; gap:6px; }',
      '.cs-kit-tiers span, .cs-kit-tierhead span { display:inline-block; min-width:34px; text-align:center; font-variant-numeric:tabular-nums; }',
      '.cs-kit-tiers span { font-weight:700; color:var(--color-text-primary,#111827); }',
      // ── v3 GM Lore ──
      '.cs-gmlore { font-size:13px; line-height:1.6; color:var(--color-text-body,#374151); border-left:3px solid rgba(var(--color-accent-rgb,99,102,241),0.5); padding:4px 0 4px 12px; white-space:pre-line; }',
      // ── Mobile ──
      '@media (max-width:600px) {',
      '  .cs-stat-row { grid-template-columns:repeat(5,1fr); gap:4px; }',
      '  .cs-stat { padding:8px 4px; }',
      '  .cs-stat-value { font-size:18px; }',
      '  .cs-damage-row { flex-direction:column; gap:4px; }',
      '  .cs-damage-label { width:auto; padding-top:0; }',
      '}',
      // ── Motion / animation layer (entrance + ambient; reduce-motion aware) ──
      // See playEntrance for the JS-driven entrance animations (stamina-bar
      // fill, characteristic count-up, recovery-dot / heroic-pip reveal).
      // 1. Staggered box entrance (class + per-box delay set in playEntrance).
      '@keyframes ds-box-in { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:none; } }',
      '.ds-sheet .cs-box.ds-anim-in { animation:ds-box-in 380ms cubic-bezier(.2,.7,.2,1) both; }',
      // 2. Low-stamina danger pulse on the stamina bar.
      // (box-shadow would be clipped by .cs-bar overflow:hidden — pulse brightness instead)
      '@keyframes ds-pulse { 0%,100% { filter:brightness(1); } 50% { filter:brightness(1.35); } }',
      '.cs-bar-fill.cs-bar-danger { animation:ds-pulse 1.5s ease-in-out infinite; }',
      // 3. Heroic-resource accent shimmer.
      '@keyframes ds-shimmer { 0% { background-position:-120% 0; } 100% { background-position:220% 0; } }',
      '.cs-bar-fill.cs-bar-accent { background-image:linear-gradient(100deg,transparent 30%,rgba(255,255,255,0.38) 50%,transparent 70%); background-size:220% 100%; animation:ds-shimmer 2.8s linear infinite; }',
      // 4. Level-badge sheen sweep.
      '.cs-level-badge { position:relative; overflow:hidden; }',
      '.cs-level-badge::after { content:""; position:absolute; top:0; left:-60%; width:45%; height:100%; background:linear-gradient(100deg,transparent,rgba(255,255,255,0.55),transparent); transform:skewX(-18deg); animation:ds-sheen 4.5s ease-in-out infinite; }',
      '@keyframes ds-sheen { 0%,72% { left:-60%; } 100% { left:170%; } }',
      // 5. Stat-card hover lift + 6. portrait hover zoom.
      '.cs-stat { transition:transform 150ms ease, box-shadow 150ms ease, border-color 150ms ease; }',
      '.cs-stat:hover { transform:translateY(-2px); box-shadow:0 5px 14px -6px rgba(0,0,0,0.22); border-color:rgba(var(--color-accent-rgb,99,102,241),0.35); }',
      // Respect the OS reduce-motion setting: kill ambient + entrance motion.
      '@media (prefers-reduced-motion: reduce) {',
      '  .ds-sheet .cs-box.ds-anim-in { animation:none; }',
      '  .cs-bar-fill.cs-bar-danger, .cs-bar-fill.cs-bar-accent { animation:none; }',
      '  .cs-bar-fill.cs-bar-accent { background-image:none; }',
      '  .cs-level-badge::after { display:none; }',
      '  .cs-stat:hover { transform:none; box-shadow:none; }',
      '}'
    ].concat(PORTRAIT_MENU_CSS).join('\n');
    var style = document.createElement('style');
    style.id = 'ds-character-sheet-styles';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── Paper styles ─────────────────────────────────────────────────────

  // The default ("modern") style is a quiet page: no frames, hairlines between
  // the parts, the class as a heading and the lists beside the abilities. Every
  // other style keeps the one-line identity and its own frames. Q is replaced
  // by the selector for the quiet look, P by the one for the styles that are not.
  function quietLookCss() {
    var Q = '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style]))';
    var P = '[data-sheet][data-sheet-style]:not([data-sheet-style="modern"])';
    var hair = 'color-mix(in srgb,var(--paper-edge) 55%,transparent)';
    return [
      'Q .sh-id-l,P .sh-id-q { display:none; }',
      // Unfinished: red marks on what is still to choose, and a corner of tape.
      '[data-sheet] .sh-miss { color:var(--color-danger,#dc2626) !important;font-weight:600;border-radius:4px;outline:2px solid transparent;outline-offset:2px;text-decoration:none; }',
      '[data-sheet] a.sh-miss:hover { text-decoration:underline; }',
      '[data-sheet] .sh-miss-where { font-weight:500; }',
      '[data-sheet] .sh-idset-todo > .sh-miss { border-color:var(--color-danger,#dc2626) !important; }',
      '[data-sheet] .sh-idset-todo > .sh-miss :is(dt,dd,.sh-idpick) { color:var(--color-danger,#dc2626) !important; }',
      '[data-sheet] .sh-id.is-unfin { position:relative; }',
      '[data-sheet] .sh-id.is-unfin .sh-dprog { margin-top:44px; }',
      // On a narrow sheet the class line is the identity's first row, so it
      // keeps clear of the tape's corner instead of running under it.
      '[data-sheet] .sh-id.is-unfin .sh-idwho { padding-right:88px; }',
      '[data-sheet] .sh-unfin-c { position:absolute;top:0;right:0;width:104px;height:104px;overflow:hidden;pointer-events:none;z-index:1; }',
      '[data-sheet] .sh-unfin { pointer-events:auto;position:absolute;top:20px;right:-45px;width:150px;transform:rotate(45deg);padding:4px 0;border:0;cursor:pointer;font:800 calc(10.5px * var(--ts,1)) var(--paper-ui-font,sans-serif);letter-spacing:.1em;text-transform:uppercase;color:#fff;text-shadow:0 0 3px #000,0 0 1px #000;background:repeating-linear-gradient(-45deg,var(--color-danger,#dc2626) 0 8px,#1a1c23 8px 16px);box-shadow:0 1px 3px rgba(0,0,0,.35); }',
      '[data-sheet] .sh-unfin:focus-visible { outline:2px solid #fff;outline-offset:-4px; }',
      '@keyframes sh-miss-pulse { 0%,100% { outline-color:transparent;background-color:transparent; } 50% { outline-color:var(--color-danger,#dc2626);background-color:color-mix(in srgb,var(--color-danger,#dc2626) 14%,transparent); } }',
      '[data-sheet] .sh-id:has(.sh-unfin:is(:hover,:focus-visible)) .sh-miss,[data-sheet] .sh-miss.is-found { animation:sh-miss-pulse 1.1s ease-in-out infinite; }',
      '@media (prefers-reduced-motion:reduce) { [data-sheet] .sh-id:has(.sh-unfin:is(:hover,:focus-visible)) .sh-miss,[data-sheet] .sh-miss.is-found { animation:none;outline-color:var(--color-danger,#dc2626); } }',
      '[data-motion="calm"] [data-sheet] .sh-id:has(.sh-unfin:is(:hover,:focus-visible)) .sh-miss,[data-motion="calm"] [data-sheet] .sh-miss.is-found { animation:none;outline-color:var(--color-danger,#dc2626); }',
      '[data-sheet] .sh-idtodo { margin:6px 0 2px;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 16px;font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-idtodo-k { font-weight:600;color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-idtodo .sh-idpick { font-weight:600;color:var(--paper-accent); }',
      '[data-sheet] .sh-idhint { font-size:calc(12px * var(--ts)); }',
      '[data-sheet] .sh-rules { display:grid;gap:4px;margin:6px 0 2px; }',
      '[data-sheet] .sh-rules p { margin:0;font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-idnone { color:var(--paper-mute,var(--color-text-muted,#6b7280)); }',
      '[data-sheet] .sx-std { border-bottom:0; }',
      'P .sx-std > summary { display:none; }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet] .sh-idtodo .sh-idpick,[data-sheet] .sh-idchange { padding:12px 0; }',
      '}',
      'Q .paper.sh-sheet { border:0;background:none;box-shadow:none;padding:0;gap:18px; }',
      'Q :is(.sh-id,.sh-turn,.sh-band,.sh-sec.paper-pull,.sh-ledger) { border:0;border-radius:0;background:none;box-shadow:none; }',
      'Q .sh-head { padding:0;border:0;min-height:0; }',
      'Q .sh-head > .paper-kind,Q .sh-head:not(:has(> :not(.paper-kind))) { display:none; }',
      'Q .sh-sheet .paper-kind { color:var(--paper-mute); }',
      'Q .sh-id { padding:0 0 18px;border-bottom:1px solid var(--paper-edge); }',
      'Q .sh-idwho { margin:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 0;font:700 calc(24px * var(--ts))/1.2 var(--paper-font);letter-spacing:-.01em;color:var(--paper-ink);overflow-wrap:anywhere; }',
      'Q .sh-idlv { font-weight:500;color:var(--paper-ink-soft); }',
      // The rule between parts trails the part before it, so a wrapped line never starts with one.
      'Q .sh-idsub { font-weight:500;color:var(--paper-ink-soft); }',
      'Q :is(.sh-idcls,.sh-idsub):has(+ .sh-idsub) { margin-right:14px;padding-right:14px;border-right:1px solid var(--paper-edge); }',
      'Q .sh-idset { display:flex;flex-wrap:wrap;gap:8px 40px;margin:12px 0 0; }',
      'Q .sh-idset dt { font:600 calc(10px * var(--ts)) var(--paper-ui-font);letter-spacing:.1em;text-transform:uppercase;color:var(--paper-mute); }',
      'Q .sh-idset dd { margin:1px 0 0;font:600 calc(14.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink);overflow-wrap:anywhere; }',
      'Q .sh-idtodo { margin:12px 0 0; }',
      'Q .sh-idmore { margin-top:8px; }',
      'Q .sh-turn { padding:0 0 18px;border-bottom:1px solid var(--paper-edge);gap:12px; }',
      'Q .sh-turn .sh-num { font-size:calc(28px * var(--ts)); }',
      'Q .sh-pullbtn .sh-pull { margin-right:0; }',
      'Q .sh-body { gap:16px 56px;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);margin-top:4px; }',
      '@container sheet (min-width:820px) {',
      '  Q .sh-body { gap:26px 56px;grid-template-rows:repeat(4,auto) 1fr; }',
      '  Q .sh-col { display:contents; }',
      '  Q .sh-abs { grid-column:1;grid-row:1 / -1; }',
      '  Q .sh-col > :not(.sh-abs) { grid-column:2; }',
      '}',
      'Q .sh-abs { padding:0; }',
      'Q .sx-grp + .sx-grp { margin-top:20px; }',
      'Q .sx-h { padding-bottom:6px;border-bottom:1px solid var(--paper-edge);margin-bottom:0; }',
      'Q .sx-line,Q .sx-std { border-bottom:1px solid ' + hair + '; }',
      'Q .sx-grp > .ft:last-child,Q .sx-std .ft:last-child { border-bottom:0; }',
      'Q .sx-name { display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px; }',
      'Q .sx-cost { margin-left:0; }',
      'Q .sx-star { margin-right:-4px; }',
      'Q .sx-std > summary { min-height:44px;box-sizing:border-box;padding:11px 2px;font:500 calc(13.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft); }',
      'Q .sx-std-c { color:var(--paper-mute); }',
      'Q .sx-std > summary::after { content:"Show";transform:none;font:600 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-accent); }',
      'Q .sx-std.is-in > summary::after { content:"Hide";transform:none; }',
      'Q .sx-std.is-in > summary { border-bottom:1px solid ' + hair + '; }',
      'Q .sh-o1 > .paper-kind { display:block;padding-bottom:6px;border-bottom:1px solid var(--paper-edge); }',
      'Q .sh-chars { border-bottom:0;gap:0; }',
      'Q .sh-chars div { align-items:flex-start;padding:8px 0 0; }',
      'Q .sh-chars div+div { border-left:0; }',
      'Q .sh-chars b { font-size:calc(28px * var(--ts)); }',
      'Q .sh-sec.paper-pull { padding:0; }',
      'Q .sh-sec.paper-pull > .sh-pullbtn { padding-bottom:6px;border-bottom:1px solid var(--paper-edge);margin-bottom:8px; }',
      'Q .sh-ledger { border-top:1px solid var(--paper-edge); }',
      'Q .sh-ledger .paper-pull { border-bottom:1px solid ' + hair + '; }',
      // A part under the pointer, or with its panel open, gets a wash that reaches a little past its words instead of a raised card.
      'Q .paper-pull[data-sheet-section].is-pulled { background:var(--paper-under);box-shadow:0 0 0 8px var(--paper-under);border-radius:6px;transform:none; }',
      'Q .sh-ledger .paper-pull[data-sheet-section].is-pulled { box-shadow:-8px 0 0 var(--paper-under),8px 0 0 var(--paper-under);border-radius:0; }',
      '@media (hover:hover) {',
      '  Q .paper-pull[data-sheet-section]:hover { background:var(--paper-under);box-shadow:0 0 0 8px var(--paper-under);border-radius:6px;transform:none; }',
      '  Q .sh-ledger .paper-pull[data-sheet-section]:hover { box-shadow:-8px 0 0 var(--paper-under),8px 0 0 var(--paper-under);border-radius:0; }',
      '}',
      'Q .sh-foot { margin-top:8px; }',
      // Accent-filled buttons take the page's fill pair, so their words read
      // on whatever colour the campaign picked.
      'Q :is(.sh-edsave,.sh-tf-pri) { background:var(--color-accent-fill,var(--paper-accent));color:var(--color-accent-on-fill,var(--paper-on-accent)); }',
      // The respite box lies on the page colour, a step under the panel's card.
      'Q .sh-pg-bank { background:var(--color-bg-primary,transparent); }'
    ].map(function (r) { return r.replace(/Q /g, Q + ' ').replace(/P /g, P + ' '); });
  }

  // The dashboard's rules (see "The computer dashboard"). The sheet itself is
  // the container they measure, since the root can be wider than the sheet.
  // Shape comes from the shared style-kit tokens, colour from the --paper-*
  // tokens, so a kit or theme changes the boxes with the rest of the page.
  // Q is the quiet look; D opens the wide-sheet query and W the one wide
  // enough for the left column.
  function dashCss() {
    var Q = '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style]))';
    var hair = 'color-mix(in srgb,var(--paper-edge) 60%,transparent)';
    var edge = 'var(--shape-edge,1px) solid var(--paper-edge)';
    var box = 'background:var(--paper);border:' + edge + ';border-radius:var(--shape-r-panel,12px);box-shadow:var(--elev-resting,none);';
    var cap = 'font:600 calc(11px * var(--ts)) var(--paper-ui-font);letter-spacing:.07em;text-transform:uppercase;color:var(--paper-mute);';
    return [
      '[data-sheet] .sh-dq { display:none; }',
      '[data-sheet] :is(.sh-top,.sh-dgrid,.sh-dmain) { display:contents; }',
      'Q .sh-sheet { container:shdash / inline-size; }',
      '[data-sheet] .sh-sc { position:absolute;z-index:40;box-sizing:border-box;padding:14px 16px;background:var(--paper);color:var(--paper-ink-soft,var(--paper-ink));border:' + edge + ';border-radius:var(--shape-r-panel,12px);box-shadow:var(--elev-hover,0 8px 24px rgb(0 0 0 / .16));font:400 calc(14px * var(--ts))/1.45 var(--paper-ui-font);text-align:left; }',
      '[data-sheet] .sh-sc[data-move="grow"] { --mv-t:calc(var(--dur-everyday,120ms) * var(--mv-k,1)); }',
      '[data-sheet] .sh-sc.is-closing { opacity:0;transition:opacity 80ms var(--ease-in,ease-in); }',
      '[data-sheet] .sh-sc:focus { outline:none; }',
      '[data-sheet] .sh-sc-notch { position:absolute;top:-7px;left:var(--sc-notch,30px);width:12px;height:12px;background:var(--paper);border-left:' + edge + ';border-top:' + edge + ';transform:rotate(45deg); }',
      '[data-sheet] .sh-sc-h { margin:0;display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px; }',
      '[data-sheet] .sh-sc-h b { font:600 calc(16px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-sc-f { font:500 calc(13px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-sc-seg { display:inline-flex;margin-top:12px;border:' + edge + ';border-radius:var(--shape-r-ctl,8px);overflow:hidden; }',
      '[data-sheet] .sh-sc-seg button { min-height:36px;padding:6px 10px;border:0;border-left:' + edge + ';background:none;color:var(--paper-ink-soft,var(--paper-ink));font:500 calc(13px * var(--ts)) var(--paper-ui-font);cursor:pointer;transition:background-color var(--dur-micro) var(--ease-out); }',
      '[data-sheet] .sh-sc-seg button:first-child { border-left:0; }',
      '[data-sheet] .sh-sc-seg button:hover { background:var(--paper-under); }',
      '[data-sheet] .sh-sc-seg button[aria-pressed="true"] { background:color-mix(in srgb,var(--paper-accent) 12%,transparent);color:var(--paper-accent);font-weight:600; }',
      '[data-sheet] .sh-sc-seg button:focus-visible { outline:2px solid var(--paper-accent);outline-offset:-2px; }',
      '[data-sheet] .sh-sc-go { display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;margin-top:12px; }',
      '[data-sheet] .sh-sc-roll { min-height:40px;padding:8px 20px;border-radius:var(--shape-r-ctl,8px); }',
      '[data-sheet] .sh-sc-roll[aria-disabled="true"] { opacity:.6;cursor:default; }',
      '[data-sheet] .sh-sc-roll:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-sc-note { margin:0;font-size:calc(13px * var(--ts));color:var(--paper-mute); }',
      '[data-sheet] .sh-sc-note.is-res { font-weight:600;color:var(--paper-ink); }',
      '[data-sheet] .sh-sc-note.is-err { color:var(--paper-warn,var(--paper-neg)); }',
      '[data-sheet] .sh-sc hr { border:0;border-top:var(--shape-rule,1px) solid ' + hair + ';margin:12px 0 0; }',
      '[data-sheet] .sh-sc-body > p { margin:8px 0 0; }',
      '[data-sheet] .sh-sc-body > p:first-child { margin-top:6px; }',
      '[data-sheet] .sh-sc-body b { font-weight:600;color:var(--paper-ink); }',
      '[data-sheet] .sh-sc-src { display:grid;grid-template-columns:auto 1fr;gap:3px 14px;margin:10px 0 0;font-size:calc(13.5px * var(--ts)); }',
      '[data-sheet] .sh-sc-src dt { color:var(--paper-mute); }',
      '[data-sheet] .sh-sc-src dd { margin:0;color:var(--paper-ink-soft,var(--paper-ink)); }',
      // The number boxes, the strip and the fight row serve every width of the quiet look.
      // One box, used everywhere: a fact panel, filled and lifted a little. Pressing one opens its panel.
      'Q .sh-dbox { display:grid;align-content:center;gap:4px;min-width:0;padding:10px 4px 12px;text-align:center;' + box + 'color:var(--paper-ink);font:inherit;font-family:var(--paper-ui-font); }',
      'Q button.sh-dbox { cursor:pointer;transition:box-shadow var(--dur-micro) var(--ease-out),border-color var(--dur-micro) var(--ease-out); }',
      'Q button.sh-dbox:hover,Q button.sh-dbox[aria-expanded="true"] { box-shadow:var(--elev-hover,none);border-color:color-mix(in srgb,var(--paper-accent) 55%,var(--paper-edge)); }',
      'Q button.sh-dbox:active { box-shadow:inset 0 1px 3px rgb(0 0 0 / .18); }',
      // A number box opens its small card, which hangs under it over the row
      // below. The five that roll carry a quiet die.
      'Q .sh-dboxes { position:relative; }',
      'Q .sh-dstat { position:relative; }',
      'Q .sh-dstat[aria-expanded="true"] { border-color:var(--paper-accent);box-shadow:0 0 0 1px var(--paper-accent),var(--elev-hover,none); }',
      'Q .sh-ddie { position:absolute;right:8px;bottom:7px;font-size:calc(11px * var(--ts));line-height:1;color:var(--paper-mute); }',
      'Q .sh-dk { display:block;' + cap + 'letter-spacing:.06em; }',
      'Q .sh-dbig { display:block;font:700 calc(30px * var(--ts))/1.1 var(--paper-num-font);letter-spacing:-.02em;color:var(--paper-ink);overflow-wrap:anywhere; }',
      'Q .sh-dbig small { font-size:.5em;font-weight:500;letter-spacing:0;color:var(--paper-ink-soft); }',
      'Q .sh-dbig .sh-neg { color:var(--paper-neg); }',
      'Q .sh-dsub { display:block;font:400 calc(12.5px * var(--ts))/1.35 var(--paper-ui-font);color:var(--paper-mute); }',
      'Q .sh-dboxes { display:grid;gap:12px;grid-template-columns:auto minmax(280px,1fr);grid-template-areas:"chars stam" "combat stam";align-items:stretch; }',
      'Q .sh-dchars { grid-area:chars;display:grid;grid-template-columns:repeat(5,minmax(64px,88px));gap:8px; }',
      'Q .sh-dcombat { grid-area:combat;display:grid;grid-template-columns:repeat(auto-fit,minmax(64px,1fr));gap:8px; }',
      'Q .sh-dcombat .sh-dk { font-size:calc(10.5px * var(--ts));letter-spacing:.03em; }',
      'Q .sh-dcombat .sh-dbig { font-size:calc(24px * var(--ts)); }',
      'Q .sh-dcombat .sh-dwords .sh-dbig { font-size:calc(14px * var(--ts));letter-spacing:0; }',
      'Q .sh-dstam { grid-area:stam;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 20px;align-content:start;align-items:start;padding:10px 12px;text-align:left; }',
      'Q .sh-dstam-n .sh-dbig { font-size:calc(34px * var(--ts)); }',
      'Q .sh-drec { text-align:right; }',
      'Q .sh-drec .sh-dbig { font-size:calc(24px * var(--ts)); }',
      'Q .sh-ddots { display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;margin-top:4px; }',
      'Q .sh-ddots i { width:8px;height:8px;border-radius:50%;background:var(--paper-ink-soft); }',
      'Q .sh-ddots i.off { background:none;box-shadow:inset 0 0 0 1.5px var(--paper-edge); }',
      'Q .sh-dstam-b { grid-column:1 / -1;display:block; }',
      'Q .sh-dstam .sh-bar,Q .sh-dpin .sh-bar { display:block;height:8px;border-radius:999px;margin:6px 0 0;background:var(--paper-under);overflow:visible; }',
      'Q .sh-dstam .sh-bar span,Q .sh-dpin .sh-bar span { border-radius:999px; }',
      'Q .sh-dstam .sh-bar .t,Q .sh-dpin .sh-bar .t { border-radius:0 999px 999px 0; }',
      'Q .sh-dstam .sh-bar .w,Q .sh-dpin .sh-bar .w { top:-3px;bottom:-3px;width:2px;border-radius:1px; }',
      'Q .sh-tmp { font-weight:600;color:var(--paper-accent); }',
      'Q .sh-tmp[hidden] { display:none; }',
      'Q .sh-dsubs { display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 16px;margin-top:6px; }',
      'Q .sh-dunder { display:flex;flex-wrap:wrap;gap:12px; }',
      'Q .sh-dunder .sh-dbox { padding:10px 12px;text-align:left;align-content:start; }',
      'Q .sh-dunder .sh-dbig { font-size:calc(26px * var(--ts)); }',
      'Q .sh-dres { flex:0 1 124px; }',
      'Q .sh-dsurge { flex:0 1 136px; }',
      'Q .sh-dpot { flex:0 1 216px; }',
      'Q .sh-ddmg { flex:1 1 190px; }',
      'Q .sh-dcond { flex:.8 1 150px; }',
      'Q .sh-dpotv { display:grid;grid-template-columns:repeat(3,auto);justify-content:start;gap:2px 14px;margin-top:2px; }',
      'Q .sh-dpotv b { font:700 calc(20px * var(--ts))/1.2 var(--paper-num-font);color:var(--paper-ink); }',
      'Q .sh-dpotv span { grid-row:2;font:400 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      'Q .sh-dkv { display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:2px 0 0;font:400 calc(13.5px * var(--ts)) var(--paper-ui-font); }',
      'Q .sh-dkv dt { color:var(--paper-mute); }',
      'Q .sh-dkv dd { margin:0;font-weight:600;color:var(--paper-ink);overflow-wrap:anywhere; }',
      'Q .sh-dval { display:block;margin-top:2px;font:600 calc(16px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      // The pinned strip: Stamina and the resource stay in view once the boxes scroll off.
      'Q .sh-dpin { position:sticky;top:var(--sh-stick,0px);z-index:4;height:0;margin-bottom:-18px; }',
      'Q .sh-dpin-in { display:flex;align-items:center;gap:20px;height:var(--sh-pin-h,52px);margin:0 -12px;padding:0 12px;background:var(--paper);border:' + edge + ';border-top:0;border-radius:0 0 var(--shape-r-panel,12px) var(--shape-r-panel,12px);box-shadow:var(--elev-hover,none);font-family:var(--paper-ui-font);' +
        'opacity:0;transform:translateY(-100%);pointer-events:none;transition:transform var(--dur-micro) var(--ease-in),opacity var(--dur-micro) var(--ease-in); }',
      'Q .sh-sheet.is-pinned .sh-dpin-in { opacity:1;transform:none;transition:transform var(--dur-standard,200ms) var(--ease-out),opacity var(--dur-standard,200ms) var(--ease-out); }',
      'Q .sh-dpin-port { width:34px;height:34px;flex:none;overflow:hidden;border-radius:var(--shape-r-ctl,8px);border:' + edge + '; }',
      'Q .sh-dpin-port img { display:block;width:100%;height:100%;object-fit:cover; }',
      'Q .sh-dpin-who { min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 calc(15px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      'Q .sh-dpin-st { display:flex;align-items:center;gap:10px; }',
      'Q .sh-dpin-st .sh-bar { width:140px;margin:0; }',
      'Q .sh-dpin-v { white-space:nowrap;font:700 calc(15px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      'Q .sh-dpin-v small { font-size:calc(12.5px * var(--ts));font-weight:500;color:var(--paper-ink-soft); }',
      'Q .sh-dpin .sh-dk { display:inline;margin-right:6px; }',
      'Q .sh-dpin-rec { margin-left:auto; }',
      // The strip can be pressed, so it is out of reach until it shows.
      'Q .sh-sheet:not(.is-pinned) .sh-dpin-in { visibility:hidden; }',
      'Q .sh-sheet.is-pinned .sh-dpin-in { pointer-events:auto; }',
      'Q .sh-dpin-v { position:relative; }',
      'Q .sh-dpin .sh-vt-pop { white-space:normal; }',
      // A condition, tapped on or off.
      '[data-sheet] .sh-cond { position:relative; }',
      '[data-sheet] .sh-cndgo { min-height:32px;margin-left:10px;cursor:pointer; }',
      '[data-sheet] .sh-cdp { display:flex;flex-wrap:wrap;gap:8px;margin-top:12px; }',
      '[data-sheet] .sh-cdb { min-height:40px;padding:6px 12px;border:' + edge + ';border-radius:var(--shape-r-ctl,8px);background:none;color:var(--paper-ink);font:500 calc(13.5px * var(--ts)) var(--paper-ui-font);cursor:pointer;transition:background-color var(--dur-micro,120ms) var(--ease-out,ease-out); }',
      '[data-sheet] .sh-cdb:hover { background:var(--paper-under); }',
      '[data-sheet] .sh-cdb[aria-pressed="true"] { border-color:var(--paper-accent);background:color-mix(in srgb,var(--paper-accent) 14%,transparent);color:var(--paper-accent);font-weight:600; }',
      '[data-sheet] .sh-cdb:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-cdmore { margin:12px 0 0; }',
      'Q .sh-dunder { position:relative; }',
      // The whole box is the button; a mark on it stays pressable on top.
      'Q .sh-dcond { position:relative; }',
      'Q .sh-cdopen { display:block;width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer; }',
      'Q .sh-cdopen::after { content:"";position:absolute;inset:0;border-radius:inherit; }',
      'Q .sh-dcond > .cs-mk { justify-content:flex-start; }',
      'Q .sh-dcond > .cs-mk :is(.cs-mk-d,.sm-detail) { left:auto;right:0; }',
      'Q .sh-dcond:has(> .sh-cdopen:hover),Q .sh-dcond:has(> .sh-cdopen[aria-expanded="true"]) { box-shadow:var(--elev-hover,none);border-color:color-mix(in srgb,var(--paper-accent) 55%,var(--paper-edge)); }',
      'Q .sh-cdopen:focus-visible { outline:none; }',
      'Q .sh-dcond:has(> .sh-cdopen:focus-visible) { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-bookm { margin-left:5px;font-size:10px;font-weight:400;color:var(--paper-mute);vertical-align:1px; }',
      'Q .sh-dbox .sh-bookm { position:absolute;right:7px;bottom:7px;margin:0;line-height:1;letter-spacing:0; }',
      // Using an ability from its card: edge or bane, one button, and the tier it landed on.
      '[data-sheet] .sh-use { margin-top:12px; }',
      '[data-sheet] .sh-use .sh-sc-seg { margin-top:0; }',
      '[data-sheet] .sh-sc-go .sh-sc-roll { min-height:40px;padding:8px 20px;border-radius:var(--shape-r-ctl,8px); }',
      '[data-sheet] .sh-use-bare { min-height:40px; }',
      '[data-sheet] .sh-use .sh-link { min-height:32px;margin-left:6px;text-decoration:underline;text-underline-offset:3px;cursor:pointer; }',
      '[data-sheet] :is(.sh-dtier > div,.sx-tiers > .ds-tr).is-hit { margin-inline:-8px;padding-inline:8px;border-radius:var(--shape-r-tag,4px);background:color-mix(in srgb,var(--paper-accent) 16%,transparent);animation:sh-hit var(--dur-standard,200ms) var(--ease-out,ease-out); }',
      '@keyframes sh-hit { from { background-color:transparent; } }',
      '@media (pointer:coarse) { [data-sheet] :is(.sh-sc-seg button,.sh-cdb,.sh-sc-go .sh-sc-roll,.sh-use-bare) { min-height:44px; } [data-sheet] .sx-line [data-cs-fullcard] { min-height:44px;padding:0 8px 0 0; } }',
      // The picks' one line, shown only where the picks fold.
      '[data-sheet] .sh-idfold { display:none; }',
      '[data-sheet] .sh-idrest { display:contents; }',
      // A phone or narrow column: the portrait stands at the left with the class
      // line beside it, and the rest of the identity runs full width below.
      // The Editor tab on it replaces the quiet word under the traits.
      '@container shdash (max-width:819.98px) {',
      '  Q :is(.sh-turn,.sh-o1,.sh-o4).sh-fq { display:none; }',
      '  Q .sh-dpin { display:block; }',
      '  Q .sh-id { padding-bottom:0;border-bottom:0; }',
      '  Q .sh-idfold { display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:44px;margin-top:4px;padding:8px 0;border:0;background:none;cursor:pointer;text-align:left;font:400 calc(13.5px * var(--ts))/1.35 var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '  Q .sh-idfold > span { min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }',
      '  Q .sh-idfold > i { flex:none;color:var(--paper-mute);transition:transform var(--dur-standard,200ms) var(--ease-out); }',
      '  Q .sh-idfold[aria-expanded="true"] > i { transform:rotate(180deg); }',
      '  Q .sh-idfold[aria-expanded="true"] > span { white-space:normal; }',
      '  Q .sh-idfold[aria-expanded="false"] ~ .sh-idrest { display:none; }',
      '  Q .sh-idfold[aria-expanded="true"] ~ .sh-idrest { display:block;animation:sh-dunfold var(--dur-standard,200ms) var(--ease-out); }',
      '  Q .sh-top:has(.sh-idfold[aria-expanded="false"]) > .cs-notoken-under { display:none; }',
      '  Q .sh-dboxes { grid-template-columns:minmax(0,1fr);grid-template-areas:"stam" "chars" "combat"; }',
      '  Q .sh-dchars { grid-template-columns:repeat(5,minmax(0,1fr)); }',
      '  Q .sh-dchars .sh-dk { overflow:hidden;text-overflow:ellipsis;font-size:calc(clamp(9px,2.7cqi,11px) * var(--ts));letter-spacing:0; }',
      '  Q .sh-dchars .sh-dbig { font-size:calc(24px * var(--ts)); }',
      '  Q .sh-dcombat { grid-template-columns:repeat(auto-fit,minmax(58px,1fr)); }',
      '  Q .sh-dboxes :is(.sh-ddie,.sh-dbox .sh-bookm) { right:4px;bottom:4px;font-size:8px; }',
      '  Q .sh-dcombat .sh-dbox { padding-inline:2px; }',
      '  Q .sh-dcombat .sh-dk { font-size:calc(clamp(8.5px,2.5cqi,10.5px) * var(--ts));letter-spacing:0; }',
      '  Q .sh-dpotv { gap:2px 8px; }',
      '  Q .sh-sc-seg button { padding-inline:7px;white-space:nowrap; }',
      '  Q .sh-dcombat .sh-dbig { font-size:calc(20px * var(--ts)); }',
      '  Q .sh-dunder { display:grid;grid-template-columns:repeat(6,minmax(0,1fr)); }',
      '  Q .sh-dunder > .sh-dbox { grid-column:span 3; }',
      '  Q .sh-dunder > .sh-dcond { grid-column:1 / -1;order:-1; }',
      // What changed a number opens inside the page, whichever side its box is on.
      '  Q :is(.sh-dstam-n,.sh-dres) > .cs-mk { left:0;max-width:none;pointer-events:none; }',
      '  Q :is(.sh-dstam-n,.sh-dres) > .cs-mk > * { pointer-events:auto; }',
      '  Q :is(.sh-dstam-n,.sh-dres,.sh-dcond) > .cs-mk :is(.cs-mk-d,.sm-detail) { left:0;right:auto; }',
      '  Q .sh-drec > .cs-mk :is(.cs-mk-d,.sm-detail) { left:auto;right:0; }',
      '  Q .sh-drec > .cs-mk { left:auto;right:0;max-width:100%; }',
      '  Q .sh-dpin-in { gap:0;justify-content:space-between; }',
      '  Q :is(.sh-dpin-port,.sh-dpin-who) { display:none; }',
      '  Q .sh-dpin-v { display:block; }',
      '  Q .sh-dpin .sh-dk { display:block;margin:0;font-size:calc(9.5px * var(--ts));letter-spacing:.03em; }',
      '  Q .sh-dpin-st .sh-bar { width:112px;height:4px;margin-top:2px; }',
      '  Q .sh-dpin-rec { margin-left:0; }',
      '  Q .sh-top.has-port { position:relative;display:flex;flex-direction:column;gap:8px; }',
      '  Q .sh-top.has-port > .sh-id { order:1; }',
      '  Q .sh-top.has-port > .cs-notoken-under { order:2; }',
      '  Q .has-port .cs-notoken-line { max-width:none;margin:0; }',
      '  Q .has-port > .sh-dport { display:block;position:absolute;z-index:1;top:0;left:0;width:104px;height:104px;border-radius:var(--shape-r-panel,12px);background:var(--paper-under); }',
      '  Q .has-port .sh-idwho { box-sizing:border-box;min-height:104px;padding-left:120px;flex-direction:column;flex-wrap:nowrap;justify-content:center;align-items:flex-start;font-size:calc(clamp(18px,6.6cqi,24px) * var(--ts)); }',
      '  Q .has-port :is(.sh-idcls,.sh-idsub):has(+ .sh-idsub) { margin-right:0;padding-right:0;border-right:0; }',
      '  Q .has-port .sh-idsub { font-size:calc(17px * var(--ts)); }',
      // The words start under the tape's corner rather than beside it, which
      // would leave a long class name no room.
      '  Q .has-port .sh-id.is-unfin .sh-idwho { justify-content:flex-start;padding-top:36px;padding-right:44px; }',
      '  Q .has-port .sh-idmore > [data-cs-hero-editor] { display:none; }',
      '}',
      // The tab is drawn small on the small portrait; a finger gets 44px.
      '@media (pointer:coarse) { Q .sh-dport button.cs-edtab::before { content:"";position:absolute;inset:-12px -8px 0; } }',
      '@container shdash (min-width:820px) {',
      '  Q .sh-fq { display:none; }',
      '  Q .sh-dq { display:block; }',
      '  Q .sh-dboxes { display:grid; }',
      '  Q .sh-dunder { display:flex; }',
      // Header: portrait, the name as the heading, who they are as tags, progression at the right.
      // The progression floats at the right of the identity, so the origin
      // tags and traits run on under it instead of leaving the middle empty.
      '  Q .sh-top { display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-rows:auto 1fr;gap:8px 24px;align-items:start; }',
      '  Q .sh-top > .sh-id { display:block;grid-column:2;grid-row:1 / span 2;padding:0;border:0;min-width:0; }',
      '  Q .sh-id.is-unfin .sh-idwho { padding-right:0; }',
      '  Q .sh-dpicchg { justify-self:center;min-height:32px;padding:4px 2px;border:0;background:none;cursor:pointer;font:600 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-accent);text-underline-offset:3px; }',
      '  Q .sh-dpicchg:hover { text-decoration:underline; }',
      '  Q .cs-notoken-under { display:grid;justify-items:center;align-self:start; }',
      '  Q .cs-notoken-line { text-align:center;margin:0;max-width:13em;font:calc(11px * var(--ts))/1.35 var(--paper-ui-font);color:var(--paper-mute); }',
      '  Q .sh-dpicchg:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '  Q .sh-dport { position:relative;width:140px;height:140px;border-radius:var(--shape-r-panel,12px);overflow:hidden;border:' + edge + ';box-shadow:var(--elev-resting,none);background:var(--paper-under); }',
      '  Q .sh-dport .sh-port-ph { font-size:calc(34px * var(--ts)); }',
      '  Q .sh-dname { margin:0;font:700 calc(clamp(26px,3.4cqi,38px) * var(--ts))/1.1 var(--paper-head-font);letter-spacing:-.02em;color:var(--paper-ink);overflow-wrap:anywhere; }',
      '  Q .sh-idwho { margin:4px 0 0;font:600 calc(16px * var(--ts))/1.35 var(--paper-ui-font);letter-spacing:0;color:var(--paper-ink); }',
      '  Q .sh-idlv { font-weight:600;color:var(--paper-ink); }',
      '  Q .sh-idsub { font-weight:400;color:var(--paper-ink-soft); }',
      '  Q :is(.sh-idcls,.sh-idsub):has(+ .sh-idsub) { margin-right:0;padding-right:0;border-right:0; }',
      '  Q :is(.sh-idcls,.sh-idsub):has(+ .sh-idsub)::after { content:"\\00b7";margin:0 8px;font-weight:400;color:var(--paper-mute); }',
      '  Q :is(.sh-idset,.sh-idset-todo) { display:inline;margin:0; }',
      '  Q .sh-idset { margin-top:4px; }',
      '  Q :is(.sh-idset,.sh-idset-todo) > div { display:inline-flex;align-items:baseline;gap:8px;margin:8px 8px 0 0;vertical-align:top;padding:4px 10px;border:' + edge + ';border-radius:var(--shape-r-tag,4px);background:var(--paper); }',
      '  Q :is(.sh-idset,.sh-idset-todo) dt { font:500 calc(11px * var(--ts)) var(--paper-ui-font);letter-spacing:.06em;text-transform:uppercase;color:var(--paper-mute); }',
      '  Q :is(.sh-idset,.sh-idset-todo) dd { margin:0;font:600 calc(13px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-idset-todo > div { border-style:dashed;background:none; }',
      '  Q .sh-idset-todo dd { font-weight:500;color:var(--paper-accent); }',
      '  Q .sh-idset-todo .sh-idpick { font:inherit;color:inherit; }',
      '  Q .sh-idmore:empty { display:none; }',
      '  Q .sh-idmore { margin-top:0; }',
      '  Q .sh-tf { margin:-10px 0 16px; }',
      '  Q .sh-tf-tabrow { border-bottom:var(--shape-rule,1px) solid var(--paper-edge); }',
      '  Q .sh-tf-tab:not([aria-expanded="true"]) { border-bottom-color:transparent; }',
      // An open origin picker takes the full width, under the progression.
      '  Q .sh-id > .ag-fold { clear:right; }',
      // Ancestry traits read as one line under the tags: the label, the
      // traits, then the quiet word that changes them; its form opens below.
      '  Q .sh-traits { display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;margin-top:12px; }',
      '  Q .sh-traits .sh-trl { display:flex;flex-wrap:wrap;gap:4px 14px;font:500 calc(13.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-traits .sh-edwrap { display:contents; }',
      '  Q .sh-traits .sh-edhost { flex-basis:100%; }',
      '  Q .sh-traits .sh-edhost:empty { display:none; }',
      '  Q .sh-dprog { float:right;display:grid;gap:6px;justify-items:end;margin:0 0 12px 32px; }',
      '  Q .sh-dprog-b { border:0;background:none;padding:4px 6px;border-radius:var(--shape-r-ctl,8px);color:inherit;font:inherit;cursor:pointer;transition:background-color var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dprog-b:hover { background:var(--paper-under); }',
      '  Q .sh-dprog dl { display:flex;gap:20px;margin:0; }',
      '  Q .sh-dprog dl div { min-width:44px;text-align:center; }',
      '  Q .sh-dprog dt { ' + cap + 'font-weight:500;letter-spacing:.06em; }',
      '  Q .sh-dprog dd { margin:2px 0 0;font:700 calc(20px * var(--ts)) var(--paper-num-font);color:var(--paper-ink); }',
      '  Q .sh-dsync { margin:0;max-width:34ch;text-align:right;font:400 calc(12.5px * var(--ts))/1.4 var(--paper-ui-font);color:var(--paper-mute); }',
      '  Q :is(button.sh-dbox,.sh-dprog-b,.sh-dtab,[data-sheet-dock-tabs] > [role="tab"]):focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      // The left column beside one tabbed area.
      '  Q .sh-dgrid { display:block; }',
      '  Q .sh-drail { display:none; }',
      '  Q .sh-dmain { display:block;min-width:0; }',
      '  Q .sh-dcard { padding:14px 16px;' + box + '}',
      '  Q .sh-dh { display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:0 0 8px;padding-bottom:8px;border-bottom:var(--shape-rule,1px) solid ' + hair + ';font:600 calc(16px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-dh small { font:400 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute);text-align:right; }',
      '  Q .sh-dgrp { display:flex;justify-content:space-between;margin:12px 0 2px;' + cap + 'color:var(--paper-ink-soft); }',
      '  Q .sh-dgrp small { font-weight:500;letter-spacing:0;color:var(--paper-mute); }',
      '  Q .sh-drows { list-style:none;margin:0;padding:0; }',
      '  Q .sh-drows li { padding:4px 0;border-bottom:var(--shape-rule,1px) solid ' + hair + ';font:400 calc(14px * var(--ts))/1.45 var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-drows li:last-child { border-bottom:0; }',
      '  Q .sh-drows li span { display:block;font-size:calc(12.5px * var(--ts));color:var(--paper-mute); }',
      '  Q .sh-dpane .sh-drows { columns:2;column-gap:32px; }',
      '  Q .sh-dpane .sh-drows li { break-inside:avoid; }',
      '  Q .sh-dplain { margin:0;font:400 calc(14px * var(--ts))/1.45 var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-dmore { margin:10px 0 0; }',
      '  Q .sh-dmore .sh-link,Q .sh-dpane .sh-link { font-size:calc(13.5px * var(--ts));font-weight:500;text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--paper-accent) 40%,transparent);text-underline-offset:3px; }',
      '  Q .sh-dkit { margin:0; }',
      '  Q .sh-dkit div { display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:var(--shape-rule,1px) solid ' + hair + ';font:400 calc(14px * var(--ts)) var(--paper-ui-font); }',
      '  Q .sh-dkit dt { color:var(--paper-ink-soft); }',
      '  Q .sh-dkit dd { margin:0;font-weight:700;color:var(--paper-ink);text-align:right; }',
      '  Q .sh-dpane .sh-dkit { display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:0 24px;padding:0 8px; }',
      // Tabs: the open one is underlined in the accent. They stay in view under the pinned strip.
      '  Q .sh-dtabs { position:sticky;top:calc(var(--sh-stick,0px) + var(--sh-pin-h,52px));z-index:3;display:flex;flex-wrap:wrap;gap:0 28px;margin-top:20px;padding:0 8px;background:var(--color-bg-primary,var(--paper));border-bottom:var(--shape-rule,1px) solid var(--paper-edge); }',
      // The tabs, the filter row and the section text share one 8px inset, so the bar's tint never meets its first word.
      '  Q .sh-dtab { display:inline-flex;align-items:baseline;min-height:44px;margin-bottom:-1px;padding:12px 0 10px;border:0;border-bottom:2px solid transparent;background:none;cursor:pointer;font:600 calc(12px * var(--ts)) var(--paper-ui-font);letter-spacing:.09em;text-transform:uppercase;color:var(--paper-mute);transition:color var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dtab:hover { color:var(--paper-ink); }',
      '  Q .sh-dtab[aria-selected="true"] { color:var(--paper-accent);border-bottom-color:var(--paper-accent); }',
      '  Q .sh-dtab small { margin-left:5px;font-size:calc(11px * var(--ts));font-weight:500;letter-spacing:0;color:var(--paper-mute); }',
      '  Q .sh-dtab.sh-dnarrow { display:inline-flex; }',
      // The host's docked tabs wear the sheet's tab look, after a thin divider.
      '  Q .sh-dhost { display:contents; }',
      // Tighter with the host's tabs in, so the joined row fits one line at the sheet's usual width.
      '  Q .sh-dtabs:has(> .sh-dhost:not(:empty)) { column-gap:22px; }',
      '  Q .sh-dhost:not(:empty)::before { content:"";align-self:center;width:1px;height:18px;background:var(--paper-edge); }',
      '  Q .sh-dhost > [role="tab"] { display:inline-flex;align-items:baseline;min-height:44px;margin:0 0 -1px;padding:12px 0 10px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;cursor:pointer;font:600 calc(12px * var(--ts)) var(--paper-ui-font);letter-spacing:.09em;text-transform:uppercase;white-space:nowrap;color:var(--paper-mute);transition:color var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dhost > [role="tab"]:hover { color:var(--paper-ink); }',
      '  Q .sh-dhost > [role="tab"][aria-selected="true"] { color:var(--paper-accent);border-bottom-color:var(--paper-accent); }',
      '  Q .sh-dhost > [role="tab"][hidden] { display:none; }',
      '  Q .sh-dhost > [role="tab"] > :is(small,span) { margin-left:5px;font-size:calc(11px * var(--ts));font-weight:500;letter-spacing:0;color:var(--paper-mute); }',
      '  Q .sh-dhost > [role="tab"] > :is(small,span):empty { display:none; }',
      '  Q .sh-dmain:not([data-dtab="dock"]) > [data-sheet-dock-panes] { display:none; }',
      '  Q .sh-dmain > [data-sheet-dock-panes] { padding-top:8px;scroll-margin-top:110px; }',
      '  Q [data-sheet-dock-piece]:not([data-docked]),Q [data-sheet-dock-piece][data-docked] + .sh-dslotfb { display:none; }',
      '  Q .sh-dmain > .sh-body { display:block;margin-top:12px;scroll-margin-top:110px; }',
      '  Q .sh-dmain > .sh-body > .sh-col { display:block; }',
      '  Q .sh-dmain:not([data-dtab="abilities"]) > .sh-body { display:none; }',
      '  Q .sh-dpane { display:none;padding-top:8px;scroll-margin-top:110px; }',
      '  Q .sh-dmain:is([data-dtab="skills"]) > .sh-dpane[data-dpane="skills"],Q .sh-dmain[data-dtab="features"] > .sh-dpane[data-dpane="features"],' +
        'Q .sh-dmain[data-dtab="equipment"] > .sh-dpane[data-dpane="equipment"],Q .sh-dmain[data-dtab="story"] > .sh-dpane[data-dpane="story"] { display:block; }',
      '  Q .sh-dsec { margin:24px 0 0;padding:0 8px 6px;border-bottom:var(--shape-rule,1px) solid var(--paper-edge);font:600 calc(16px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-dpane > .sh-dsec:first-child,Q .sh-dpane > [data-cs-dkit]:first-child > .sh-dsec:first-child { margin-top:12px; }',
      '  Q .sh-dpara { margin:12px 8px 0;max-width:66ch;font:400 calc(14px * var(--ts))/1.5 var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '  Q .sh-dpane .sh-dmore { margin:10px 8px 0; }',
      // Abilities: a filter row, then one grid per action with its own columns, one line per ability.
      '  Q .sh-dabs [hidden] { display:none !important; }',
      '  Q .sh-dfilt { display:flex;flex-wrap:wrap;align-items:center;gap:0 18px;margin:0 0 4px;padding:0 8px; }',
      '  Q .sh-dmain :is(.sh-dabs, .sh-dpane) > .sh-empty { padding:0 8px; }',
      '  Q .sh-dfilt button { min-height:40px;padding:8px 0;border:0;background:none;cursor:pointer;font:400 calc(13.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft);text-underline-offset:6px; }',
      '  Q .sh-dfilt button:hover { color:var(--paper-ink);text-decoration:underline; }',
      '  Q .sh-dfilt button[aria-pressed="true"] { font-weight:600;color:var(--paper-accent);text-decoration:underline;text-decoration-thickness:2px; }',
      '  Q .sh-dfilt small { display:inline-block;margin-left:4px;font-size:calc(12px * var(--ts));font-weight:400;color:var(--paper-mute); }',
      '  Q .sh-dfilt .sh-dafford[hidden] { display:none; }',
      '  Q .sh-dfilt .sh-dafford { display:inline-flex;align-items:center;gap:8px;margin-left:auto;color:var(--paper-ink);text-decoration:none !important; }',
      '  Q .sh-dsw { position:relative;flex:none;width:30px;height:18px;border-radius:999px;background:var(--paper-mute);transition:background-color var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dsw::after { content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgb(0 0 0 / .3);transition:transform var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dafford[aria-checked="true"] .sh-dsw { background:var(--paper-accent); }',
      '  Q .sh-dafford[aria-checked="true"] .sh-dsw::after { transform:translateX(12px); }',
      '  Q .sh-dag { margin-top:16px; }',
      '  Q :is(.sh-dagh,.sh-dar) { display:grid;grid-template-columns:minmax(0,1.45fr) 100px minmax(0,.95fr) minmax(0,1.05fr) minmax(0,.9fr) 28px;column-gap:16px;align-items:center; }',
      '  Q .sh-dagh { align-items:end;padding:0 8px 6px;border-bottom:var(--shape-rule,1px) solid var(--paper-edge);' + cap + ' }',
      '  Q .sh-dcols { display:contents; }',
      '  Q .sh-dagh h3 { margin:0;font:600 calc(16px * var(--ts)) var(--paper-ui-font);letter-spacing:0;text-transform:none;color:var(--paper-ink); }',
      '  Q .sh-dagh h3 small { margin-left:6px;font-size:calc(12.5px * var(--ts));font-weight:400;color:var(--paper-mute); }',
      '  Q .sh-dtiers { grid-column:5 / 7;justify-self:end;padding-right:36px;white-space:nowrap;font-weight:500;font-size:calc(12px * var(--ts));letter-spacing:0;text-transform:none; }',
      '  Q .sh-dai { border-bottom:var(--shape-rule,1px) solid ' + hair + '; }',
      '  Q .sh-dar { width:100%;min-height:44px;row-gap:2px;padding:10px 8px;border:0;border-left:2px solid transparent;border-radius:var(--shape-r-ctl,8px);background:none;cursor:pointer;text-align:left;color:var(--paper-ink);font-family:var(--paper-ui-font);transition:background-color var(--dur-micro) var(--ease-out); }',
      '  Q .sh-dar:hover { background:var(--paper-under); }',
      '  Q .sh-dar:focus-visible { outline:2px solid var(--paper-accent);outline-offset:-2px; }',
      '  Q .sh-dan { font:600 calc(14.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink);overflow-wrap:anywhere; }',
      '  Q .sh-dac { white-space:nowrap;font-size:calc(13px * var(--ts));color:var(--paper-ink); }',
      '  Q .sh-dac.is-sig { color:var(--paper-ink-soft); }',
      '  Q :is(.sh-dad,.sh-dat) { font-size:calc(13.5px * var(--ts));color:var(--paper-ink-soft);overflow-wrap:anywhere; }',
      '  Q .sh-dadm { justify-self:end;min-width:0;font:700 calc(14.5px * var(--ts)) var(--paper-num-font);color:var(--paper-ink);text-align:right; }',
      '  Q .sh-dadm-n { white-space:nowrap; }',
      '  Q .sh-dadm small { display:block;font:400 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute);overflow-wrap:anywhere; }',
      '  Q .sh-dadm i { margin:0 3px;font-style:normal;font-weight:400;color:var(--paper-mute); }',
      '  Q .sh-dadm.is-none { font-weight:400;font-size:calc(13px * var(--ts));color:var(--paper-mute); }',
      '  Q .sh-dachev { justify-self:end;display:grid;color:var(--paper-mute);transition:transform var(--dur-standard,200ms) var(--ease-out); }',
      '  Q .sh-danote { grid-column:1 / 6;font-size:calc(13px * var(--ts));line-height:1.45;color:var(--paper-ink-soft); }',
      '  Q .sh-danote b { font-weight:600; }',
      '  Q .sh-dafrom { font-size:calc(12px * var(--ts));color:var(--paper-mute); }',
      '  Q .sh-dai.is-open > .sh-dar { border-left-color:var(--paper-accent);border-radius:0 var(--shape-r-ctl,8px) 0 0;background:color-mix(in srgb,var(--paper-accent) 7%,transparent); }',
      '  Q .sh-dai.is-open .sh-dachev { transform:rotate(180deg); }',
      // Costs more than the hero has: still readable, plainly second.
      '  Q .sh-dai.is-short :is(.sh-dan,.sh-dadm) { font-weight:500;color:var(--paper-ink-soft); }',
      '  Q .sh-dai.is-short :is(.sh-dad,.sh-dat,.sh-dac) { color:var(--paper-mute); }',
      '  Q .sh-dabs[data-dafford] .sh-dag:not(.is-all) .sh-dai.is-short:not(.is-open) { display:none; }',
      '  Q .sh-dcut { display:none;margin:0;padding:10px 8px;border-bottom:var(--shape-rule,1px) solid ' + hair + ';font:400 calc(13px * var(--ts))/1.7 var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '  Q .sh-dabs[data-dafford] .sh-dcut { display:block; }',
      '  Q .sh-dcut-lead { margin-right:10px;font-weight:600; }',
      '  Q .sh-dcut-nm { white-space:nowrap; }',
      '  Q .sh-dcut-nm b { font-weight:600; }',
      '  Q .sh-dsep { margin:0 4px 0 9px;color:var(--paper-mute); }',
      '  Q .sh-dcut .sh-link { margin-left:12px; }',
      '  Q .sh-dag.is-all .sh-dcut-names { display:none; }',
      '  Q :is(.sh-dcut,.sh-devery) .sh-link { font-size:calc(13px * var(--ts));font-weight:500;text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--paper-accent) 40%,transparent);text-underline-offset:3px; }',
      // The full card, unfolded under its row: the rules on the left, the hero's own numbers on the right.
      '  Q .sh-dacard { display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:8px 32px;padding:8px 20px 18px 18px;border-left:2px solid var(--paper-accent);background:color-mix(in srgb,var(--paper-accent) 4%,transparent);font:400 calc(14px * var(--ts))/1.5 var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-dai.is-open > .sh-dacard { animation:sh-dunfold var(--dur-standard,200ms) var(--ease-out); }',
      '  Q .sh-dacard.is-one { grid-template-columns:minmax(0,1fr); }',
      '  Q .sh-darules { min-width:0;max-width:72ch; }',
      '  Q .sh-dyou { align-self:start;padding:14px 16px;' + box + '}',
      '  Q .sh-dyou h4 { margin:0 0 8px;' + cap + 'color:var(--paper-accent); }',
      '  Q .sh-droll { margin:0;font:700 calc(16px * var(--ts)) var(--paper-num-font);color:var(--paper-ink); }',
      '  Q .sh-droll span { margin-left:6px;font:400 calc(13px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '  Q .sh-dodds { display:flex;gap:2px;height:8px;margin:10px 0 4px;overflow:hidden;border-radius:999px; }',
      '  Q .sh-dodds i { display:block;background:color-mix(in srgb,var(--paper-mute) 45%,transparent); }',
      '  Q .sh-dodds i:nth-child(2) { background:var(--paper-mute); }',
      '  Q .sh-dodds i:nth-child(3) { background:var(--paper-ink); }',
      '  Q .sh-dtier { margin:0; }',
      '  Q .sh-dtier div { display:grid;grid-template-columns:92px minmax(0,1fr);gap:0 12px;padding:6px 0;border-top:var(--shape-rule,1px) solid ' + hair + '; }',
      '  Q .sh-dtier dt { font-weight:600;color:var(--paper-ink-soft); }',
      '  Q .sh-dtier dt small { display:block;font-size:calc(12px * var(--ts));font-weight:400;color:var(--paper-mute); }',
      '  Q .sh-dtier dd { margin:0;font-weight:600;color:var(--paper-ink); }',
      '  Q .sh-dpay { margin:10px 0 0;font-size:calc(13px * var(--ts));color:var(--paper-ink-soft); }',
      '  Q .sh-dpay.is-short { color:var(--paper-ink); }',
      // Every hero's moves: one paragraph of names.
      '  Q .sh-devery { margin-top:24px; }',
      '  Q .sh-devery h3 { margin:0;padding:0 8px 6px;border-bottom:var(--shape-rule,1px) solid var(--paper-edge);font:600 calc(16px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-devery h3 small { margin-left:6px;font-size:calc(12.5px * var(--ts));font-weight:400;color:var(--paper-mute); }',
      '  Q .sh-devery p { margin:0;padding:12px 8px;font:400 calc(14px * var(--ts))/2 var(--paper-ui-font); }',
      '  Q .sh-devit { white-space:nowrap; }',
      '  Q .sh-devery .sh-link[aria-expanded="true"] { font-weight:600; }',
      '  Q .sh-devcard { margin-top:4px; }',
      '  Q .sh-devname { grid-column:1 / -1;margin:6px 0 0;font:600 calc(15px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '  Q .sh-dpane .sh-whence,Q .sh-dpane .sh-dnotes { padding:0 8px; }',
      '  Q .sh-dpane .sh-dnotes { margin-top:12px;border-top:1px solid color-mix(in srgb,var(--paper-edge) 60%,transparent);padding-top:12px; }',
      '  Q .sh-dpane .sh-orig { grid-template-columns:150px minmax(0,1fr) auto;align-items:baseline;padding:12px 0; }',
      '  Q .sh-dpane .sh-orig > .sh-k { grid-column:auto; }',
      '  Q .sh-dkitw { margin:0 0 8px; }',
      '  Q .sh-dkitw .sh-dplain { margin:0 0 8px;font-size:calc(13.5px * var(--ts));line-height:1.5; }',
      '  Q .sh-dkitw .sh-empty { margin:0 0 8px; }',
      '  Q .sh-dfoot { display:inline; }',
      '}',
      '@container shdash (min-width:1100px) {',
      '  Q .sh-dboxes { grid-template-columns:auto auto minmax(260px,1fr);grid-template-areas:"chars combat stam"; }',
      '  Q .sh-dchars { grid-template-columns:repeat(5,minmax(64px,80px)); }',
      '  Q .sh-dcombat { grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:minmax(60px,74px); }',
      '  Q .sh-dgrid { display:grid;grid-template-columns:264px minmax(0,1fr);gap:24px;align-items:start; }',
      '  Q .sh-drail { display:grid;gap:12px; }',
      '  Q .sh-dtab.sh-dnarrow { display:none; }',
      '  Q .sh-dmain[data-dtab="skills"] > .sh-body { display:block; }',
      '  Q .sh-dmain[data-dtab="skills"] > .sh-dpane[data-dpane="skills"] { display:none; }',
      '}',
      '@keyframes sh-dunfold { from { opacity:0;transform:translateY(-4px); } }',
      'html:is([data-motion="calm"],[data-motion="off"],[data-view-motion="calm"],[data-cz-reduce]) Q :is(.sh-dpin-in,.sh-dbox,.sh-dtab,.sh-dhost > [role="tab"],.sh-dprog-b,.sh-dar,.sh-dachev,.sh-dsw),html:is([data-motion="calm"],[data-motion="off"],[data-view-motion="calm"],[data-cz-reduce]) Q .sh-dsw::after { transition:none !important; }',
      'html:is([data-motion="calm"],[data-motion="off"],[data-view-motion="calm"],[data-cz-reduce]) Q .sh-dacard { animation:none !important; }',
      '@media (prefers-reduced-motion:reduce) { Q :is(.sh-dar,.sh-dachev,.sh-dsw),Q .sh-dsw::after { transition:none !important; } Q .sh-dacard { animation:none !important; } }'
    ].map(function (r) { return r.replace(/Q /g, Q + ' '); });
  }

  // The quiet look's heading ladder: a group or box heading sits a step up
  // the standard's type scale in the campaign's heading face (20 for an
  // ability group, 18 for a box), with room above it, and the rows under it
  // step down to reading weight, so size and weight part a heading from its
  // first row even where colour cannot. The other styles already set their
  // headings apart in small capitals. Last in the sheet's styles, so it
  // wins over the dashboard's own sizes.
  function headingCss() {
    var Q = '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style]))';
    return [
      'Q .sh-dag { margin-top:32px; }',
      'Q .sh-dagh { padding-bottom:8px; }',
      'Q :is(.sh-dagh,.sh-devery) h3 { font-size:calc(20px * var(--ts));font-weight:600;line-height:1.2; }',
      'Q :is(.sh-dagh,.sh-devery) h3 small { font-size:calc(13px * var(--ts)); }',
      'Q .sh-devery { margin-top:32px; }',
      'Q .sh-dan { font-size:calc(14px * var(--ts));font-weight:500; }',
      'Q .sh-dh { margin-bottom:10px;padding-bottom:10px;font-size:calc(18px * var(--ts)); }',
      'Q :is(.sh-drows li,.sh-dplain,.sh-dkit dd) { color:var(--paper-ink-soft); }',
      'Q .sh-dkit dd { font-weight:600; }',
      // On a phone the group label is a heading, not a field label.
      'Q .sh-fq .sx-h .paper-kind { font:600 calc(18px * var(--ts))/1.2 var(--font-heading, var(--paper-ui-font));letter-spacing:0;text-transform:none;color:var(--paper-ink); }',
      'Q .sh-fq .sx-grp + .sx-grp { margin-top:28px; }',
      'Q .sh-fq .sx-name { font-weight:600;font-size:calc(14px * var(--ts)); }',
      // The small pop-ups lie above the sheet as its panels do: a finer edge
      // and a shadow that shows, and in the dark a lighter surface. The box a
      // panel came from keeps an accent edge while it is out.
      'Q :is(.sh-sc,.sh-vt-pop) { border-color:color-mix(in srgb,var(--paper-edge) 86%,rgb(17 24 39));box-shadow:0 2px 5px rgb(17 24 39 / .07),0 8px 20px rgb(17 24 39 / .18); }',
      'Q :is(.sh-sc,.sh-vt-pop):where(.dark *) { --paper:color-mix(in srgb,var(--color-card-bg,#1f2937) 93%,#fff);background:var(--paper);border-color:rgb(255 255 255 / .12);box-shadow:0 2px 5px rgb(0 0 0 / .3),0 8px 20px rgb(0 0 0 / .55); }',
      'Q :is(.paper-drawer,.sh-sc) .sh-chip:where(.dark *) { background:color-mix(in srgb,var(--paper) 86%,#fff); }',
      'Q .sh-dcard:has([data-sheet-open][aria-expanded="true"]) { border-color:var(--paper-accent); }'
    ].map(function (r) { return r.replace(/Q /g, Q + ' '); });
  }

  function injectPaperStyles() {
    if (document.getElementById('ds-character-sheet-paper-styles')) return;
    var css = [
      // Layout for the paper sheet: the .sh-* rules, read from the --paper-* tokens Chronicle derives from the sheet's style.
      // Everything is scoped under [data-sheet], so nothing outside the sheet changes. Chronicle owns the paper, the pulls, the panels and the motion.
      // Paper styles say "Pull out"; Modern and the screen styles say "Open".
      '[data-sheet]:is(:not([data-sheet-style]),[data-sheet-style="modern"],[data-sheet-style="starship"],[data-sheet-style="neon"],[data-sheet-style="runes"],[data-sheet-style="brass"]) .only-paper,' +
        '[data-sheet][data-sheet-style]:not([data-sheet-style="modern"]):not([data-sheet-style="starship"]):not([data-sheet-style="neon"]):not([data-sheet-style="runes"]):not([data-sheet-style="brass"]) .only-modern { display:none; }',
      '[data-sheet] .sh-k { font:600 calc(10px * var(--ts)) var(--paper-ui-font);letter-spacing:.1em;text-transform:uppercase;color:var(--paper-mute); }',
      '[data-sheet] .sh-link { border:0;background:none;padding:0;color:var(--paper-accent);font:600 calc(12.5px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .sh-link.sh-idsubopen { font:inherit;color:inherit;cursor:pointer;text-decoration:underline dotted;text-decoration-color:var(--paper-mute);text-underline-offset:3px; }',
      '[data-sheet] .sh-link:hover { text-decoration:underline; }',
      // Inline editors: a quiet word opens a plain form under it. Colours are
      // the sheet's own tokens with light fallbacks, so dark mode follows the
      // host.
      '[data-sheet] .sh-edwrap { display:block;margin:4px 0 0; }',
      '[data-sheet] .sh-ed { margin-top:8px;padding:2px 0 2px 12px;border-left:2px solid var(--paper-edge,#d1d5db);display:grid;gap:10px; }',
      '[data-sheet] .sh-edta,[data-sheet] .sh-edin { width:100%;box-sizing:border-box;font:inherit;color:var(--paper-ink,inherit);background:transparent;border:1px solid var(--paper-edge,#d1d5db);border-radius:6px;padding:8px 10px; }',
      '[data-sheet] .sh-edta { min-height:150px;line-height:1.5;resize:vertical; }',
      '[data-sheet] .sh-edta:focus-visible,[data-sheet] .sh-edin:focus-visible { outline:2px solid var(--paper-accent,#7c3aed);outline-offset:1px; }',
      '[data-sheet] .sh-edlist { max-height:280px;overflow:auto;display:grid;gap:8px; }',
      '[data-sheet] .sh-edset { border:0;padding:0;margin:0;min-width:0; }',
      '[data-sheet] .sh-chips { list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px; }',
      '[data-sheet] .sh-lchip { display:inline-flex;align-items:center;gap:4px;font-size:14px;color:var(--paper-ink,inherit);border:1px solid var(--paper-edge,#d1d5db);border-radius:999px;padding:2px 4px 2px 10px; }',
      '[data-sheet] .sh-lchip-x { font:inherit;font-size:12px;line-height:1;color:var(--paper-mute,#6b7280);background:transparent;border:0;border-radius:999px;padding:4px 6px;cursor:pointer; }',
      '[data-sheet] .sh-lchip-x:hover { color:var(--paper-ink,inherit); }',
      '[data-sheet] .sh-lchip-x:focus-visible { outline:2px solid var(--paper-accent,#7c3aed);outline-offset:1px; }',
      '[data-sheet] .sh-lang { display:grid;gap:8px; }',
      '[data-sheet] .sh-lang-box { position:relative; }',
      '[data-sheet] .sh-lang-list { list-style:none;margin:4px 0 0;padding:4px;position:absolute;left:0;right:0;z-index:5;background:var(--paper-bg, var(--color-card-bg, #fff));color:var(--paper-ink, var(--color-text-body, #111827));box-shadow:0 6px 20px rgba(0,0,0,.18);border:1px solid var(--paper-edge,#d1d5db);border-radius:6px;font-family:var(--paper-ui-font,inherit); }',
      '[data-sheet] .sh-lang-list[hidden] { display:none; }',
      '[data-sheet] .sh-lang-o { display:flex;justify-content:space-between;gap:12px;align-items:baseline;padding:6px 8px;border-radius:4px;cursor:pointer;color:var(--paper-ink,inherit); }',
      '[data-sheet] .sh-lang-o[aria-selected="true"] { background:rgb(var(--paper-hl,124 58 237) / .22); }',
      '[data-sheet] .sh-lang-g { font-size:12px;color:var(--paper-mute,#6b7280); }',
      '[data-sheet] .sh-edcols { display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:2px 12px; }',
      '[data-sheet] .sh-opt { display:flex;gap:8px;align-items:flex-start; }',
      '[data-sheet] .sh-opt input { margin-top:4px;accent-color:var(--paper-accent,#7c3aed); }',
      '[data-sheet] .sh-opt label { cursor:pointer;padding:2px 0; }',
      '[data-sheet] .sh-opt-d { display:block; }',
      // A free skill: the hint grey (readable, not faint) and a drawn tick the
      // size of a checkbox, so the row lines up with its neighbours.
      '[data-sheet] .sh-opt-given { color:var(--paper-mute); }',
      '[data-sheet] .sh-opt-given .sh-given-l { padding:2px 0; }',
      '[data-sheet] .sh-given-tick { flex:none;box-sizing:border-box;width:13px;height:13px;margin:4px 3px 0 4px;border:1px solid currentColor;border-radius:3px;position:relative; }',
      '[data-sheet] .sh-given-tick::after { content:"";position:absolute;left:3.5px;top:0.5px;width:3px;height:7px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg); }',
      '[data-sheet] .sh-given-note { margin:0; }',
      '[data-sheet] .sh-ed-bar { display:flex;gap:16px;align-items:center; }',
      // A long picker keeps its count and Save at the foot of what is in view;
      // the shadow covers the panel's own padding under it.
      '[data-sheet] .sh-ed-foot { position:sticky;bottom:0;z-index:1;display:grid;gap:6px;margin:0 -4px;padding:8px 4px 10px;background:var(--paper);border-top:1px solid var(--paper-edge,#d1d5db);box-shadow:0 48px 0 var(--paper); }',
      '[data-sheet] .sh-ed-left { margin:0;font:600 calc(13px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-miss-go { color:inherit;font:inherit;text-decoration:underline;cursor:pointer;padding:0;border:0;background:none; }',
      '[data-sheet] .sh-edsave { border:0;border-radius:6px;padding:8px 16px;font:600 calc(13px * var(--ts)) var(--paper-ui-font);background:var(--paper-accent,#7c3aed);color:var(--paper-on-accent,#fff);cursor:pointer; }',
      '[data-sheet] .sh-edsave:disabled { opacity:.45;cursor:not-allowed; }',
      '[data-sheet] .sh-ed-total { margin:0;font-weight:600; }',
      '[data-sheet] .sh-grants,[data-sheet] .sh-trl { list-style:none;margin:0;padding:0;display:grid;gap:4px; }',
      '[data-sheet] .sh-traits { margin-top:8px; }',
      '[data-sheet] .sh-win { margin-top:12px;max-width:560px; }',
      '[data-sheet] .sh-winrow { display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 12px;font:500 calc(12.5px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .sh-winlabel { color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-winwait { color:var(--paper-mute); }',
      '[data-sheet] .sh-win a.sh-link { text-decoration:none; }',
      '[data-sheet] .sh-win .sh-link:hover { text-decoration:underline;text-underline-offset:3px; }',
      '[data-sheet] .sh-win .sh-link:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-winbar { position:relative;height:3px;margin-top:6px;border-radius:2px;background:var(--paper-edge);overflow:hidden; }',
      '[data-sheet] .sh-winbar > span { position:absolute;inset:0 auto 0 0;border-radius:2px;background:var(--paper-accent); }',
      // The Progression panel. Shape and colour come from the sheet's tokens,
      // so every style dresses it; touch controls are 44 tall.
      '[data-sheet] :is(.sh-pg-lv,.sh-pg-row) { display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:12px;padding:10px 2px;border-bottom:1px solid color-mix(in srgb,var(--paper-edge) 70%,transparent); }',
      '[data-sheet] .sh-pg-lv { padding:6px 2px 0;border-bottom:0; }',
      '[data-sheet] .sh-pg-lv .sh-pg-ro { padding:0 2px; }',
      '[data-sheet] .sh-pg-lbl { min-width:0;display:grid; }',
      '[data-sheet] .sh-pg-lbl b { font:600 calc(15px * var(--ts))/1.2 var(--paper-head-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-pg-lbl small { font:400 calc(12.5px * var(--ts))/1.35 var(--paper-ui-font);color:var(--paper-mute);margin-top:2px; }',
      '[data-sheet] .sh-pg-lbl .sh-pg-ok { display:inline-flex;align-items:center;gap:4px;color:var(--paper-bar,#15803d);font-weight:600; }',
      '[data-sheet] .sh-pg-lbl .sh-pg-bad { color:var(--paper-neg,#b42318);font-weight:600; }',
      '[data-sheet] .sh-pg-note { margin:4px 2px 0;font:400 calc(12.5px * var(--ts))/1.4 var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .lf-grp > .sh-pg-note:last-child { margin-top:10px; }',
      '[data-sheet] .sh-pg-lv + .sh-pg-note { padding-bottom:12px;border-bottom:1px solid var(--paper-edge); }',
      '[data-sheet] .sh-pg-ctl { display:flex;align-items:center;gap:8px; }',
      '[data-sheet] :is(.sh-pg-ro,.sh-pg-val,.sh-pg-in) { font:700 calc(22px * var(--ts))/1 var(--paper-num-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-pg-ro { min-width:48px;text-align:right;padding:6px 2px; }',
      // The number and the box it turns into share one width, so pressing it
      // doesn't rewrap the hint beside it; both grow with the text size.
      '[data-sheet] .sh-pg-val { width:calc(64px * var(--ts,1));box-sizing:border-box;min-height:36px;padding:0 6px;border:0;border-radius:6px;background:none;cursor:text;text-align:center;' +
        'transition:background-color var(--dur-micro,120ms) var(--ease-out,ease-out); }',
      '[data-sheet] .sh-pg-val .num { display:inline-block; }',
      '@media (hover:hover) { [data-sheet] .sh-pg-val:hover { background:var(--paper-under); } [data-sheet] .sh-pg-add:hover { background:var(--paper-under); } }',
      '[data-sheet] .sh-pg-val:active { background:var(--paper-under); }',
      '[data-sheet] .sh-pg-in { width:calc(64px * var(--ts,1));min-height:36px;box-sizing:border-box;padding:0 6px;border:0;border-radius:6px;background:none;text-align:center;outline:none;caret-color:var(--paper-accent); }',
      '[data-sheet] .sh-pg-in:focus { outline:none;border-color:transparent;box-shadow:none; }',
      '[data-sheet] .sh-pg-cell { position:relative;display:inline-block; }',
      // The plus needs room to float in: a row with nothing beside its number
      // keeps that room always, and Victories keeps Add a victory's space
      // (hidden while the box is open), so opening the box never moves the row.
      '[data-sheet] .sh-pg-room { padding-right:46px; }',
      '[data-sheet] .sh-pg-ctl.is-open .sh-pg-add { visibility:hidden; }',
      '[data-sheet] .sh-pg-step { position:absolute;top:50%;z-index:2;width:44px;height:44px;margin-top:-22px;padding:0;border:1px solid transparent;border-radius:8px;cursor:pointer;' +
        'background:color-mix(in srgb,var(--paper-accent) 12%,color-mix(in srgb,var(--paper, var(--bg-primary,#fff)) 80%,transparent));color:var(--paper-accent);font:600 22px/1 var(--paper-ui-font);' +
        'transition:border-color var(--dur-micro,120ms) var(--ease-out,ease-out); }',
      '[data-sheet] .sh-pg-step[data-cs-pg-step="-1"] { right:calc(100% + 2px); }',
      '[data-sheet] .sh-pg-step[data-cs-pg-step="1"] { left:calc(100% + 2px); }',
      '@media (hover:hover) { [data-sheet] .sh-pg-step:hover { border-color:var(--paper-accent); } }',
      '[data-sheet] .sh-pg-step:active { border-color:var(--paper-accent); }',
      '[data-sheet] .sh-pg-row.is-err :is(.sh-pg-val,.sh-pg-in) { border-bottom:2px solid var(--paper-neg,#b42318); }',
      '[data-sheet] .sh-pg-add { min-height:36px;padding:0 12px;border:1px solid var(--paper-edge);border-radius:var(--shape-r-ctl,8px);background:transparent;color:var(--paper-ink);font:600 calc(13.5px * var(--ts)) var(--paper-ui-font);cursor:pointer;white-space:nowrap;' +
        'transition:background-color var(--dur-micro,120ms) var(--ease-out,ease-out),transform 200ms var(--ease-out,ease-out); }',
      '[data-sheet] :is(.sh-pg-add,.sh-pg-go):active { transform:scale(.96);transition-duration:60ms; }',
      '[data-sheet] :is(.sh-pg-add,.sh-pg-go)[aria-disabled="true"] { opacity:.45;cursor:default;transform:none; }',
      // A number stays readable while it counts across; it only stops taking presses.
      '[data-sheet] .sh-pg-val[aria-disabled="true"] { cursor:default;background:none;border-bottom-style:dashed;border-bottom-color:var(--paper-mute); }',
      '[data-sheet] :is(.sh-pg-val,.sh-pg-add,.sh-pg-go,.sh-pg-acts .sh-link):focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-pg-bank { margin:12px 0 4px;padding:12px 14px 14px;border:1px solid var(--paper-edge);border-radius:var(--shape-r-panel,12px);background:color-mix(in srgb,var(--paper-under) 45%,transparent); }',
      '[data-sheet] .sh-pg-bank-h { display:block;font:600 calc(15px * var(--ts))/1.2 var(--paper-head-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-pg-bank-p { margin:2px 0 8px;font:400 calc(13px * var(--ts))/1.4 var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-pg-eq { display:flex;flex-wrap:wrap;gap:6px 22px;margin:0 0 10px;font:700 calc(17px * var(--ts))/1.2 var(--paper-num-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-pg-eq > span[aria-hidden] { display:inline-flex;align-items:baseline;gap:6px; }',
      '[data-sheet] .sh-pg-eq i { font:600 calc(11px * var(--ts))/1 var(--paper-ui-font);font-style:normal;letter-spacing:.08em;text-transform:uppercase;color:var(--paper-mute);margin-right:2px; }',
      '[data-sheet] .sh-pg-eq em { font-style:normal;font-weight:400;color:var(--paper-mute); }',
      '[data-sheet] .sh-pg-none { margin:0;font:400 calc(13.5px * var(--ts))/1.4 var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-edsave.sh-pg-go { display:inline-flex;align-items:center;gap:8px;min-height:36px;transition:filter var(--dur-micro,120ms) var(--ease-out,ease-out),transform 200ms var(--ease-out,ease-out); }',
      '@media (hover:hover) { [data-sheet] .sh-edsave.sh-pg-go:not([aria-disabled="true"]):hover { filter:brightness(1.12); } }',
      '[data-sheet] .sh-pg-go[data-working] { opacity:1; }',
      '[data-sheet] .sh-pg-go[data-working]::before { content:"";width:13px;height:13px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sh-pg-spin .7s linear infinite; }',
      '@keyframes sh-pg-spin { to { transform:rotate(360deg); } }',
      'html[data-motion="off"] [data-sheet] .sh-pg-go[data-working]::before { animation:none; }',
      '@media (prefers-reduced-motion:reduce) { [data-sheet] .sh-pg-go[data-working]::before { animation:none; } [data-sheet] :is(.sh-pg-add,.sh-pg-go):active { transform:none; } }',
      '[data-sheet] .sh-pg-err { grid-column:1 / -1;margin:8px 0 2px;padding:9px 12px;border-radius:var(--shape-r-ctl,8px);border-left:3px solid var(--paper-neg,#b42318);' +
        'background:color-mix(in srgb,var(--paper-neg,#b42318) 12%,transparent);color:var(--paper-neg,#b42318);font:400 calc(13px * var(--ts))/1.45 var(--paper-ui-font); }',
      '[data-sheet] .sh-pg-err b { font-weight:700; }',
      '[data-sheet] .sh-pg-acts { display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:4px; }',
      '[data-sheet] .sh-pg-acts .sh-link { min-height:32px;color:inherit;font-size:calc(13px * var(--ts));text-decoration:underline;text-underline-offset:3px;cursor:pointer; }',
      '[data-sheet] .sh-pg-foot { margin:14px 0 0;padding-top:12px;border-top:1px solid var(--paper-edge);display:grid;gap:4px; }',
      '[data-sheet] .sh-pg-foot p { margin:0;display:flex;gap:7px;align-items:flex-start;font:400 calc(12.5px * var(--ts))/1.4 var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-pg-foot i { margin-top:3px;font-size:.9em; }',
      '@media (pointer:coarse),(max-width:760px) { [data-sheet] :is(.sh-pg-val,.sh-pg-in,.sh-pg-add,.sh-edsave.sh-pg-go,.sh-pg-acts .sh-link) { min-height:44px; } }',
      '@media (pointer:coarse) { [data-sheet] .sh-opt label,[data-sheet] .sh-opt-given .sh-given-l,[data-sheet] .sh-edopen,[data-sheet] .sh-ed .sh-link { padding:10px 0; } [data-sheet] .sh-edsave { min-height:44px; } }',
      '[data-sheet] .sh-chip { display:inline-flex;align-items:center;gap:4px;border:1px solid var(--paper-edge);border-radius:999px;padding:1px 9px;font:600 calc(11px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft);background:rgb(var(--paper-hl) / calc(.3 * var(--hlk))); }',
      '[data-sheet] .num { font-variant-numeric:tabular-nums; }',
      // A layer's struck old value, and the names of the layers on the hero.
      '[data-sheet] .sh-was { color:var(--paper-mute);font-weight:400;text-decoration-thickness:1px;margin-right:2px; }',
      '[data-sheet] .sh-sr { position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap; }',
      '[data-sheet] .sh-layers { display:inline-flex;gap:6px;flex-wrap:wrap; }',
      '[data-sheet] .sh-layer { display:inline-flex;align-items:center;border:1px solid var(--paper-accent);color:var(--paper-accent);border-radius:999px;padding:0 8px;font:600 calc(11px * var(--ts))/18px var(--paper-ui-font);max-width:100%;overflow-wrap:anywhere; }',
      '[data-sheet] .sh-layer-sm { font-size:calc(10px * var(--ts));line-height:16px;padding:0 6px;vertical-align:1px; }',
      // The Director's preview is drawn in the sheet's warning colour, which
      // the player never sees on a layer; a pushed layer keeps the accent.
      '[data-sheet] .sh-was-pv { color:var(--paper-warn, #b45309);text-decoration-color:var(--paper-warn, #b45309);text-decoration-thickness:2px; }',
      '[data-sheet] .sh-layer-pv { border-style:dashed;border-color:var(--paper-warn, #b45309);color:var(--paper-warn, #b45309); }',
      // The standard's tab weight: small capitals over a hairline, with a line
      // up its right side that runs on down the drawer's side when it opens,
      // so the drawer hangs from the tab. The dashboard runs the hairline the
      // full width, closing the header; elsewhere the identity has its own
      // rule above, so the line stays under the tab.
      '[data-sheet] .sh-tf { margin:0 0 12px; }',
      '[data-sheet] .sh-tf-tabrow { display:flex;justify-content:flex-end; }',
      '[data-sheet] .sh-tf-tab { display:inline-flex;align-items:center;min-height:32px;margin-bottom:-1px;padding:8px 10px 6px 0;border:0;border-right:var(--shape-rule,1px) solid var(--paper-edge);border-bottom:var(--shape-rule,1px) solid var(--paper-edge);border-radius:0;background:none;color:var(--paper-mute);font:600 calc(11.5px * var(--ts))/1 var(--paper-ui-font);letter-spacing:.08em;text-transform:uppercase;cursor:pointer;transition:color var(--dur-micro) var(--ease-out); }',
      '[data-sheet] .sh-tf-tab:hover { color:var(--paper-ink); }',
      '[data-sheet] .sh-tf-tab[aria-expanded="true"] { color:var(--paper-accent);border-right-color:var(--paper-accent);border-bottom-color:var(--paper-accent); }',
      '[data-sheet] .sh-tf-tab:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-tf-drawer { border-right:var(--shape-rule,1px) solid var(--paper-accent);padding:12px 14px 4px 0;display:grid;gap:8px;font-family:var(--paper-ui-font); }',
      '[data-sheet] .sh-tf-drawer > .sh-k { margin-top:2px; }',
      '[data-sheet] .sh-tf-on { display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--paper-ink); }',
      '[data-sheet] .sh-tf-on input, [data-sheet] .sh-tf-opt input { accent-color:var(--paper-accent);width:16px;height:16px; }',
      '[data-sheet] .sh-tf-list { display:grid;gap:6px; }',
      '[data-sheet] .sh-tf-row { display:grid;grid-template-columns:1fr auto;gap:2px 10px;text-align:left;border:1px solid var(--paper-edge);border-radius:6px;background:transparent;color:var(--paper-ink);padding:8px 10px;min-height:44px;cursor:pointer;font-family:var(--paper-ui-font); }',
      '[data-sheet] .sh-tf-row b { font-family:var(--paper-head-font, var(--paper-font)); }',
      '[data-sheet] .sh-tf-row .sh-sub { grid-column:1; }',
      '[data-sheet] .sh-tf-row:hover { border-color:var(--paper-accent); }',
      '[data-sheet] .sh-tf-row[aria-pressed="true"] { border-color:var(--paper-warn, #b45309);box-shadow:inset 3px 0 0 var(--paper-warn, #b45309); }',
      '[data-sheet] .sh-tf-mk { grid-column:2;grid-row:1;font-size:calc(10.5px * var(--ts));color:var(--paper-mute);text-transform:uppercase;letter-spacing:.06em; }',
      '[data-sheet] .sh-tf-find { border:1px solid var(--paper-edge);border-radius:4px;background:transparent;color:var(--paper-ink);padding:6px 8px;font:inherit; }',
      '[data-sheet] .sh-tf-choice { border:1px dashed var(--paper-warn, #b45309);border-radius:6px;margin:0;padding:8px 10px;display:grid;gap:6px;min-width:0; }',
      '[data-sheet] .sh-tf-choice legend, [data-sheet] .sh-tf-nums summary { padding:0 4px;font-weight:600;color:var(--paper-ink); }',
      '[data-sheet] .sh-tf-nums summary { cursor:pointer;min-height:28px;display:flex;align-items:center; }',
      '[data-sheet] .sh-tf-nums summary::before { content:"\\25B8";margin-right:6px;color:var(--paper-mute); }',
      '[data-sheet] .sh-tf-nums[open] summary::before { content:"\\25BE"; }',
      '[data-sheet] .sh-tf p { margin:0; }',
      '[data-sheet] .sh-tf-opt { display:flex;align-items:center;gap:8px;min-height:32px; }',
      '[data-sheet] .sh-tf-adjs { display:flex;flex-wrap:wrap;gap:8px 14px; }',
      '[data-sheet] .sh-tf-adj { display:inline-flex;align-items:center;gap:6px; }',
      '[data-sheet] .sh-tf-adj input { width:4.5em;border:1px solid var(--paper-edge);border-radius:4px;background:transparent;color:var(--paper-ink);padding:4px 6px;font:inherit; }',
      '[data-sheet] .sh-tf-bar { display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-top:1px solid var(--paper-edge);padding-top:8px;color:var(--paper-warn, #b45309);font-weight:600; }',
      '[data-sheet] .sh-tf-sp { flex:1; }',
      '[data-sheet] .sh-tf-save { display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px; }',
      '[data-sheet] .sh-tf-save label { display:grid;gap:4px;flex:1;min-width:12em; }',
      '[data-sheet] .sh-tf-save input { border:1px solid var(--paper-edge);border-radius:4px;background:transparent;color:var(--paper-ink);padding:6px 8px;font:inherit;min-height:36px; }',
      '[data-sheet] .sh-tf-btn { min-height:36px;border:1px solid var(--paper-edge);border-radius:6px;background:transparent;color:var(--paper-ink);padding:0 14px;font:600 calc(12.5px * var(--ts)) var(--paper-ui-font);cursor:pointer; }',
      '[data-sheet] .sh-tf-pri { border:0;background:var(--paper-accent);color:var(--paper-on-accent, #fff); }',
      '[data-sheet] .sh-tf-btn:disabled, [data-sheet] .sh-tf-row:disabled { opacity:.45;cursor:default; }',
      '[data-sheet] .sh-tf-err { color:var(--paper-neg);font-weight:600; }',
      '[data-sheet] .sh-tf-msg { margin:0;color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-tf :focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .sh-folio { position:relative;isolation:isolate;width:var(--sheet-width, 920px);max-width:100%;margin-inline:auto; }',
      '[data-sheet] .sh-stack { position:relative;z-index:2;width:100%; }',
      '[data-sheet] .sh-sheet { padding:24px 36px 26px;display:flex;flex-direction:column;gap:16px;font-size:calc(13.5px * var(--ts));line-height:1.55; }',
      '[data-sheet] .sh-body { display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:16px 36px;align-items:start; }',
      '[data-sheet] .sh-col { display:flex;flex-direction:column;gap:16px;min-width:0; }',
      '[data-sheet] .sh-o1 { order:1; }',
      '[data-sheet] .sh-o2 { order:2; }',
      '[data-sheet] .sh-o3 { order:3; }',
      '[data-sheet] .sh-o4 { order:4; }',
      '[data-sheet] .sh-o5 { order:5; }',
      '[data-sheet] .sh-k { display:block; }',
      '[data-sheet] .sh-sec.paper-pull { padding:8px 10px 8px 0; }',
      '[data-sheet] .sh-pullbtn { display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;padding:0;text-align:left;color:inherit;font:inherit;cursor:pointer; }',
      '[data-sheet] .sh-pullbtn .sh-pull { margin-left:auto;margin-right:18px;font:600 calc(11px * var(--ts)) var(--paper-ui-font);color:var(--paper-accent);white-space:nowrap; }',
      '[data-sheet] .sh-pullbtn .sh-pull i,[data-sheet] .sh-pullbtn .sh-pull svg { font-size:calc(9px * var(--ts));margin-left:3px; }',
      '[data-sheet] .sh-head { display:flex;align-items:flex-end;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;padding-bottom:10px; }',
      '[data-sheet] .sh-name { display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0; }',
      '[data-sheet] .sh-name h2 { margin:2px 0 0;font:700 calc(32px * var(--ts))/1.05 var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-seal { display:inline-flex;align-items:center;gap:5px;border:1px solid var(--paper-accent);color:var(--paper-accent);border-radius:3px;padding:0 6px;font:600 calc(10px * var(--ts))/17px var(--paper-ui-font);letter-spacing:.08em;text-transform:uppercase;background:color-mix(in srgb,var(--paper-accent) 7%,transparent);white-space:nowrap; }',
      '[data-sheet] .sh-id { display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;padding:4px 0; }',
      '[data-cs-portrait][data-cs-change-image], [data-cs-portrait-view] { cursor:pointer; } [data-cs-portrait][data-cs-change-image]:focus-visible, [data-cs-portrait-view]:focus-visible { outline:2px solid var(--color-accent,#6366f1); outline-offset:2px; }',
      '[data-sheet] .sh-port { position:relative;width:112px;height:112px;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px var(--paper-edge); }',
      '[data-sheet] .sh-port img { display:block;width:100%;height:100%; }',
      '[data-sheet] .sh-port button { position:absolute;left:50%;bottom:5px;transform:translateX(-50%);border:1px solid var(--paper-edge);background:var(--paper-cut);color:var(--paper-ink);border-radius:999px;padding:1px 8px;font:600 calc(10.5px * var(--ts)) var(--paper-ui-font);white-space:nowrap;display:inline-flex;gap:4px;align-items:center; }',
      '[data-sheet] .sh-slots { display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1fr) minmax(0,.9fr) minmax(0,1.35fr);gap:2px 12px; }',
      '[data-sheet] .sh-slot { min-width:0;display:flex;flex-direction:column;gap:1px; }',
      '[data-sheet] .sh-pick { position:relative;display:flex;align-items:center;gap:6px;width:100%;text-align:left;border:0;border-bottom:1px dashed var(--paper-edge);background:none;padding:2px 0 3px;font:600 calc(15.5px * var(--ts))/1.3 var(--paper-font);color:var(--paper-ink);min-width:0; }',
      '[data-sheet] .sh-pick span { min-width:0;position:relative;z-index:1; }',
      '[data-sheet] .sh-pick i,[data-sheet] .sh-pick svg { margin-left:auto;font-size:calc(9px * var(--ts));color:var(--paper-accent);flex:none; }',
      '[data-sheet] .sh-pick:hover,[data-sheet] .sh-pick[aria-expanded="true"] { border-bottom:1px solid var(--paper-accent); }',
      '[data-sheet] .sh-v-plain { font:600 calc(15.5px * var(--ts))/1.3 var(--paper-font);color:var(--paper-ink);padding:2px 0 3px;border-bottom:1px dashed transparent; }',
      '[data-sheet] .sh-fixed { display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px;margin-top:10px;font:600 calc(14px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-fixed .sh-k { display:inline;margin-right:5px; }',
      '[data-sheet] .sh-fixed small { font:500 calc(11.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-turn { border-top:1.5px solid var(--paper-accent);border-bottom:1px solid var(--paper-edge);padding:8px 0 10px;display:flex;flex-direction:column;gap:10px; }',
      '[data-sheet] .sh-turn-top { display:grid;grid-template-columns:minmax(0,1.5fr) repeat(3,minmax(0,1fr));gap:12px; }',
      '[data-sheet] .sh-v { display:flex;flex-direction:column;gap:2px;min-width:0; }',
      '[data-sheet] .sh-big { display:flex;align-items:baseline;gap:6px;flex-wrap:wrap; }',
      '[data-sheet] .sh-num { font:700 calc(23px * var(--ts))/1.1 var(--paper-font);color:var(--paper-ink);font-variant-numeric:tabular-nums;border:0;background:none;padding:0;position:relative; }',
      '[data-sheet] button.sh-num { border-bottom:1px dashed var(--paper-accent);cursor:pointer; }',
      // A number an editor can change: a dotted line tight under the digits,
      // clear of the recovery dots below.
      '[data-sheet] .sh-vt { font:inherit;color:inherit;background:none;border:0;padding:0;margin:0 0 3px;cursor:pointer;text-decoration:underline dotted var(--paper-accent);text-decoration-thickness:2px;text-underline-offset:2px;border-radius:3px; }',
      '[data-sheet] .sh-vt:hover,[data-sheet] .sh-vt[aria-expanded="true"] { color:var(--paper-accent); }',
      '[data-sheet] .sh-vt { position:relative; }',
      // The minus and plus that rest either side of a vital number on hover.
      // Opaque, since they float over whatever is beside the number, as
      // Progression's do, so the row never moves.
      '[data-sheet] .sh-vt-cell { position:relative;display:inline-block; }',
      '[data-sheet] .sh-vt-nudge { position:absolute;top:50%;z-index:3;width:32px;height:32px;margin-top:-16px;padding:0;border:1px solid transparent;border-radius:8px;cursor:pointer;opacity:0;pointer-events:none;' +
        'background:color-mix(in srgb,var(--paper-accent) 12%,var(--paper, var(--bg-primary,#fff)));color:var(--paper-accent);font:600 18px/1 var(--paper-ui-font);' +
        'transition:opacity var(--dur-micro,120ms) var(--ease-out,ease-out),border-color var(--dur-micro,120ms) var(--ease-out,ease-out); }',
      '[data-sheet] .sh-vt-nudge[data-cs-vt-nudge="-1"] { right:100%; }',
      '[data-sheet] .sh-vt-nudge[data-cs-vt-nudge="1"] { left:100%; }',
      '@media (hover:hover) { [data-sheet] .sh-vt-cell:hover .sh-vt-nudge { opacity:1;pointer-events:auto; } [data-sheet] .sh-vt-nudge:hover { border-color:var(--paper-accent); } }',
      '[data-sheet] .is-vt-open .sh-vt-nudge { display:none; }',
      '[data-sheet] .sh-vt::after { content:"";position:absolute;left:0;top:50%;width:max(100%,44px);height:max(100%,44px);transform:translateY(-50%); }',
      '[data-sheet] .sh-vt:focus-visible { outline:2px solid var(--paper-accent);outline-offset:2px; }',
      '[data-sheet] .is-vt-open { position:relative; }',
      '[data-sheet] .sh-drec.is-vt-open { display:inline-block; }',
      '[data-sheet] .sh-vt-pop { position:absolute;z-index:30;top:calc(100% + 4px);left:0;width:max-content;max-width:min(300px,calc(100cqw - 16px));display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--paper-edge);border-radius:12px;background:var(--paper, var(--bg-primary, #fff));box-shadow:0 8px 24px rgba(0,0,0,.16);font:500 calc(14px * var(--ts))/1.35 var(--paper-font);color:var(--paper-ink);text-align:left; }',
      '[data-sheet] .is-vt-end > .sh-vt-pop { left:auto;right:0; }',
      '[data-sheet] .sh-vt-step { display:inline-flex;align-items:center;gap:2px;align-self:flex-start;padding:3px;border-radius:10px;background:color-mix(in srgb,var(--paper-accent) 10%,transparent); }',
      '[data-sheet] .sh-vt-pm { width:44px;height:44px;border:0;border-radius:8px;background:none;color:var(--paper-accent);font:600 22px/1 var(--paper-font);cursor:pointer;display:inline-flex;align-items:center;justify-content:center; }',
      '[data-sheet] .sh-vt-pm:hover:not(:disabled) { background:color-mix(in srgb,var(--paper-accent) 16%,transparent); }',
      '[data-sheet] .sh-vt-pm:disabled { opacity:.35;cursor:default; }',
      '[data-sheet] .sh-vt-in,[data-sheet] .sh-vt-amt { width:3.4em;min-height:44px;padding:0 4px;border:1px solid var(--paper-edge);border-radius:7px;background:var(--paper);color:var(--paper-ink);font:700 calc(18px * var(--ts)) var(--paper-num-font, var(--paper-font));text-align:center; }',
      '[data-sheet] .sh-vt-in:focus,[data-sheet] .sh-vt-amt:focus { outline:2px solid var(--paper-accent);outline-offset:0;border-color:transparent; }',
      '[data-sheet] .sh-vt-acts { display:flex;flex-wrap:wrap;align-items:center;gap:6px; }',
      '[data-sheet] .sh-vt-act { min-height:44px;padding:0 12px;border:1px solid color-mix(in srgb,var(--paper-accent) 35%,transparent);border-radius:8px;background:color-mix(in srgb,var(--paper-accent) 6%,var(--paper));color:var(--paper-ink);font:600 calc(14px * var(--ts)) var(--paper-font);cursor:pointer; }',
      '[data-sheet] .sh-vt-act:hover:not(:disabled) { border-color:var(--paper-accent);color:var(--paper-accent); }',
      '[data-sheet] .sh-vt-act:disabled { opacity:.45;cursor:default; }',
      '[data-sheet] .sh-vt-msg:empty { display:none; }',
      '[data-sheet] .sh-vt-msg { margin:0;font-size:calc(13px * var(--ts));color:var(--paper-mute); }',
      '[data-sheet] .sh-vt-msg.is-err { color:var(--paper-ink); }',
      '[data-sheet] .sh-dbox--vt { cursor:default; }',
      '[data-sheet] .sh-dk-open { font:inherit;color:inherit;background:none;border:0;padding:0;text-align:left;cursor:pointer; }',
      '[data-sheet] .sh-dk-open:hover { color:var(--paper-accent); }',
      '[data-sheet] button.sh-num:hover { color:var(--paper-accent); }',
      '[data-sheet] .sh-num small,[data-sheet] .sh-big small { font:500 calc(13px * var(--ts)) var(--paper-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-state { font:700 calc(10px * var(--ts))/16px var(--paper-ui-font);letter-spacing:.08em;text-transform:uppercase;border-radius:3px;padding:0 6px;color:var(--paper-on-accent);background:var(--paper-neg); }',
      '[data-sheet] .sh-state.winded { background:var(--paper-warn); }',
      '[data-sheet] .sh-bar { position:relative;height:6px;border-radius:3px;background:rgb(var(--paper-burn) / .16);margin:4px 0 1px;overflow:hidden; }',
      '[data-sheet] .sh-bar span { position:absolute;inset:0 auto 0 0;border-radius:3px;background:var(--paper-bar);transition:width var(--dur-slide) var(--ease-slide); }',
      '[data-sheet] .sh-bar .t { position:absolute;top:0;bottom:0;border-radius:0 3px 3px 0;background:var(--paper-accent);box-shadow:-1.5px 0 0 var(--paper);transition:left var(--dur-slide) var(--ease-slide),width var(--dur-slide) var(--ease-slide); }',
      '[data-sheet] .sh-bar .t[hidden],[data-sheet] .sh-tmp[hidden] { display:none; }',
      '[data-sheet] .sh-vt-tmp { display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid var(--paper-edge);font:600 calc(14px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-bar .w { position:absolute;top:0;bottom:0;width:1.5px;background:var(--paper-ink);border-radius:0; }',
      '[data-sheet] .sh-sub { font:500 calc(11.5px * var(--ts))/1.35 var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-tmp { display:block;margin:5px 0 1px;font-weight:600;color:var(--paper-accent); }',
      '[data-sheet] .sh-pips { display:block;max-width:100%;font-size:calc(10px * var(--ts));line-height:1.3;letter-spacing:1.5px;color:var(--paper-accent);word-break:break-all; }',
      '[data-sheet] .sh-cond { display:flex;flex-wrap:wrap;align-items:center;gap:6px; }',
      '[data-sheet] .sh-cond .lbl { margin-right:2px; }',
      '[data-sheet] .sh-cnd { display:inline-flex;align-items:center;gap:6px;border:1px solid var(--paper-neg);color:var(--paper-neg);border-radius:3px;padding:0 4px 0 7px;font:600 calc(12px * var(--ts))/20px var(--paper-ui-font);background:color-mix(in srgb,var(--paper-neg) 6%,transparent); }',
      '[data-sheet] .sh-cnd small { font-weight:500;color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-cnd button { border:0;background:none;color:var(--paper-neg);padding:0 3px;font-size:calc(13px * var(--ts));line-height:1; }',
      '[data-sheet] .sh-stats { display:flex;flex-wrap:wrap;gap:4px 18px;font:500 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft);align-items:baseline; }',
      '[data-sheet] .sh-stats b { font:700 calc(15px * var(--ts)) var(--paper-font);color:var(--paper-ink);margin-left:4px;font-variant-numeric:tabular-nums; }',
      '[data-sheet] .sh-turnhead { display:flex;align-items:center;gap:10px; }',
      '[data-sheet] .sh-turnhead .sh-pullbtn { position:relative; }',
      '[data-sheet] .sh-turnhead .paper-kind { white-space:nowrap; }',
      '[data-sheet] .sh-chars { display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-bottom:1px solid var(--paper-edge); }',
      '[data-sheet] .sh-chars div { display:flex;flex-direction:column;align-items:center;padding:6px 2px 6px;min-width:0; }',
      '[data-sheet] .sh-chars div+div { border-left:1px dashed var(--paper-edge); }',
      '[data-sheet] .sh-chars b { font:700 calc(25px * var(--ts))/1.1 var(--paper-font);color:var(--paper-ink);font-variant-numeric:tabular-nums; }',
      '[data-sheet] .sh-chars b.sh-neg { color:var(--paper-neg); }',
      '[data-sheet] .sh-chars span { font:600 calc(9.5px * var(--ts)) var(--paper-ui-font);letter-spacing:.09em;text-transform:uppercase;color:var(--paper-mute); }',
      '[data-sheet] .sh-band { padding:8px 10px 8px 0; }',
      '[data-sheet] .sh-band .sh-pullbtn { align-items:flex-start;flex-direction:column;gap:4px; }',
      '[data-sheet] .sh-band .sh-pullbtn .sh-pull { position:absolute;top:9px;right:0; }',
      '[data-sheet] .sh-band .sh-row { display:flex;flex-wrap:wrap;gap:4px 14px;font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-band .sh-row b { font:700 calc(14px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-sec { display:flex;flex-direction:column;gap:6px;min-width:0; }',
      '[data-sheet] .sh-kit-name { font:700 calc(15px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-kit { display:grid;grid-template-columns:1fr repeat(3,28px);gap:2px 6px;font:500 calc(12.5px * var(--ts)) var(--paper-font);border-top:1px dashed var(--paper-edge);border-bottom:1px dashed var(--paper-edge);padding:4px 0;text-align:center; }',
      // Every row's label (the first of each four cells) sits in the label column, not only the first row's.
      '[data-sheet] .sh-kit span:nth-child(4n+1) { text-align:left; }',
      '[data-sheet] .sh-kit .sh-h { font:600 calc(9.5px * var(--ts)) var(--paper-ui-font);letter-spacing:.08em;text-transform:uppercase;color:var(--paper-mute); }',
      '[data-sheet] .sh-line { font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft);display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center; }',
      '[data-sheet] .sh-line b { font:700 calc(13.5px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .sh-dl { display:grid;grid-template-columns:repeat(5,auto);justify-content:start;gap:2px 16px; }',
      '[data-sheet] .sh-dl div { display:flex;flex-direction:column; }',
      '[data-sheet] .sh-dl b { white-space:nowrap;font:700 calc(17px * var(--ts)) var(--paper-font);color:var(--paper-ink);font-variant-numeric:tabular-nums; }',
      '[data-sheet] .sh-ledger { position:relative;border-top:1px solid var(--paper-edge); }',
      '[data-sheet] .sh-ledger .paper-pull { border-bottom:1px dashed var(--paper-edge); }',
      '[data-sheet] .sh-ledger .sh-pullbtn { padding:9px 0;align-items:baseline; }',
      '[data-sheet] .sh-ledger .sh-nm { font:700 calc(15px * var(--ts)) var(--paper-font);color:var(--paper-ink);min-width:calc(78px * var(--ts) * 1.12); }',
      '[data-sheet] .sh-ledger .sh-ds { font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute);min-width:0; }',
      '[data-sheet] .sh-foot { border-top:1px dashed var(--paper-edge);padding-top:9px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font:500 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .ab { position:relative;padding:8px 0 9px;border-bottom:1px dashed var(--paper-edge); }',
      '[data-sheet] .ab-name { font:700 calc(15px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .ab .sh-link { font-size:calc(12px * var(--ts));margin-top:3px; }',
      '[data-sheet] .it-row { display:flex;align-items:center;gap:10px;padding:8px 2px;font:600 calc(14.5px * var(--ts)) var(--paper-font);color:var(--paper-ink);border-bottom:1px dashed var(--paper-edge);position:relative; }',
      '[data-sheet] .it-row .sh-q { font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .it-li { position:relative;list-style:none; }',
      '[data-sheet] .lf-list { list-style:none;margin:0;padding:0; }',
      '[data-sheet] .lf-money { display:flex;white-space:nowrap;justify-content:space-between;gap:12px;padding:9px 2px;font:600 calc(14.5px * var(--ts)) var(--paper-font);color:var(--paper-ink);border-bottom:1px dashed var(--paper-edge); }',
      '[data-sheet] .lf-money small { white-space:normal;font:500 calc(11.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute);text-align:right;max-width:220px; }',
      '[data-sheet] .lf-grp { margin:4px 0 12px; }',
      '[data-sheet] .lf-grp>.sh-k { margin-bottom:4px; }',
      '[data-sheet] .ft { border-bottom:1px dashed var(--paper-edge); }',
      '[data-sheet] .ft summary { display:flex;align-items:center;gap:8px;padding:7px 2px;cursor:pointer;list-style:none;font:700 calc(14.5px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .ft summary::-webkit-details-marker { display:none; }',
      '[data-sheet] .ft summary::after { content:"\\25BE";margin-left:auto;font-size:calc(10px * var(--ts));color:var(--paper-mute);transition:transform var(--dur-micro) var(--ease-out); }',
      '[data-sheet] .ft.is-in>summary::after { transform:rotate(180deg); }',
      '[data-sheet] .ft p { margin:0 2px 9px;font-size:calc(13px * var(--ts)); }',
      '[data-sheet] .ft .lore { margin-bottom:9px; }',
      '[data-sheet] .sh-lvl { font:600 calc(10px * var(--ts)) var(--paper-ui-font);color:var(--paper-accent);border:1px solid var(--paper-edge);border-radius:3px;padding:0 4px; }',
      '[data-sheet] .skills { display:flex;flex-wrap:wrap;gap:5px; }',
      '[data-sheet] .lf-text { margin:0 0 6px;font-size:calc(14px * var(--ts));line-height:1.6;color:var(--paper-ink-soft); }',
      '[data-sheet] .lore { border-left:2px solid var(--paper-accent);padding:2px 0 2px 10px;font-style:italic;white-space:pre-line; }',
      '[data-sheet] .rule { margin:0 0 10px; }',
      '[data-sheet] .rule b { display:block;font:700 calc(14px * var(--ts)) var(--paper-font);color:var(--paper-ink); }',
      '[data-sheet] .rule p { margin:2px 0 0;font-size:calc(13px * var(--ts));white-space:pre-line; }',
      '@container sheet (max-width:819px) {',
      '  [data-sheet] .sh-sheet { padding:22px 26px 24px;gap:14px; }',
      '  [data-sheet] .sh-body { display:flex;flex-direction:column;align-items:stretch;gap:14px; }',
      '  [data-sheet] .sh-col { display:contents; }',
      // The tilted sheet peeking from behind sits past the right edge; on a narrow
      // page that edge would scroll the page sideways. Only the stack clips, so a
      // panel beside the sheet (in the folio) is untouched.
      '  [data-sheet] .sh-stack { overflow-x:clip; }',
      '}',
      '@container sheet (max-width:600px) {',
      '  [data-sheet] .sh-sheet { padding:18px 15px 20px; }',
      '  [data-sheet] .sh-name h2 { font-size:calc(28px * var(--ts)); }',
      '  [data-sheet] .sh-id { grid-template-columns:92px minmax(0,1fr);gap:12px; }',
      '  [data-sheet] .sh-port { width:92px;height:92px; }',
      '  [data-sheet] .sh-slots { grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px; }',
      '  [data-sheet] .sh-turn-top { grid-template-columns:repeat(3,minmax(0,1fr)); }',
      '  [data-sheet] .sh-turn-top>.sh-v:first-child { grid-column:1/-1; }',
      '  [data-sheet] .sh-chars b { font-size:calc(21px * var(--ts)); }',
      '  [data-sheet] .sh-chars span { font-size:calc(8.5px * var(--ts));letter-spacing:.04em; }',
      '  [data-sheet] .sh-dl { grid-template-columns:repeat(3,auto); }',
      '}',
      '[data-sheet] .sh-name h2,[data-sheet] .slip-head h4,[data-sheet] .slip-head h3,[data-sheet] .sh-kit-name,[data-sheet] .ab-name,[data-sheet] .sh-ledger .sh-nm,[data-sheet] .rule b,[data-sheet] .ft summary,[data-sheet] .it-row,[data-sheet] .lf-money,[data-sheet] .lf-grp>.sh-k+.sh-kit-name { font-family:var(--paper-head-font); }',
      '[data-sheet] .sh-num,[data-sheet] .sh-chars b,[data-sheet] .sh-dl b,[data-sheet] .sh-stats b,[data-sheet] .sh-band .sh-row b,[data-sheet] .sh-line b,[data-sheet] .sh-pick,[data-sheet] .sh-v-plain,[data-sheet] .sh-fixed,[data-sheet] .sh-kit,[data-sheet] .sh-num small,[data-sheet] .sh-big small { font-family:var(--paper-num-font); }',
      // Per-style looks for the sheet's own classes. The paper, panels and moves of each style are Chronicle's sheet_styles.css and sheet_motion.css.
      '[data-sheet][data-sheet-style="ledger"] .sh-turn { border-top:3px double var(--paper-accent); }',
      '[data-sheet][data-sheet-style="ledger"] .sh-k,[data-sheet][data-sheet-style="ledger"] .sh-chars span,[data-sheet][data-sheet-style="ledger"] .sh-kit .sh-h { font-family:var(--paper-num-font);letter-spacing:.06em; }',
      '[data-sheet][data-sheet-style="ledger"] .sh-chars div+div { border-left-style:solid; }',
      '[data-sheet][data-sheet-style="ledger"] .sh-name h2 { letter-spacing:-.01em; }',
      '[data-sheet][data-sheet-style="journal"] .sh-turn { border-top:2px dashed var(--paper-accent); }',
      '[data-sheet][data-sheet-style="vellum"] .sh-turn { border-top:3px double var(--gilt); }',
      '[data-sheet][data-sheet-style="vellum"] .sh-k { color:var(--paper-accent);letter-spacing:.12em; }',
      '[data-sheet][data-sheet-style="vellum"] .sh-name h2 { letter-spacing:.02em;font-weight:700; }',
      '[data-sheet][data-sheet-style="vellum"] .sh-name h2::first-letter { font-size:1.5em;color:var(--paper-accent);text-shadow:1px 1px 0 var(--gilt),2px 2px 0 color-mix(in srgb,var(--gilt) 40%,transparent); }',
      '[data-sheet][data-sheet-style="night"] .sh-name h2 { text-transform:uppercase;letter-spacing:.05em; }',
      '[data-sheet][data-sheet-style="night"] .sh-k { letter-spacing:.14em; }',
      '[data-sheet][data-sheet-style="night"] .sh-bar { background:rgb(160 200 255 / .2); }',
      '[data-sheet][data-sheet-style="deck"] .sh-turn { border-top:3px solid var(--paper-ink); }',
      '[data-sheet][data-sheet-style="deck"] .sh-name h2 { font-weight:800;letter-spacing:-.01em; }',
      '[data-sheet][data-sheet-style="deck"] .sh-chars div { border-radius:10px; }',
      '[data-sheet][data-sheet-style="deck"] .sh-chars { gap:6px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="deck"] .sh-chars div,[data-sheet][data-sheet-style="deck"] .sh-chars div+div { border:1.5px solid var(--paper-ink);background:rgb(var(--paper-hl) / .55); }',
      '[data-sheet][data-sheet-style="deck"] .sh-pullbtn .sh-pull { font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-turn { border-top:0; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-k,[data-sheet][data-sheet-style="pencil"] .sh-chars span,[data-sheet][data-sheet-style="pencil"] .sh-kit .sh-h { font-family:var(--paper-ui-font);font-weight:700;letter-spacing:.12em;color:var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-k { font-size:calc(11.5px * var(--ts)); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars span { font-size:calc(11px * var(--ts)); }',
      '[data-sheet][data-sheet-style="pencil"] .ab-name,[data-sheet][data-sheet-style="pencil"] .ft summary,[data-sheet][data-sheet-style="pencil"] .rule b,[data-sheet][data-sheet-style="pencil"] .sh-ledger .sh-nm,[data-sheet][data-sheet-style="pencil"] .slip-head h3,[data-sheet][data-sheet-style="pencil"] .slip-head h4 { font-size:calc(17px * var(--ts));font-weight:700;letter-spacing:.02em; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-id,[data-sheet][data-sheet-style="pencil"] .sh-turn,[data-sheet][data-sheet-style="pencil"] .sh-band,[data-sheet][data-sheet-style="pencil"] .sh-sec.paper-pull,[data-sheet][data-sheet-style="pencil"] .sh-ledger { border:1.5px solid var(--pc-rule);border-radius:3px;background:transparent; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-id { padding:10px 12px; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-turn { padding:10px 12px 12px;gap:12px; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-band,[data-sheet][data-sheet-style="pencil"] .sh-sec.paper-pull { padding:10px 12px; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-ledger { border-top:1.5px solid var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-ledger .paper-pull { padding:0 12px;border-bottom:1px solid var(--paper-edge); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-ledger .paper-pull:last-child { border-bottom:0; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-ledger .sh-pullbtn .sh-pull { margin-right:0; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars { gap:6px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars div,[data-sheet][data-sheet-style="pencil"] .sh-chars div+div { border:1.5px solid var(--pc-rule);border-radius:3px;padding:2px 2px 6px;flex-direction:column-reverse; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars span { border-top:1px solid var(--paper-edge);width:100%;text-align:center;padding-top:2px;margin-top:2px; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-pick,[data-sheet][data-sheet-style="pencil"] .sh-v-plain { border-bottom:1px solid var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-pick:hover,[data-sheet][data-sheet-style="pencil"] .sh-pick[aria-expanded="true"] { border-bottom:2px solid var(--paper-accent); }',
      '[data-sheet][data-sheet-style="pencil"] button.sh-num { border-bottom:1px solid var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-foot { border-top:1.5px solid var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-bar { height:8px;border:1px solid var(--pc-rule);border-radius:1px;background:transparent; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-bar span { border-radius:0;background:repeating-linear-gradient(135deg,#4f545b 0 2px,#868b92 2px 4px); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-port { border-radius:1px;box-shadow:0 0 0 1.5px var(--pc-rule); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-port img { filter:grayscale(.92) contrast(1.05); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chip { border-radius:2px; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-name h2 { font-size:calc(44px * var(--ts));font-weight:700;line-height:1;rotate:-.8deg;transform-origin:left bottom;letter-spacing:0; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-num { font-size:calc(31px * var(--ts));font-weight:700;rotate:-.9deg; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-num small,[data-sheet][data-sheet-style="pencil"] .sh-big small { font-size:calc(21px * var(--ts));font-weight:500;color:var(--pc-lead); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars b { font-size:calc(34px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars div:nth-child(odd) b { rotate:-1.2deg; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars div:nth-child(even) b { rotate:1deg; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-chars b.sh-neg { color:var(--pc-lead); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-dl b { font-size:calc(23px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-stats b { font-size:calc(21px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-band .sh-row b { font-size:calc(19px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-line b { font-size:calc(18px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-pick,[data-sheet][data-sheet-style="pencil"] .sh-v-plain { font-size:calc(22px * var(--ts));font-weight:500;line-height:1.1; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-slot:nth-child(odd) .sh-pick,[data-sheet][data-sheet-style="pencil"] .sh-slot:nth-child(odd) .sh-v-plain { rotate:-.5deg; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-slot:nth-child(even) .sh-pick,[data-sheet][data-sheet-style="pencil"] .sh-slot:nth-child(even) .sh-v-plain { rotate:.4deg; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-fixed { font-size:calc(20px * var(--ts));font-weight:500; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-fixed small { font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute);text-shadow:none; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-kit { font-size:calc(19px * var(--ts));font-weight:500; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-kit .sh-h,[data-sheet][data-sheet-style="pencil"] .sh-kit span:nth-child(4n+5) { font-family:var(--paper-ui-font);color:var(--pc-rule);text-shadow:none; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-kit-name { font-size:calc(25px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-cnd { font-size:calc(18px * var(--ts));font-weight:500;line-height:22px;border-color:var(--pc-lead);border-radius:20px 14px 18px 12px / 14px 18px 12px 20px;background:transparent;color:var(--pc-lead); }',
      '[data-sheet][data-sheet-style="pencil"] .sh-cnd small { font:500 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft);text-shadow:none; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-cnd button { color:var(--pc-lead); }',
      '[data-sheet][data-sheet-style="pencil"] .it-row { font-size:calc(21px * var(--ts));font-weight:500; }',
      '[data-sheet][data-sheet-style="pencil"] .it-row .sh-q { font:500 calc(14px * var(--ts)) var(--paper-ui-font);text-shadow:none; }',
      '[data-sheet][data-sheet-style="pencil"] .it-row .sh-link { text-shadow:none; }',
      '[data-sheet][data-sheet-style="pencil"] .lf-money b { font-size:calc(21px * var(--ts));font-weight:700; }',
      '[data-sheet][data-sheet-style="pencil"] .sh-num small,[data-sheet][data-sheet-style="pencil"] .sh-big small { text-shadow:none; }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="pencil"] .sh-chars b { font-size:calc(28px * var(--ts)); }',
      '  [data-sheet][data-sheet-style="pencil"] .sh-chars span { font-size:calc(9.5px * var(--ts));letter-spacing:0; }',
      '  [data-sheet][data-sheet-style="pencil"] .sh-name h2 { font-size:calc(38px * var(--ts)); }',
      '}',
      '[data-sheet][data-sheet-style="starship"] .sh-id,[data-sheet][data-sheet-style="starship"] .sh-turn,[data-sheet][data-sheet-style="starship"] .sh-band,[data-sheet][data-sheet-style="starship"] .sh-sec.paper-pull,[data-sheet][data-sheet-style="starship"] .sh-ledger { border:1px solid var(--hud-dim);border-radius:2px;background:linear-gradient(rgb(95 215 245 / .06),rgb(95 215 245 / .015)); }',
      '[data-sheet][data-sheet-style="starship"] .sh-id { padding:12px 14px; }',
      '[data-sheet][data-sheet-style="starship"] .sh-turn { padding:12px 14px 14px;gap:12px;border-top:2px solid var(--hud-a); }',
      '[data-sheet][data-sheet-style="starship"] .sh-band,[data-sheet][data-sheet-style="starship"] .sh-sec.paper-pull { padding:10px 14px; }',
      '[data-sheet][data-sheet-style="starship"] .sh-ledger { overflow:hidden; }',
      '[data-sheet][data-sheet-style="starship"] .sh-ledger .paper-pull { padding:0 14px;border-bottom:1px solid var(--hud-dim); }',
      '[data-sheet][data-sheet-style="starship"] .sh-ledger .paper-pull:last-child { border-bottom:0; }',
      '[data-sheet][data-sheet-style="starship"] .sh-ledger .sh-pullbtn .sh-pull { margin-right:0; }',
      '[data-sheet][data-sheet-style="starship"] .sh-chars { gap:6px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="starship"] .sh-chars div,[data-sheet][data-sheet-style="starship"] .sh-chars div+div { border:1px solid var(--hud-dim);border-bottom:2px solid var(--hud);border-radius:0;background:rgb(95 215 245 / .05); }',
      '[data-sheet][data-sheet-style="starship"] .sh-pick,[data-sheet][data-sheet-style="starship"] .sh-v-plain { border-bottom:1px solid var(--hud-dim); }',
      '[data-sheet][data-sheet-style="starship"] .sh-pick:hover,[data-sheet][data-sheet-style="starship"] .sh-pick[aria-expanded="true"] { border-bottom:1px solid var(--hud); }',
      '[data-sheet][data-sheet-style="starship"] button.sh-num { border-bottom:1px solid var(--hud-dim); }',
      '[data-sheet][data-sheet-style="starship"] .sh-foot { border-top:1px solid var(--hud-dim); }',
      '[data-sheet][data-sheet-style="starship"] .sh-bar { background:rgb(95 215 245 / .16);border-radius:0;height:6px; }',
      '[data-sheet][data-sheet-style="starship"] .sh-bar span { border-radius:0; }',
      '[data-sheet][data-sheet-style="starship"] .sh-port { border-radius:0;box-shadow:0 0 0 1px var(--hud-dim); }',
      '[data-sheet][data-sheet-style="starship"] .sh-chip,[data-sheet][data-sheet-style="starship"] .sh-cnd,[data-sheet][data-sheet-style="starship"] .sh-seal { border-radius:0; }',
      '[data-sheet][data-sheet-style="starship"] .sh-name h2 { font-family:"Orbitron","Rajdhani",sans-serif;font-weight:700;text-transform:uppercase;letter-spacing:.07em; }',
      '[data-sheet][data-sheet-style="starship"] .sh-name h2 { font-size:calc(27px * var(--ts)); }',
      '[data-sheet][data-sheet-style="starship"] .sh-k,[data-sheet][data-sheet-style="starship"] .sh-chars span,[data-sheet][data-sheet-style="starship"] .sh-kit .sh-h { font-family:var(--paper-head-font);font-weight:700;letter-spacing:.16em; }',
      '[data-sheet][data-sheet-style="starship"] .sh-k { font-size:calc(11.5px * var(--ts)); }',
      '[data-sheet][data-sheet-style="starship"] .ab-name,[data-sheet][data-sheet-style="starship"] .ft summary,[data-sheet][data-sheet-style="starship"] .rule b,[data-sheet][data-sheet-style="starship"] .sh-ledger .sh-nm,[data-sheet][data-sheet-style="starship"] .slip-head h3,[data-sheet][data-sheet-style="starship"] .slip-head h4,[data-sheet][data-sheet-style="starship"] .sh-kit-name { font-size:calc(17px * var(--ts));font-weight:700;letter-spacing:.03em; }',
      '[data-sheet][data-sheet-style="starship"] :is(.sh-num,.sh-chars b,.sh-dl b) { text-shadow:0 0 8px rgb(95 215 245 / .38);font-weight:400; }',
      '[data-sheet][data-sheet-style="starship"] .sh-num { font-size:calc(26px * var(--ts)); }',
      '[data-sheet][data-sheet-style="starship"] .sh-chars b { font-size:calc(26px * var(--ts)); }',
      '[data-sheet][data-sheet-style="starship"] .sh-chars b.sh-neg { color:var(--paper-neg); }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="starship"] .sh-chars b { font-size:calc(21px * var(--ts)); }',
      '  [data-sheet][data-sheet-style="starship"] .sh-chars span { letter-spacing:.06em; }',
      '  [data-sheet][data-sheet-style="starship"] .sh-name h2 { font-size:calc(22px * var(--ts)); }',
      '}',
      '[data-sheet][data-sheet-style="neon"] :is(.sh-id,.sh-turn,.sh-band,.sh-sec.paper-pull,.sh-ledger) { border:1px solid var(--nx-dim);border-radius:0;background:linear-gradient(rgb(255 63 180 / .06),rgb(56 243 255 / .015)); }',
      '[data-sheet][data-sheet-style="neon"] .sh-id { padding:12px 14px; }',
      '[data-sheet][data-sheet-style="neon"] .sh-turn { padding:12px 14px 14px;gap:12px;border-top:2px solid var(--nx-mag); }',
      '[data-sheet][data-sheet-style="neon"] :is(.sh-band,.sh-sec.paper-pull) { padding:10px 14px; }',
      '[data-sheet][data-sheet-style="neon"] .sh-ledger { overflow:hidden; }',
      '[data-sheet][data-sheet-style="neon"] .sh-ledger .paper-pull { padding:0 14px;border-bottom:1px solid var(--nx-dim); }',
      '[data-sheet][data-sheet-style="neon"] .sh-ledger .paper-pull:last-child { border-bottom:0; }',
      '[data-sheet][data-sheet-style="neon"] .sh-ledger .sh-pullbtn .sh-pull { margin-right:0; }',
      '[data-sheet][data-sheet-style="neon"] .sh-chars { gap:6px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="neon"] .sh-chars div,[data-sheet][data-sheet-style="neon"] .sh-chars div+div { border:1px solid var(--nx-dimc,rgb(56 243 255 / .36));border-bottom:2px solid var(--nx-cy);border-radius:0;background:rgb(56 243 255 / .05); }',
      '[data-sheet][data-sheet-style="neon"] :is(.sh-pick,.sh-v-plain,button.sh-num) { border-bottom:1px solid var(--nx-dimc,rgb(56 243 255 / .36)); }',
      '[data-sheet][data-sheet-style="neon"] :is(.sh-pick:hover,.sh-pick[aria-expanded="true"]) { border-bottom:1px solid var(--nx-cy); }',
      '[data-sheet][data-sheet-style="neon"] .sh-foot { border-top:1px solid var(--nx-dim); }',
      '[data-sheet][data-sheet-style="neon"] .sh-port { border-radius:0;box-shadow:0 0 0 1px var(--nx-dim); }',
      '[data-sheet][data-sheet-style="neon"] .sh-name h2 { font-size:calc(42px * var(--ts));text-shadow:0 0 10px rgb(255 63 180 / .55),0 0 2px rgb(255 63 180 / .7); }',
      '[data-sheet][data-sheet-style="neon"] :is(.paper-kind,.sh-k,.sh-chars span,.sh-kit .sh-h) { font-family:var(--paper-ui-font);font-weight:700;letter-spacing:.1em; }',
      '[data-sheet][data-sheet-style="neon"] :is(.sh-num,.sh-chars b,.sh-dl b) { text-shadow:0 0 8px rgb(56 243 255 / .45);font-weight:700; }',
      '[data-sheet][data-sheet-style="neon"] .sh-chars b.sh-neg { color:var(--paper-neg);text-shadow:0 0 8px rgb(255 143 176 / .4); }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="neon"] .sh-chars b { font-size:calc(20px * var(--ts)); }',
      '  [data-sheet][data-sheet-style="neon"] .sh-chars span { letter-spacing:.02em; }',
      '  [data-sheet][data-sheet-style="neon"] .sh-name h2 { font-size:calc(34px * var(--ts)); }',
      '}',
      '[data-sheet][data-sheet-style="runes"] :is(.sh-id,.sh-turn,.sh-band,.sh-sec.paper-pull,.sh-ledger) { border:0;border-radius:0;background:var(--rn-tablet,linear-gradient(rgb(5 6 10 / .58),rgb(5 6 10 / .46)),var(--rn-stone) 40px 90px/320px 320px,#1b1c22);box-shadow:var(--rn-carve,inset 4px 5px 10px -1px rgb(0 0 0 / .85),inset 0 0 0 1px rgb(0 0 0 / .5),inset -2px -2px 0 rgb(255 255 255 / .09));clip-path:var(--rn-ch-t,polygon(-22px -10px,9px -10px,9px 1px,37% 0,71% 2px,calc(100% - 11px) 0,100% 7px,calc(100% - 1px) 50%,100% calc(100% - 9px),calc(100% - 8px) 100%,56% calc(100% - 2px),23% 100%,7px calc(100% - 1px),0 calc(100% - 8px),2px 62%,0 12px,-22px 12px)); }',
      '@media (hover:hover) {',
      '  [data-sheet][data-sheet-style="runes"] :is(.sh-id,.sh-turn,.sh-band,.sh-sec.paper-pull):hover { box-shadow:var(--rn-carve,inset 4px 5px 10px -1px rgb(0 0 0 / .85),inset 0 0 0 1px rgb(0 0 0 / .5),inset -2px -2px 0 rgb(255 255 255 / .09)),inset 0 0 22px rgb(111 233 214 / .1); }',
      '}',
      '[data-sheet][data-sheet-style="runes"] .sh-id { padding:12px 14px; }',
      '[data-sheet][data-sheet-style="runes"] .sh-turn { padding:12px 14px 14px;gap:12px; }',
      '[data-sheet][data-sheet-style="runes"] :is(.sh-band,.sh-sec.paper-pull) { padding:10px 14px; }',
      '[data-sheet][data-sheet-style="runes"] .sh-ledger { overflow:visible; }',
      '[data-sheet][data-sheet-style="runes"] .sh-ledger .paper-pull { padding:0 14px;border-bottom:1px solid rgb(0 0 0 / .5);box-shadow:0 1px 0 rgb(255 255 255 / .06); }',
      '[data-sheet][data-sheet-style="runes"] .sh-ledger .paper-pull:last-child { border-bottom:0;box-shadow:none; }',
      '[data-sheet][data-sheet-style="runes"] .sh-ledger .sh-pullbtn .sh-pull { margin-right:0; }',
      '[data-sheet][data-sheet-style="runes"] .sh-chars { gap:7px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="runes"] .sh-chars div,[data-sheet][data-sheet-style="runes"] .sh-chars div+div { border:0;border-radius:0;background:var(--rn-tablet,linear-gradient(rgb(5 6 10 / .58),rgb(5 6 10 / .46)),var(--rn-stone) 40px 90px/320px 320px,#1b1c22);box-shadow:var(--rn-carve,inset 4px 5px 10px -1px rgb(0 0 0 / .85),inset 0 0 0 1px rgb(0 0 0 / .5),inset -2px -2px 0 rgb(255 255 255 / .09));clip-path:var(--rn-ch-s); }',
      '[data-sheet][data-sheet-style="runes"] :is(.sh-pick,.sh-v-plain,button.sh-num) { border-bottom:1px solid rgb(0 0 0 / .55);box-shadow:0 1px 0 rgb(255 255 255 / .07); }',
      '[data-sheet][data-sheet-style="runes"] :is(.sh-pick:hover,.sh-pick[aria-expanded="true"]) { border-bottom:1px solid var(--rn-t);box-shadow:0 1px 0 var(--rn-glow); }',
      '[data-sheet][data-sheet-style="runes"] .sh-foot { border-top:1px solid rgb(0 0 0 / .5);box-shadow:0 -1px 0 rgb(255 255 255 / .06); }',
      '[data-sheet][data-sheet-style="runes"] .sh-port { box-shadow:inset 0 0 0 2px rgb(0 0 0 / .65),0 0 0 1px rgb(255 255 255 / .09),0 0 14px -4px var(--rn-glow); }',
      '[data-sheet][data-sheet-style="runes"] .sh-name h2 { font-size:calc(30px * var(--ts)); }',
      '[data-sheet][data-sheet-style="runes"] :is(.paper-kind,.sh-k,.sh-chars span,.sh-kit .sh-h) { letter-spacing:.14em; }',
      '[data-sheet][data-sheet-style="runes"] :is(.paper-kind,.sh-ledger .sh-nm)::before { content:"\\16DF";margin-right:.55em;font:400 .9em var(--rn-rune);color:var(--rn-v);text-shadow:0 0 8px var(--rn-glowv),-1px -1px 0 rgb(0 0 0 / .7); }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="turn"] .paper-kind::before { content:"\\16B1"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="abilities"] .paper-kind::before { content:"\\16A0"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="kit"] .paper-kind::before { content:"\\16CF"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="damage"] .paper-kind::before { content:"\\16C9"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="progression"] .paper-kind::before { content:"\\16C3"; }',
      '[data-sheet][data-sheet-style="runes"] .sh-o1 .paper-kind::before { content:"\\16B7"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="items"] .sh-nm::before { content:"\\16A2"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="features"] .sh-nm::before { content:"\\16A8"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="skills"] .sh-nm::before { content:"\\16CA"; }',
      '[data-sheet][data-sheet-style="runes"] [data-sheet-section="notes"] .sh-nm::before { content:"\\16BE"; }',
      '[data-sheet][data-sheet-style="runes"] :is(.sh-num,.sh-chars b,.sh-dl b) { text-shadow:0 0 10px var(--rn-glow),-1px -1px 0 rgb(0 0 0 / .7);font-weight:700; }',
      '[data-sheet][data-sheet-style="runes"] .sh-chars b.sh-neg { color:var(--paper-neg); }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="runes"] .sh-chars b { font-size:calc(19px * var(--ts)); }',
      '  [data-sheet][data-sheet-style="runes"] .sh-chars span { letter-spacing:0; }',
      '  [data-sheet][data-sheet-style="runes"] .sh-name h2 { font-size:calc(24px * var(--ts)); }',
      '}',
      '[data-sheet][data-sheet-style="brass"] :is(.sh-id,.sh-turn,.sh-band,.sh-sec.paper-pull,.sh-ledger) { border:1px solid var(--bs-line,rgb(184 138 53 / .55));border-radius:3px;background:linear-gradient(rgb(0 0 0 / .3),rgb(0 0 0 / .14));box-shadow:inset 0 1px 4px rgb(0 0 0 / .6),0 1px 0 rgb(255 220 150 / .12); }',
      '[data-sheet][data-sheet-style="brass"] .sh-id { padding:12px 14px; }',
      '[data-sheet][data-sheet-style="brass"] .sh-turn { padding:12px 14px 14px;gap:12px;border-top:3px solid var(--bs-b2); }',
      '[data-sheet][data-sheet-style="brass"] :is(.sh-band,.sh-sec.paper-pull) { padding:10px 14px; }',
      '[data-sheet][data-sheet-style="brass"] .sh-ledger { overflow:hidden; }',
      '[data-sheet][data-sheet-style="brass"] .sh-ledger .paper-pull { padding:0 14px;border-bottom:1px solid var(--bs-line,rgb(184 138 53 / .55)); }',
      '[data-sheet][data-sheet-style="brass"] .sh-ledger .paper-pull:last-child { border-bottom:0; }',
      '[data-sheet][data-sheet-style="brass"] .sh-ledger .sh-pullbtn .sh-pull { margin-right:0; }',
      '[data-sheet][data-sheet-style="brass"] .sh-chars { gap:8px;border-bottom:0; }',
      '[data-sheet][data-sheet-style="brass"] .sh-chars div,[data-sheet][data-sheet-style="brass"] .sh-chars div+div { border:3px solid transparent;border-image:var(--bs-brass) 1;border-radius:0;padding:5px 2px 6px;background:radial-gradient(circle at 50% 38%,#fbf4de,#e6d6ad 88%);box-shadow:inset 0 2px 6px rgb(80 50 10 / .45),0 2px 3px rgb(0 0 0 / .6); }',
      '[data-sheet][data-sheet-style="brass"] .sh-chars b { color:var(--bs-plate-ink); }',
      '[data-sheet][data-sheet-style="brass"] .sh-chars b.sh-neg { color:var(--bs-plate-neg,#8b1c10); }',
      '[data-sheet][data-sheet-style="brass"] .sh-chars span { color:var(--bs-plate-mute,#5c4322);font-weight:700; }',
      '[data-sheet][data-sheet-style="brass"] :is(.sh-pick,.sh-v-plain,button.sh-num) { border-bottom:1px solid var(--bs-line,rgb(184 138 53 / .55)); }',
      '[data-sheet][data-sheet-style="brass"] :is(.sh-pick:hover,.sh-pick[aria-expanded="true"]) { border-bottom:1px solid var(--bs-b1,#f3d27f); }',
      '[data-sheet][data-sheet-style="brass"] .sh-foot { border-top:1px solid var(--bs-line,rgb(184 138 53 / .55)); }',
      '[data-sheet][data-sheet-style="brass"] .sh-port { border-radius:0;box-shadow:0 0 0 2px var(--bs-b2),0 0 0 3px #120a05; }',
      '[data-sheet][data-sheet-style="brass"] .sh-name h2 { font-size:calc(38px * var(--ts)); }',
      '[data-sheet][data-sheet-style="brass"] :is(.sh-k,.sh-chars span) { letter-spacing:.1em; }',
      '[data-sheet][data-sheet-style="brass"] .sh-pick { font-size:calc(14px * var(--ts)); }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="brass"] .sh-chars b { font-size:calc(19px * var(--ts)); }',
      '  [data-sheet][data-sheet-style="brass"] .sh-chars span { letter-spacing:.03em; }',
      '  [data-sheet][data-sheet-style="brass"] .sh-name h2 { font-size:calc(30px * var(--ts)); }',
      '}',
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .sh-name h2 { font-weight:700;letter-spacing:-.02em; }',
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .sh-seal { border-radius:999px;padding:0 9px; }',
      // The quiet look has no frames: the page is the paper, and a hairline parts one section from the next.
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .sh-pullbtn .sh-pull { transition:transform var(--dur-micro) var(--ease-out); }',
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .paper-pull:hover .sh-pull,[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .paper-pull:focus-within .sh-pull { transform:translateX(3px); }',
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .sh-foot { border-top:1px solid var(--paper-edge); }',
      '[data-sheet]:is([data-sheet-style="modern"],:not([data-sheet-style])) .sh-chip { background:var(--paper-under); }',
      '@container sheet (min-width:820px) {',
      '  [data-sheet][data-sheet-style="journal"] .sh-sheet { padding-left:44px; }',
      '  [data-sheet][data-sheet-style="vellum"] .sh-sheet { padding-inline:42px; }',
      '  [data-sheet][data-sheet-style="night"] .sh-sheet { padding-inline:40px; }',
      '  [data-sheet][data-sheet-style="deck"] .sh-sheet { padding-inline:42px; }',
      '}',
      '@container sheet (max-width:819px) {',
      '  [data-sheet][data-sheet-style="journal"] .sh-sheet { padding-left:36px; }',
      '  [data-sheet][data-sheet-style="vellum"] .sh-sheet,[data-sheet][data-sheet-style="night"] .sh-sheet,[data-sheet][data-sheet-style="deck"] .sh-sheet { padding-inline:30px; }',
      '}',
      '@container sheet (max-width:600px) {',
      '  [data-sheet][data-sheet-style="journal"] .sh-sheet { padding-left:30px;padding-right:18px; }',
      '  [data-sheet][data-sheet-style="vellum"] .sh-sheet,[data-sheet][data-sheet-style="night"] .sh-sheet,[data-sheet][data-sheet-style="deck"] .sh-sheet { padding-inline:22px; }',
      '}',
      // Pieces the design draws that need a rule of their own.
      '[data-sheet] .fold-body { overflow: hidden; }',
      '[data-sheet] .sh-port img { object-fit: cover; }',
      '[data-sheet] .sh-port-ph { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; color: var(--paper-mute); font-size: calc(30px * var(--ts)); }',
      '[data-sheet] .sh-fold { grid-column: 1 / -1; }',
      // Chronicle's picker inserts its fold after the anchor, so it is a grid item of the band and must span it, not widen the portrait column.
      '[data-sheet] .sh-id > .ag-fold { grid-column: 1 / -1; min-width: 0; }',
      '[data-sheet] .sh-fold:empty { display: none; }',
      '[data-sheet] .sh-empty { margin: 0; font-style: italic; }',
      '[data-sheet] .sh-on { font: 600 calc(10.5px * var(--ts)) var(--paper-ui-font); color: var(--paper-neg); }',
      '[data-sheet] .sh-cnd--warn { border-color: var(--paper-warn); color: var(--paper-warn); background: color-mix(in srgb, var(--paper-warn) 6%, transparent); }',
      '[data-sheet] .ft-flat { display: flex; align-items: center; gap: 8px; padding: 7px 2px; font: 700 calc(14.5px * var(--ts)) var(--paper-font); color: var(--paper-ink); }',
      '[data-sheet] .sn-jump { margin:0 0 10px;font:500 calc(12.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sn-p { margin:0 0 8px;font-size:calc(14px * var(--ts));line-height:1.6;color:var(--paper-ink-soft);white-space:pre-line;overflow-wrap:anywhere; }',
      '[data-sheet] .sn-more > summary { list-style:none;cursor:pointer;display:inline-block;margin-top:2px; }',
      '[data-sheet] .sn-more > summary::-webkit-details-marker { display:none; }',
      '[data-sheet] .sn-more.is-in > summary { display:none; }',
      '[data-sheet] .sn-less { display:block;margin-top:2px; }',
      '[data-sheet] .sh-golink .sh-pullbtn { width:100%;text-align:left; }',
      '[data-sheet] .ft-desc { white-space: pre-line; overflow-wrap: anywhere; }',
      '[data-sheet] [data-tip] { cursor: help; }',
      '[data-sheet] .ds-ref:hover::after, [data-sheet] .ds-ref:focus-visible::after { content: none; }',
      // The abilities panel is a master-detail; a panel is 390px wide, so the rail sits above the card instead of beside it.
      '[data-sheet] .ds-tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-bottom: 10px; border-bottom: 1px solid var(--paper-edge); }',
      '[data-sheet] .ds-tab { display: inline-flex; align-items: center; gap: 6px; border: 0; border-bottom: 2px solid transparent; background: none; padding: 5px 10px; color: var(--paper-mute); font: 600 calc(12.5px * var(--ts)) var(--paper-ui-font); cursor: pointer; }',
      '[data-sheet] .ds-tab--on { color: var(--paper-ink); border-bottom-color: var(--paper-accent); }',
      '[data-sheet] .ds-tab em { font-style: normal; font-size: calc(11px * var(--ts)); color: var(--paper-mute); font-variant-numeric: tabular-nums; }',
      '[data-sheet] .ds-ab-grp--off, [data-sheet] .ds-ab-grp--empty, [data-sheet] .ds-li--hidden { display: none; }',
      '[data-sheet] .ds-ab-grp--filtering .ds-ab-grp__rows { display: block; }',
      '[data-sheet] .ds-ab-grp--off.ds-ab-grp--filtering:not(.ds-ab-grp--empty) { display: block; }',
      '[data-sheet] .ds-md { display: flex; flex-direction: column; gap: 10px; }',
      '[data-sheet] .ds-rail { border: 1px solid var(--paper-edge); border-radius: 4px; max-height: 210px; overflow: hidden auto; overscroll-behavior: contain; }',
      '[data-sheet] .ds-rail__tools { position: sticky; top: 0; z-index: 2; padding: 6px; background: var(--paper-cut); border-bottom: 1px solid var(--paper-edge); }',
      '[data-sheet] .ds-rail__filter { width: 100%; box-sizing: border-box; padding: 5px 8px; border: 1px solid var(--paper-edge); border-radius: 4px; background: rgb(var(--paper-hl) / calc(.55 * var(--hlk))); color: var(--paper-ink); font: 500 calc(13px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .ds-rail__empty { padding: 12px; text-align: center; font: 500 calc(12px * var(--ts)) var(--paper-ui-font); color: var(--paper-mute); }',
      '[data-sheet] .ds-li { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px; border: 0; border-top: 1px dashed var(--paper-edge); background: none; text-align: left; color: var(--paper-ink-soft); font: 600 calc(13.5px * var(--ts)) var(--paper-font); cursor: pointer; }',
      '[data-sheet] .ds-li:first-child { border-top: 0; }',
      '[data-sheet] .ds-li:hover { background: rgb(var(--paper-hl) / calc(.4 * var(--hlk))); }',
      '[data-sheet] .ds-li--sel { color: var(--paper-ink); background: rgb(var(--paper-hl) / calc(.6 * var(--hlk))); box-shadow: inset 3px 0 0 var(--paper-accent); }',
      '[data-sheet] .ds-li--dim { color: var(--paper-mute); }',
      '[data-sheet] .ds-li__nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '[data-sheet] .ds-li__c { margin-left: auto; flex: none; color: var(--paper-accent); font: 600 calc(12px * var(--ts)) var(--paper-ui-font); font-variant-numeric: tabular-nums; }',
      '[data-sheet] .ds-pane { min-width: 0; }',
      '[data-sheet] .ds-pane__empty { border: 1px dashed var(--paper-edge); border-radius: 4px; padding: 24px 16px; text-align: center; color: var(--paper-mute); }',
      '[data-sheet] .ds-pane__empty-t { font-weight: 700; color: var(--paper-ink-soft); }',
      '[data-sheet] .ds-pane__empty-d { font: 500 calc(12px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .ds-muted { color: var(--paper-mute); }',
      '[data-sheet] .ds-card { border: 1px solid var(--paper-edge); border-radius: 4px; padding: 10px 12px; background: rgb(var(--paper-hl) / calc(.3 * var(--hlk))); cursor: pointer; }',
      '[data-sheet] .ds-card:hover, [data-sheet] .ds-card:focus-visible { border-color: var(--paper-accent); }',
      '[data-sheet] .ds-card__h, [data-sheet] .ds-big__h { display: flex; align-items: center; gap: 8px; }',
      '[data-sheet] .ds-card__h { margin-bottom: 6px; }',
      '[data-sheet] .ds-card__nm, [data-sheet] .ds-big__nm { font: 700 calc(15px * var(--ts)) var(--paper-head-font); color: var(--paper-ink); }',
      '[data-sheet] .ds-card__sig { flex: none; border: 1px solid var(--paper-accent); border-radius: 3px; padding: 0 5px; color: var(--paper-accent); font: 700 calc(9.5px * var(--ts)) / 15px var(--paper-ui-font); letter-spacing: .08em; text-transform: uppercase; }',
      '[data-sheet] .ds-card__cost, [data-sheet] .ds-big__meta { margin-left: auto; flex: none; color: var(--paper-accent); font: 600 calc(11px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .ds-tr, [data-sheet] .ds-big__tier { display: flex; gap: 10px; padding: 3px 0; font-size: calc(13px * var(--ts)); line-height: 1.45; }',
      '[data-sheet] .ds-tr__b, [data-sheet] .ds-big__tb { flex: none; min-width: 46px; color: var(--paper-accent); font: 700 calc(11.5px * var(--ts)) / 1.7 var(--paper-ui-font); font-variant-numeric: tabular-nums; }',
      '[data-sheet] .ds-tr__t, [data-sheet] .ds-big__tt { color: var(--paper-ink); }',
      '[data-sheet] .ds-card__line { display: flex; gap: 10px; padding: 3px 0; font-size: calc(13px * var(--ts)); }',
      '[data-sheet] .ds-card__k, [data-sheet] .ds-big__sk, [data-sheet] .ds-big__block-k, [data-sheet] .ds-big__sec, [data-sheet] .ds-for__sub { color: var(--paper-mute); font: 600 calc(9.5px * var(--ts)) var(--paper-ui-font); letter-spacing: .09em; text-transform: uppercase; }',
      '[data-sheet] .ds-card__eff { padding: 3px 0; font-size: calc(13px * var(--ts)); line-height: 1.5; }',
      '[data-sheet] .ds-card__hint { margin-top: 6px; color: var(--paper-accent); font: 600 calc(11px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .ds-big { border: 1px solid var(--paper-accent); border-radius: 4px; background: rgb(var(--paper-hl) / calc(.3 * var(--hlk))); }',
      '[data-sheet] .ds-big__h { padding: 9px 12px; border-bottom: 1px solid var(--paper-edge); cursor: pointer; }',
      '[data-sheet] .ds-big__x { flex: none; border: 0; background: none; padding: 2px 4px; color: var(--paper-ink-soft); font: inherit; cursor: pointer; }',
      '[data-sheet] .ds-big__sec { padding: 6px 12px; border-bottom: 1px solid var(--paper-edge); }',
      '[data-sheet] .ds-big__n { margin-right: 5px; color: var(--paper-accent); }',
      '[data-sheet] .ds-big__kw { display: flex; flex-wrap: wrap; gap: 5px; padding: 8px 12px; }',
      '[data-sheet] .ds-big__kw span { border: 1px solid var(--paper-edge); border-radius: 999px; padding: 0 8px; color: var(--paper-ink-soft); font: 600 calc(10.5px * var(--ts)) var(--paper-ui-font); }',
      '[data-sheet] .ds-big__stats { display: flex; flex-wrap: wrap; border-bottom: 1px dashed var(--paper-edge); }',
      '[data-sheet] .ds-big__stat { flex: 1 1 33%; padding: 6px 12px; }',
      '[data-sheet] .ds-big__sk, [data-sheet] .ds-big__sv { display: block; }',
      '[data-sheet] .ds-big__sv { color: var(--paper-ink); font: 700 calc(13px * var(--ts)) var(--paper-font); }',
      '[data-sheet] .ds-big__flavor { padding: 8px 12px; font-style: italic; border-bottom: 1px dashed var(--paper-edge); }',
      '[data-sheet] .ds-big__ladder { display: flex; flex-direction: column; padding: 4px 12px; }',
      '[data-sheet] .ds-big__block { padding: 8px 12px; border-top: 1px dashed var(--paper-edge); font-size: calc(13px * var(--ts)); line-height: 1.5; }',
      '[data-sheet] .ds-big__block-k { margin-right: 6px; color: var(--paper-accent); }',
      '[data-sheet] .ds-for { padding: 10px 12px 12px; }',
      '[data-sheet] .ds-for__roll { margin-bottom: 8px; font-size: calc(13px * var(--ts)); }',
      '[data-sheet] .ds-for__tier { font-weight: 700; color: var(--paper-accent); }',
      '[data-sheet] .ds-for__bar { display: flex; height: 8px; margin-bottom: 6px; border-radius: 3px; overflow: hidden; background: rgb(var(--paper-burn) / .16); }',
      '[data-sheet] .ds-for__bar i { display: block; height: 100%; }',
      '[data-sheet] .ds-for__o1, [data-sheet] .ds-sw--1 { background: color-mix(in srgb, var(--paper-accent) 32%, transparent); }',
      '[data-sheet] .ds-for__o2, [data-sheet] .ds-sw--2 { background: color-mix(in srgb, var(--paper-accent) 62%, transparent); }',
      '[data-sheet] .ds-for__o3, [data-sheet] .ds-sw--3 { background: var(--paper-accent); }',
      '[data-sheet] .ds-for__key { display: flex; flex-wrap: wrap; gap: 12px; font: 500 calc(11px * var(--ts)) var(--paper-ui-font); color: var(--paper-mute); }',
      '[data-sheet] .ds-for__key b { color: var(--paper-ink); }',
      '[data-sheet] .ds-sw { display: inline-block; width: 8px; height: 8px; margin-right: 5px; border-radius: 2px; vertical-align: middle; }',
      '[data-sheet] .ds-for__sub { margin: 8px 0 3px; }',
      // The paper abilities list: one fold per ability, the header scannable without opening it.
      '[data-sheet] .ab-tools { position: static; margin: 0 0 6px; padding: 0; border: 0; background: none; }',
      '[data-sheet] .ab-fold > summary { flex-wrap: wrap; row-gap: 1px; }',
      '[data-sheet] .ab-head { display: flex; align-items: center; gap: 8px; flex: 1 1 100%; min-width: 0; padding-right: 16px; }',
      '[data-sheet] .ab-fold > summary::after { position: absolute; right: 2px; }',
      '[data-sheet] .ab-fold > summary { position: relative; }',
      '[data-sheet] .ab-name { min-width: 0; overflow-wrap: anywhere; }',
      '[data-sheet] .ab-meta { flex: 1 1 100%; font: 500 calc(11.5px * var(--ts)) var(--paper-ui-font); color: var(--paper-mute); }',
      '[data-sheet] .ab-rules { margin: 0 0 8px; border: 1px solid var(--paper-edge); border-radius: 4px; background: rgb(var(--paper-hl) / calc(.3 * var(--hlk))); }',
      '[data-sheet] .ab-rules > .ds-big__kw { border-bottom: 1px dashed var(--paper-edge); }',
      '[data-sheet] .ab-fold .ds-big__sec--for { padding: 2px 2px 0; border: 0; }',
      '[data-sheet] .ab-fold .ds-for { padding: 4px 2px 10px; }',
      // The identity is one line; culture and career are a quiet word under it.
      '[data-sheet] .sh-id { display:block;padding:0; }',
      '[data-sheet] .sh-idline { margin:0;display:flex;flex-wrap:wrap;align-items:baseline;min-width:0;font:700 calc(15px * var(--ts))/1.45 var(--paper-font);color:var(--paper-ink);overflow-wrap:anywhere; }',
      '[data-sheet] .sh-idval { min-width:0; }',
      // A button can't flow inline, so one that wraps would take the full width
      // and push its dot to a line of its own. The group is a row capped at the
      // line's width: a part keeps its own width and gives way only when part
      // and dot together don't fit, and the dot never shrinks.
      '[data-sheet] .sh-idgrp { display:flex;align-items:baseline;min-width:0;max-width:100%; }',
      '[data-sheet] .sh-idgrp > :not(.sh-idsep) { flex:0 1 auto;min-width:0; }',
      '[data-sheet] .sh-idgrp > .sh-idsep { flex:none; }',
      '[data-sheet] .sh-idgrp button { text-align:left; }',
      '[data-sheet] .sh-idsep { margin:0 .45em;color:var(--paper-mute); }',
      '[data-sheet] .sh-idpick { border:0;border-bottom:1px dashed transparent;background:none;padding:0;margin:0;font:inherit;color:inherit;text-align:left;cursor:pointer;overflow-wrap:anywhere; }',
      '[data-sheet] .sh-idpick:hover,[data-sheet] .sh-idpick[aria-expanded="true"] { color:var(--paper-accent);border-bottom-color:var(--paper-accent); }',
      '[data-sheet] .sh-idmore { display:flex;flex-wrap:wrap;align-items:baseline;gap:0 16px; }',
      // Change and Change picture are quiet words: the accent marks what can be
      // acted on, so they never read as a label or a value beside them. A grey
      // would match the labels under high contrast.
      '[data-sheet] .sh-idmore > .sh-idpick,[data-sheet] .sh-idchange { font:600 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-accent);border-bottom:0;text-underline-offset:3px; }',
      '[data-sheet] :is(.sh-idmore > .sh-idpick,.sh-idchange):is(:hover,[aria-expanded="true"]) { text-decoration:underline; }',
      '[data-sheet] a.sh-idname { text-decoration:none; }',
      '[data-sheet] .sh-origins { border:0;min-width:0; }',
      '[data-sheet] .sh-origins > summary { padding:4px 0;font:600 calc(12px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sh-origins > summary::after { display:none; }',
      '[data-sheet] .sh-origins > summary:hover { color:var(--paper-accent); }',
      '[data-sheet] .sh-origin-row { display:flex;flex-wrap:wrap;align-items:baseline;gap:0 10px;padding:3px 0;font:600 calc(14px * var(--ts)) var(--paper-font);color:var(--paper-ink);overflow-wrap:anywhere; }',
      '[data-sheet] .sh-origin-row .sh-k { flex:none; }',
      '[data-sheet] .sh-origins .sh-sub { margin:4px 0 6px; }',
      // The abilities on the face: a heading per kind of action, one line per ability.
      '[data-sheet] .sh-abs { padding:8px 12px 10px; }',
      '[data-sheet] .sh-abs > .sh-empty { margin:0 0 10px; }',
      '[data-sheet] .sx-grp + .sx-grp { margin-top:12px; }',
      '[data-sheet] .sx-h { display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:2px; }',
      '[data-sheet] .sx-line > summary { display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 10px;align-items:center;position:relative;padding:8px 20px 8px 2px;min-height:44px; }',
      '[data-sheet] .sx-line > summary::after { position:absolute;right:2px;top:15px;margin:0; }',
      '[data-sheet] .sx-top { display:contents; }',
      '[data-sheet] .sx-name { min-width:0;overflow-wrap:anywhere;font:700 calc(14.5px * var(--ts)) var(--paper-head-font);color:var(--paper-ink); }',
      '[data-sheet] .sx-res { text-align:right;white-space:nowrap;font:700 calc(13px * var(--ts)) var(--paper-num-font);color:var(--paper-ink);font-variant-numeric:tabular-nums; }',
      '[data-sheet] .sx-meta { grid-column:1/-1;font:500 calc(11.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-mute); }',
      '[data-sheet] .sx-from { font-style:italic;opacity:.85; }',
      '[data-sheet] .sx-star { margin-right:4px;color:var(--paper-accent); }',
      '[data-sheet] .sx-cost { margin-left:8px;border:1px solid var(--paper-edge);border-radius:999px;padding:0 7px;color:var(--paper-accent);font:700 calc(10.5px * var(--ts))/16px var(--paper-ui-font);white-space:nowrap; }',
      '[data-sheet] .sx-no .sx-name,[data-sheet] .sx-no .sx-res { color:var(--paper-mute); }',
      // On a phone the results drop under the name as three tier boxes.
      '[data-sheet] .sx-tb { display:none; }',
      '@container sheet (max-width:600px) {',
      '  [data-sheet] .sx-res-t { display:none; }',
      '  [data-sheet] .sx-tb { grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:3px 0 1px; }',
      '  [data-sheet] .sx-tbx { min-width:28px;box-sizing:border-box;padding:2px 7px;border:1px solid var(--paper-edge);border-radius:5px;background:var(--paper);text-align:center;font:700 calc(12.5px * var(--ts))/18px var(--paper-num-font);color:var(--paper-ink);font-variant-numeric:tabular-nums; }',
      '  [data-sheet] .sx-tbx:nth-child(2) { border-color:color-mix(in srgb,var(--paper-accent) 35%,var(--paper-edge)); }',
      '  [data-sheet] .sx-tbx:nth-child(3) { border-color:var(--paper-accent);color:var(--paper-accent); }',
      '  [data-sheet] .sx-tbt { margin-left:4px;font:500 calc(11.5px * var(--ts)) var(--paper-ui-font);color:var(--paper-ink-soft); }',
      '  [data-sheet] .sx-no .sx-tbx { color:var(--paper-mute);border-color:var(--paper-edge); }',
      '}',
      '[data-sheet] .sx-no .sx-cost { color:var(--paper-mute);border-style:dashed; }',
      '[data-sheet] .sx-tiers { padding:0 2px 4px; }',
      '[data-sheet] .sx-eff { margin:2px 2px 8px;font-size:calc(13px * var(--ts));line-height:1.5;color:var(--paper-ink-soft); }',
      '[data-sheet] .sx-line .sh-link { margin:0 2px 10px; }',
      '[data-sheet] .sx-full { margin:2px 2px 0; }',
      '[data-sheet] .sx-all { display:block;margin:12px 2px 0; }',
      // Where the hero comes from, and the long entry for each origin; in every style, since the panels open in every style.
      '[data-sheet] .sh-orig { display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:10px 0;border-bottom:1px solid color-mix(in srgb,var(--paper-edge) 60%,transparent); }',
      '[data-sheet] .sh-orig:last-child { border-bottom:0; }',
      '[data-sheet] .sh-orig > .sh-k { grid-column:1 / -1; }',
      '[data-sheet] .sh-orig-b { min-width:0; }',
      '[data-sheet] .sh-orig-b b { font-weight:600;color:var(--paper-ink); }',
      '[data-sheet] .sh-orig-b b.sh-orig-none { font-weight:500;color:var(--paper-mute); }',
      '[data-sheet] .sh-orig-p { margin:4px 0 0;max-width:66ch;white-space:pre-line;font-size:calc(13.5px * var(--ts));line-height:1.5;color:var(--paper-ink-soft); }',
      '[data-sheet] .sh-orig-more { align-self:start;min-height:32px; }',
      '[data-sheet] .sh-kitw { margin-top:6px; }',
      '[data-sheet] .sh-ofacts { display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 16px;margin:8px 0 0; }',
      '[data-sheet] .sh-ofacts div { display:contents; }',
      '[data-sheet] .sh-ofacts :is(dt,dd) { padding:6px 0;border-bottom:1px solid color-mix(in srgb,var(--paper-edge) 60%,transparent);font-size:calc(13.5px * var(--ts));line-height:1.45; }',
      '[data-sheet] .sh-ofacts dt { color:var(--paper-mute); }',
      '[data-sheet] .sh-ofacts dd { margin:0;color:var(--paper-ink); }',
      '[data-sheet] .sh-oq { margin:4px 0 0;padding-left:18px;font-size:calc(13.5px * var(--ts));line-height:1.5;color:var(--paper-ink-soft); }',
      '[data-sheet] .rule b small { float:right;font-weight:500;color:var(--paper-mute); }',
      // The floating definition tooltip is appended to <body>, outside the sheet, as on the box render.
      '.ds-tipbox { box-sizing: border-box; position: fixed; z-index: 9999; width: max-content; max-width: 280px; white-space: normal; padding: 8px 11px; border-radius: 8px; font-size: 11.5px; font-weight: 500; line-height: 1.45; color: #f1f5f9; background: #1e293b; border: 1px solid rgba(168, 85, 247, 0.45); box-shadow: 0 10px 28px -8px rgba(0, 0, 0, 0.55); pointer-events: none; opacity: 0; visibility: hidden; }',
      '.ds-tipbox--measuring { left: -9999px; top: -9999px; }',
      '.ds-tipbox--visible { visibility: visible; opacity: 1; }'
    ].concat(quietLookCss(), dashCss(), headingCss(), PORTRAIT_MENU_CSS).join('\n');
    var style = document.createElement('style');
    style.id = 'ds-character-sheet-paper-styles';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── refreshing in place ────────────────────────────────────────────

  // Chronicle's mount carries everything it says about the hero in data-*
  // attributes; nothing in the page or this widget writes data-* onto it.
  function mountAttrs(node) {
    var out = {};
    [].forEach.call(node.attributes || [], function (a) {
      if (a.name.indexOf('data-') === 0) out[a.name] = a.value;
    });
    return out;
  }
  function sameMount(a, b) {
    var x = mountAttrs(a), y = mountAttrs(b), k;
    for (k in x) if (x[k] !== y[k]) return false;
    for (k in y) if (!(k in x)) return false;
    return true;
  }
  function takeMount(el, fresh) {
    var want = mountAttrs(fresh), have = mountAttrs(el), k;
    for (k in have) if (!(k in want)) el.removeAttribute(k);
    for (k in want) if (have[k] !== want[k]) el.setAttribute(k, want[k]);
    el._csStale = false;
  }

  // The mount's copy of the fields is what a refresh draws from, unless the
  // reader has saved since it arrived; then the hero is read from Chronicle.
  function seedOf(el) {
    var seed = parseJsonAttr((el.dataset || {}).fieldsData, null);
    return seed && (seed.fields_data || seed.custom_fields) && !el._csStale ? seed : null;
  }

  // The reader's own save is newer than any load or check already under way,
  // so those lose. One that was bringing in someone else's change starts
  // again, reading the hero from Chronicle until a fresh mount arrives.
  function wroteHere(inst, el) {
    if (!el._csLive) return;
    var pending = !!(el._csWait || el._csLoading);
    el._csStale = true;
    el._csLive = {};
    el._csLoading = null;
    clearTimeout(el._csWait);
    el._csWait = null;
    if (pending) inst.init(el, {}, true);
  }

  // A new ancestry, kit or trait changes what the book gives a hero made only
  // in Chronicle, so the sheet is read and worked out again.
  function rebook(inst, el, data) {
    if (!foundryLinked(data) && el._csLive && !el._csLoading) inst.init(el, {}, true);
  }

  // What the sheet fetched for itself beside its mount: the layers, the
  // choice-rule lines and, for a mount without the hero's fields, the hero.
  // These can change while the mount reads the same.
  function seenKey(lv, rules, entity) {
    return JSON.stringify([lv.layers, lv.canEdit, rules.breaks, rules.waiting,
      entity ? [entity.name, entity.visibility, entity.fields_data || entity.custom_fields] : null]);
  }

  // A redraw would wipe what the reader is in the middle of: an open field
  // editor or origin pick, an unpushed or pushing transformation preview, or
  // a pulled-out panel.
  function holdsWork(inst, el) {
    var st = inst._tf;
    if (st && (st.busy || st.saving || st.add || st.remove || inst._tfAdjDirty)) return true;
    if (inst._panelBody && inst._panelBody.isConnected) return true;
    // An open stat card, or a roll on its way, waits too: a redraw would drop it.
    if (inst._sc && inst._sc.card && inst._sc.card.isConnected) return true;
    if (inst._cd || inst._condLeft) return true;
    for (var k in useStates) if (useStates[k].busy) return true;
    return [].some.call(el.querySelectorAll('[data-cs-ed-host],[data-cs-pick-fold]'), function (n) { return !!n.firstChild; });
  }

  // A refresh draws at once when the reader holds nothing. Otherwise it
  // waits until they put it away, then loads again rather than drawing what
  // it has, which predates anything they saved meanwhile.
  var WAIT_MS = 1000;
  function drawWhenFree(inst, el, draw) {
    var live = el._csLive;
    clearTimeout(el._csWait);
    el._csWait = null;
    if (!holdsWork(inst, el)) { draw(); return; }
    (function wait() {
      el._csWait = setTimeout(function () {
        el._csWait = null;
        if (el._csLive !== live) return;
        if (holdsWork(inst, el)) wait(); else inst.init(el, {}, true);
      }, WAIT_MS);
    })();
  }

  // With the mount unchanged the hero's fields are as drawn; only what the
  // sheet fetched itself is asked for again, and the sheet loads afresh only
  // when that differs. A failed check, any one request of it, changes
  // nothing.
  function recheck(inst, el) {
    var live = el._csLive, seen = el._csSeen, ds = el.dataset || {};
    if (!live || !seen) return;
    var cid = ds.campaignId || '', eid = ds.entityId || '';
    el._csLoading = live;
    function done() { if (el._csLoading === live) el._csLoading = null; }
    Promise.all([
      fetchLayers(cid, eid, true),
      (flag(ds.isOwner) || flag(ds.isGm)) ? fetchChoiceRules(cid, eid, true) : Promise.resolve({ breaks: [], waiting: [] }),
      seedOf(el) || !cid || !eid ? Promise.resolve(null) : fetchEntity(cid, eid)
    ]).then(function (got) {
      done();
      if (el._csLive !== live || seenKey(got[0], got[1], got[2]) === seen) return;
      inst.init(el, {}, true);
    }, done);
  }

  // ── widget ─────────────────────────────────────────────────────────

  if (Chronicle) Chronicle.register('character-sheet', {
    // refresh is set only by update: a sheet is already drawn on el, and it
    // stays up until the new drawing replaces it.
    init: function (el, config, refresh) {
      config = config || {};
      var ds = el.dataset || {};
      var entityId = config.entity_id || config.entityId || ds.entityId || '';
      var campaignId = config.campaign_id || config.campaignId || ds.campaignId || '';
      // csrfToken is part of the mount contract but unused: apiFetch sends its own.
      var csrfToken = ds.csrfToken || '';
      void csrfToken;
      var entityObj = parseJsonAttr(ds.fieldsData, null);
      var children = parseJsonAttr(ds.children, []);

      // The renderer owns the real glossary route and degrades to an empty
      // glossary when there is no campaign id; the basePath argument has no
      // route behind it, so passing '' makes the degradation explicit.
      if (!refresh || !refRenderer) {
        refRenderer = (typeof DrawSteelRefRenderer !== 'undefined')
          ? new DrawSteelRefRenderer('', campaignId)
          : null;
      }

      if (paperAvailable()) injectPaperStyles(); else injectStyles();
      el.classList.add('ds-sheet');
      el._csKey = campaignId && entityId ? campaignId + '/' + entityId : '';
      if (!refresh) holdKeptHeight(el);
      // A sheet the page swapped out while its data was loading must not draw
      // later, or it would take the view kept for the sheet that replaced it.
      var live = el._csLive = {};
      function gone() { return el._csLive !== live; }
      if (refresh) el._csLoading = live;
      function loaded() { if (el._csLoading === live) el._csLoading = null; }

      var self = this;
      var seeded = refresh ? !!seedOf(el) : !!(entityObj && (entityObj.fields_data || entityObj.custom_fields));
      function finish(entity) {
        var data = {
          // Chronicle serializes the field bundle as `fields_data` (the platform-wide
          // key — entity API and the mount seed both use it). Earlier payloads used
          // `custom_fields`; read fields_data first, fall back for compatibility.
          // Reading the wrong key here is what rendered every stat as 0.
          fields: (entity && (entity.fields_data || entity.custom_fields)) || {},
          name: (entity && entity.name) || 'Unnamed Hero',
          imagePath: (entity && entity.image_path) || '',
          standInPath: ds.standinImage || '',
          classPicture: readPicture(ds.heroPicture),
          // The hero creator's sheet so far: the picture stands right above it.
          inCreator: ds.heroPreview != null,
          campaignId: campaignId,
          entityId: entityId,
          children: Array.isArray(children) ? children : [],
          // Viewer/permission context from the Chronicle mount (data-* attrs),
          // all false/empty when the host omits them. isGm gates GM Lore;
          // isOwner (with isGm) gates the private Background, so a viewer who
          // may not read them sees no box. canEditIdentity makes the origin
          // values pickable; canChangeImage shows the picture's Change chip;
          // armoryItems drops the in-sheet Inventory because
          // the host shows one item list itself. sheetHistory turns on the
          // quick minus and plus beside the vitals.
          isGm: flag(ds.isGm),
          isOwner: flag(ds.isOwner),
          visibility: (entity && entity.visibility) || ds.visibility || '',
          canEditIdentity: flag(ds.canEditIdentity),
          canChangeImage: flag(ds.canChangeImage),
          // Only an explicit "false" frees the class pick and drops the
          // Foundry wording; a host that omits it keeps the old behaviour.
          foundryLinked: ds.foundryLinked !== 'false' && ds.foundryLinked !== '0',
          armoryItems: flag(ds.armoryItems),
          sheetHistory: flag(ds.sheetHistory)
        };
        var loadRef = refRenderer ? refRenderer.load() : Promise.resolve();
        // The drawer's presets load only for a Director Chronicle lets
        // change this hero, after the layers say so.
        var layered = fetchLayers(campaignId, entityId, refresh).then(function (lv) {
          if (!lv.canEdit || !data.isGm) return { lv: lv, tf: null };
          return loadTransformData(campaignId).then(function (d) {
            return { lv: lv, tf: { canEdit: true, layers: lv.layers, presets: d.presets, ancestries: d.ancestries, canSave: d.canSave } };
          });
        });
        var editing = data.canEditIdentity ? ensureEditRefs(campaignId, EDIT_FILES.traits) : Promise.resolve();
        var origins = ensureEditRefs(campaignId, Object.keys(ORIGIN_FILES).map(function (k) { return ORIGIN_FILES[k]; }).concat(GRANT_FILES));
        var rules = (data.isOwner || data.isGm) ? fetchChoiceRules(campaignId, entityId, refresh) : Promise.resolve({ breaks: [], waiting: [] });
        var carried = (!data.armoryItems && !data.children.length) ? fetchCarried(campaignId, entityId) : Promise.resolve(null);
        var windowed = data.isOwner ? fetchHeroWindow(campaignId, entityId) : Promise.resolve(null);
        Promise.all([loadRef, loadSkillDefs(campaignId), layered, loadPerkDefs(campaignId), editing, rules, loadAbilityDefs(campaignId), origins, carried, windowed]).then(function (got) {
          if (gone()) return;
          loaded();
          data.heroWindow = got[9];
          if (got[8] && got[8].length) data.children = got[8];
          el._csSeen = seenKey(got[2].lv, got[5], seeded ? null : entity);
          data.choiceBreaks = got[5].breaks;
          data.choiceWaiting = got[5].waiting;
          if (refRenderer) refRenderer.injectStyles();
          data.tf = got[2].tf;
          // The address's preview is a one-time hand-over from the Workshop;
          // a refresh keeps the drawer as the Director left it.
          var st = !data.tf ? null : refresh ? self._tf : tfFromAddress(data, typeof location !== 'undefined' ? location.search : '');
          if (st) { self._tf = st; data.tfState = st; }
          fillFromBook(data);
          var draw = function () { mountSheet(self, el, withLayers(data, got[2].lv.layers, st ? tfPreview(data, st) : null), refresh); };
          if (!refresh) { draw(); return; }
          drawWhenFree(self, el, function () { detachListeners(self, el); draw(); });
        }, function () {
          // Only a refresh's loads reject: the last drawing stays up.
          if (!gone()) loaded();
        });
      }

      if (seeded) {
        finish(entityObj);
      } else if (entityId && campaignId) {
        fetchEntity(campaignId, entityId).then(finish).catch(function (err) {
          // The server's message is never shown verbatim — only a fixed,
          // safe string reaches the user; the real error stays in the
          // console for diagnostics.
          if (typeof console !== 'undefined') console.warn('Character Sheet: entity load failed', err);
          if (!gone()) loaded();
          // A refresh that cannot load leaves the last drawing up.
          if (!gone() && !(refresh && el._csSeen)) renderError(el, 'Failed to load character.');
        });
      } else {
        renderError(el, 'No entity context available.');
      }
    },

    // A page refresh hands over the fresh mount. Unchanged, the drawing is
    // left exactly as it is (tabs, panels, editors, scroll, focus). Changed,
    // the sheet takes the new attributes and loads again over the old
    // drawing; mountPaper carries the reader's dashboard view across.
    update: function (el, fresh) {
      if (!fresh || !fresh.attributes) return;
      if (sameMount(el, fresh)) { recheck(this, el); return; }
      takeMount(el, fresh);
      this.init(el, {}, true);
    },

    destroy: function (el) {
      keepDashView(el);
      stopMarks(el);
      syncDock(el, false);
      el._csLive = null;
      el._csLoading = null;
      clearTimeout(el._csWait);
      el._csWait = null;
      if (el._csSurfaceCleanup) { try { el._csSurfaceCleanup(); } catch (e) {} el._csSurfaceCleanup = null; }
      detachListeners(this, el);
      this._tf = null;
      if (_tipbox && _tipbox.parentNode) _tipbox.parentNode.removeChild(_tipbox);
      _tipbox = null;
      el.classList.remove('ds-sheet');
      el.innerHTML = '';
    }
  });

  if (Chronicle) registerBoxes();

  // The Workshop's "Put the transformation on the hero" runs here, in the
  // Director's browser, because only the sheet can preview it before Push.
  if (Chronicle) {
    Chronicle.homebrewActions = Chronicle.homebrewActions || {};
    Chronicle.homebrewActions['put-on-transformation'] = putOnFromRule;
  }

  // Test seam: expose the pure helpers for Node unit tests. Inert in a browser
  // (no CommonJS `module`), so the widget's runtime behavior is unchanged.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      fillFromBook: fillFromBook, bookFigure: bookFigure, classAbilities: classAbilities, grantedAbilities: grantedAbilities, useBarHtml: useBarHtml, useInner: useInner, condIds: condIds, condPut: condPut, condStuck: condStuck, condCardHtml: condCardHtml, COND_OPTIONS: COND_OPTIONS,
      setRefRenderer: function (r) { refRenderer = r; }, dashAbRow: dashAbRow, abilityRulesHtml: abilityRulesHtml, showPicture: showPicture,
      statCardHtml: statCardHtml, statSources: statSources, saveSources: saveSources, saveText: saveText, saveRollText: saveRollText, formulaText: formulaText, canRollStats: canRollStats,
      loadAbilityDefs: loadAbilityDefs, setAbilityDefs: function (arr) { abilityDefs = arr ? indexAbilities(arr) : null; }, abilitiesShort: abilitiesShort, fillFromPackage: fillFromPackage, abilityKey: abilityKey, parseAbilities: parseAbilities,
      jumpTop: jumpTop, groupOf: groupOf, charLabel: charLabel, firstName: firstName, slugify: slugify,
      humanizeId: humanizeId, powerRollLabel: powerRollLabel, distanceLabel: distanceLabel,
      targetLabel: targetLabel, costLabel: costLabel, safeEvalArith: safeEvalArith,
      substituteFormula: substituteFormula, tierFragments: tierFragments, tierOdds: tierOdds,
      classifyFeature: classifyFeature, htmlToText: htmlToText,
      stripEnrichers: stripEnrichers, cleanFoundryText: cleanFoundryText,
      cleanFoundryProse: cleanFoundryProse, SKILL_TO_GROUP: SKILL_TO_GROUP,
      esc: esc, escAttr: escAttr, safeImgUrl: safeImgUrl, portraitSrc: portraitSrc, readPicture: readPicture, movePortrait: movePortrait, headingCss: headingCss, rIdentity: rIdentity, buildSchema: buildSchema, rVitals: rVitals, rAbilities: rAbilities, rKit: rKit,
      clampTooltipPos: clampTooltipPos, fetchEntity: fetchEntity,
      paperAvailable: paperAvailable, paperSheetHtml: paperSheetHtml, paperPanels: paperPanels,
      pIdentity: pIdentity, pIdentityInner: pIdentityInner, pTurn: pTurn, pAbilities: pAbilities, actionKind: actionKind, isCommonAbility: isCommonAbility, COMMON_ABILITIES: COMMON_ABILITIES, heroBest: heroBest, heroResult: heroResult, pKitPanel: pKitPanel, kitObject: kitObject,
      pItemsPanel: pItemsPanel, pFeaturesPanel: pFeaturesPanel, pSkillsPanel: pSkillsPanel,
      pNotesPanel: pNotesPanel, pDamagePanel: pDamagePanel, pProgPanel: pProgPanel, pProgPart: pProgPart, dashProg: dashProg,
      progState: progState, progCanEdit: progCanEdit, progTyped: progTyped, progRespite: progRespite, progBankPatch: progBankPatch,
      progAddPatch: progAddPatch, progUndoPatch: progUndoPatch, progFailKind: progFailKind, progActions: progActions,
      topChar: topChar, potencyOf: potencyOf, dashTabList: dashTabList, dashBoxes: dashBoxes, dashUnder: dashUnder, dashRailInner: dashRailInner,
      dashPaneHtml: dashPaneHtml, dashTodoTags: dashTodoTags, setDashTab: setDashTab, keepDashView: keepDashView, dashViewToKeep: dashViewToKeep, holdKeptHeight: holdKeptHeight, applyDashView: applyDashView, dashCss: dashCss,
      dashAbilities: dashAbilities, dashAbCard: dashAbCard, setDashFilter: setDashFilter, setDashAfford: setDashAfford,
      originRows: originRows, kitWords: kitWords, kitNames: kitNames, morePicks: morePicks, skillsWanted: skillsWanted, skillsShort: skillsShort, pIdentityTodo: pIdentityTodo, shortOf: shortOf, unfinishedTape: unfinishedTape, goToMissing: goToMissing, noKitNote: noKitNote, originPanelHtml: originPanelHtml, syncPageHooks: syncPageHooks,
      staminaState: staminaState, vtLimits: vtLimits, vtClamp: vtClamp, vtParse: vtParse, vtPopHtml: vtPopHtml, markGroup: markGroup, markWords: markWords, attachMarks: attachMarks, MARK_AT: MARK_AT, mountSheet: mountSheet, shutCommonFolds: shutCommonFolds,
      Layers: Layers, withLayers: withLayers, fetchLayers: fetchLayers,
      presetLayer: presetLayer, oldAncestryTraits: oldAncestryTraits, originEntry: originEntry, pChanges: pChanges, tfPreview: tfPreview,
      tfState: tfState, quickPicks: quickPicks, attachChanges: attachChanges, loadTransformData: loadTransformData,
      ownPreset: ownPreset, presetRecipe: presetRecipe, tfFromAddress: tfFromAddress, putOnFromRule: putOnFromRule,
      loadOwnPresets: loadOwnPresets, choiceNotesHtml: choiceNotesHtml, fetchChoiceRules: fetchChoiceRules,
      ancestryPurchase: ancestryPurchase, grantsFor: grantsFor, grantRows: grantRows, classSkillRows: classSkillRows, skillSlug: skillSlug, cleanList: cleanList,
      fixedSkill: fixedSkill, grantedSkills: grantedSkills, grantSourceText: grantSourceText,
      listProblem: listProblem, languageMatches: languageMatches, languageSpelling: languageSpelling, featureOf: featureOf, pTraits: pTraits, edBackstoryHtml: edBackstoryHtml, edGmLoreHtml: edGmLoreHtml, edAboutHtml: edAboutHtml, pAbout: pAbout, edTraitsHtml: edTraitsHtml,
      edSkillsHtml: edSkillsHtml, skillsLeft: skillsLeft, skillsTallyText: skillsTallyText, edPerksHtml: edPerksHtml, collectEditor: collectEditor, canEditLists: canEditLists, canEditSkills: canEditSkills,
      wroteHere: wroteHere, fetchCarried: fetchCarried, syncDock: syncDock, dashTabs: dashTabs, dashEquipment: dashEquipment, cantPay: cantPay,
      loadOwnEntries: loadOwnEntries,
      setEditRefs: function (refs, perks) { editRefs = refs || {}; perkDefs = perks || null; }
    };
  }
})();
