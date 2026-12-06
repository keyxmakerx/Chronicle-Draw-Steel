/**
 * Draw Steel Reference Renderer
 * Resolves {@category term} references in text to styled tooltip spans.
 * Compatible with Chronicle.escapeHtml() — parse AFTER escaping.
 *
 * Usage in widgets:
 *   var ref = new DrawSteelRefRenderer(basePath, campaignId);
 *   ref.load().then(function () {
 *     var html = ref.renderText(Chronicle.escapeHtml(someText));
 *   });
 */
/* global Chronicle */
var DrawSteelRefRenderer = (function () {
  'use strict';

  var REF_PATTERN = /\{@(\w+)\s+([^|}]+)(?:\|([^}]+))?\}/g;
  var _glossaryCache = null;
  var _stylesInjected = false;

  function RefRenderer(basePath, campaignId) {
    this._basePath = basePath || '';
    this._campaignId = campaignId || '';
    this._glossary = null;
    this._loaded = false;
  }

  RefRenderer.prototype.load = function () {
    var self = this;
    if (_glossaryCache) {
      self._glossary = _glossaryCache;
      self._loaded = true;
      return Promise.resolve();
    }
    // Campaign-scoped is the only shape Chronicle actually serves (SystemDataAPI);
    // basePath is a fallback for a host serving the package statically. With
    // neither, there is no source and the catch below leaves an empty glossary.
    var url = this._campaignId
      ? '/campaigns/' + encodeURIComponent(this._campaignId) + '/systems/drawsteel/rules-glossary'
      : (this._basePath ? this._basePath + 'data/rules-glossary.json' : '');
    if (!url) {
      self._glossary = Object.create(null);
      self._loaded = true;
      return Promise.resolve();
    }
    var fetchFn = this._campaignId && typeof Chronicle !== 'undefined' && Chronicle.apiFetch
      ? Chronicle.apiFetch
      : fetch;
    return fetchFn(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        // No prototype, so a term like "constructor" finds no entry instead
        // of an Object method.
        var map = Object.create(null);
        var entries = Array.isArray(data) ? data : (data.results || data.entries || []);
        for (var i = 0; i < entries.length; i++) {
          map[entries[i].slug || entries[i].id] = entries[i];
        }
        self._glossary = map;
        self._loaded = true;
        return self._loadKeywords(fetchFn).then(function () { _glossaryCache = map; });
      })
      .catch(function () {
        // Degrade this instance only; don't cache {} into _glossaryCache, or one
        // transient fetch failure freezes every later renderer with no retry.
        self._glossary = Object.create(null);
        self._loaded = true;
      });
  };

  // _loadKeywords adds the ability keywords the glossary has no entry for
  // (Charge, Green, Void, Resistance…), so every keyword on a stat block has
  // help. The glossary's own entry wins a clash. A failed read adds nothing.
  RefRenderer.prototype._loadKeywords = function (fetchFn) {
    var map = this._glossary;
    if (!this._campaignId || !map) return Promise.resolve();
    var url = '/campaigns/' + encodeURIComponent(this._campaignId) + '/systems/drawsteel/data/ability-keywords.json';
    return Promise.resolve().then(function () { return fetchFn(url); })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = Array.isArray(data) ? data : [];
        for (var i = 0; i < list.length; i++) {
          var k = list[i];
          var slug = k && String(k.slug || '').toLowerCase();
          if (!slug || map[slug]) continue;
          map[slug] = { slug: slug, name: k.name || slug, summary: k.summary || '', description: k.description || k.summary || '', properties: { category: 'keyword' } };
        }
      })
      .catch(function () { /* keywords stay as the glossary has them */ });
  };

  // Looks up a glossary entry by slug/term (case-insensitive), for attaching a
  // tooltip to a bare term not wrapped in {@…} syntax. Null until loaded.
  RefRenderer.prototype.getEntry = function (termId) {
    if (!this._glossary || termId == null) return null;
    return this._glossary[String(termId).toLowerCase().trim()] || null;
  };

  // Splits escaped HTML into tags and text. A tag may hold ">" inside a quoted
  // attribute (a tooltip), so quoted values are skipped as a unit.
  var TAG_RE = /(<[^>"]*(?:"[^"]*"[^>"]*)*>)/;

  // Wraps bare condition terms in the text between tags, whole-word, first
  // occurrence of each. Text inside an existing ds-ref span (its label) is left
  // alone, and attributes are never touched, so output of renderText can be
  // scanned safely. Keywords are handled separately via badges.
  RefRenderer.prototype.scanText = function (escapedHtml) {
    if (!this._loaded || !escapedHtml || !this._glossary) return escapedHtml || '';
    if (!this._scanList) {
      var list = [];
      for (var slug in this._glossary) {
        if (!Object.prototype.hasOwnProperty.call(this._glossary, slug)) continue;
        var e = this._glossary[slug];
        var cat = (e.properties && e.properties.category) || e.category || '';
        if (cat === 'condition') list.push({ name: e.name || slug, slug: slug, cat: cat, def: e.description || '' });
      }
      list.sort(function (a, b) { return b.name.length - a.name.length; });
      this._scanList = list;
    }
    var html = escapedHtml;
    this._scanList.forEach(function (t) {
      var re = new RegExp('\\b(' + t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')\\b', 'i');
      // A term the marker pass already rendered is not wrapped a second time.
      if (html.indexOf('data-ref-id="' + t.slug + '"') !== -1) return;
      var parts = html.split(TAG_RE), depth = 0, done = false;
      for (var i = 0; i < parts.length && !done; i++) {
        var part = parts[i];
        if (i % 2 === 1) {
          if (/^<span\b[^>]*\bds-ref\b/i.test(part) && depth === 0) depth = 1;
          else if (depth > 0 && /^<span\b/i.test(part)) depth++;
          else if (depth > 0 && /^<\/span\s*>/i.test(part)) depth--;
        } else if (depth === 0 && re.test(part)) {
          // Function replacer so a `$` in the definition or the matched term
          // is literal, not a String.replace pattern.
          parts[i] = part.replace(re, function (m, g1) {
            return '<span class="ds-ref ds-ref--' + _safeClass(t.cat) + '" tabindex="0"' +
              ' data-ref-id="' + _safeAttr(t.slug) + '"' +
              ' data-ref-tip="' + String(t.def).replace(/"/g, '&quot;') + '">' + g1 + '</span>';
          });
          done = true;
        }
      }
      html = parts.join('');
    });
    return html;
  };

  RefRenderer.prototype.renderText = function (escapedHtml) {
    if (!this._loaded || !escapedHtml) return escapedHtml || '';
    var glossary = this._glossary;

    return escapedHtml.replace(REF_PATTERN, function (match, category, termId, displayOverride) {
      termId = termId.trim();
      var entry = glossary[termId];
      if (!entry) {
        var displayName = displayOverride || termId;
        return '<span class="ds-ref ds-ref--unknown">' + displayName + '</span>';
      }
      // displayOverride is already-escaped (renderText's input contract); entry.name
      // comes from glossary data (untrusted) and must be escaped before use as HTML.
      var label = displayOverride || _escHtml(entry.name);
      var tip = entry.description || '';
      tip = tip.replace(/"/g, '&quot;');
      return '<span class="ds-ref ds-ref--' + _safeClass(category) + '" tabindex="0"' +
        ' data-ref-id="' + _safeAttr(entry.slug || entry.id || termId) + '"' +
        ' data-ref-tip="' + tip + '">' +
        label + '</span>';
    });
  };

  // Resolves every {@category term} reference inside an already-rendered DOM
  // element, in place. No-op until the glossary has loaded, so a failed load
  // degrades to plain tokens rather than throwing.
  RefRenderer.prototype.applyToContainer = function (el) {
    if (!el || !this._loaded) return;
    el.innerHTML = this.renderText(el.innerHTML);
  };

  // ── The rule card: one line first, the whole rule one step away ──────────

  // A one-line form longer than this is a paragraph, not a line; the card then
  // falls back to the full rule's first sentence.
  var SHORT_MAX = 160;
  // Words too common in rules prose to link inside a full rule: "a straight
  // line" is not the Line area, and "speed 0" needs no card of its own.
  var NO_LINK = { line: 1, wall: 1, cube: 1, burst: 1, aura: 1, size: 1, speed: 1, distance: 1, walk: 1, jump: 1, vertical: 1, kit: 1, objective: 1, hover: 1 };
  var LINK_CATS = { condition: 1, action: 1, combat: 1, resource: 1, duration: 1, movement: 1 };
  // Two cards deep at most: a word inside a nested card's rule opens nothing.
  var MAX_DEPTH = 2;

  function _firstSentence(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    var m = /^(.{20,}?[.!?])(\s|$)/.exec(t);
    var s = m ? m[1] : t;
    if (s.length <= SHORT_MAX) return s;
    var cut = s.lastIndexOf(' ', SHORT_MAX - 1);
    return s.slice(0, cut > 40 ? cut : SHORT_MAX - 1) + '…';
  }

  function _category(entry) {
    return String((entry && ((entry.properties && entry.properties.category) || entry.category)) || '');
  }

  // shortOf is the one line a card opens with: the entry's own summary when it
  // is a line, else the first sentence of the full rule.
  RefRenderer.prototype.shortOf = function (entry) {
    if (!entry) return '';
    var s = String(entry.summary || '').replace(/\s+/g, ' ').trim();
    if (s && s.length <= SHORT_MAX) return s;
    return _firstSentence(entry.description || s);
  };

  // fullOf is the whole rule; an entry with only a summary has nothing more.
  RefRenderer.prototype.fullOf = function (entry) {
    return entry ? String(entry.description || entry.summary || '').trim() : '';
  };

  // linkText marks the first use of each other rule word in a full rule, so a
  // word inside the card opens the next card. Escaped text in, HTML out.
  RefRenderer.prototype.linkText = function (escapedText, selfSlug) {
    if (!this._glossary) return escapedText;
    if (!this._linkList) {
      var list = [];
      for (var slug in this._glossary) {
        var e = this._glossary[slug];
        var nm = String((e && e.name) || '');
        if (NO_LINK[slug] || !LINK_CATS[_category(e)] || nm.length < 4) continue;
        list.push({ name: nm, slug: slug });
      }
      list.sort(function (a, b) { return b.name.length - a.name.length; });
      this._linkList = list;
    }
    var html = escapedText;
    this._linkList.forEach(function (t) {
      if (t.slug === selfSlug || html.indexOf('data-ref-id="' + _safeAttr(t.slug) + '"') !== -1) return;
      var re = new RegExp('\\b(' + _escHtml(t.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')\\b', 'i');
      var parts = html.split(TAG_RE), depth = 0;
      for (var i = 0; i < parts.length; i++) {
        if (i % 2 === 1) {
          if (/^<span\b/i.test(parts[i])) depth++;
          else if (/^<\/span/i.test(parts[i])) depth--;
        } else if (depth === 0 && re.test(parts[i])) {
          parts[i] = parts[i].replace(re, function (m, g1) {
            return '<span class="ds-ref" tabindex="0" role="button" data-ref-id="' + _safeAttr(t.slug) + '">' + g1 + '</span>';
          });
          break;
        }
      }
      html = parts.join('');
    });
    return html;
  };

  function _quiet(attr, value, label) {
    return '<button type="button" class="dsr-q" ' + attr + '="' + _safeAttr(value) + '">' + label + '</button>';
  }

  // cardContent describes a rule for Chronicle's one hover card. opts.full
  // unfolds the whole rule; opts.from is the card it was opened from, and
  // opts.say replaces the one line for this use ("Might below 2").
  // The short line rides in `text` too, so the Compact look (which hides the
  // extra part) still reads it.
  RefRenderer.prototype.cardContent = function (id, opts) {
    var o = opts || {};
    var entry = this.getEntry(id);
    if (!entry) return null;
    var slug = String(entry.slug || id).toLowerCase();
    var cat = _category(entry);
    var kind = cat ? cat.charAt(0).toUpperCase() + cat.slice(1) : 'Rule';
    var short = o.say ? String(o.say) : this.shortOf(entry);
    var full = this.fullOf(entry);
    var depth = o.from ? 2 : 1;
    var trail = o.from ? _quiet('data-dsr-back', o.from, '‹ ' + _escHtml((this.getEntry(o.from) || {}).name || o.from)) : '';
    var body;
    if (o.full && full) {
      var paras = full.split(/\n\s*\n/).map(function (p) {
        var e = _escHtml(p.trim());
        return '<p>' + (depth < MAX_DEPTH ? this.linkText(e, slug) : e) + '</p>';
      }, this).join('');
      body = '<div class="dsr-full">' + paras + '</div>' + _quiet('data-dsr-less', slug, 'Less');
    } else {
      var more = full && full.replace(/\s+/g, ' ') !== short ? _quiet('data-dsr-more', slug, 'More') : '';
      body = '<p class="dsr-short">' + _escHtml(short) + '</p>' + more;
    }
    return {
      kind: kind,
      title: entry.name || id,
      text: short,
      extraHTML: '<div class="dsr-card" data-dsr-id="' + _safeAttr(slug) + '"' + (o.from ? ' data-dsr-from="' + _safeAttr(o.from) + '"' : '') + '>' + (trail ? '<p class="dsr-trail">' + trail + '</p>' : '') + body + '</div>'
    };
  };

  // bindCards makes every rule word under root open its card on a tap, a
  // click, a resting pointer or keyboard focus, through Chronicle's one hover
  // card. Returns an unbind function, or null where that card is missing (the
  // CSS tip below then still shows on hover and focus).
  RefRenderer.prototype.bindCards = function (root) {
    var HC = (typeof Chronicle !== 'undefined' && Chronicle && Chronicle.hovercard) ? Chronicle.hovercard : null;
    if (!HC || !root || typeof document === 'undefined') return null;
    var self = this;
    if (root.classList) root.classList.add('dsr-cards');
    var content = function (t) {
      var id = t.getAttribute('data-ref-id');
      return id ? self.cardContent(id, { say: t.getAttribute('data-ref-say') || '' }) : null;
    };
    var unbind = HC.bind(root, '.ds-ref[data-ref-id]', content, { pinOnClick: true });
    var unwatch = this.watchCards(root, content);
    return function () {
      unwatch();
      unbind();
    };
  };

  // watchCards answers the presses inside a rule card opened from a word under
  // root, for a widget that binds the hover card itself (the bestiary adds its
  // own jobs to the card). content(trigger) is the trigger's short card;
  // decorate(card), when given, adds the widget's jobs to every redrawn card.
  RefRenderer.prototype.watchCards = function (root, content, decorate) {
    var HC = (typeof Chronicle !== 'undefined' && Chronicle && Chronicle.hovercard) ? Chronicle.hovercard : null;
    if (!HC || !root || typeof document === 'undefined') return function () {};
    var self = this;
    if (root.classList) root.classList.add('dsr-cards');
    // Inside the card: More, Less, the trail back, and a rule word opening the
    // next card. The card stops clicks from bubbling, so this listens first.
    var onCardClick = function (e) {
      var card = e.target && e.target.closest ? e.target.closest('#chc') : null;
      var cur = HC.current ? HC.current() : null;
      if (!card || !cur || !root.contains(cur)) return;
      var box = e.target.closest('.dsr-card');
      if (!box) return;
      var here = box.getAttribute('data-dsr-id'), from = box.getAttribute('data-dsr-from') || '';
      var act = e.target.closest('[data-dsr-more], [data-dsr-less], [data-dsr-back], .ds-ref[data-ref-id]');
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      var next = null, focusSel = '';
      if (act.hasAttribute('data-dsr-more')) { next = self.cardContent(here, { full: true, from: from }); focusSel = '[data-dsr-less]'; }
      else if (act.hasAttribute('data-dsr-less')) { next = self.cardContent(here, { from: from, say: from ? '' : cur.getAttribute('data-ref-say') || '' }); focusSel = '[data-dsr-more]'; }
      else if (act.hasAttribute('data-dsr-back')) { next = self.cardContent(from, { full: true }); focusSel = '[data-dsr-less]'; }
      else { next = self.cardContent(act.getAttribute('data-ref-id'), { from: here }); focusSel = '[data-dsr-more], [data-dsr-back]'; }
      if (!next) return;
      if (decorate) next = decorate(next) || next;
      // Opening something inside the card pins it, as a click on the word does.
      HC.open(cur, next, { pin: true });
      // A keyboard press keeps its place in the card.
      var f = card.querySelector(focusSel);
      if (f && e.detail === 0 && f.focus) f.focus();
    };
    // Tab from a word whose card is open moves into the card, which lives at
    // the end of the page and is otherwise out of reach of the keyboard.
    var onKey = function (e) {
      if (e.key !== 'Tab' || e.shiftKey) return;
      var t = e.target && e.target.closest ? e.target.closest('.ds-ref[data-ref-id]') : null;
      if (!t || !root.contains(t) || !HC.current || HC.current() !== t) return;
      var card = document.getElementById('chc');
      var first = card && !card.hidden ? card.querySelector('.dsr-card button, .dsr-card .ds-ref') : null;
      if (!first) return;
      e.preventDefault();
      HC.open(t, content(t), { pin: true });
      first = document.getElementById('chc').querySelector('.dsr-card button, .dsr-card .ds-ref');
      if (first) first.focus();
    };
    var onCardKey = function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target && e.target.closest ? e.target.closest('#chc .dsr-card .ds-ref[data-ref-id]') : null;
      if (!t) return;
      e.preventDefault();
      t.click();
    };
    document.addEventListener('click', onCardClick, true);
    document.addEventListener('keydown', onCardKey, true);
    root.addEventListener('keydown', onKey);
    return function () {
      document.removeEventListener('click', onCardClick, true);
      document.removeEventListener('keydown', onCardKey, true);
      root.removeEventListener('keydown', onKey);
      if (root.classList) root.classList.remove('dsr-cards');
    };
  };

  function _safeClass(str) {
    return str.replace(/[^a-z0-9-]/g, '');
  }

  function _safeAttr(str) {
    return str.replace(/[^a-z0-9_-]/g, '');
  }

  // Escapes a string for HTML element content (& < > only, matches
  // Chronicle.escapeHtml). Self-contained so it works without the Chronicle
  // global and is testable from Node. Glossary entry.name is untrusted
  // (attacker-controlled systems-data) and must go through this before use as HTML.
  function _escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  RefRenderer.prototype.injectStyles = function () {
    if (_stylesInjected) return;
    _stylesInjected = true;

    var css = '' +
      '.ds-ref {' +
      '  border-bottom: 1px dotted currentColor;' +
      '  cursor: help;' +
      '  position: relative;' +
      '  font-weight: 600;' +
      '}' +
      // One accent for every rule term: per-category hues went dim on dark
      // cards, and red reads as an error. The link shade is contrast-checked
      // for both themes.
      '.ds-ref { color: var(--color-accent-link, var(--color-accent, #6366f1)); }' +
      '.ds-ref--unknown { color: var(--color-text-secondary, #4b5563); font-style: italic; }' +
      // The CSS tip is the fallback where Chronicle's hover card is missing;
      // focus shows it too, so the keyboard reaches it.
      '.ds-ref[data-ref-tip]:hover::after, .ds-ref[data-ref-tip]:focus-visible::after {' +
      '  content: attr(data-ref-tip);' +
      '  position: absolute;' +
      '  bottom: 100%;' +
      '  left: 50%;' +
      '  transform: translateX(-50%);' +
      '  background: #1e293b;' +
      '  color: #f1f5f9;' +
      '  padding: 6px 10px;' +
      '  border-radius: 6px;' +
      '  font-size: 12px;' +
      '  font-weight: 400;' +
      '  line-height: 1.4;' +
      '  white-space: normal;' +
      '  width: max-content;' +
      '  max-width: 280px;' +
      '  z-index: 9999;' +
      '  pointer-events: none;' +
      '  box-shadow: 0 2px 8px rgba(0,0,0,0.25);' +
      '  margin-bottom: 4px;' +
      '}' +
      '.dsr-cards .ds-ref:hover::after, .dsr-cards .ds-ref:focus-visible::after { content: none; display: none; }' +
      '.ds-ref:focus-visible { outline: 2px solid var(--color-accent, #6366f1); outline-offset: 2px; border-radius: 2px; }' +
      // The rule card, inside Chronicle's hover card. The one line is drawn
      // here with More under it, so the card's own text line (a copy, for a
      // host without :has) is hidden; the Compact look, which hides extras,
      // keeps this one so the whole rule is still one press away.
      '.chc__extra:has(.dsr-card) + .chc__text { display: none; }' +
      '.chc[data-look="compact"] .chc__extra:has(.dsr-card) { display: block; }' +
      // Links take each card look's own link colour: paper stays paper in dark mode.
      '.dsr-card { --dsr-link: var(--color-accent-link, var(--color-accent, #6366f1)); }' +
      '.chc[data-look="paper"] .dsr-card { --dsr-link: var(--paper-accent, #5b3d8a); }' +
      '.chc[data-look="night"] .dsr-card { --dsr-link: #e4b45a; }' +
      '.chc[data-look="compact"] .dsr-card { --dsr-link: currentColor; }' +
      '.dsr-card .ds-ref { color: var(--dsr-link); }' +
      '.dsr-card p { margin: 0 0 6px; }' +
      '.dsr-card .dsr-full { max-height: min(50vh, 22rem); overflow-y: auto; overscroll-behavior: contain; }' +
      '.dsr-card .dsr-trail { margin-bottom: 4px; }' +
      // More, Less and the trail are quiet words: no border, the link shade.
      '.dsr-q { background: none; border: 0; padding: 0; font: inherit; font-weight: 600; cursor: pointer;' +
      '  color: var(--dsr-link, var(--color-accent-link, var(--color-accent, #6366f1))); }' +
      '.dsr-q:hover { text-decoration: underline; text-underline-offset: 2px; }' +
      '.dsr-q:focus-visible { outline: 2px solid var(--color-accent, #6366f1); outline-offset: 2px; border-radius: 2px; }' +
      '@media (pointer: coarse) { .dsr-q { min-height: 44px; } }';

    var style = document.createElement('style');
    style.setAttribute('data-ds-ref', 'true');
    style.textContent = css;
    document.head.appendChild(style);
  };

  return RefRenderer;
})();

// Test seam: expose the constructor for Node unit tests. Inert in a browser
// (no CommonJS `module`), so the widget's runtime behavior is unchanged.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = DrawSteelRefRenderer;
}
