/**
 * monster-maker.js: building a monster on its own stat block.
 *
 * DrawSteelMonsterMaker edits a creature where its stat block stands: every
 * word and number is a field, and a list beside it (on a phone, a sheet under
 * it) holds the library's abilities, the book's monsters, twists, and the full
 * form. Parts are dragged across or added with +. It draws on the editor's own
 * state (DrawSteelCreatureEditor in monster-builder.js), which works the
 * figures out, holds the Form tab and saves, so a form, a recipe's sample and
 * the page itself all edit here the same way.
 *
 * The stat block fetches this script when a Director opens the editor, so no
 * player downloads it. Styles are this file's own CSS, and the painted burst
 * (DrawSteelDropFx) is at its end. Design: docs/monster-builder.md.
 */
var DrawSteelMonsterMaker = (function () {
  'use strict';
  function SB() {
    return DrawSteelStatblock;
  }

  var KINDS = [
    ['', 'All'],
    ['signature', 'Signature'],
    ['action', 'Main'],
    ['maneuver', 'Maneuver'],
    ['triggered', 'Triggered'],
    ['trait', 'Traits'],
    ['villain-action', 'Villain']
  ];
  var KIND = { signature: 'Signature', action: 'Main action', maneuver: 'Maneuver', triggered: 'Triggered action', trait: 'Trait', 'villain-action': 'Villain action' };
  var EL = ['fire', 'cold', 'lightning', 'acid', 'poison', 'corruption', 'psychic', 'sonic', 'holy'];
  var TWIST_ICON = { slowed: 'shoe-prints', taunted: 'bullhorn', weakened: 'arrow-trend-down', dazed: 'face-dizzy', restrained: 'link' };
  var KIND_ICON = { trait: 'paw', triggered: 'shield-halved', 'villain-action': 'crown' };
  // A monster in the list shows its role's sign, or its organization's.
  var RO = {
    ambusher: 'mask',
    artillery: 'crosshairs',
    brute: 'hand-fist',
    controller: 'hand-sparkles',
    defender: 'shield-halved',
    harrier: 'wind',
    hexer: 'eye',
    mount: 'horse',
    support: 'hand-holding-medical',
    leader: 'crown',
    solo: 'skull'
  };
  // Counted over the book's minions by tools/test-monster-maker.mjs.
  var MINION_NOTE = 'Many minions in the book are printed without the characteristic added.';

  function p(t) {
    return t.properties;
  }
  function list(v) {
    return Array.isArray(v) ? v : SB().parseList(v);
  }

  // The damage an ability deals names its element; plain damage is steel.
  function element(t) {
    if (t._el) return t._el;
    var q = p(t),
      x = [q.tier1, q.tier2, q.tier3, q.effect].join(' ').toLowerCase(),
      best = 'steel',
      at = 1e9;
    EL.forEach(function (e) {
      var i = x.search(new RegExp('(\\d|half|extra|equal to[^.]*|deals?|takes?) ' + e + ' damage'));
      if (i >= 0 && i < at) {
        at = i;
        best = e;
      }
    });
    return (t._el = best);
  }

  // readPictures flattens data/ability-pictures.json: sixteen pictures to a
  // sheet, each with the words, element and kinds it stands for.
  function readPictures(sheets) {
    var out = [];
    (sheets || []).forEach(function (s, n) {
      ((s.properties || {}).pictures || []).forEach(function (x, i) {
        out.push({ sheet: n, at: i, name: x.name, words: x.words || [], element: x.element || '', text: x.text || [], kinds: x.kinds || [] });
      });
    });
    return out;
  }

  // pictureFor picks an ability's picture: a word in its name first, then its
  // element, then a word in its text, then its kind. Abilities that tie are
  // spread over the pictures by name, so the same one always looks the same.
  function pictureFor(pictures, t, el) {
    if (!pictures || !pictures.length) return null;
    if (t._pic !== undefined) return t._pic;
    var q = p(t),
      nm = String(t.name || '')
        .toLowerCase()
        .split(/[^a-z]+/),
      kw = list(q.keywords).join(' ').toLowerCase(),
      tx = [q.effect, q.tier1, q.tier2, q.tier3].join(' ').toLowerCase(),
      h = 0,
      i;
    for (i = 0; i < String(t.name).length; i++) h = (h * 31 + String(t.name).charCodeAt(i)) >>> 0;
    function pick(a) {
      return a.length ? a[h % a.length] : null;
    }
    var named = pictures.filter(function (x) {
      return x.words.some(function (w) {
        return nm.indexOf(w) >= 0;
      });
    });
    var fits = named.filter(function (x) {
      return el !== 'steel' && x.element === el;
    });
    var kind = q.type === 'signature' || q.type === 'action' ? (/ranged/.test(kw) ? 'ranged' : 'strike') : q.type === 'maneuver' ? '' : q.type;
    var r =
      pick(fits) ||
      (el !== 'steel' && !named.length
        ? pick(
            pictures.filter(function (x) {
              return x.element === el;
            })
          )
        : null) ||
      pick(named) ||
      pick(
        pictures.filter(function (x) {
          return x.text.some(function (w) {
            return tx.indexOf(w) >= 0;
          });
        })
      ) ||
      pick(
        pictures.filter(function (x) {
          return x.kinds.length && (!kind || x.kinds.indexOf(kind) >= 0);
        })
      ) ||
      pictures[h % pictures.length];
    return (t._pic = r);
  }

  // The book writes a Malice feature among the traits, with its price in the name.
  function kindOf(t) {
    var k = p(t).type;
    return k === 'trait' && /\(\d+ Malice\)$/.test(t.name) ? 'Malice feature' : KIND[k] || SB().cap(k);
  }

  // Only damage the published formula covers is refitted. Any other figure
  // comes across as written, and is marked until the Director has looked:
  // _chk holds the words as they were marked, so rewriting them clears it.
  var DMG = /\d[\dd+\s]*(?:[a-z]+ )?damage/i;
  function texts(a) {
    return ['tier1', 'tier2', 'tier3', 'effect', 'description']
      .map(function (k) {
        return a[k] || '';
      })
      .join('|');
  }
  function asWritten(a) {
    return DMG.test((a.effect || '') + ' ' + (a.description || '')) || (!a.auto_damage && DMG.test([a.tier1, a.tier2, a.tier3].join(' ')));
  }

  // samePrint: a part taken from a book monster of this creature's own level,
  // organization and role keeps the damage it was printed with.
  function samePrint(t, c) {
    var m = t._of;
    return (
      !!m &&
      Number(m.level) === Number(c.level) &&
      String(m.organization || '').toLowerCase() === String(c.organization || '').toLowerCase() &&
      String(m.role || '').toLowerCase() === String(c.role || '').toLowerCase()
    );
  }

  // asPrinted gives an ability back the damage it was printed with, and says
  // whether the formula had given another.
  function asPrinted(a, was) {
    var TI = ['tier1', 'tier2', 'tier3'];
    if (
      !a.auto_damage ||
      !TI.some(function (x) {
        return was[x] && was[x] !== a[x];
      })
    )
      return false;
    TI.forEach(function (x) {
      if (was[x]) a[x] = was[x];
    });
    a.auto_damage = false;
    return true;
  }

  // sourceIs names the book entry this page was copied from. A page that names
  // none is left without the field, and one that did has it emptied, because a
  // save keeps what it isn't told about.
  function sourceIs(st, slug) {
    var k = SB().SOURCE_KEY;
    if (slug || k in st.base) st.base[k] = slug;
  }

  // wholeFrom puts a whole monster, `m`, on the creature as it is written: its
  // damage, and the figures that differ from the formula. `book` is the book
  // entry's fields, when it is one or was copied from one. The page then names
  // that entry, so its marks and Compare with the book speak of the right one.
  // A new level, organization or role hands the book's figures to the formula.
  function wholeFrom(st, m, refs, book) {
    var S = SB(),
      ED = DrawSteelCreatureEditor,
      q = p(m),
      was = S.normalize(q).abilities,
      from = ED.newState('', q, refs, book);
    ED.startFrom(st, '', q, null);
    ['ev', 'stamina', 'winded', 'free_strike'].forEach(function (x) {
      if (!from.own[x]) return;
      st.c[x] = from.c[x];
      st.own[x] = true;
    });
    st.fromBook = from.fromBook;
    sourceIs(st, m.own ? S.bookSource(q) : m.slug);
    st.c.abilities.forEach(function (a, i) {
      if (!was[i] || was[i].name !== a.name) return;
      asPrinted(a, was[i]);
      // A few are printed with a roll their highest characteristic doesn't give.
      if (was[i].power_roll && was[i].power_roll !== a.power_roll) {
        a.power_roll = was[i].power_roll;
        a.auto_roll = false;
      }
    });
    return ED.derive(st);
  }

  // ownWords gives a campaign's ability back what its page says: its damage as
  // written, its Malice, and any part the book's abilities don't have. Only the
  // kind and order it was given here stay, and the roll follows this creature.
  // On the same level and kind it still follows the formula, if it did there.
  function ownWords(a, raw, same) {
    var w = JSON.parse(JSON.stringify(raw)),
      follows =
        same &&
        !!w.auto_damage &&
        ['tier1', 'tier2', 'tier3'].every(function (x) {
          return (w[x] || '') === (a[x] || '');
        });
    Object.keys(w).forEach(function (x) {
      if (x.charAt(0) !== '_' && ['name', 'type', 'order', 'power_roll', 'auto_roll', 'auto_damage'].indexOf(x) < 0) a[x] = w[x];
    });
    if (w.power_roll && !(w.tier1 || w.tier2 || w.tier3)) a.power_roll = w.power_roll;
    if ('auto_damage' in a) a.auto_damage = follows;
    return a;
  }

  // place puts a part at the end of a creature's list, as it lands there: its
  // damage fitted, printed or as written. Returns { k: which list, got: the part
  // on the creature, or null with the reason in message, printed, written }.
  var LK = { trait: 't', 'villain-action': 'v' };
  function place(st, t) {
    var ED = DrawSteelCreatureEditor,
      k = LK[p(t).type] || 'a',
      r = ED.addFromLibrary(st, t),
      same = samePrint(t, st.c);
    if (!r.undo) return { k: k, got: null, message: r.message };
    var L = k === 't' ? st.c.traits : k === 'v' ? st.c.villain_actions : st.c.abilities,
      got = L[L.length - 1],
      out = { k: k, got: got, message: r.message, printed: false, written: false };
    if (t._raw) ownWords(got, t._raw, same);
    if (same) {
      out.printed = asPrinted(got, p(t));
      ED.derive(st);
    } else if (asWritten(got)) {
      out.written = true;
      got._chk = texts(got);
    }
    return out;
  }

  // keptWords says which words of `now` were already there in `was`, by their
  // longest common run, as { index: 1 }.
  function keptWords(was, now) {
    var a = was.match(/\S+/g) || [],
      b = now.match(/\S+/g) || [],
      L = [],
      i,
      j,
      keep = {};
    for (i = a.length; i >= 0; i--) {
      L[i] = [];
      for (j = b.length; j >= 0; j--) L[i][j] = i === a.length || j === b.length ? 0 : a[i] === b[j] ? 1 + L[i + 1][j + 1] : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    for (i = j = 0; i < a.length && j < b.length;) {
      if (a[i] === b[j]) {
        keep[j] = 1;
        i++;
        j++;
      } else if (L[i + 1][j] >= L[i][j + 1]) i++;
      else j++;
    }
    return keep;
  }

  // The library, the book's monsters and the pictures are read once per page,
  // when the list first opens; a failed read is asked for again next time.
  var reads = {};
  function read(cid, file) {
    var u = '/campaigns/' + encodeURIComponent(cid) + '/systems/drawsteel/data/' + file + '.json';
    if (!reads[u]) {
      reads[u] = SB()
        .getJSON(u)
        .then(function (d) {
          return SB().unwrap(d);
        });
      reads[u].catch(function () {
        delete reads[u];
      });
    }
    return reads[u];
  }

  // mount edits in place. o: what DrawSteelCreatureEditor.mount takes, and
  // { stage: the stat block's own element, sheet: true under it instead of
  // beside it, picture(): the stat block's pictures, title: a fixed heading for
  // a form or a recipe's sample, closeOnSave, onSaved(saved) }. onClose(saved)
  // hears the last save, or null. Returns { el, state, isDirty, leave, discard,
  // toSheet, destroy }.
  function mount(o) {
    var S = SB(),
      ED = DrawSteelCreatureEditor,
      FXM = DrawSteelDropFx,
      esc = S.esc,
      C = typeof Chronicle !== 'undefined' ? Chronicle : null;
    var $ = function (q, r) {
        return (r || document).querySelector(q);
      },
      $$ = function (q, r) {
        return [].slice.call((r || document).querySelectorAll(q));
      };
    var stage = o.stage,
      main = document.getElementById('main-content'),
      mainPad = main ? main.style.paddingBottom : '',
      PH = { matches: !!o.sheet };
    var panel = document.createElement('div'),
      dk = document.createElement('div');
    panel.className = 'sbx-wrap mk-stage';
    dk.className = 'mk-root';
    stage.hidden = false;
    stage.innerHTML = '';
    stage.appendChild(panel);
    // Listeners on the window and page go when the editor does.
    var offs = [];
    function on(t, type, fn, opt) {
      t.addEventListener(type, fn, opt);
      offs.push(function () {
        t.removeEventListener(type, fn, opt);
      });
    }
    var refs = o.refs || { orgs: [], roles: [] },
      ref = o.ref || null,
      unbindCards = null;
    var form,
      st,
      lib = null,
      mons = null,
      // src is where both lists look: the book, or this campaign's own pages,
      // read the first time someone looks there.
      src = 'book',
      ours = null,
      ownAbs = [],
      ownState = '',
      ownLeft = 0,
      art = [],
      failed = false,
      tab = 'ab',
      mon = null,
      openRow = null,
      shown = 60,
      asking = null,
      filling = false;
    var f = { q: '', type: '', all: false, does: '' };
    var KW = { a: [], c: [] };
    var hist = [],
      fut = [],
      saved = '',
      savedAt = 0,
      lastSaved = null,
      armed = null,
      leftOpen = false,
      onRest = '';
    injectStyles(document);
    ED.injectStyles(document);
    S.injectStyles(document);
    var formHost = document.createElement('div');
    form = ED.mount(formHost, {
      campaignId: o.campaignId,
      entityId: o.entityId,
      entity: o.entity,
      refs: refs,
      ref: ref,
      book: o.book,
      form: o.form,
      saveAs: o.saveAs,
      embedded: true,
      onDraft: function () {
        fromForm();
      }
    });
    st = form.state;
    // Things that change an ability already on the creature. The conditions and
    // the tiers they sit on are the package's own list.
    var TW = ['']
      .concat(ED.DTYPES)
      .map(function (e) {
        return { name: e ? S.cap(e) : 'Plain', _el: e || 'steel', tw: 'd', val: e, properties: { type: 'twist' }, does: e ? 'Deals ' + e : 'No damage type' };
      })
      .concat(
        ED.RIDERS.filter(function (x) {
          return x[0];
        }).map(function (x) {
          var n = /condition ([a-z]+)/.exec(x[1])[1];
          return {
            name: S.cap(n),
            _el: 'steel',
            tw: 'c',
            val: n,
            rider: x,
            properties: { type: 'twist' },
            does: String(x[3]).replace(/^\w+ /, '').replace('(EoT)', 'Until end of turn,').replace('(save ends)', 'Save ends,')
          };
        })
      );

    function token(m) {
      var k = String(p(m).role || p(m).organization || '').toLowerCase();
      return '<span class="mk-pic mk-token"><i class="fa-solid fa-' + (RO[k] || 'paw') + '" aria-hidden="true"></i></span>';
    }
    function pic(t) {
      if (t.whole) return token(t.whole);
      if (t.tw === 'c') return '<span class="mk-pic mk-token"><i class="fa-solid fa-' + TWIST_ICON[t.val] + '" aria-hidden="true"></i></span>';
      var x = pictureFor(art, t, element(t));
      if (!x) return '<span class="mk-pic mk-token"><i class="fa-solid fa-' + (KIND_ICON[p(t).type] || 'hand-fist') + '" aria-hidden="true"></i></span>';
      return (
        '<span class="mk-pic p-art" style="background-image:var(--mk-art-' +
        x.sheet +
        ');background-position:' +
        ((x.at % 4) * 100) / 3 +
        '% ' +
        (Math.floor(x.at / 4) * 100) / 3 +
        '%"></span>'
      );
    }
    function tint(node, e) {
      var E = FXM.EL[e];
      node.style.setProperty('--mk-el', FXM.css(E.c[1], 1));
      node.style.setProperty('--mk-glow', FXM.css(E.c[1], 0.7));
    }

    // ---- the stat block, drawn by the package and made editable where it stands
    function keys() {
      return st.c.traits
        .map(function (_, i) {
          return 't' + i;
        })
        .concat(
          st.c.abilities.map(function (_, i) {
            return 'a' + i;
          }),
          st.c.villain_actions.map(function (_, i) {
            return 'v' + i;
          })
        );
    }
    function item(k) {
      return (k[0] === 't' ? st.c.traits : k[0] === 'a' ? st.c.abilities : st.c.villain_actions)[+k.slice(1)];
    }
    function figs() {
      return $$('.sbx-v,.sbx-ev', panel).map(function (n) {
        return n.textContent;
      });
    }
    // bookOf is the book entry with this slug: its fields, or null. The list
    // may not be read yet, and then the page's own entry is the one known.
    function bookOf(slug) {
      var m = slug && mons && S.findBySlug(mons, slug);
      return m ? p(m) : slug && slug === S.bookSource((o.entity || {}).fields_data) ? o.book || null : null;
    }
    function full() {
      return JSON.stringify({ src: S.bookSource(st.base), name: st.name, c: st.c, own: st.own, fb: st.fromBook, sp: st.spread, org: st.origin, ai: st.aiName });
    }
    function put(j) {
      var o = JSON.parse(j);
      sourceIs(st, o.src);
      st.name = o.name;
      st.c = o.c;
      st.own = o.own;
      st.fromBook = o.fb;
      st.spread = o.sp;
      st.origin = o.org;
      st.aiName = o.ai;
      st.editAb = null;
      ED.derive(st);
    }
    // Every change goes through commit, so one press of Undo takes back exactly one.
    function commit(fn, msg) {
      var b = full();
      fn();
      if (full() === b) return false;
      hist.push(b);
      if (hist.length > 100) {
        hist.shift();
        savedAt--;
      }
      fut = [];
      head();
      if (msg) say(msg, true);
      return true;
    }
    function step(back, keyed) {
      var a = back ? hist : fut,
        b = back ? fut : hist;
      if (!a.length) return;
      var w = keyed ? null : cap(),
        n = names();
      b.push(full());
      put(a.pop());
      draw(true, w);
      paint();
      head();
      var now = names(),
        came = now.filter(function (x) {
          return n.indexOf(x) < 0;
        }),
        went = n.filter(function (x) {
          return now.indexOf(x) < 0;
        }),
        diff = came.length < 2 && went.length < 2 && (came[0] || went[0]);
      say((back ? 'Undone' : 'Done again') + (diff ? ': ' + diff : '') + '.');
      var sec = $$('.sbx-ab', panel).filter(function (x) {
        return n.indexOf(item(x.dataset.k).name) < 0;
      })[0];
      if (sec) {
        show(sec);
        tint(sec, 'steel');
        sec.classList.add('mk-land');
      }
    }
    function names() {
      return keys().map(function (k) {
        return item(k).name;
      });
    }
    function motion() {
      return ED.motion(document);
    }
    // Where every part stands before a change, so the rest can slide to make or close the gap.
    function cap() {
      var m = {},
        top = panel.getBoundingClientRect().top;
      $$('.sbx-ab,.sbx-key', panel).forEach(function (n) {
        m[n.dataset.k ? n.dataset.k[0] + (item(n.dataset.k) || {}).name : 'key'] = { y: n.getBoundingClientRect().top - top, n: n };
      });
      return m;
    }
    function settle(w, skip) {
      if (!w || motion() !== 'full') return;
      var top = panel.getBoundingClientRect().top,
        seen = {};
      $$('.sbx-ab,.sbx-key', panel).forEach(function (n) {
        var id = n.dataset.k ? n.dataset.k[0] + item(n.dataset.k).name : 'key',
          o = w[id];
        seen[id] = 1;
        if (id === skip) return;
        if (!o) {
          n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
          return;
        }
        var d = o.y - (n.getBoundingClientRect().top - top);
        if (Math.abs(d) > 1) n.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.16,1,.3,1)' });
      });
      Object.keys(w).forEach(function (id) {
        if (seen[id] || id === 'key') return;
        var n = w[id].n;
        n.classList.add('mk-gone');
        n.inert = true;
        n.style.top = w[id].y + 'px';
        panel.appendChild(n);
        n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'cubic-bezier(.4,0,1,1)' }).onfinish = function () {
          n.remove();
        };
      });
    }
    // The part of the window the phone's sheet leaves free.
    function show(sec) {
      var lo = 60,
        hi = innerHeight - (PH.matches ? vis(h0) : 0) - 12,
        b = sec.getBoundingClientRect();
      if (b.top >= lo && b.bottom <= hi) return;
      var s = scroller(),
        to = b.height > hi - lo ? lo : lo + (hi - lo - b.height) / 2;
      s.scrollTop += b.top - to;
    }
    function scroller() {
      var s = panel;
      while (s && !(s.scrollHeight > s.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
      return s || document.scrollingElement;
    }
    // Tints only the words that are new, so the eye lands on what changed.
    function fresh(n, was) {
      var keep = keptWords(was, n.textContent),
        w = document.createTreeWalker(n, 4),
        T = [],
        at = 0,
        open = false,
        x;
      while ((x = w.nextNode())) T.push(x);
      T.forEach(function (x) {
        var f = document.createDocumentFragment();
        x.data.split(/(\s+)/).forEach(function (q) {
          if (!q) return;
          if (/^\s/.test(q)) {
            if (open) at++;
            open = false;
            f.appendChild(document.createTextNode(q));
            return;
          }
          open = true;
          if (keep[at]) f.appendChild(document.createTextNode(q));
          else {
            var m = document.createElement('span');
            m.className = 'mk-new';
            m.textContent = q;
            f.appendChild(m);
          }
        });
        x.parentNode.replaceChild(f, x);
      });
    }
    function blank(c) {
      return S.CHARS.every(function (k) {
        return c[k] == null;
      });
    }
    // A new creature's blanks take the package's own suggestions; anything set stays.
    function suggest(c) {
      var o = refs.orgs.filter(function (x) {
          return x.slug === c.organization || (x.properties && x.properties.slug === c.organization);
        })[0],
        n = 0;
      if (!o) return 0;
      if (c.speed == null && o.default_speed != null) {
        c.speed = o.default_speed;
        n++;
      }
      if (c.stability == null && o.default_stability != null) {
        c.stability = o.default_stability;
        n++;
      }
      if (blank(c) && (c.role || c.organization === 'leader' || c.organization === 'solo')) {
        ED.setCharacteristics(st);
        ED.derive(st);
        n++;
      }
      return n;
    }
    function tiers() {
      return $$('.sbx-tiers li>span:last-child', panel).map(function (n) {
        return n.textContent;
      });
    }
    function draw(count, w, skip) {
      if (armed) disarm();
      var was = count ? figs() : null,
        wt = count ? tiers() : null,
        c = st.c;
      panel.innerHTML =
        '<div class="sbx-bar"><span class="sbx-bar-l">Stat block</span><span class="sbx-bar-r"><span class="sbx-live">Editing · ' +
        (PH.matches ? 'press' : 'click') +
        ' any word or number</span></span></div>' +
        leftHtml() +
        S.html(o.title || st.name, c, { ref: ref, refs: refs, book: bookOf(S.bookSource(st.base)), picture: o.picture ? o.picture() : null, roll: true, key: true });
      if (was)
        $$('.sbx-v,.sbx-ev', panel).forEach(function (n, i) {
          if (n.textContent !== was[i]) n.classList.add('mk-count');
        });
      if (wt) {
        var nt = $$('.sbx-tiers li>span:last-child', panel);
        if (nt.length === wt.length)
          nt.forEach(function (n, i) {
            if (n.textContent !== wt[i]) fresh(n, wt[i]);
          });
      }
      if (!o.title)
        edit(
          $('.sbx-name', panel),
          function () {
            return st.name;
          },
          function (v) {
            if (v) st.name = v;
          },
          'Name'
        );
      edit(
        $('.sbx-ev', panel),
        function () {
          return c.ev;
        },
        function (v) {
          ED.setFigure(st, 'ev', v);
        },
        'Encounter value',
        'ev'
      );
      lines();
      var em = $('.sbx-empty', panel);
      if (em) {
        em.className = 'mk-empty';
        em.innerHTML =
          '<b>Drag a monster here to start from it, or an ability to begin.</b><span><button type="button" class="mk-word" data-go="tab:mon">Pick a monster</button><button type="button" class="mk-word" data-go="tab:ab">Pick an ability</button><button type="button" class="mk-word" data-go="make">Have one made for you</button></span>';
      }
      edit(
        $('.sbx-kw', panel),
        function () {
          return c.keywords.join(', ');
        },
        function (v) {
          c.keywords = v
            .split(',')
            .map(function (x) {
              return x.trim();
            })
            .filter(Boolean);
        },
        'Keywords'
      );
      var L = $('.sbx-lvl', panel),
        nr = c.organization === 'leader' || c.organization === 'solo';
      L.innerHTML =
        'Level ' +
        sel(
          'level',
          Array.from({ length: 20 }, function (_, i) {
            return i + 1;
          }),
          c.level
        ) +
        ' ' +
        sel(
          'organization',
          (c.organization ? [] : ['']).concat(
            ED.withOwn(ED.ORGS, c.organization).filter(function (o) {
              return o !== 'swarm' || c.organization === o;
            })
          ),
          c.organization || ''
        ) +
        (nr ? '' : ' ' + sel('role', (c.role ? [] : ['']).concat(ED.withOwn(ED.ROLES, c.role)), c.role || ''));
      $$('select', L).forEach(function (s) {
        s.onchange = function () {
          var k = s.name,
            gave;
          commit(
            function () {
              c[k] = k === 'level' ? +s.value : s.value;
              if (k === 'organization' && (s.value === 'leader' || s.value === 'solo')) c.role = '';
              else if (k === 'organization' && !c.role && !blank(c)) c.role = 'brute';
              ED.derive(st);
              gave = suggest(c);
              // Damage the formula can't move with the creature is the director's to check.
              if (k !== 'role')
                c.abilities.concat(c.traits, c.villain_actions).forEach(function (a) {
                  if (asWritten(a)) a._chk = texts(a);
                });
            },
            'Now ' +
              (k === 'level' ? 'level ' : /^[aeiou]/.test(s.value) ? 'an ' : 'a ') +
              s.value +
              '. Every published figure was refitted' +
              (c.abilities.some(function (a) {
                return a._typed;
              })
                ? '; damage you typed stays.'
                : '.')
          );
          if (gave) say('Speed, stability and characteristics start at our suggestion. Change any of them.', true);
          draw(true);
          paint();
          var n = $('[name=' + k + ']', panel);
          if (n) n.focus();
        };
      });
      var cells = $$('.sbx-strip .sbx-v', panel);
      ['size', 'speed', 'stamina', 'stability', 'free_strike'].concat(S.CHARS).forEach(function (k, i) {
        edit(
          cells[i],
          function () {
            return k === 'free_strike' ? S.freeStrikeNumber(c.free_strike) : c[k];
          },
          function (v) {
            if (k === 'stamina' || k === 'free_strike') ED.setFigure(st, k, v);
            else if (k === 'size') {
              if (
                ED.SIZES.some(function (z) {
                  return (Array.isArray(z) ? z[0] : z) === v.toUpperCase();
                })
              )
                c.size = v.toUpperCase();
            } else if (v !== '' && isFinite(+v)) {
              c[k] = +v;
              if (st.spread) delete st.spread[k];
              ED.derive(st);
            }
          },
          S.cap(k.replace('_', ' ')),
          k
        );
      });
      var ks = keys();
      $$('.sbx-ab', panel).forEach(function (sec, i) {
        var k = ks[i],
          a = item(k);
        sec.setAttribute('data-k', k);
        edit(
          $('.sbx-ab-name', sec),
          function () {
            return a.name;
          },
          function (v) {
            if (v) a.name = v;
          },
          a.name + ', name'
        );
        words(
          $$('.sbx-tiers li>span:last-child', sec),
          ['tier1', 'tier2', 'tier3'].filter(function (t) {
            return a[t];
          }),
          a
        );
        if (k[0] !== 't') meta(sec, a, k);
        var effs = $$('.sbx-eff', sec),
          eff = effs.filter(function (e) {
            var b = $('b', e);
            return !b || b.textContent === 'Effect';
          })[0];
        var trg = effs.filter(function (e) {
          var b = $('b', e);
          return b && b.textContent === 'Trigger';
        })[0];
        if (trg) words([after(trg)], ['trigger'], a);
        var sp = effs.filter(function (e) {
          var b = $('b', e);
          return b && /^Spend /.test(b.textContent);
        })[0];
        if (sp) {
          var sb0 = $('b', sp);
          words([after(sp)], ['spend_effect'], a);
          sb0.className = 'mk-vp';
          sb0.textContent = 'Spend ' + a.spend_vp + ' Malice';
          edit(
            sb0,
            function () {
              return a.spend_vp;
            },
            function (v) {
              var n = parseInt(v, 10);
              if (n > 0) a.spend_vp = n;
              else {
                a.spend_vp = null;
                a.spend_effect = '';
              }
            },
            a.name + ', Malice it costs',
            'vp'
          );
        }
        if (eff) {
          eff = after(eff);
          words([eff], [a.effect ? 'effect' : 'description'], a);
        }
        if (kindOf({ name: a.name, properties: { type: k[0] === 't' ? 'trait' : '' } }) === 'Malice feature')
          $$('*', sec).forEach(function (n) {
            if (!n.children.length && n.textContent.trim() === 'Trait') n.textContent = 'Malice feature';
          });
        if (a._chk && a._chk === texts(a)) {
          var ck = document.createElement('p');
          ck.className = 'mk-check';
          ck.innerHTML =
            '<i class="fa-solid fa-pen" aria-hidden="true"></i> Some damage here is as written, not refitted. Check it for level ' +
            esc(c.level) +
            '. <span class="mk-two-w">' +
            (!a.auto_damage && st.pr.damage.value && /^\s*\d+(\s+[a-z]+)?\s+damage/i.test(a.tier1 || '')
              ? '<button type="button" class="mk-word" data-fit>Use the formula</button>'
              : '') +
            '<button type="button" class="mk-word" data-fine>Looks right</button></span>';
          var ft = $('[data-fit]', ck);
          if (ft)
            ft.onclick = function (ev) {
              ev.stopPropagation();
              commit(
                function () {
                  a.auto_damage = true;
                  a.auto_roll = true;
                  delete a._typed;
                  ED.derive(st);
                  if (asWritten(a)) a._chk = texts(a);
                  else delete a._chk;
                },
                a.name + ' follows the formula for level ' + c.level + ' now.'
              );
              draw(true);
            };
          $('[data-fine]', ck).onclick = function (ev) {
            ev.stopPropagation();
            commit(function () {
              delete a._chk;
            });
            draw();
          };
          sec.appendChild(ck);
        }
        var t = document.createElement('div');
        t.className = 'mk-tools';
        t.innerHTML =
          '<button type="button" data-grip aria-label="Move ' +
          esc(a.name) +
          '. Drag, or use the arrow keys"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i></button><button type="button" data-rm aria-label="Remove ' +
          esc(a.name) +
          '"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
        sec.appendChild(t);
        $('[data-rm]', t).onclick = function () {
          drop(k);
        };
        var g = $('[data-grip]', t);
        g.onkeydown = function (e) {
          var d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
          if (!d) return;
          e.preventDefault();
          if (
            commit(
              function () {
                ED.moveItem(st, k[0], +k.slice(1), +k.slice(1) + d);
              },
              'Moved ' + a.name + '.'
            )
          ) {
            draw();
            var n = $('[data-k=' + k[0] + (+k.slice(1) + d) + '] [data-grip]', panel);
            if (n) n.focus();
          }
        };
        g.onpointerdown = function (e) {
          e.preventDefault();
          lift(e, asT(a, k), sec, k);
        };
      });
      mine();
      settle(w, skip);
      if (ref && ref.bindCards && !unbindCards) unbindCards = ref.bindCards(panel);
    }
    var here = '';
    function mine() {
      $$('.sbx-ab', panel).forEach(function (n) {
        n.classList.toggle('is-here', n.dataset.k === here);
      });
    }
    // A blank one of whatever kind the list is showing.
    function own(ty) {
      var w = cap(),
        c = st.c,
        no = LK[ty] === 'v' && refuse({ properties: { type: ty } });
      if (no) {
        say(no + '.');
        return;
      }
      var k = LK[ty] || 'a',
        sig = c.abilities.some(function (x) {
          return x.type === 'signature';
        }),
        t = ty === 'signature' || (!ty && !sig) ? (sig ? 'action' : 'signature') : ED.ABILITY_TYPES.indexOf(ty) >= 0 ? ty : 'action',
        L = k === 't' ? c.traits : k === 'v' ? c.villain_actions : c.abilities;
      commit(
        function () {
          if (k === 't') L.push({ name: 'New trait', description: 'What it does.' });
          else if (k === 'v') {
            ED.addVillain(st);
            L[L.length - 1].name = 'New villain action';
            L[L.length - 1].effect = 'What it does.';
          } else L.push({ name: 'New ability', type: t, keywords: [], effect: 'What it does.' });
          ED.derive(st);
        },
        'Added a blank ' + (k === 't' ? 'trait' : k === 'v' ? 'villain action' : KIND[t].toLowerCase()) + '.'
      );
      draw(false, w);
      paint();
      var n = $('[data-k=' + k + (L.length - 1) + '] .sbx-ab-name', panel);
      show(n.closest('.sbx-ab'));
      n.click();
    }
    function drop(k, w) {
      var name = item(k).name,
        o = w || cap();
      commit(
        function () {
          ED.removeItem(st, k[0], +k.slice(1));
        },
        'Removed ' + name + '.'
      );
      draw(false, o);
      paint();
    }
    function after(e) {
      var b = $('b', e);
      if (!b) return e;
      var sp = document.createElement('span');
      while (b.nextSibling) sp.appendChild(b.nextSibling);
      e.appendChild(document.createTextNode(' '));
      e.appendChild(sp);
      return sp;
    }
    // Immunities, weaknesses and movement: the words after each label are the field.
    var HAS = {
      keywords: ['Keywords', 'Humanoid'],
      immunities: ['Immunity', 'Fire 3'],
      weaknesses: ['Weakness', 'Cold 3'],
      movement: ['Movement', 'Fly'],
      with_captain: ['With a captain', 'Strike damage +2']
    };
    function lines() {
      var L = $('.sbx-line', panel),
        c = st.c,
        wc =
          L &&
          $$('b', L).filter(function (b) {
            return b.textContent.trim() === 'With a captain';
          })[0];
      if (wc) {
        var cs = document.createElement('span');
        while (wc.nextSibling) cs.appendChild(wc.nextSibling);
        wc.after(document.createTextNode(' '), cs);
        edit(
          cs,
          function () {
            return c.with_captain;
          },
          function (v) {
            c.with_captain = v;
          },
          'With a captain'
        );
      }
      var miss = Object.keys(HAS).filter(function (k) {
        return k === 'with_captain' ? c.organization === 'minion' && !c[k] : !list(c[k]).length;
      });
      if (miss.length) {
        var g = document.createElement('div');
        g.className = 'mk-give';
        g.innerHTML = miss
          .map(function (k) {
            return '<button type="button" class="mk-word" data-give="' + k + '">+ ' + HAS[k][0] + '</button>';
          })
          .join('');
        (L || $$('.sbx-strip', panel).pop()).after(g);
        // The example is only typed in, selected, so Escape leaves the creature as it was.
        $$('button', g).forEach(function (b) {
          b.onclick = function () {
            var k = b.dataset.give,
              sp = document.createElement('span');
            sp.className = 'mk-giving';
            b.replaceWith(sp);
            edit(
              sp,
              function () {
                return '';
              },
              function (v) {
                c[k] = k === 'with_captain' ? v : split(v);
              },
              k === 'keywords' ? 'Keywords' : HAS[k][0]
            );
            sp.click();
            var i = $('input', sp);
            i.placeholder = HAS[k][1];
            i.style.width = '24ch';
          };
        });
      }
      if (!L) return;
      $$('b', L).forEach(function (b) {
        var k = b.textContent.trim().toLowerCase();
        if (['immunities', 'weaknesses', 'movement'].indexOf(k) < 0) return;
        var sp = document.createElement('span');
        while (b.nextSibling && !(b.nextSibling.classList && b.nextSibling.classList.contains('sbx-dot'))) sp.appendChild(b.nextSibling);
        b.after(document.createTextNode(' '), sp, document.createTextNode(' '));
        edit(
          sp,
          function () {
            return st.c[k].join(', ');
          },
          function (v) {
            st.c[k] = split(v);
          },
          S.cap(k)
        );
      });
    }
    function split(v) {
      return v
        .split(',')
        .map(function (x) {
          return x.trim();
        })
        .filter(Boolean);
    }
    // An ability's kind, keywords, distance and target, and quiet words for the parts it doesn't have yet.
    var BLANK = {
      malice: ['Malice', 1],
      keywords: ['Keywords', ['Melee', 'Strike', 'Weapon']],
      distance: ['Distance', 'Melee 1'],
      target: ['Target', 'One creature or object'],
      trigger: ['Trigger', 'What sets it off.'],
      effect: ['Effect', 'What it does.']
    };
    function meta(sec, a, k) {
      $$('.sbx-meta>div', sec).forEach(function (d) {
        var key = $('dt', d).textContent.trim().toLowerCase(),
          dd = $('dd', d);
        if (!BLANK[key] || key === 'malice') return;
        dd.dataset.part = key;
        edit(
          dd,
          function () {
            return key === 'keywords' ? list(a.keywords).join(', ') : a[key];
          },
          function (v) {
            a[key] = key === 'keywords' ? split(v) : v;
            ED.derive(st);
          },
          a.name + ', ' + key
        );
      });
      var kd = $('.sbx-kind', sec);
      if (k[0] === 'a' && kd && ED.ABILITY_TYPES.indexOf(a.type) >= 0) {
        kd.innerHTML =
          '<select class="mk-blank" aria-label="Kind of ability">' +
          ED.ABILITY_TYPES.concat('trait', refuse({ properties: { type: 'villain-action' } }) ? [] : 'villain-action')
            .map(function (t) {
              return '<option value="' + t + '"' + (t === a.type ? ' selected' : '') + '>' + KIND[t] + '</option>';
            })
            .join('') +
          '</select>';
        kd.firstChild.onchange = function () {
          var v = this.value;
          if (LK[v]) {
            var w = cap();
            commit(
              function () {
                ED.removeItem(st, 'a', +k.slice(1));
                if (v === 'trait') st.c.traits.push({ name: a.name, description: a.effect || a.description || 'What it does.' });
                else {
                  ED.addVillain(st);
                  Object.assign(st.c.villain_actions[st.c.villain_actions.length - 1], {
                    name: a.name,
                    keywords: a.keywords,
                    distance: a.distance,
                    target: a.target,
                    tier1: a.tier1,
                    tier2: a.tier2,
                    tier3: a.tier3,
                    effect: a.effect || ''
                  });
                }
                ED.derive(st);
              },
              a.name + ' is now a ' + KIND[v].toLowerCase() + '.'
            );
            draw(false, w);
            paint();
            var mv = $('[data-k=' + whose(a.name) + ']', panel);
            if (mv) show(mv);
            return;
          }
          commit(
            function () {
              a.type = v;
              ED.derive(st);
            },
            a.name + ' is now a ' + KIND[v].toLowerCase() + '.'
          );
          draw();
          paint();
        };
      }
      var need = ['keywords', 'distance', 'target', 'trigger', 'effect', 'malice'].filter(function (p) {
          return p === 'malice'
            ? k[0] === 'a' && !(+a.spend_vp > 0) && !/Malice\)$/.test(a.name) && a.type !== 'triggered'
            : p === 'keywords'
              ? !list(a.keywords).length
              : p === 'trigger'
                ? a.type === 'triggered' && !a.trigger
                : p === 'effect'
                  ? !a.effect && !a.description
                  : !a[p];
        }),
        tr = a.tier1 || a.tier2 || a.tier3,
        d = st.pr.damage.value;
      var typed = tr && !a.auto_damage && d && a._typed,
        h = need
          .map(function (p) {
            return '<button type="button" class="mk-word" data-more="' + p + '">+ ' + BLANK[p][0] + '</button>';
          })
          .join('');
      if (!tr) h += '<button type="button" class="mk-word" data-more="roll">+ Power roll</button>';
      if (typed)
        h +=
          '<span class="mk-own"><i class="fa-solid fa-pen" aria-hidden="true"></i> Your own damage</span><button type="button" class="mk-word" data-more="formula">Back to the formula</button>';
      if (a._twist && !typed) h += '<span class="mk-own"><i class="fa-solid fa-pen" aria-hidden="true"></i> Changed by you</span>';
      if (st.c.organization === 'minion' && tr && a.auto_damage && d && ED.isStrike(a)) h += '<span class="mk-own">' + MINION_NOTE + '</span>';
      if (!h) return;
      var m = document.createElement('div');
      m.className = 'mk-more' + (typed || a._twist || (!tr && need.length > 1) ? ' is-on' : '');
      m.innerHTML = h;
      sec.appendChild(m);
      $$('button', m).forEach(function (b) {
        b.onclick = function () {
          var q = b.dataset.more,
            o = cap();
          commit(
            function () {
              if (q === 'roll' || q === 'formula') {
                a.auto_damage = true;
                a.auto_roll = true;
                delete a._typed;
                ED.derive(st);
              } else if (q === 'malice') {
                a.spend_vp = 1;
                a.spend_effect = 'What the extra buys.';
              } else {
                a[q] = BLANK[q][1];
                ED.derive(st);
              }
            },
            q === 'roll' ? 'Added a power roll with the published damage for level ' + st.c.level + '.' : q === 'formula' ? 'Damage follows the formula again.' : ''
          );
          draw(true, o);
          var sec2 = $('[data-k=' + k + ']', panel),
            n =
              q === 'malice'
                ? $('.mk-vp~[contenteditable]', sec2)
                : q === 'effect'
                  ? $$('.sbx-eff [contenteditable]', sec2).pop()
                  : q === 'trigger'
                    ? $('.sbx-eff [contenteditable]', sec2)
                    : $('[data-part=' + q + ']', sec2);
          if (n && n.isContentEditable) {
            n.focus();
            getSelection().selectAllChildren(n);
          } else if (n) n.click();
        };
      });
    }
    // What the stat block still lacks, from the package's own completeness checks.
    function left() {
      var c = st.c,
        out = [];
      ED.checks(st).forEach(function (x) {
        var m = x.message;
        if (x.severity === 'warn') {
          if (/^Highest characteristic/.test(m)) {
            out.push([m, 'hc:1', 'Use ' + S.signed(st.pr.hc.value)]);
            return;
          }
          var fk = /^Stamina is/.test(m) ? 'stamina' : /^Encounter value is/.test(m) ? 'ev' : '';
          out.push([m, fk && 'fig:' + fk, 'Use the formula']);
        }
        if (x.severity !== 'miss') return;
        if (/signature/.test(m)) out.push(['No signature ability yet.', 'find:signature', 'Find one']);
        else if (/villain/.test(m)) out.push([c.villain_actions.length + ' of ' + st.pr.vaCount + ' villain actions.', 'find:villain-action', 'Find one']);
        else out.push([m.replace(/^Has (an?|the)? ?/, 'Missing: ').replace(/^Has /, 'Missing: ') + '.', '', '']);
      });
      keys().forEach(function (k) {
        var a = item(k);
        if (a._chk && a._chk === texts(a)) out.push(['Damage as written on ' + a.name + '.', 'show:' + k, 'Show it']);
      });
      return out;
    }
    function leftHtml() {
      var L = left(),
        n = L.length,
        pa = form.party(),
        b = pa ? ED.budget(pa.profile, pa.levels, st.c.ev) : null,
        d = b && b.difficulty ? String(b.difficulty) : '';
      return (
        '<div class="mk-left"><button type="button" class="mk-word" data-left aria-expanded="' +
        leftOpen +
        '">' +
        (n ? esc(L[0][0].replace(/\.$/, '')) + (n > 1 ? ', and ' + (n - 1) + ' more' : '') : 'Nothing missing') +
        ' <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>' +
        (leftOpen
          ? '<div class="mk-drape"><ul>' +
            (n
              ? L.map(function (x) {
                  return (
                    '<li><span>' +
                    esc(x[0]) +
                    '</span>' +
                    (x[1] ? '<button type="button" class="mk-word" data-go="' + esc(x[1]) + '">' + x[2] + '</button>' : '') +
                    '</li>'
                  );
                }).join('')
              : '<li><span>Every part a stat block needs is here.</span></li>') +
            '</ul>' +
            (d
              ? '<p><b>' +
                esc(st.c.ev) +
                ' EV</b> alone is ' +
                (/^[aeiou]/i.test(d) ? 'an ' : 'a ') +
                esc(d.toLowerCase()) +
                ' fight for your ' +
                (pa.heroes.length === 1 ? 'hero' : pa.heroes.length + ' heroes') +
                ', by the published bands.</p>'
              : '') +
            '<p class="q">' +
            esc(ED.STANDING_LINE) +
            '</p></div>'
          : '') +
        '</div>'
      );
    }
    function setLeft(v) {
      leftOpen = v;
      var o = $('.mk-left', panel);
      if (!o) return;
      o.outerHTML = leftHtml();
      var d = $('.mk-drape', panel);
      if (d && motion() !== 'off')
        d.animate(motion() === 'full' ? [{ clipPath: 'inset(0 -30px 100% -30px)' }, { clipPath: 'inset(0 -30px -40px -30px)' }] : [{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          easing: 'cubic-bezier(.16,1,.3,1)'
        });
    }
    panel.addEventListener('click', function (e) {
      var b = e.target.closest('[data-left],[data-go]');
      if (!b) return;
      if ('left' in b.dataset) {
        setLeft(!leftOpen);
        $('[data-left]', panel).focus();
        return;
      }
      var g = b.dataset.go.split(':');
      setLeft(false);
      if (g[0] === 'make') {
        tab = 'det';
        setH(PH.matches ? 'full' : h0);
        paint(false);
        form.openWay('gen');
        return;
      }
      if (g[0] === 'tab') {
        tab = g[1];
        mon = null;
        f.q = '';
        setH(PH.matches ? 'full' : h0);
        paint(false);
        hint();
        var q = $('#mk-q', body);
        if (q) q.focus();
        return;
      }
      if (g[0] === 'fig') {
        commit(
          function () {
            ED.useFormula(st, g[1]);
          },
          (g[1] === 'ev' ? 'Encounter value' : 'Stamina') + ' follows the formula again.'
        );
        draw(true);
      }
      if (g[0] === 'hc') {
        var top = S.CHARS.slice().sort(function (a, b) {
            return (st.c[b] || 0) - (st.c[a] || 0);
          })[0],
          hv = st.pr.hc.value;
        commit(
          function () {
            st.c[top] = hv;
            if (st.spread) delete st.spread[top];
            ED.derive(st);
          },
          S.cap(top) + ' is ' + S.signed(hv) + ' now, and power rolls follow it.'
        );
        draw(true);
        paint();
      }
      if (g[0] === 'find') {
        tab = 'ab';
        f = { q: '', type: g[1], all: false, does: '' };
        note = '';
        setH(PH.matches && h0 === 'rest' ? 'half' : h0);
        paint(false);
      }
      if (g[0] === 'show') {
        var s = $('[data-k=' + g[1] + ']', panel);
        show(s);
        tint(s, 'steel');
        s.classList.add('mk-land');
      }
    });
    function sel(n, vals, v) {
      return (
        '<select class="mk-blank" name="' +
        n +
        '" aria-label="' +
        n +
        '">' +
        vals
          .map(function (x) {
            return (
              '<option value="' +
              esc(x) +
              '"' +
              (x === v ? ' selected' : '') +
              '>' +
              (x === '' ? (n === 'role' ? 'Role' : 'Organization') : esc(S.cap(String(x)))) +
              '</option>'
            );
          })
          .join('') +
        '</select>'
      );
    }
    function edit(n, get, set, label, num) {
      if (!n) return;
      var AKW = KW.a,
        CKW = KW.c,
        lab = label.indexOf(',') > 0 ? label.split(', ')[0] : label;
      n.classList.add('mk-ed');
      n.tabIndex = 0;
      n.setAttribute('role', 'button');
      n.title = 'Click to change';
      n.setAttribute('aria-label', label + ': ' + n.textContent + '. Change');
      function go() {
        if ($('input', n)) return;
        var v = get(),
          i = document.createElement('input');
        i.className = 'mk-in';
        i.value = v == null ? '' : v;
        i.setAttribute('aria-label', label);
        if (num) {
          i.style.width = '4ch';
          i.inputMode = 'text';
        }
        n.classList.add('is-open');
        n.textContent = '';
        n.appendChild(i);
        i.focus();
        i.select();
        var done = false;
        function end(keep) {
          if (done) return;
          done = true;
          if (keep && i.value.trim() !== String(v == null ? '' : v))
            commit(
              function () {
                set(i.value.trim());
              },
              (/, name$|^Name$/.test(label) ? 'Called ' + i.value.trim() + ' now' : 'Changed ' + lab) + '.'
            );
          draw(true);
          paint();
        }
        var one = /, (distance|target)$/.exec(label);
        if (one || /keywords$/i.test(label)) {
          var box = document.createElement('div'),
            pool = one ? KW[one[1]] : label === 'Keywords' ? CKW : AKW;
          box.className = 'mk-sug';
          i.classList.add('is-wide');
          n.appendChild(box);
          var sug = function () {
            if (one) {
              var q = i.value.trim().toLowerCase(),
                at = i.value === String(v || ''),
                h1 = pool
                  .filter(function (x) {
                    return at || (x.toLowerCase().indexOf(q) === 0 && x.toLowerCase() !== q);
                  })
                  .slice(0, 6);
              box.innerHTML = h1
                .map(function (x) {
                  return '<button type="button" class="mk-word" tabindex="-1">' + esc(x) + '</button>';
                })
                .join('');
              box.hidden = !h1.length;
              box.dataset.part = q && !at ? 1 : '';
              return;
            }
            var parts = i.value.split(','),
              last = parts.pop().trim().toLowerCase(),
              have = parts.map(function (x) {
                return x.trim().toLowerCase();
              }),
              done1 = pool.some(function (x) {
                return x.toLowerCase() === last;
              });
            if (done1) {
              have.push(last);
              last = '';
            }
            var hit = pool
              .filter(function (x) {
                return have.indexOf(x.toLowerCase()) < 0 && x.toLowerCase().indexOf(last) === 0;
              })
              .slice(0, 7);
            box.innerHTML = hit
              .map(function (x) {
                return '<button type="button" class="mk-word" tabindex="-1">' + esc(x) + '</button>';
              })
              .join('');
            box.hidden = !hit.length;
            box.dataset.part = last ? 1 : '';
          };
          var take = function (w) {
            if (one) {
              i.value = w;
              end(true);
              return;
            }
            var ps = i.value
                .split(',')
                .map(function (x) {
                  return x.trim();
                })
                .filter(Boolean),
              l = ps[ps.length - 1];
            if (
              l &&
              !pool.some(function (x) {
                return x.toLowerCase() === l.toLowerCase();
              }) &&
              w.toLowerCase().indexOf(l.toLowerCase()) === 0
            )
              ps.pop();
            ps.push(w);
            i.value = ps.join(', ');
            i.setSelectionRange(i.value.length, i.value.length);
            sug();
          };
          box.onpointerdown = function (e) {
            e.preventDefault();
            e.stopPropagation();
            var b = e.target.closest('button');
            if (b) take(b.textContent);
          };
          i.oninput = sug;
          i._take = function () {
            var b = $('button', box);
            if (box.dataset.part && b) {
              take(b.textContent);
              return true;
            }
          };
          sug();
        }
        var fr = num && st.pr[num] && st.pr[num].value;
        if (fr !== null && fr !== undefined && st.own[num]) {
          var sl = document.createElement('button');
          sl.type = 'button';
          sl.className = 'mk-fr';
          sl.textContent = 'Formula: ' + fr;
          n.appendChild(sl);
          sl.onpointerdown = function (e) {
            e.preventDefault();
            e.stopPropagation();
            done = true;
            commit(function () {
              ED.useFormula(st, num);
            }, lab + ' follows the formula again.');
            draw(true);
            paint();
            swallow();
          };
        }
        i.onblur = function () {
          end(true);
        };
        i.onkeydown = function (e) {
          e.stopPropagation();
          if (e.key === 'Tab' && !e.shiftKey && i._take && i._take()) {
            e.preventDefault();
            return;
          }
          if (e.key === 'Enter') end(true);
          if (e.key === 'Escape') end(false);
          var up = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (num && up && isFinite(+i.value) && i.value !== '') {
            e.preventDefault();
            i.value = +i.value + up * (e.shiftKey ? 5 : 1);
          }
        };
      }
      n.onclick = go;
      n.onkeydown = function (e) {
        if (e.target === n && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          go();
        }
      };
    }
    // Words stay marked up unless they were really changed; a typed number is the director's.
    function words(ns, ks, a) {
      ns.forEach(function (n, i) {
        n.classList.add('mk-ed');
        n.contentEditable = 'plaintext-only';
        if (n.contentEditable !== 'plaintext-only') n.contentEditable = 'true';
        n.spellcheck = false;
        n.setAttribute('role', 'textbox');
        n.setAttribute('aria-label', a.name + ', ' + ks[i]);
        var was = n.textContent,
          d = st.pr.damage.value,
          ti = ks[i],
          tip;
        // The published damage for this tier, in reach while you type your own.
        if (/^tier/.test(ti) && d)
          n.onfocus = function () {
            if (tip) tip.remove();
            var v = d[ti] + (ED.isStrike(a) ? topChar() : 0);
            tip = document.createElement('button');
            tip.type = 'button';
            tip.className = 'mk-tip';
            tip.tabIndex = -1;
            tip.textContent = 'Formula: ' + v;
            tip.setAttribute('aria-label', 'Use the published damage, ' + v);
            n.parentNode.appendChild(tip);
            tip.onpointerdown = function (e) {
              e.preventDefault();
              e.stopPropagation();
              var t = n.textContent;
              n.textContent = /^\s*\d+/.test(t) ? t.replace(/^\s*\d+/, v) : v + ' damage' + (t.trim() ? '; ' + t.trim() : '');
            };
          };
        n.onblur = function () {
          if (tip) {
            tip.remove();
            tip = null;
          }
          var v = n.textContent.trim();
          if (v === was.trim()) return;
          commit(
            function () {
              if (/^\d+/.exec(v) + '' !== /^\d+/.exec(was) + '') {
                a.auto_damage = false;
                a._typed = true;
              }
              a[ks[i]] = v;
              // Back on every published number, the ability follows the formula again.
              if (
                a._typed &&
                d &&
                ['tier1', 'tier2', 'tier3'].every(function (k) {
                  return parseInt(a[k], 10) === d[k] + (ED.isStrike(a) ? topChar() : 0);
                })
              ) {
                a.auto_damage = true;
                delete a._typed;
                ED.derive(st);
              }
            },
            'Changed ' + a.name + '.'
          );
          draw();
        };
        n.onkeydown = function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            n.blur();
          }
          if (e.key === 'Escape') {
            n.textContent = was;
            n.blur();
          }
        };
      });
    }
    function topChar() {
      return Math.max.apply(
        null,
        S.CHARS.map(function (k) {
          return st.c[k] == null ? -99 : st.c[k];
        })
      );
    }
    function asT(a, k) {
      return {
        name: a.name,
        properties: {
          type: k[0] === 't' ? 'trait' : k[0] === 'v' ? 'villain-action' : a.type,
          keywords: a.keywords || [],
          tier1: a.tier1,
          tier2: a.tier2,
          tier3: a.tier3,
          effect: a.effect || a.description
        }
      };
    }

    // ---- the list beside it
    function HINT() {
      if (o.pieces) return 'Drag a line onto a monster’s token.';
      return tab === 'tw'
        ? 'Press one, then the ability it goes on.'
        : tab === 'mon' && !mon
          ? 'Open a monster for its parts, or drag one over to start from it.'
          : PH.matches
            ? 'Press +, or hold a line and drag it.'
            : 'Drag a line onto the stat block, or press +.';
    }
    var dock = document.createElement('div');
    dock.className = 'mk-dock';
    var old = document.createElement('div');
    old.className = 'mk-form';
    old.hidden = true;
    old.inert = true;
    dk.appendChild(dock);
    dk.appendChild(old);
    dock.innerHTML =
      '<div class="mk-top"><i class="mk-grip" aria-hidden="true"></i><button type="button" class="mk-fold" data-fold aria-expanded="true" aria-label="Fold the list away"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button><b></b><span></span><button type="button" class="mk-ic" data-step="1" title="Undo (Ctrl+Z)" aria-label="Undo"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button><button type="button" class="mk-ic" data-step="0" title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i></button><button type="button" class="btn-ghost btn-sm" data-cancel>Cancel</button><button type="button" class="btn-primary btn-sm" data-save>Save</button></div>' +
      '<div class="sbe-ways" role="tablist" aria-label="Where to take parts from"><button type="button" role="tab" class="sbe-way" data-tab="ab">Abilities</button><button type="button" role="tab" class="sbe-way" data-tab="mon">Monsters</button><button type="button" role="tab" class="sbe-way" data-tab="tw">Twists</button><button type="button" role="tab" class="sbe-way" data-tab="det">Form</button></div>' +
      '<div class="mk-body" style="display:contents"></div>' +
      '<div class="mk-foot"><span role="status" aria-live="polite">' +
      HINT() +
      '</span><button type="button" class="mk-word" data-own>Write your own</button></div><div class="mk-bin" aria-hidden="true"><span></span></div>';
    var body = $('.mk-body', dock);
    // On a phone the list is a sheet that behaves as the Table's does: folded to a line, half, or full.
    // A drag on its top line follows the finger, a tap goes one height up, a flick one height that way.
    var HS = ['rest', 'half', 'full'],
      h0 = 'half',
      topl = $('.mk-top', dock),
      note = '';
    function vis(h) {
      // Half, but never so low that a small phone shows no rows.
      return h === 'rest' ? 52 : h === 'half' ? Math.max(Math.round(innerHeight * 0.55), Math.min(400, innerHeight - 200)) : innerHeight - 56;
    }
    function room(px) {
      dock.style.maxHeight = PH.matches ? px + 'px' : '';
    }
    function setH(h) {
      h0 = h;
      if (!PH.matches) {
        dk.style.transform = '';
        room(0);
        return;
      }
      dk.classList.remove('is-held');
      dk.dataset.h = h;
      dk.style.transform = 'translateY(' + (innerHeight - 56 - vis(h)) + 'px)';
      if (h !== 'rest') room(vis(h));
      $$('.mk-dock>:not(.mk-top):not(.mk-bin)', dk).forEach(function (n) {
        n.inert = h === 'rest';
      });
      if (main) main.style.setProperty('padding-bottom', (h === 'rest' ? 64 : vis('half') + 30) + 'px', 'important');
      var fb = $('[data-fold]', dock);
      fb.setAttribute('aria-expanded', h !== 'rest');
      fb.setAttribute('aria-label', h === 'rest' ? 'Open the list' : 'Fold the list away');
      line();
    }
    // The header says how much is waiting to be saved.
    function head() {
      before = full();
      var dirty = isDirty(),
        n = Math.max(1, hist.length - savedAt);
      topl.dataset.dirty = dirty ? 1 : 0;
      $('[data-step="1"]', topl).disabled = !hist.length;
      $('[data-step="0"]', topl).disabled = !fut.length;
      line(dirty ? n + (n === 1 ? ' change' : ' changes') : rest);
      dock.classList.toggle('is-clean', !dirty);
      form.setDirty(dirty);
      if (o.onDirty) o.onDirty(dirty);
      $('[data-cancel]', topl).textContent = dirty ? 'Cancel' : 'Close';
    }
    var rest = (o.form && o.form.heading) || (st.c.organization || keys().length ? 'Editing stat block' : 'New stat block'),
      title = rest;
    function line(t) {
      if (t) title = t;
      $('b', topl).innerHTML = PH.matches && h0 === 'rest' ? note || 'Add abilities' : PH.matches && title === rest && !o.form ? 'Editing' : esc(title);
      topl.classList.toggle('is-line', PH.matches && h0 === 'rest');
    }
    topl.addEventListener('pointerdown', function (e) {
      if (!PH.matches || e.button) return;
      var onb = e.target.closest('button');
      var y0 = e.clientY,
        from = innerHeight - 56 - vis(h0),
        y = from,
        moved = false,
        log = [[Date.now(), y0]],
        id = e.pointerId;
      function mv(ev) {
        if (ev.pointerId !== id) return;
        var d = ev.clientY - y0;
        if (!moved && Math.abs(d) < 6) return;
        if (!moved) {
          moved = true;
          try {
            topl.setPointerCapture(id);
          } catch (x) {}
          dk.classList.add('is-held');
          room(vis('full'));
        }
        y = Math.max(0, Math.min(innerHeight - 56 - 52, from + d));
        dk.style.transform = 'translateY(' + y + 'px)';
        log.push([Date.now(), ev.clientY]);
        if (log.length > 6) log.shift();
      }
      function up(ev) {
        if (ev.pointerId !== id) return;
        ['pointermove', 'pointerup', 'pointercancel'].forEach(function (n, i) {
          topl.removeEventListener(n, i ? up : mv);
        });
        var i = HS.indexOf(h0);
        if (moved) swallow();
        if (!moved) {
          if (ev.type === 'pointerup' && !onb) setH(h0 === 'full' ? 'half' : HS[i + 1]);
          return;
        }
        var a = log[0],
          b = log[log.length - 1],
          v = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0,
          to = 0;
        if (Math.abs(v) > 0.5) to = Math.max(0, Math.min(2, i + (v < 0 ? 1 : -1)));
        else
          HS.forEach(function (h, j) {
            if (Math.abs(innerHeight - 56 - vis(h) - y) < Math.abs(innerHeight - 56 - vis(HS[to]) - y)) to = j;
          });
        setH(HS[to]);
      }
      topl.addEventListener('pointermove', mv);
      topl.addEventListener('pointerup', up);
      topl.addEventListener('pointercancel', up);
    });
    $('[data-fold]', dock).onclick = function () {
      note = '';
      setH(h0 === 'rest' ? 'half' : 'rest');
    };
    dock.addEventListener('focusin', function (e) {
      if (PH.matches && e.target.id === 'mk-q' && h0 !== 'full') setH('full');
    });
    panel.addEventListener('focusin', function (e) {
      if (PH.matches && h0 !== 'rest' && e.target.matches('input,select,[contenteditable]')) {
        note = '';
        setH('rest');
      }
    });
    on(window, 'resize', function () {
      if (PH.matches) setH(h0);
    });
    function hint() {
      note = '';
      line();
      $('[role=status]', dock).textContent = HINT();
    }
    function say(m, un) {
      note = esc(m) + (un ? ' <button type="button" class="mk-word" ' + (un === true ? 'data-undo>Undo' : un) + '</button>' : '');
      line();
      $('[role=status]', dock).innerHTML = note;
    }
    function isDirty() {
      return full() !== saved || form.picturesChanged();
    }
    var sb = $('[data-save]', dock),
      saving = false;
    function busy(v) {
      saving = v;
      sb.disabled = v;
      sb.textContent = v ? 'Saving…' : 'Save';
    }
    // save resolves with the saved page, or null when it wasn't saved, which the
    // foot of the list has by then explained.
    function save() {
      if (saving) return Promise.resolve(null);
      if (!isDirty() && (o.entityId || lastSaved) && !o.closeOnSave) {
        say('Nothing new to save.');
        return Promise.resolve(lastSaved || o.entity || null);
      }
      unask();
      busy(true);
      var asSent = full();
      return form.save().then(
        function (s) {
          busy(false);
          if (gone) return s;
          lastSaved = s || lastSaved;
          if (o.onSaved) o.onSaved(s);
          if (o.closeOnSave) {
            shut();
            return s;
          }
          // Anything changed while it was being saved is still waiting.
          saved = asSent === full() ? full() : asSent;
          savedAt = hist.length;
          head();
          if (!isDirty()) line('Saved');
          say(o.savedText || 'Saved.');
          return s;
        },
        function (e) {
          busy(false);
          if (gone) return null;
          head();
          if (e && e.changed) theirs(e);
          else {
            say(e && e.message ? e.message : 'Could not save this stat block. Try again.');
            $('.mk-foot', dock).hidden = false;
          }
          return null;
        }
      );
    }
    sb.onclick = function () {
      save();
    };
    // ask drops a question under the top line, in place of a box over the page.
    function ask(label, words, acts) {
      unask();
      var a = document.createElement('div');
      a.className = 'mk-ask' + (acts.length > 2 ? ' is-long' : '');
      a.setAttribute('role', 'alertdialog');
      a.setAttribute('aria-label', label);
      a.innerHTML =
        '<p>' +
        esc(words) +
        '</p>' +
        acts
          .map(function (x, i) {
            return '<button type="button" class="' + (x.red ? 'mk-red' : 'mk-word') + '" data-i="' + i + '">' + esc(x.say) + '</button>';
          })
          .join('');
      topl.parentNode.insertBefore(a, topl.nextSibling);
      asking = a;
      if (PH.matches && h0 === 'rest') setH('half');
      if (motion() !== 'off')
        a.animate(motion() === 'full' ? [{ transform: 'translateY(-100%)' }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          easing: 'cubic-bezier(.22,.8,.24,1)'
        });
      $$('button', a).forEach(function (b) {
        b.onclick = function () {
          unask();
          acts[+b.dataset.i].go();
        };
      });
      $('button', a).focus();
    }
    function unask() {
      if (!asking) return;
      var a = asking;
      asking = null;
      if (a.contains(document.activeElement)) $('[data-cancel]', dock).focus();
      a.parentNode.removeChild(a);
    }
    // leave closes the editor, asking first over work that isn't saved.
    function leave() {
      if (stage.isConnected === false) {
        shut();
        return;
      }
      if (!isDirty()) {
        shut();
        return;
      }
      var n = Math.max(1, hist.length - savedAt);
      ask('Unsaved changes', 'Throw away ' + (n === 1 ? 'this change' : 'these ' + n + ' changes') + '?', [
        { say: 'Keep editing', go: function () {} },
        { say: 'Throw away', red: true, go: shut }
      ]);
    }
    // theirs asks when another person changed the page since it was opened.
    function theirs(e) {
      ask('The page changed', e.message.replace(/ Save again.*$/, ''), [
        { say: 'Keep editing', go: function () {} },
        {
          say: 'Take theirs',
          go: function () {
            var w = cap(),
              pg = e.page || {},
              was = full(),
              nu = ED.newState(pg.name || st.name, pg.fields_data || {}, refs, bookOf(S.bookSource(pg.fields_data)));
            ['name', 'c', 'own', 'fromBook', 'spread', 'origin', 'aiName', 'base'].forEach(function (k) {
              st[k] = nu[k];
            });
            st.editAb = null;
            ED.derive(st);
            hist.push(was);
            fut = [];
            saved = full();
            savedAt = hist.length;
            draw(true, w);
            paint();
            head();
            form.seen(pg);
            say('This is the page as they saved it.', true);
          }
        },
        {
          say: 'Save mine over it',
          red: true,
          go: function () {
            form.seen(e.page);
            save();
          }
        }
      ]);
    }
    $('[data-cancel]', dock).onclick = function () {
      if (asking) unask();
      else leave();
    };
    $$('[data-step]', dock).forEach(function (b) {
      b.onclick = function () {
        step(b.dataset.step === '1');
      };
    });
    var SRC = {}; // what each drawn row carries
    function row(t, i, sub) {
      SRC[i] = t;
      var on = has(t.name),
        e = element(t),
        q = p(t);
      var bits = [kindOf(t), q.distance ? String(q.distance).split(/[;,]/)[0] : '', e !== 'steel' ? S.cap(e) : ''].filter(Boolean).join(' · ');
      return (
        '<div class="mk-row' +
        (on ? ' is-on' : '') +
        '" data-r="' +
        i +
        '" tabindex="0" role="button" aria-expanded="' +
        (openRow === i) +
        '">' +
        pic(t) +
        '<span><b>' +
        esc(t.name) +
        '</b><small>' +
        esc(sub || bits) +
        '</small></span>' +
        (on
          ? '<button type="button" class="mk-add is-mine" data-off="' +
            i +
            '" title="On this creature. Press to take it off" aria-label="Take ' +
            esc(t.name) +
            ' off"><i class="fa-solid fa-check" aria-hidden="true"></i><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>'
          : '<button type="button" class="mk-add" data-add="' +
            i +
            '" aria-label="Add ' +
            esc(t.name) +
            '"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>') +
        '</div>' +
        (openRow === i
          ? '<div class="mk-open">' +
            S.abilityHtml(q.type === 'trait' ? { name: t.name, type: 'trait', description: q.effect } : shaped(t), { ref: ref }) +
            '</div>'
          : '')
      );
    }
    function has(n) {
      // Carried to any token, a line is never already taken.
      if (o.pieces) return false;
      n = n.toLowerCase();
      return st.c.abilities.concat(st.c.traits, st.c.villain_actions).some(function (a) {
        return String(a.name || '').toLowerCase() === n;
      });
    }
    function whose(n) {
      n = n.toLowerCase();
      return keys().filter(function (k) {
        return String(item(k).name || '').toLowerCase() === n;
      })[0];
    }
    // "dealing fire" and "inflicting slowed" narrow the list by what an ability does.
    function does(t) {
      if (!f.does) return true;
      var v = f.does.split(':'),
        q = p(t);
      if (v[0] === 'c') return ED.inflicts(t).indexOf(v[1]) >= 0;
      return new RegExp('\\b' + v[1] + ' damage', 'i').test([q.tier1, q.tier2, q.tier3, q.effect].join(' '));
    }
    var CONDS = ['bleeding', 'dazed', 'frightened', 'grabbed', 'prone', 'restrained', 'slowed', 'taunted', 'weakened'];
    function doesSel() {
      function o(v, l) {
        return '<option value="' + v + '"' + (f.does === v ? ' selected' : '') + '>' + l + '</option>';
      }
      return (
        '<select class="mk-blank" data-does aria-label="What the ability does">' +
        o('', 'doing anything') +
        '<optgroup label="Damage">' +
        EL.map(function (e) {
          return o('d:' + e, 'dealing ' + e);
        }).join('') +
        '</optgroup><optgroup label="Conditions">' +
        CONDS.map(function (e) {
          return o('c:' + e, 'inflicting ' + e);
        }).join('') +
        '</optgroup></select>'
      );
    }
    function twRow(t, i) {
      SRC['w' + i] = t;
      return (
        '<div class="mk-row' +
        (armed === t ? ' is-armed' : '') +
        '" data-r="w' +
        i +
        '" tabindex="0" role="button" aria-pressed="' +
        (armed === t) +
        '">' +
        pic(t) +
        '<span><b>' +
        esc(t.name) +
        '</b>' +
        (t.tw === 'c' ? '<small>' + esc(t.does) + '</small>' : '') +
        '</span></div>'
      );
    }
    function paint(keep) {
      var ae = document.activeElement,
        back = '';
      if (ae && body.contains(ae) && ae.id !== 'mk-q') {
        ['r', 'add', 'off', 'kind', 'mon'].forEach(function (k) {
          if (!back && k in ae.dataset)
            back = k === 'add' || k === 'off' ? '[data-add="' + ae.dataset[k] + '"],[data-off="' + ae.dataset[k] + '"]' : '[data-' + k + '="' + ae.dataset[k] + '"]';
        });
        if (!back && 'all' in ae.dataset) back = '[data-all]';
        if (!back && 'does' in ae.dataset) back = '[data-does]';
      }
      $$('.sbe-way', dock).forEach(function (b) {
        b.setAttribute('aria-selected', b.dataset.tab === tab);
      });
      var sc = $('.mk-list', body),
        top = keep !== false && sc ? sc.scrollTop : 0,
        foc = document.activeElement && document.activeElement.id === 'mk-q',
        pos = foc ? document.activeElement.selectionStart : 0,
        h = '';
      old.hidden = old.inert = tab !== 'det';
      body.hidden = tab === 'det';
      $('.mk-foot', dock).hidden = tab === 'det';
      $('[data-own]', dock).hidden = tab === 'det';
      dk.classList.toggle('is-form', tab === 'det');
      if (tab === 'det') {
        body.innerHTML = '';
        if (!filling) form.redraw();
        return;
      }
      SRC = {};
      var c = st.c,
        who = 'level ' + c.level + (c.organization ? ' ' + c.organization : c.role ? '' : ' creature') + (c.role ? ' ' + c.role : '');
      var mine = src === 'own',
        from =
          '<div class="sbe-tabs mk-src" role="tablist" aria-label="Where to look">' +
          [
            ['book', 'The book'],
            ['own', 'This campaign']
          ]
            .map(function (x) {
              return '<button type="button" role="tab" data-src="' + x[0] + '" aria-selected="' + (src === x[0]) + '">' + x[1] + '</button>';
            })
            .join('') +
          '</div>';
      if (tab !== 'tw' && !(mine ? ours : tab === 'ab' ? lib : mons)) {
        h = from + '<p class="mk-none">' + ((mine ? ownState === 'failed' : failed) ? 'The list didn’t load. <button type="button" class="mk-word" data-retry>Try again</button>' : 'Loading…') + '</p>';
      } else if (tab === 'ab') {
        var rows = mine
            ? ownAbs
                .map(function (t, i) {
                  return { t: t, i: i };
                })
                .filter(function (r) {
                  return (!f.type || p(r.t).type === f.type) && found(r.t) && does(r.t);
                })
            : ED.libraryRows(st, lib, { q: f.q, type: f.type, all: f.all, kw: '', org: '' }).filter(function (r) {
                return does(r.t);
              }),
          nq = f.q.toLowerCase();
        if (nq) {
          var rank = function (r) {
            return r.t.name.toLowerCase().indexOf(nq) >= 0 ? 0 : element(r.t).indexOf(nq) === 0 ? 1 : 2;
          };
          rows.sort(function (a, b) {
            return rank(a) - rank(b);
          });
        }
        h =
          from +
          '<div class="mk-find"><input class="input" id="mk-q" type="search" placeholder="Search abilities" aria-label="Search abilities" value="' +
          esc(f.q) +
          '"><kbd title="Press / to search">/</kbd></div><div class="mk-kinds" role="group" aria-label="Kind">' +
          KINDS.map(function (k) {
            return '<button type="button" data-kind="' + k[0] + '" aria-pressed="' + (f.type === k[0]) + '">' + k[1] + '</button>';
          }).join('') +
          '</div><div class="mk-kinds mk-say"><span>' +
          rows.length.toLocaleString() +
          (mine ? ' in this campaign' : f.all ? ' in the library' : ' fit a ' + esc(who)) +
          ', ' +
          doesSel() +
          '</span>' +
          (mine ? '' : '<button type="button" class="mk-word" data-all>' + (f.all ? 'Only what fits' : 'Show all') + '</button>') +
          '</div>' +
          '<div class="mk-list">' +
          (rows.length
            ? rows
                .slice(0, shown)
                .map(function (r) {
                  return mine ? row(r.t, 'o' + r.i, kindOf(r.t) + ' · ' + r.t._from.name) : row(r.t, 'l' + r.i);
                })
                .join('')
            : mine && !ownAbs.length
              ? '<p class="mk-none">' + NONE + '</p>'
              : '<p class="mk-none">Nothing matches. <button type="button" class="mk-word" data-clear>Clear the filters</button>' +
              (f.all ? '' : ' or press Show all.') +
              '</p>') +
          '</div>';
      } else if (tab === 'tw') {
        h =
          '<div class="mk-kinds"><span>Drop one onto an ability, or press it and then the ability. The numbers stay as they are.</span></div><div class="mk-list"><h5 class="mk-h">Damage</h5><div class="mk-two">' +
          TW.map(function (t, i) {
            return t.tw === 'd' ? twRow(t, i) : '';
          }).join('') +
          '</div><h5 class="mk-h">Conditions</h5><div class="mk-two">' +
          TW.map(function (t, i) {
            return t.tw === 'c' ? twRow(t, i) : '';
          }).join('') +
          '</div></div>';
      } else if (!mon) {
        var q = f.q.toLowerCase(),
          ms = monsters().filter(function (m) {
            return !q || (m.name + ' ' + (p(m).group || '') + ' ' + (p(m).role || '') + ' ' + (p(m).organization || '')).toLowerCase().indexOf(q) >= 0;
          });
        h =
          from +
          '<div class="mk-find"><input class="input" id="mk-q" type="search" placeholder="Search monsters to borrow from" aria-label="Search monsters" value="' +
          esc(f.q) +
          '"></div><div class="mk-list">' +
          (ms.length
            ? ms
                .slice(0, shown)
                .map(function (m) {
                  var a = parts(m);
                  return (
                    '<div class="mk-row" style="cursor:pointer" data-mon="' +
                    esc(m.slug) +
                    '" tabindex="0" role="button">' +
                    token(m) +
                    '<span><b>' +
                    esc(m.name) +
                    '</b><small>' +
                    esc(rankOf(m)) +
                    '</small></span><small class="mk-n">' +
                    counts(a) +
                    '</small></div>'
                  );
                })
                .join('')
            : '<p class="mk-none">' + (mine && !ours.length ? NONE : 'No monster matches.') + '</p>') +
          '</div>';
      } else {
        h =
          '<div class="mk-find"><button type="button" class="mk-word" data-back>‹ All monsters</button></div><div class="mk-who"><b>' +
          esc(mon.name) +
          '</b><small>' +
          esc(rankOf(mon)) +
          '</small><button type="button" class="mk-word" data-start>Start from it</button></div><div class="mk-kinds"><span>' +
          (mine
            ? 'Pull any line across. Your own numbers come as written, marked for you to check when the level or kind differs.'
            : 'Pull any line across. Damage the published formula covers is refitted for a ' + esc(who) + '. Anything else comes as written, marked for you to check.') +
          '</span></div><div class="mk-list">' +
          parts(mon)
            .map(function (t, i) {
              return row(t, 'm' + i);
            })
            .join('') +
          '</div>';
      }
      // Never a silent cut-off: pages past the reader's limit are counted.
      if (mine && ownLeft && tab !== 'tw' && !mon)
        h = h.replace(/<\/div>$/, '<p class="mk-none">' + ownLeft.toLocaleString() + ' more pages in this campaign were not read.</p></div>');
      body.innerHTML = h;
      var nl = $('.mk-list', body);
      if (nl) {
        nl.scrollTop = top;
        nl.onscroll = function () {
          if (nl.scrollTop + nl.clientHeight > nl.scrollHeight - 300 && $$('.mk-row', nl).length >= shown) {
            shown += 60;
            paint();
          }
        };
      }
      if (back) {
        var bn = $(back, body);
        if (bn) bn.focus({ preventScroll: true });
      }
      if (foc) {
        var i = $('#mk-q', body);
        if (i) {
          i.focus();
          i.setSelectionRange(pos, pos);
        }
      }
    }
    var NONE = 'No other page here has a stat block yet. Write one and its parts show up in this list.';
    function monsters() {
      return src === 'own' ? ours || [] : mons;
    }
    function rankOf(m) {
      var q = S.normalize(p(m));
      return [q.level === null ? '' : 'Level ' + q.level, S.cap(q.organization), S.cap(q.role)].filter(Boolean).join(' ');
    }
    // found looks for the words in a campaign ability and in the name of its page.
    function found(t) {
      var q = p(t);
      return [t.name, t._from.name, q.effect, q.tier1, list(q.keywords).join(' ')].join(' ').toLowerCase().indexOf(f.q.toLowerCase()) >= 0;
    }
    function readOwn() {
      ownState = 'loading';
      ED.campaignRows(o.campaignId).then(
        function (rows) {
          if (gone) return;
          ours = rows
            .filter(function (r) {
              return !o.entityId || String(r.id) !== String(o.entityId);
            })
            .map(function (r) {
              return { slug: String(r.id), name: r.name, own: true, properties: r.fields_data || {} };
            });
          ownAbs = ours.reduce(function (a, m) {
            return a.concat(parts(m));
          }, []);
          ownState = '';
          ownLeft = rows.unloaded || 0;
          paint();
        },
        function () {
          if (gone) return;
          ownState = 'failed';
          paint();
        }
      );
    }
    function counts(a) {
      var t = a.filter(function (x) {
          return p(x).type === 'trait';
        }).length,
        b = a.length - t;
      return [b ? b + (b === 1 ? ' ability' : ' abilities') : '', t ? t + (t === 1 ? ' trait' : ' traits') : ''].filter(Boolean).join('<br>');
    }
    function startFrom(m) {
      var w = cap(),
        who = m.name;
      commit(
        function () {
          wholeFrom(st, m, refs, bookOf(m.own ? S.bookSource(p(m)) : m.slug));
        },
        'Everything ' + who + ' has is here now, under your own name.'
      );
      if (PH.matches && h0 === 'full') setH('half');
      draw(true, w);
      paint();
      show($('.sbx-head', panel));
    }
    function parts(m) {
      if (m._p) return m._p;
      var q = p(m),
        all = ED.ORGS.slice();
      // _from says where a campaign part is written: its page, the field, and its
      // place among parts of the same name there. _raw is the part itself.
      var nth = {};
      function mk(a, type, field) {
        var n = (nth[field + a.name] = (nth[field + a.name] || 0) + 1);
        return {
          slug: m.slug + '-' + a.name,
          name: String(a.name || 'Unnamed'),
          _from: m.own ? { page: m.slug, name: m.name, field: field, nth: n } : null,
          _at: m.own ? null : { book: m.slug, field: field, name: String(a.name || ''), nth: n },
          _raw: m.own ? a : null,
          source: m.source,
          _of: q,
          properties: {
            type: type || a.type || 'action',
            keywords: a.keywords || [],
            distance: a.distance,
            target: a.target,
            tier1: a.tier1,
            tier2: a.tier2,
            tier3: a.tier3,
            trigger: a.trigger,
            effect: a.effect || a.description,
            organizations: all,
            roles: []
          }
        };
      }
      return (m._p = S.parseObjects(q.traits)
        .map(function (t) {
          return mk(t, 'trait', 'traits');
        })
        .concat(
          S.parseObjects(q.abilities_json).map(function (a) {
            return mk(a, '', 'abilities_json');
          }),
          S.parseObjects(q.villain_actions_json).map(function (a) {
            return mk(a, 'villain-action', 'villain_actions_json');
          })
        ));
    }

    // ---- lifting, carrying, dropping
    function refuse(t) {
      if (o.pieces) return '';
      var ty = p(t).type,
        c = st.c;
      if (ty === 'villain-action' && c.organization !== 'leader' && c.organization !== 'solo') return 'Only leaders and solos take villain actions';
      if (ty === 'villain-action' && c.villain_actions.length >= 3) return 'All three villain actions are filled';
      return '';
    }
    // shaped is a part as it would land here, for an opened line.
    function shaped(t) {
      var a = ED.shapeAbility(st, t);
      if (t._raw) ownWords(a, t._raw, samePrint(t, st.c));
      return a;
    }
    // add puts the part on the creature at a place in its list and lands it.
    function add(t, at, pt) {
      var before = full(),
        w = pre || cap(),
        d = place(st, t),
        k = d.k;
      pre = null;
      if (!d.got) {
        say(d.message);
        return;
      }
      hist.push(before);
      fut = [];
      var L = k === 't' ? st.c.traits : k === 'v' ? st.c.villain_actions : st.c.abilities,
        from = L.length - 1;
      if (at !== undefined && at < from) ED.moveItem(st, k, from, at);
      else at = from;
      draw(false, w, k + d.got.name);
      paint();
      head();
      say(
        d.message + (d.printed ? ' Its printed damage stays, since the two are the same level and kind.' : d.written ? ' Some of its damage is as written, so check it.' : ''),
        true
      );
      var sec = $('[data-k=' + k + at + ']', panel);
      if (!sec) return;
      show(sec);
      var b = sec.getBoundingClientRect();
      // the paint lands on the words it brings, not beside them
      pt = pt ? { x: pt.x, y: Math.max(b.top + 34, Math.min(b.bottom - 24, pt.y)) } : { x: b.left + b.width * 0.4, y: b.top + Math.min(70, b.height / 2) };
      land(sec, element(t), pt);
    }
    // ---- twists: a damage type or a condition put on an ability that is already there
    function can(t, k) {
      var a = item(k),
        n = a.name;
      if (k[0] === 't' || !(a.tier1 || a.tier2 || a.tier3)) return n + ' has no power roll to change';
      if (t.tw === 'd')
        return ['tier1', 'tier2', 'tier3'].some(function (x) {
          return /^\s*\d+(\s+[a-z]+)?\s+damage/i.test(a[x] || '');
        })
          ? ''
          : n + ' deals no damage on its power roll';
      return new RegExp('\\b' + t.val + '\\b', 'i').test([a.tier1, a.tier2, a.tier3].join(' ')) ? n + ' already inflicts ' + t.val : '';
    }
    function twist(t, k, pt) {
      var why = can(t, k),
        a = item(k);
      if (why) {
        say(why + '.');
        return;
      }
      if (
        !commit(
          function () {
            if (t.tw === 'd')
              ['tier1', 'tier2', 'tier3'].forEach(function (x) {
                if (a[x]) a[x] = String(a[x]).replace(/^(\s*\d+)(?:\s+[a-z]+)?(\s+damage)/i, '$1' + (t.val ? ' ' + t.val : '') + '$2');
              });
            else
              t.rider[2].forEach(function (x) {
                if (a[x]) a[x] += '; ' + t.rider[1];
              });
            a._twist = true;
          },
          a.name + (t.tw === 'd' ? (t.val ? ' now deals ' + t.val + ' damage.' : ' now deals plain damage.') : ' now leaves its target ' + t.val + '.')
        )
      ) {
        say(a.name + ' already deals ' + (t.val || 'plain') + ' damage.');
        disarm();
        return;
      }
      draw(true);
      paint();
      var sec = $('[data-k=' + k + ']', panel);
      show(sec);
      var u = $('.sbx-tiers', sec),
        b = u.getBoundingClientRect();
      tint(u, element(t));
      FXM.burst(pt ? pt.x : b.left + b.width * 0.35, b.top + b.height / 2, element(t), 230, 0.6);
      u.classList.add('mk-land');
      u.style.setProperty('--mk-wait', motion() === 'full' ? '380ms' : '0ms');
    }
    // Without dragging: press a twist, then the ability it goes on. One that fits only one ability goes straight there.
    function arm(t) {
      var was = armed;
      if (armed) disarm();
      if (was === t) {
        say('Put back.');
        return;
      }
      var ok = keys().filter(function (k) {
        return !can(t, k);
      });
      if (!ok.length) {
        var pw = keys().filter(function (k) {
          return item(k).tier1;
        });
        say(
          pw.length === 1
            ? can(t, pw[0]) + '.'
            : t.tw === 'd'
              ? 'No ability here deals damage on a power roll yet.'
              : 'No ability here can take ' + t.val + '. It needs a power roll that doesn’t have it already.'
        );
        return;
      }
      if (ok.length === 1) {
        twist(t, ok[0]);
        return;
      }
      armed = t;
      mark(t);
      paint();
      say(PH.matches ? 'Press an ability.' : 'Now press the ability that gets it.', 'data-unarm>Never mind');
      if (PH.matches) {
        onRest = h0;
        setH('rest');
      }
      $$('.is-can', panel).forEach(function (n) {
        n.tabIndex = 0;
        n.onkeydown = function (e) {
          if (e.target === n && e.key === 'Enter') {
            e.preventDefault();
            twist(armed, n.dataset.k);
          }
        };
      });
      var one = $('.is-can', panel);
      show(one);
      one.focus({ preventScroll: true });
    }
    function mark(t) {
      $$('.sbx-ab', panel).forEach(function (n) {
        n.classList.add(can(t, n.dataset.k) ? 'is-cant' : 'is-can');
        tint(n, element(t));
      });
      panel.classList.add('is-twisting');
    }
    function unmark() {
      panel.classList.remove('is-twisting');
      $$('.is-can,.is-cant,.is-hot', panel).forEach(function (n) {
        n.classList.remove('is-can', 'is-cant', 'is-hot');
        n.removeAttribute('tabindex');
        n.onkeydown = null;
      });
    }
    function disarm() {
      if (!armed) return;
      armed = null;
      unmark();
      if (PH.matches && onRest) {
        note = '';
        setH(onRest);
      }
      onRest = '';
      $$('.is-armed', body).forEach(function (n) {
        n.classList.remove('is-armed');
        n.setAttribute('aria-pressed', 'false');
      });
    }
    panel.addEventListener(
      'click',
      function (e) {
        if (!armed) return;
        e.stopPropagation();
        e.preventDefault();
        var n = e.target.closest('.sbx-ab');
        if (n) twist(armed, n.dataset.k, { x: e.clientX, y: e.clientY });
        else {
          disarm();
          say('Put back.');
        }
      },
      true
    );

    function land(sec, e, pt) {
      tint(sec, e);
      FXM.burst(pt.x, pt.y, e);
      sec.classList.add('mk-land');
    }
    var drag = null,
      pre = null,
      bin = $('.mk-bin', dock);
    function lift(e, t, node, move, held) {
      var x0 = e.clientX,
        y0 = e.clientY,
        id = e.pointerId,
        live = false,
        el = element(t),
        no = move || t.tw || t.whole ? '' : refuse(t),
        k = move ? move[0] : LK[p(t).type] || 'a';
      var g,
        slot,
        at = -1,
        x = x0,
        y = y0,
        vx = 0,
        vy = 0,
        tilt = 0,
        raf = 0,
        lt = 0,
        art,
        over = false,
        back = '',
        hot = null,
        out = false;
      function start() {
        if (armed) disarm();
        live = true;
        drag = true;
        if (PH.matches) {
          back = h0;
          note = '';
          setH('rest');
        }
        document.body.classList.add('mk-dragging');
        node.classList.add('is-lifted');
        if (move) node.style.opacity = 0.35;
        g = document.createElement('div');
        g.className = 'mk-ghost';
        tint(g, el);
        g.innerHTML = pic(t);
        hold();
        document.body.appendChild(g);
        if (motion() === 'full') g.firstChild.animate([{ scale: 0.75 }, { scale: 1 }], { duration: 120, easing: 'ease-out' });
        if (move) {
          $('span', bin).textContent = 'Let go here to take ' + t.name + ' off';
          bin.classList.add('is-on');
        }
        art = $('.sbx', panel);
        art.classList.add('is-target');
        if (t.tw) mark(t);
        slot = document.createElement('div');
        slot.className = 'mk-slot' + (no ? ' is-no' : '');
        tint(slot, el);
        var ty =
          !move &&
          p(t).type === 'signature' &&
          st.c.abilities.some(function (a) {
            return a.type === 'signature';
          })
            ? 'action'
            : p(t).type;
        slot.textContent = no || (move ? t.name : KIND[ty] || 'It') + ' goes here';
        if (t.whole) {
          slot.textContent = 'Start from ' + t.name;
          art.prepend(slot);
          art.classList.add('is-whole');
        } else if (!t.tw) place(true);
        lt = performance.now();
        raf = requestAnimationFrame(frame);
      }
      function secs() {
        return $$('.sbx-ab', art).filter(function (s) {
          return s.dataset.k[0] === k;
        });
      }
      function place(first) {
        var ss = secs(),
          i = ss.length;
        if (!first || y > art.getBoundingClientRect().top)
          for (var j = 0; j < ss.length; j++) {
            var b = ss[j].getBoundingClientRect();
            if (y < b.top + b.height / 2) {
              i = j;
              break;
            }
          }
        if (first && !over) i = ss.length;
        if (i === at) return;
        at = i;
        var anchor = ss[i] || null;
        if (anchor) art.insertBefore(slot, anchor);
        else if (ss.length) ss[ss.length - 1].after(slot);
        else {
          var next =
            $$('.sbx-ab', art).filter(function (s) {
              return 'tav'.indexOf(s.dataset.k[0]) > 'tav'.indexOf(k);
            })[0] || $('.sbx-key', art);
          art.insertBefore(slot, next || null);
        }
      }
      // Only the picture inside scales: on g itself a scale would shrink its distance from the corner too.
      function hold() {
        g.style.transform = 'translate(' + x + 'px,' + y + 'px) rotate(' + tilt.toFixed(2) + 'deg)';
      }
      function frame(n) {
        var dt = Math.max(0.001, (n - lt) / 1000);
        lt = n;
        tilt += (Math.max(-16, Math.min(16, vx * 0.02)) - tilt) * Math.min(1, dt * 12);
        hold();
        FXM.trail(x, y, el, vx, vy);
        vx *= 0.86;
        vy *= 0.86;
        var m = panel.closest('main') || document.scrollingElement;
        if (over) {
          if (y < 100) scrollBy(-9);
          else if (y > innerHeight - 70) scrollBy(9);
        }
        raf = requestAnimationFrame(frame);
      }
      function scrollBy(d) {
        var s = panel;
        while (s && !(s.scrollHeight > s.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
        (s || document.scrollingElement).scrollTop += d;
      }
      function mv(ev) {
        if (ev.pointerId !== id) return;
        if (!live) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          start();
        }
        vx = vx * 0.5 + (ev.clientX - x) * 30;
        vy = vy * 0.5 + (ev.clientY - y) * 30;
        x = ev.clientX;
        y = ev.clientY;
        var b = art.getBoundingClientRect();
        over = x > b.left - 20 && x < b.right + 20 && y > b.top - 20 && y < b.bottom + 60 && !dk.contains(document.elementFromPoint(x, y));
        slot.classList.toggle('is-hot', over && !no);
        if (move) {
          out = dk.contains(document.elementFromPoint(x, y));
          bin.classList.toggle('is-hot', out);
          g.style.opacity = out ? 0.55 : '';
        }
        if (t.tw) {
          var n = over && document.elementFromPoint(x, y);
          n = n && n.closest('.sbx-ab');
          if (n !== hot) {
            if (hot) hot.classList.remove('is-hot');
            hot = n;
            if (hot) hot.classList.add('is-hot');
          }
          return;
        }
        if (t.whole) {
          art.classList.toggle('is-hot', over);
          return;
        }
        if (over) place();
      }
      function up(ev) {
        if (ev.pointerId !== id) return;
        off();
        if (!live) return;
        drag = null;
        cancelAnimationFrame(raf);
        document.body.classList.remove('mk-dragging');
        node.classList.remove('is-lifted');
        node.style.opacity = '';
        pre = cap();
        art.classList.remove('is-target');
        slot.remove();
        swallow();
        bin.classList.remove('is-on', 'is-hot');
        if (t.tw) unmark();
        art.classList.remove('is-whole', 'is-hot');
        var w = pre,
          yes = ev.type === 'pointerup';
        if (move || t.tw || t.whole) pre = null;
        if (back && (move || t.tw || t.whole)) {
          setH(back);
          back = '';
        }
        if (yes && t.tw && hot) {
          g.remove();
          var hk = hot.dataset.k,
            bad = can(t, hk);
          if (!bad) {
            twist(t, hk, { x: x, y: y });
            return;
          }
          say(bad + '.');
        }
        if (yes && t.whole && over) {
          g.remove();
          startFrom(t.whole);
          return;
        }
        if (yes && move && out) {
          if (motion() === 'full') g.firstChild.animate([{ scale: 1 }, { scale: 0.7 }], { duration: 120, easing: 'ease-in' });
          g.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 120, easing: 'ease-in' }).onfinish = function () {
            g.remove();
          };
          drop(move, w);
          return;
        }
        if (over && !no && !t.tw && !t.whole && yes) {
          g.remove();
          if (move) {
            var from = +move.slice(1),
              to = at > from ? at - 1 : at;
            if (
              !commit(
                function () {
                  ED.moveItem(st, k, from, to);
                },
                'Moved ' + t.name + '.'
              )
            )
              return;
            draw(false, w, k + t.name);
            var s = $('[data-k=' + k + to + ']', panel);
            if (s) {
              tint(s, el);
              s.classList.add('mk-land');
            }
          } else add(t, at, { x: x, y: y });
          return;
        }
        if (back) setH(back);
        if (over && no) say(no + '.');
        var h = node.getBoundingClientRect();
        pre = null;
        g.animate([{ transform: g.style.transform }, { transform: 'translate(' + (h.left + 28) + 'px,' + (h.top + 28) + 'px)', opacity: 0.2 }], {
          duration: 200,
          easing: 'cubic-bezier(.2,.7,.2,1)'
        }).onfinish = function () {
          g.remove();
        };
      }
      function esc1(ev) {
        if (ev.key === 'Escape' && live) {
          ev.stopPropagation();
          up({ pointerId: id, type: 'cancel' });
          say('Put back.');
        }
      }
      addEventListener('keydown', esc1, true);
      if (held) {
        start();
        if (navigator.vibrate) navigator.vibrate(8);
      }
      function off() {
        removeEventListener('keydown', esc1, true);
        removeEventListener('pointermove', mv);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
      }
      addEventListener('pointermove', mv);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    }
    function swallow() {
      function s(e) {
        e.stopPropagation();
        e.preventDefault();
      }
      addEventListener('click', s, { capture: true, once: true });
      setTimeout(function () {
        removeEventListener('click', s, true);
      }, 60);
    }

    // The pictures, cut out whole, for the app that carries one over its own page.
    var cuts = {};
    function cutOut(t) {
      var x = pictureFor(art, t, element(t)),
        im = x && cuts[x.sheet];
      if (!im || !im.complete || !im.naturalWidth) return '';
      try {
        var cv = document.createElement('canvas'),
          w = im.naturalWidth / 4,
          h = im.naturalHeight / 4;
        cv.width = cv.height = 96;
        cv.getContext('2d').drawImage(im, (x.at % 4) * w, Math.floor(x.at / 4) * h, w, h, 0, 0, 96, 96);
        return cv.toDataURL('image/webp', 0.8);
      } catch (err) {
        return '';
      }
    }
    // carry follows a part lifted out of this window. The line keeps the
    // pointer, so its moves arrive here wherever it goes, and the app draws it.
    function carry(e, t, r, held) {
      var id = e.pointerId,
        x0 = e.clientX,
        y0 = e.clientY,
        live = false;
      function at(phase, ev) {
        o.onPiece(t, phase, Math.round(ev.clientX), Math.round(ev.clientY), phase === 'lift' ? cutOut(t) : '');
      }
      function start(ev) {
        live = drag = true;
        r.classList.add('is-lifted');
        document.body.classList.add('mk-dragging');
        at('lift', ev);
      }
      function mv(ev) {
        if (ev.pointerId !== id) return;
        if (!live) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          start(ev);
        }
        at('move', ev);
      }
      function up(ev) {
        if (ev.pointerId !== undefined && ev.pointerId !== id) return;
        r.removeEventListener('pointermove', mv);
        r.removeEventListener('pointerup', up);
        r.removeEventListener('pointercancel', up);
        removeEventListener('keydown', esc1, true);
        if (!live) return;
        drag = null;
        r.classList.remove('is-lifted');
        document.body.classList.remove('mk-dragging');
        swallow();
        at(ev.type === 'pointerup' ? 'drop' : 'cancel', ev);
      }
      function esc1(ev) {
        if (ev.key !== 'Escape' || !live) return;
        ev.preventDefault();
        ev.stopPropagation();
        up({ type: 'cancel', clientX: x0, clientY: y0 });
      }
      try {
        r.setPointerCapture(id);
      } catch (err) {
        /* the finger is already up */
      }
      r.addEventListener('pointermove', mv);
      r.addEventListener('pointerup', up);
      r.addEventListener('pointercancel', up);
      addEventListener('keydown', esc1, true);
      if (held) start(e);
    }
    dock.addEventListener('pointerdown', function (e) {
      var r = e.target.closest('[data-r],[data-mon]');
      if (!r || e.target.closest('button') || e.button) return;
      var m =
          r.dataset.mon &&
          monsters().filter(function (x) {
            return x.slug === r.dataset.mon;
          })[0],
        t = m ? { name: m.name, whole: m, _el: 'steel', properties: { type: 'monster' } } : SRC[r.dataset.r];
      if (!t.tw && !m && has(t.name)) return;
      var up0 = o.pieces
        ? function (held) {
            carry(e, t, r, held);
          }
        : function (held) {
            lift(e, t, r, null, held);
          };
      if (e.pointerType !== 'touch' || e.target.closest('.mk-pic')) {
        up0();
        return;
      }
      // A finger held still on a line lifts it; one that moves is scrolling.
      var x = e.clientX,
        y = e.clientY,
        tm = setTimeout(function () {
          stop();
          up0(true);
        }, 320);
      function stop(ev) {
        if (ev && ev.type === 'pointermove' && Math.hypot(ev.clientX - x, ev.clientY - y) < 8) return;
        clearTimeout(tm);
        ['pointermove', 'pointerup', 'pointercancel'].forEach(function (n) {
          removeEventListener(n, stop);
        });
      }
      ['pointermove', 'pointerup', 'pointercancel'].forEach(function (n) {
        addEventListener(n, stop);
      });
    });
    dock.addEventListener(
      'touchmove',
      function (e) {
        if (drag) e.preventDefault();
      },
      { passive: false }
    );
    dock.addEventListener('contextmenu', function (e) {
      if (drag) e.preventDefault();
    });
    dock.addEventListener('click', function (e) {
      var b = e.target.closest('button'),
        r = e.target.closest('.mk-row');
      if (b && b.dataset.tab) {
        if (armed) disarm();
        tab = b.dataset.tab;
        f.q = '';
        openRow = null;
        shown = 60;
        paint(false);
        hint();
        if (motion() !== 'off')
          body.childNodes.forEach(function (n) {
            n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90 });
          });
        if (tab === 'det' && PH.matches) setH('full');
        return;
      }
      if (b && b.dataset.src) {
        if (armed) disarm();
        src = b.dataset.src;
        mon = openRow = null;
        shown = 60;
        if (src === 'own' && !ours && ownState !== 'loading') readOwn();
        paint(false);
        var sb = $('[data-src="' + src + '"]', body);
        if (sb) sb.focus({ preventScroll: true });
        return;
      }
      if (b && 'kind' in b.dataset) {
        f.type = b.dataset.kind;
        shown = 60;
        paint(false);
        return;
      }
      if (b && 'all' in b.dataset) {
        f.all = !f.all;
        shown = 60;
        paint(false);
        return;
      }
      if (b && 'back' in b.dataset) {
        mon = null;
        openRow = null;
        paint(false);
        hint();
        return;
      }
      if (b && b.dataset.add) {
        if (o.pieces) o.onPiece(SRC[b.dataset.add], 'plus', 0, 0, '');
        else add(SRC[b.dataset.add]);
        return;
      }
      if (b && b.dataset.off) {
        drop(whose(SRC[b.dataset.off].name));
        return;
      }
      if (b && 'clear' in b.dataset) {
        f.q = f.type = f.does = '';
        paint(false);
        $('#mk-q', body).focus();
        return;
      }
      if (b && 'rename' in b.dataset) {
        tab = 'det';
        paint(false);
        if (PH.matches) setH('full');
        $('#sbe-name', old).focus();
        $('#sbe-name', old).select();
        return;
      }
      if (b && 'unarm' in b.dataset) {
        disarm();
        say('Put back.');
        return;
      }
      if (b && 'start' in b.dataset) {
        startFrom(mon);
        return;
      }
      if (b && 'retry' in b.dataset) {
        if (src === 'own' && tab !== 'tw') {
          readOwn();
          paint(false);
        } else load();
        return;
      }
      if (b && 'undo' in b.dataset) {
        step(true);
        return;
      }
      if (b && 'own' in b.dataset) {
        own(tab === 'ab' ? f.type : '');
        return;
      }
      if (r && r.dataset.mon) {
        mon = monsters().filter(function (m) {
          return m.slug === r.dataset.mon;
        })[0];
        openRow = null;
        paint(false);
        hint();
        return;
      }
      if (r && r.dataset.r && SRC[r.dataset.r].tw) {
        arm(SRC[r.dataset.r]);
        return;
      }
      if (r && r.dataset.r) {
        var on = openRow !== r.dataset.r,
          op = $('.mk-open', body);
        openRow = on ? r.dataset.r : null;
        if (!on && op) fold(op, false, paint);
        else {
          paint();
          fold($('.mk-open', body), true);
        }
      }
    });
    function fold(n, open, then) {
      if (!n || motion() !== 'full') {
        if (then) then();
        return;
      }
      var h = n.scrollHeight + 'px',
        a = [
          { height: '0px', opacity: 0, paddingBottom: 0 },
          { height: h, opacity: 1 }
        ];
      n.style.overflow = 'hidden';
      n.animate(open ? a : a.reverse(), { duration: open ? 200 : 140, easing: open ? 'cubic-bezier(.16,1,.3,1)' : 'cubic-bezier(.4,0,1,1)' }).onfinish = function () {
        n.style.overflow = '';
        if (then) then();
      };
    }
    dock.addEventListener('change', function (e) {
      if (e.target.matches('[data-does]')) {
        f.does = e.target.value;
        shown = 60;
        paint(false);
      }
    });
    dock.addEventListener('keydown', function (e) {
      var rs = $$('.mk-row', body),
        at = rs.indexOf(e.target),
        d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (d && (at >= 0 || e.target.id === 'mk-q')) {
        e.preventDefault();
        var n = rs[at + d];
        if (n) n.focus();
        else if (at === 0) $('#mk-q', body) && $('#mk-q', body).focus();
        return;
      }
      if (at >= 0 && (e.key === '+' || e.key === '=')) {
        var ad = $('[data-add]', e.target);
        if (ad) {
          e.preventDefault();
          ad.click();
        }
      }
    });
    // backOne closes whatever is open on top of the editor, and says whether
    // there was anything: Escape takes one step back before it leaves.
    function backOne() {
      if (dim.classList.contains('is-on')) close();
      else if (asking) unask();
      else if (armed) {
        disarm();
        say('Put back.');
      } else if (leftOpen) {
        setLeft(false);
        $('[data-left]', panel).focus();
      } else return false;
      return true;
    }
    // Undo, Redo and Find. A key typed into a field stays the field's own.
    on(window, 'keydown', function (e) {
      if (!stage.isConnected) return;
      var t = e.target,
        typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''),
        z = e.key.toLowerCase();
      if (e.key === 'Escape' && !e.defaultPrevented && backOne()) e.preventDefault();
      if ((typing && t.id !== 'mk-q') || drag) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (z === 'z' || z === 'y')) {
        if (t.id === 'mk-q' && t.value) return;
        e.preventDefault();
        step(z === 'z' && !e.shiftKey, true);
        return;
      }
      if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (tab === 'det' || tab === 'tw') {
          tab = 'ab';
          paint(false);
        }
        if (PH.matches) setH('full');
        var q = $('#mk-q', body);
        if (q) q.focus();
      }
    });
    dock.addEventListener('keydown', function (e) {
      if (e.target.classList.contains('mk-row') && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.target.click();
      }
    });
    dock.addEventListener('input', function (e) {
      if (e.target.id === 'mk-q') {
        f.q = e.target.value;
        shown = 60;
        openRow = null;
        paint(false);
      }
    });

    // ---- rolling: Chronicle's own dice, and the tier it lands lights up
    var dim = document.createElement('div');
    dim.className = 'mk-dim';
    dim.setAttribute('role', 'status');
    document.body.appendChild(dim);
    dim.onclick = function (e) {
      var a = e.target.closest('[data-again]');
      if (a) {
        roll(dim.dataset.k);
        return;
      }
      close();
    };
    function close() {
      if (!dim.classList.contains('is-on')) return;
      dim.classList.remove('is-on', 'is-in');
      var b = $('[data-k=' + dim.dataset.k + '] [data-sbx-roll]', panel);
      if (b) b.focus({ preventScroll: true });
    }
    // A throw here is the Director trying the ability out: nothing is saved yet,
    // so it stays off the Table's log. The page's own buttons never hear these.
    panel.addEventListener('click', function (e) {
      var b = e.target.closest('[data-sbx-roll],[data-sbx-reset],[data-sbx-putback]');
      if (!b) return;
      e.stopPropagation();
      if (b.hasAttribute('data-sbx-roll')) roll(b.closest('[data-k]').dataset.k);
      else if (b.hasAttribute('data-sbx-reset')) {
        var k = b.getAttribute('data-sbx-reset');
        commit(
          function () {
            ED.useFormula(st, k);
          },
          S.cap(k.replace('_', ' ')) + ' follows the formula again.'
        );
        draw(true);
        paint();
      }
    });
    function roll(k) {
      var b = $('[data-k=' + k + '] [data-sbx-roll]', panel),
        a = item(k),
        bo = S.rollBonus(a.power_roll) || 0;
      var d = [1 + Math.floor(Math.random() * 10), 1 + Math.floor(Math.random() * 10)],
        tot = d[0] + d[1] + bo,
        tier = S.rollTier(d[0], d[1], bo);
      dim.innerHTML =
        '<p>' +
        esc(a.name) +
        '</p><p class="n">' +
        tot +
        '</p><p class="d">' +
        d[0] +
        ' + ' +
        d[1] +
        (bo ? ' + ' + bo : '') +
        '</p><p class="t">Tier ' +
        tier +
        ': ' +
        esc($$('.sbx-tiers li>span:last-child', b.closest('.sbx-ab'))[tier - 1].textContent) +
        '</p><p class="d">A try. It isn’t in the Table’s log.</p><p class="b"><button type="button" data-again>Roll again</button><button type="button">Close</button></p>';
      dim.dataset.k = k;
      dim.classList.remove('is-in');
      dim.classList.add('is-on');
      var lis = $$('.sbx-tiers li', b.closest('.sbx-ab'));
      $$('.mk-hit', panel).forEach(function (n) {
        n.classList.remove('mk-hit');
      });
      var done = function () {
        dim.classList.add('is-in');
        if (lis[tier - 1]) lis[tier - 1].classList.add('mk-hit');
        $('[data-again]', dim).focus();
      };
      if (!C || !C.dice || !C.dice.roll) {
        done();
        return;
      }
      C.dice.roll([{ label: a.name, dice: [{ sides: 10 }, { sides: 10 }] }], { results: [d], crits: false, onSettle: done });
    }

    panel.addEventListener('pointerup', function (e) {
      var n = e.target.closest('.sbx-ab');
      here = n ? n.dataset.k : '';
      mine();
    });
    // ---- the form, over the same creature: a change on either side shows on the other.
    // Typing in one box is one step back, however many pauses it took.
    var lastBox = null,
      before = '';
    function fromForm() {
      var now = full();
      if (now === before || gone) {
        head();
        return;
      }
      var box = document.activeElement && old.contains(document.activeElement) ? document.activeElement.id : null;
      if (!(box && box === lastBox && hist.length > savedAt)) {
        hist.push(before);
        if (hist.length > 100) {
          hist.shift();
          savedAt--;
        }
      }
      lastBox = box;
      fut = [];
      before = now;
      filling = true;
      draw(true);
      head();
      filling = false;
    }
    old.appendChild(formHost);

    // ---- starting and leaving
    var gone = false;
    function strip() {
      gone = true;
      offs.forEach(function (x) {
        x();
      });
      offs = [];
      if (unbindCards) unbindCards();
      if (armed) armed = null;
      FXM.done();
      if (dim.parentNode) dim.parentNode.removeChild(dim);
      if (main) main.style.paddingBottom = mainPad;
      $$('.mk-ghost').forEach(function (n) {
        n.parentNode.removeChild(n);
      });
      document.body.classList.remove('mk-dragging');
      form.close();
    }
    function shut() {
      if (gone) return;
      strip();
      if (o.onClose) o.onClose(lastSaved);
    }
    function toSheet(v) {
      PH.matches = v;
      dk.classList.toggle('is-sheet', v);
      panel.classList.toggle('is-sheet', v);
      setH('half');
      draw();
      paint();
      head();
    }
    function load() {
      failed = false;
      paint(false);
      Promise.all([read(o.campaignId, 'creature-abilities'), read(o.campaignId, 'monsters')]).then(
        function (r) {
          if (gone) return;
          lib = r[0];
          mons = r[1].filter(function (m) {
            return m && m.name && m.properties;
          });
          // Keywords in the order the book uses them most.
          var often = function (L, g) {
            var n = {};
            L.forEach(function (x) {
              list(g(x)).forEach(function (k) {
                k = String(k).trim();
                if (k) n[k] = (n[k] || 0) + 1;
              });
            });
            return Object.keys(n).sort(function (a, b) {
              return n[b] - n[a];
            });
          };
          KW.a = often(lib, function (x) {
            return p(x).keywords;
          });
          KW.c = often(mons, function (x) {
            return p(x).keywords;
          });
          // Distances and targets are whole phrases, so a comma inside one stays.
          ['distance', 'target'].forEach(function (k) {
            KW[k] = often(lib, function (x) {
              return p(x)[k] ? [p(x)[k]] : [];
            });
          });
          paint();
        },
        function () {
          if (gone) return;
          failed = true;
          paint();
        }
      );
      // The pictures come behind the words: until they do, a row shows its kind's sign.
      read(o.campaignId, 'ability-pictures').then(
        function (sheets) {
          if (gone) return;
          art = readPictures(sheets);
          lib &&
            lib.forEach(function (t) {
              delete t._pic;
            });
          sheets.forEach(function (s, i) {
            var im = String((s.properties || {}).image || '');
            if (!/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(im)) return;
            document.documentElement.style.setProperty('--mk-art-' + i, 'url(' + im + ')');
            if (o.pieces) {
              cuts[i] = new Image();
              cuts[i].src = im;
            }
          });
          paint();
        },
        function () {
          /* the signs stay */
        }
      );
    }
    saved = before = full();
    FXM.init();
    dk.classList.toggle('is-sheet', PH.matches);
    panel.classList.toggle('is-sheet', PH.matches);
    if (o.pieces) f.all = !st.c.organization;
    else if (!st.c.organization && !keys().length) tab = 'mon';
    draw();
    head();
    setH('half');
    load();
    hint();
    // A form's name is not on the stat block, which carries the creature's own.
    if (o.title && !o.closeOnSave) say('This form is called ' + st.name + '.', 'data-rename>Rename');

    return {
      el: dk,
      state: st,
      isDirty: isDirty,
      // The panel's own Escape comes here.
      leave: function () {
        if (!backOne()) leave();
      },
      discard: shut,
      toSheet: toSheet,
      say: say,
      save: save,
      // The last thing it told the director, in plain words.
      said: function () {
        return $('[role=status]', dock).textContent;
      },
      // fitTo makes the list say what fits another creature (the one whose
      // token is selected), keeping the search and its place.
      fitTo: function (entity, own) {
        var e = entity || {},
          nu = ED.newState(e.name || '', e.fields_data || {}, refs, null);
        ['name', 'c', 'own', 'fromBook', 'spread', 'origin', 'aiName', 'base'].forEach(function (k) {
          st[k] = nu[k];
        });
        ED.derive(st);
        saved = full();
        f.all = !st.c.organization;
        if (own) ours = null;
        if (own && src === 'own' && ownState !== 'loading') readOwn();
        paint();
      },
      destroy: function () {
        if (!gone) strip();
      }
    };
  }

  var CSS = [
    '.mk-root{display:flex;flex-direction:column;min-height:0;height:100%;overflow:hidden;background:var(--color-bg-primary)}',
    '.sbx-dock>.mk-root.mk-root{padding:0}',
    // The list sits on <body>, outside the page a style kit dresses, so it
    // takes the kit's paper, ink, face and colour here, as Chronicle's own
    // dialogs do.
    '[data-cz-kit]:not([data-cz-kit=material]) .mk-root{--color-card-bg:var(--k-paper);--color-bg-primary:var(--k-paper);--color-bg-secondary:color-mix(in srgb,var(--k-ink) 3%,var(--k-paper));--color-bg-tertiary:color-mix(in srgb,var(--k-ink) 6%,var(--k-paper));--color-text-primary:var(--k-ink);--color-text-body:var(--k-ink);--color-text-secondary:var(--k-mut);--color-text-muted:var(--k-mut);--color-border:var(--k-hair);--color-input-bg:var(--k-paper);--color-accent:var(--kit-acc);--color-accent-link:var(--kit-acc);color:var(--k-ink);font-family:var(--kit-bf,inherit)}',
    '.mk-root>.mk-dock{position:relative;flex:1;display:flex;flex-direction:column;padding:12px 16px 0;gap:10px;min-height:0}',
    '.mk-root.is-form>.mk-dock{flex:none;padding-bottom:10px}.mk-form{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 16px 16px;container:sbe-host/inline-size}.mk-form[hidden]{display:none}',
    '.mk-body{display:contents}.mk-body[hidden]{display:none}',
    '#main-content,main{--mk:1}',
    // The whole window of another app: the stat block, and the list beside it or as a sheet under it.
    '.mk-frame{position:fixed;inset:0;display:flex;background:var(--color-bg-primary)}',
    '.mk-frame-page{flex:1;min-width:0;overflow:auto;overscroll-behavior:contain;padding:14px 18px 40px}',
    '.mk-frame>.mk-root:not(.is-sheet){flex:none;width:min(444px,46%);height:auto;border-left:1px solid var(--color-border)}',
    '.mk-frame:has(>.mk-root.is-sheet)>.mk-frame-page{padding-bottom:58vh}',
    // The list alone, without what belongs to one creature.
    '.mk-frame.is-pieces>.mk-frame-page{display:none}.mk-frame.is-pieces>.mk-root:not(.is-sheet){flex:1;width:auto;border:0}',
    '.is-pieces .mk-top,.is-pieces .mk-dock>.sbe-ways,.is-pieces [data-own]{display:none!important}',
    '.mk-top{display:flex;align-items:center;gap:8px}',
    '.mk-top b{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--color-text-secondary)}',
    '.mk-top span{flex:1}',
    '.mk-src{margin:0 0 2px}',
    '.mk-src button{font-size:13px;padding:4px 2px 7px;margin-right:12px}',
    '.mk-find{display:flex;gap:8px;align-items:center}',
    '.mk-find .input{flex:1;min-width:0}',
    '.mk-kinds{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:13px;align-items:center}',
    '.mk-kinds button,.mk-word{font:inherit;font-size:13px;background:none;border:0;padding:0;min-height:28px;cursor:pointer;color:var(--color-text-secondary)}',
    '.mk-kinds button[aria-pressed=true]{color:var(--color-text-primary);font-weight:600;box-shadow:inset 0 -1px var(--color-accent)}',
    '.mk-kinds button:hover,.mk-word:hover{color:var(--color-text-primary)}',
    '.mk-word{color:var(--color-accent-link,var(--color-accent));text-align:left}',
    '.mk-kinds .mk-word{margin-left:auto;color:var(--color-accent-link,var(--color-accent))}',
    '.mk-kinds button:focus-visible,.mk-word:focus-visible,.mk-row:focus-visible,.mk-ed:focus-visible{outline:2px solid var(--color-accent);outline-offset:2px;border-radius:var(--shape-r-small,6px)}',
    '.mk-list{flex:1;overflow-y:auto;overscroll-behavior:contain;margin:0 -16px;padding:0 16px 12px;min-height:0;scrollbar-gutter:stable}',
    '.mk-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:7px 6px;margin:0 -6px;border-bottom:1px solid var(--color-border-light,var(--color-border));cursor:grab;user-select:none;-webkit-user-select:none;border-radius:var(--shape-r-small,6px);transition:background-color var(--dur-micro,120ms),opacity var(--dur-micro,120ms)}',
    '.mk-row:hover{background:var(--color-bg-tertiary)}',
    '.mk-row.is-lifted{opacity:.3}',
    '.mk-row b{display:block;font-size:14px;font-weight:600;line-height:1.3;color:var(--color-text-primary)}',
    '.mk-row small{display:block;font-size:12.5px;line-height:1.35;color:var(--color-text-secondary)}',
    '.mk-row.is-on b{color:var(--color-text-secondary)}',
    '.mk-add{font:inherit;width:36px;height:36px;border:1px solid transparent;border-radius:var(--shape-r-ctl,8px);background:none;color:var(--color-text-secondary);cursor:pointer}',
    '.mk-add:hover,.mk-add:focus-visible{border-color:var(--color-border);background:var(--color-card-bg);color:var(--color-text-primary);outline:none}',
    '.mk-pic{width:44px;height:44px;flex:none;border-radius:var(--shape-r-small,6px);display:grid;place-items:center;touch-action:none}',
    '.mk-pic.p-art{background:url(art/icons.webp) 0 0/400% 400%;box-shadow:inset 0 0 0 1px rgb(0 0 0/.35)}',
    '.mk-open{padding:2px 6px 12px 62px;border-bottom:1px solid var(--color-border-light,var(--color-border))}',
    '.mk-open .sbx-ab{border:0;padding:0;margin:0}',
    '.mk-open .sbx-ab-top{display:none}',
    '.mk-foot{margin:0 -16px;padding:9px 16px;border-top:1px solid var(--color-border);display:flex;gap:12px;align-items:center;font-size:13px;color:var(--color-text-secondary);min-height:46px;background:var(--color-card-bg)}',
    '.mk-foot [role=status]{flex:1}',
    '.mk-who{display:flex;gap:10px;align-items:baseline}',
    '.mk-who b{font-size:16px;color:var(--color-text-primary)}',
    '.mk-who small{font-size:13px;color:var(--color-text-secondary)}',
    '.mk-none{font-size:14px;color:var(--color-text-secondary);padding:16px 0}',
    '.mk-ed{cursor:text;border-radius:3px;transition:box-shadow var(--dur-micro,120ms)}',
    '.mk-stage .sbx .mk-ed:hover{box-shadow:0 1px 0 var(--color-accent)}',
    '.mk-in{font:inherit;color:inherit;letter-spacing:inherit;background:none;border:0;border-bottom:1px solid var(--color-accent);padding:0;margin:0;outline:none;width:100%;min-width:2ch;border-radius:0;box-shadow:none}',
    '.mk-ed[contenteditable]:focus{outline:none;box-shadow:0 1px 0 var(--color-accent)}',
    '.mk-blank{font:inherit;color:inherit;background:none;border:0;border-bottom:1px dashed var(--color-text-muted);padding:0;cursor:pointer;appearance:none;-webkit-appearance:none;field-sizing:content;text-align:right;border-radius:0}',
    '.mk-blank:hover,.mk-blank:focus-visible{border-bottom:1px solid var(--color-accent);outline:none}',
    '.mk-blank option{color:#111;background:#fff}',
    '.mk-stage .sbx-ab{position:relative}',
    '.mk-tools{position:absolute;right:-4px;top:100%;translate:0 -36px;display:flex;gap:2px;opacity:0;transition:opacity var(--dur-micro,120ms)}',
    '.mk-stage .sbx-ab:hover .mk-tools,.mk-tools:focus-within{opacity:1}',
    '.mk-tools button{width:32px;height:32px;border:0;background:var(--color-bg-primary);border-radius:var(--shape-r-small,6px);color:var(--color-text-secondary);cursor:pointer;touch-action:none}',
    '.mk-tools button:hover{color:var(--color-text-primary);background:var(--color-bg-tertiary)}',
    '.mk-stage .sbx.is-target .mk-tools{display:none}',
    '@keyframes mk-gap{from{height:0;opacity:0}}',
    '.mk-slot{height:62px;margin:8px 0;border:1.5px dashed var(--color-border);border-radius:var(--shape-r-ctl,8px);display:grid;place-items:center;font-size:13px;color:var(--color-text-secondary);animation:mk-gap var(--dur-standard,200ms) var(--ease-out,ease-out);transition:border-color 120ms,background-color 120ms,color 120ms}',
    '.mk-slot.is-hot{border-color:var(--mk-el);background:color-mix(in srgb,var(--mk-el) 9%,transparent);color:var(--color-text-primary)}',
    '.mk-slot.is-no{border-style:solid;border-color:transparent}',
    '.mk-ghost{position:fixed;left:0;top:0;z-index:9500;pointer-events:none;width:60px;height:60px;margin:-30px 0 0 -30px;will-change:transform}',
    '.mk-ghost .mk-pic{width:60px;height:60px;box-shadow:0 0 0 1px rgb(0 0 0/.5),0 0 22px 3px var(--mk-glow),0 12px 22px rgb(0 0 0/.35);border-radius:8px}',
    '.mk-dragging,.mk-dragging *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}',
    '.mk-burst,.mk-chips{position:fixed;pointer-events:none;z-index:9400}',
    '.mk-burst{display:none}',
    '.mk-chips{inset:0;width:100vw;height:100vh;z-index:9450}',
    '@keyframes mk-land{0%{box-shadow:0 0 0 1.5px var(--mk-el),0 0 18px var(--mk-glow);background-color:color-mix(in srgb,var(--mk-el) 16%,transparent)}35%{box-shadow:0 0 0 1.5px var(--mk-el),0 0 10px var(--mk-glow);background-color:color-mix(in srgb,var(--mk-el) 10%,transparent)}100%{box-shadow:0 0 0 1.5px transparent,0 0 0 transparent;background-color:transparent}}',
    '.mk-land{animation:mk-land 1.5s var(--ease-out,ease-out);border-radius:3px}',
    '@keyframes mk-count{from{transform:scale(.7);color:var(--color-accent)}}',
    '.mk-count{display:inline-block;animation:mk-count 280ms var(--ease-out,ease-out)}',
    '.mk-dim{position:fixed;inset:0;background:rgb(8 9 14/.72);z-index:8000;opacity:0;transition:opacity 200ms;display:grid;justify-items:center;align-content:start;padding-top:13vh;color:#f3f4f6;text-align:center;pointer-events:none}',
    '.mk-dim.is-on{opacity:1;pointer-events:auto}',
    '.mk-dim p{margin:0;font-size:15px}',
    '.mk-dim .n{font-size:88px;line-height:1.1;font-weight:600;font-variant-numeric:tabular-nums;font-family:Oswald,Inter,sans-serif}',
    '.mk-dim .t{font-size:20px;margin-top:4px;font-weight:600}',
    '.mk-dim .d{color:#c3c7d0}',
    '.mk-dim>*{opacity:0;transition:opacity 160ms}',
    '.mk-dim.is-in>*{opacity:1}',
    '.mk-stage .sbx-tiers li.mk-hit{background:rgb(var(--color-accent-rgb,99 102 241)/.14);box-shadow:-3px 0 0 var(--color-accent);transition:background-color 300ms}',
    '[data-motion=off] .mk-land,[data-motion=off] .mk-slot,[data-motion=off] .mk-count{animation:none}',
    '.is-sheet .mk-foot{min-height:44px;padding-block:6px}',
    '.is-sheet .mk-dock .sbe-ways{margin-top:-8px}',
    '.mk-root.is-sheet>.mk-dock{gap:6px}',
    '.mk-root.is-sheet.is-held{transition:none}',
    '.mk-root.is-sheet>.mk-dock{padding-top:0}',
    '.is-sheet .mk-top{position:relative;height:52px;flex:none;margin:0 -16px;padding:4px 16px 0;cursor:grab;touch-action:none;user-select:none}',
    '.is-sheet .mk-top b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
    '.is-sheet .mk-top.is-line b{flex:1;font-size:14px;letter-spacing:0;text-transform:none;color:var(--color-text-primary)}',
    '.is-sheet .mk-top.is-line span,.is-sheet .mk-top.is-line .btn-ghost{display:none}',
    '.is-sheet .mk-grip{position:absolute;left:50%;top:6px;width:36px;height:4px;margin-left:-18px;border-radius:2px;background:var(--color-border-strong,var(--color-border))}',
    '.is-sheet .mk-fold{display:grid!important;place-items:center;width:44px;height:44px;margin-left:-12px;border:0;background:none;color:var(--color-text-secondary);cursor:pointer;flex:none}',
    '.mk-root.is-sheet[data-h=rest] .mk-fold i{rotate:180deg}',
    '.is-sheet .mk-kinds{flex-wrap:nowrap;overflow-x:auto}',
    '.is-sheet .mk-kinds button{white-space:nowrap;min-height:44px}',
    '.is-sheet .mk-add{width:44px;height:44px}',
    '.is-sheet .mk-tools{opacity:1}',
    '.is-sheet .sbx-ab{padding-bottom:40px!important}',
    '.mk-stage .sbx-name{overflow-wrap:normal!important;word-break:normal!important}',
    '.mk-stage .sbx-stat b,.mk-stage .sbx-stats b{white-space:nowrap}',
    '.mk-pic.mk-token{border-radius:50%;background:var(--color-bg-secondary,rgb(120 120 120/.12));box-shadow:inset 0 0 0 2px var(--color-border-strong,var(--color-border));font-size:17px;color:var(--color-text-secondary)}',
    '.mk-check{margin:6px 0 0;font-size:13px;color:var(--color-text-secondary)}',
    '.mk-check .mk-word{font-size:13px}',
    '.mk-check{padding-right:74px}',
    '.mk-fold{display:none}',
    '.mk-pic.p-art{box-shadow:inset 0 0 0 1px rgb(0 0 0/.18)}',
    '.mk-foot[hidden]{display:none}',
    '.mk-top{position:relative;z-index:3}',
    '.mk-ic{width:32px;height:32px;border:0;background:none;border-radius:var(--shape-r-small,6px);color:var(--color-text-secondary);cursor:pointer;flex:none}',
    '.mk-ic:hover{background:var(--color-bg-tertiary);color:var(--color-text-primary)}',
    '.mk-ic:disabled{opacity:.32;cursor:default;background:none}',
    '.mk-ic:focus-visible,.mk-tools button:focus-visible,.mk-add:focus-visible,.mk-red:focus-visible,.mk-blank:focus-visible{outline:2px solid var(--color-accent);outline-offset:1px;border-radius:var(--shape-r-small,6px)}',
    '.mk-ic:active,.mk-add:active,.mk-tools button:active{scale:.94}',
    '.mk-ic,.mk-add,.mk-tools button{transition:scale 200ms var(--ease-out,ease-out),background-color var(--dur-micro,120ms),color var(--dur-micro,120ms)}',
    '.mk-ic:active,.mk-add:active,.mk-tools button:active{transition-duration:60ms}',
    '.mk-ask{position:relative;z-index:2;margin:-10px -16px 0;padding:10px 16px;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;background:var(--color-bg-secondary,var(--color-card-bg));border-bottom:1px solid var(--color-border);font-size:14px;color:var(--color-text-primary)}',
    '.mk-ask p{margin:0;flex:1;min-width:140px}.mk-ask.is-long{justify-content:flex-end}.mk-ask.is-long p{flex:1 0 100%}',
    '.mk-red{font:inherit;font-size:13px;font-weight:600;border:0;border-radius:var(--shape-r-ctl,8px);min-height:32px;padding:0 12px;background:var(--color-danger,#b42318);color:#fff;cursor:pointer}',
    '.mk-red:hover{background:color-mix(in srgb,var(--color-danger,#b42318) 80%,#000)}',
    '.mk-stage{position:relative}',
    '.mk-left{position:relative;margin-top:-8px}',
    '.mk-left>.mk-word i{font-size:9px;margin-left:3px;transition:rotate var(--dur-standard,200ms)}',
    '.mk-left>[aria-expanded=true] i{rotate:180deg}',
    '.mk-drape{position:absolute;left:-12px;top:100%;width:min(400px,calc(100% + 24px));z-index:20;background:var(--color-card-bg);border:1px solid var(--color-border);border-top:0;border-radius:0 0 var(--shape-r-panel,12px) var(--shape-r-panel,12px);box-shadow:0 14px 28px -8px rgb(0 0 0/.28);padding:6px 12px 10px;font-size:14px}',
    '.mk-drape ul{list-style:none;margin:0;padding:0}',
    '.mk-drape li{display:flex;gap:12px;align-items:baseline;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--color-border-light,var(--color-border));color:var(--color-text-primary)}',
    '.mk-drape .mk-word{flex:none}',
    '.mk-drape p{margin:8px 0 0;color:var(--color-text-primary)}',
    '.mk-drape .q{font-size:12.5px;color:var(--color-text-secondary)}',
    '.mk-gone{position:absolute!important;left:0;right:0;pointer-events:none}',
    '.mk-ed.is-open{position:relative}',
    '.mk-fr{position:absolute;left:0;top:calc(100% + 3px);z-index:15;white-space:nowrap;font:500 12.5px/1 Inter,sans-serif;letter-spacing:0;text-transform:none;padding:8px 10px;border:1px solid var(--color-border);border-radius:var(--shape-r-ctl,8px);background:var(--color-card-bg);color:var(--color-accent-link,var(--color-accent));box-shadow:0 6px 16px rgb(0 0 0/.18);cursor:pointer}',
    '.mk-stage .sbx-kind .mk-blank{font-size:13px;min-height:0}',
    '.mk-more{display:flex;flex-wrap:wrap;gap:0 16px;padding-right:80px;height:0;overflow:hidden;opacity:0;transition:opacity var(--dur-micro,120ms)}',
    '.mk-more.is-on,.mk-stage .sbx-ab:hover .mk-more,.mk-more:focus-within{height:auto;opacity:1}',
    '.mk-stage .sbx.is-target .mk-more{height:0;opacity:0}',
    '.mk-find{position:relative}',
    '.mk-find kbd{position:absolute;right:12px;top:50%;translate:0 -50%;font:500 12px/1 Inter,sans-serif;color:var(--color-text-secondary);border:1px solid var(--color-border);border-radius:5px;padding:4px 7px;pointer-events:none}',
    '.mk-find .input:focus~kbd,.mk-find .input:not(:placeholder-shown)~kbd{display:none}',
    '.mk-say .mk-blank{text-align:left;color:var(--color-text-primary);min-height:28px;font-size:13px}',
    '.mk-add.is-mine .fa-xmark{display:none}',
    '.mk-add.is-mine:hover .fa-xmark,.mk-add.is-mine:focus-visible .fa-xmark{display:inline}',
    '.mk-add.is-mine:hover .fa-check,.mk-add.is-mine:focus-visible .fa-check{display:none}',
    '.mk-who{flex-wrap:wrap}',
    '.mk-who .mk-word{margin-left:auto}',
    '.mk-h{margin:10px 0 2px;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--color-text-secondary)}',
    '.mk-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 18px}',
    '.mk-two .mk-row{grid-template-columns:auto minmax(0,1fr)}',
    '.mk-row.is-armed{background:var(--color-bg-tertiary);box-shadow:inset 0 0 0 1.5px var(--color-accent)}',
    '.mk-row{-webkit-touch-callout:none}',
    '.is-twisting .sbx-ab{transition:opacity var(--dur-micro,120ms)}',
    '.is-twisting .is-can{outline:1.5px dashed var(--color-border-strong,var(--color-text-muted));outline-offset:7px;border-radius:3px;cursor:pointer}',
    '.is-twisting .is-can *{cursor:pointer!important}',
    '.is-twisting .is-can.is-hot,.is-twisting .is-can:focus-visible{outline:2px solid var(--mk-el);background:color-mix(in srgb,var(--mk-el) 9%,transparent);box-shadow:0 0 0 7px color-mix(in srgb,var(--mk-el) 9%,transparent)}',
    '.is-twisting .is-cant{opacity:.42}',
    '.is-twisting .mk-tools,.is-twisting .mk-more{display:none}',
    '.mk-bin{position:absolute;inset:0;z-index:6;display:grid;place-items:center;text-align:center;padding:24px;background:color-mix(in srgb,var(--color-bg-primary) 90%,transparent);color:var(--color-text-secondary);font-size:14px;opacity:0;pointer-events:none;transition:opacity var(--dur-micro,120ms),color var(--dur-micro,120ms)}',
    '.mk-bin span{background:var(--color-bg-primary);border:1.5px dashed var(--color-border-strong,var(--color-border));border-radius:var(--shape-r-panel,12px);padding:22px 26px;max-width:320px}',
    '.mk-bin.is-on{opacity:1}',
    '.mk-bin.is-hot{color:var(--color-danger,#b42318)}',
    '.mk-bin.is-hot span{border-color:var(--color-danger,#b42318);background:color-mix(in srgb,var(--color-danger,#b42318) 8%,var(--color-bg-primary))}',
    '.dark .mk-bin.is-hot{color:#ff9d92}',
    '.dark .mk-bin.is-hot span{border-color:#ff9d92}',
    '.mk-dim .b{margin-top:22px;display:flex;gap:10px}',
    '.mk-dim .b button{font:500 14px Inter,sans-serif;color:#f3f4f6;background:rgb(255 255 255/.1);border:1px solid rgb(255 255 255/.28);border-radius:8px;min-height:44px;padding:0 18px;cursor:pointer}',
    '.mk-dim .b button:hover{background:rgb(255 255 255/.2)}',
    '.sbe-ways{overflow-x:auto;scrollbar-width:none;flex-wrap:nowrap!important}',
    '.is-sheet .mk-ic{width:40px;height:44px}',
    '.is-sheet .mk-top.is-line .mk-ic{display:none}',
    '.is-sheet .mk-top{gap:4px}',
    // Short buttons on a short line keep a thumb-sized place to press.
    '.is-sheet .mk-top .btn-sm,.is-sheet .mk-top .mk-word{position:relative}.is-sheet .mk-top .btn-sm::after,.is-sheet .mk-top .mk-word::after{content:"";position:absolute;inset:-8px -4px}',
    '.is-sheet .mk-say{flex-wrap:wrap}',
    '.is-sheet .mk-say .mk-blank,.is-sheet .mk-say .mk-word{min-height:44px}',
    '.is-sheet .mk-find kbd{display:none}',
    '.is-sheet .mk-dock .sbe-way{padding-inline:8px!important}',
    '.is-sheet .mk-more{display:none}',
    '.is-sheet .mk-more.is-on{display:flex}',
    '.is-sheet .mk-more .mk-word{min-height:44px}',
    '.is-sheet .mk-top.is-line{z-index:7}',
    '.is-sheet .mk-bin{align-items:start;padding:0}',
    '.is-sheet .mk-bin span{border:0;padding:15px 12px;border-radius:0;max-width:none;width:100%;line-height:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.is-sheet .mk-bin.is-on{z-index:8;background:var(--color-card-bg)}',
    '.is-sheet .mk-ask .mk-word,.is-sheet .mk-red,.is-sheet .mk-drape .mk-word,.is-sheet .mk-left>.mk-word{min-height:44px}',
    '.is-sheet .mk-left{margin-top:-12px}',
    '.is-sheet .mk-drape{left:0;width:100%}',
    '.is-sheet .mk-blank{min-height:32px}',
    '@media(max-width:360px){.mk-ask{justify-content:flex-end}.mk-ask p{flex-basis:100%}.mk-top:not(.is-line) b{display:none}.mk-two{grid-template-columns:minmax(0,1fr)}}',
    '.is-sheet .mk-say .mk-blank{border:0;text-decoration:underline dashed;text-underline-offset:4px}',
    '.is-sheet .mk-dock .mk-kinds button[aria-pressed=true]{box-shadow:none;text-decoration:underline;text-decoration-color:var(--color-accent);text-underline-offset:6px}',
    '.is-sheet .sbx .mk-blank{min-height:0;padding-block:5px;margin-block:-5px;border:0;text-decoration:underline dashed;text-underline-offset:4px}',
    '.mk-row{border-radius:0;border-bottom-color:color-mix(in srgb,var(--color-border) 55%,transparent)}',
    '.mk-foot{flex:none}',
    '[data-motion] :is(.mk-ic,.mk-add,.mk-tools button):active{scale:1}',
    '[data-motion] :is(.mk-ic,.mk-add,.mk-tools button){transition:color 120ms,background-color 120ms}',
    '[data-motion] .mk-left i{transition:none}',
    '@media(max-width:360px){.mk-dock .sbe-way{padding-inline:5px!important;letter-spacing:.04em!important}.mk-foot{line-height:1.35}}',
    '.mk-new{border-radius:3px;animation:mk-new 1.2s var(--ease-out,ease-out) var(--mk-wait,0ms) backwards}',
    '@keyframes mk-new{0%,35%{background:color-mix(in srgb,var(--color-accent) 26%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--color-accent) 26%,transparent)}}',
    '.mk-stage .sbx-tiers li{position:relative}',
    '.mk-tip{margin-left:auto;flex:none;font:500 12.5px/1 Inter,sans-serif;padding:5px 8px;border:1px solid var(--color-border);border-radius:var(--shape-r-ctl,8px);background:var(--color-card-bg);color:var(--color-accent-link,var(--color-accent));cursor:pointer}',
    '.mk-sug{position:absolute;left:0;top:calc(100% + 3px);z-index:16;display:flex;flex-wrap:wrap;gap:0 14px;width:250px;padding:4px 10px;font-style:normal;font-family:Inter,sans-serif;border:1px solid var(--color-border);border-radius:var(--shape-r-ctl,8px);background:var(--color-card-bg);box-shadow:0 6px 16px rgb(0 0 0/.18)}',
    '.mk-sug[hidden]{display:none}',
    '.mk-sug[data-part="1"] button:first-child{text-decoration:underline;text-underline-offset:4px}',
    '.mk-in.is-wide{min-width:230px;position:relative;z-index:14;background:var(--color-bg-primary)}',
    '.mk-n{text-align:right;white-space:nowrap}',
    '[data-back]{min-height:36px!important;padding:0 12px 0 0!important}',
    '.mk-find>[data-back]{margin:-4px 0}',
    '.mk-stage .sbx.is-whole{outline:1.5px dashed var(--color-border-strong,var(--color-text-muted));outline-offset:8px;border-radius:4px}',
    '.mk-stage .sbx.is-whole.is-hot{outline:2px solid var(--color-accent)}',
    '.mk-stage .sbx.is-whole>:not(.mk-slot){opacity:.45}',
    '.mk-dim{background:rgb(8 9 14/.86)}',
    '.mk-more{align-items:center}',
    '.mk-own{color:var(--color-text-secondary,inherit);font-size:13px}',
    '.mk-own i{font-size:11px;margin-right:4px}',
    '.mk-stage .sbx .mk-blank:focus-visible{outline:2px solid var(--color-accent)}',
    '.mk-left>.mk-word{text-align:left}',
    '[data-motion=off] .mk-new{animation:none}',
    '.is-sheet .mk-sug .mk-word{min-height:44px}',
    '.is-sheet .mk-tip{min-height:36px}',
    '.mk-stage .sbx-tiers li:has(.mk-tip){grid-template-columns:56px 1fr auto}',
    '.mk-stage .sbx-lvl select{margin-inline:3px}',
    '.mk-give{display:flex;flex-wrap:wrap;gap:0 16px;margin-top:2px}',
    '.mk-giving{display:inline-block}',
    '.mk-giving .mk-in{font-size:14px}',
    '.mk-vp.mk-ed{font-weight:600}',
    '.mk-two-w{display:inline-flex;gap:14px}',
    '.mk-empty{border:1.5px dashed var(--color-border-strong,var(--color-border));border-radius:var(--shape-r-panel,12px);padding:22px 20px;margin:18px 0 6px;text-align:center;color:var(--color-text-primary);font-size:15px}',
    '.mk-empty b{font-weight:500;display:block}',
    '.mk-empty span{display:flex;flex-wrap:wrap;gap:0 20px;justify-content:center;margin-top:6px}',
    '.mk-stage .sbx.is-target .mk-empty{display:none}',
    '.mk-stage .sbx-ab.is-here .mk-more{display:flex;height:auto;opacity:1}',
    '.is-twisting .sbx-ab .mk-more{display:none}',
    '.is-sheet .mk-give .mk-word,.is-sheet .mk-empty .mk-word,.is-sheet .mk-two-w .mk-word{min-height:44px}',
    '.mk-stage .sbx-strip .sbx-v.mk-ed:not(.is-open){text-decoration:underline dashed 1px;text-decoration-color:var(--color-text-muted);text-underline-offset:4px}',
    '.mk-stage .sbx-strip .sbx-l{margin-top:3px}',
    '.mk-stage .sbx-strip .sbx-v.mk-ed:hover{text-decoration-color:var(--color-accent)}',
    '.mk-stage .sbx-strip .sbx-v i,.mk-stage .sbx-strip .sbx-v .sr-only{text-decoration:none}',
    '.mk-stage .sbx-strip .sbx-l *,.mk-stage .sbx-strip .sbx-l{border-bottom:0!important;text-decoration:none!important}',
    '.mk-dock.is-clean [data-save]{background:transparent;color:var(--color-text-secondary);box-shadow:inset 0 0 0 1px var(--color-border)}',
    '.is-sheet .mk-two-w{display:flex}',
    '.is-sheet .sbx-ab:not(.is-here) .mk-tools{display:none}',
    '.mk-root.is-sheet{position:fixed;z-index:var(--z-sheet,60);left:0;right:0;bottom:0;margin:auto;width:auto;max-width:760px;height:calc(100dvh - 56px);border:1px solid var(--color-border);border-bottom:0;border-radius:16px 16px 0 0;box-shadow:0 -8px 24px rgb(0 0 0/.14);transition:transform 260ms cubic-bezier(.2,.8,.2,1)}',
    '.mk-beside .block-row:has(.mk-stage)>*{grid-column:1/-1}.mk-beside .block-row:has(.mk-stage)>*:not(:has(.mk-stage)){max-width:260px}.mk-beside .block-row:has(.mk-stage)>.page-col-stick{position:static}',
    'html[data-motion=off] .mk-root.is-sheet,html[data-motion=calm] .mk-root.is-sheet{transition:none}',
    '@media(prefers-reduced-motion:reduce){.mk-root.is-sheet{transition:none}.mk-land,.mk-new,.mk-slot,.mk-count{animation:none!important}}'
  ].join('\n');
  function injectStyles(doc) {
    if (doc.getElementById('ds-mk-css')) return;
    var s = doc.createElement('style');
    s.id = 'ds-mk-css';
    s.textContent = CSS;
    doc.head.appendChild(s);
  }

  // ── Inside another app's window ────────────────────────────────────────────

  // printOf is a part's fingerprint: the same words in any order of keys give
  // the same one. The app works it out again from the page before it uses the
  // part, so the Foundry module's copy must stay alike.
  function printOf(raw) {
    function flat(v) {
      if (Array.isArray(v)) return '[' + v.map(flat).join() + ']';
      if (v && typeof v === 'object')
        return (
          '{' +
          Object.keys(v)
            .sort()
            .map(function (k) {
              return JSON.stringify(k) + ':' + flat(v[k]);
            })
            .join() +
          '}'
        );
      return v === undefined ? 'null' : JSON.stringify(v);
    }
    var s = flat(raw),
      a = 0x811c9dc5,
      b = 0x1000193,
      i;
    for (i = 0; i < s.length; i++) {
      a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0;
      b = Math.imul(b + s.charCodeAt(i), 0x85ebca6b) >>> 0;
      b = (b ^ (b >>> 13)) >>> 0;
    }
    return ('0000000' + a.toString(16)).slice(-8) + ('0000000' + b.toString(16)).slice(-8);
  }

  // whereFrom says where a part is written, never what it says: the book's id
  // (a book monster's own part adds its field, name and place there), or a page,
  // its field, and the part's name, place and fingerprint there.
  function whereFrom(t) {
    if (t._at) return t._at;
    if (!t._from) return { book: t.slug };
    return { page: t._from.page, field: t._from.field, name: t.name, nth: t._from.nth, print: printOf(t._raw) };
  }

  // figuresOf is all the app takes from here for a part on one creature: the
  // kind it lands as, the power roll's bonus and each tier's damage.
  function figuresOf(d) {
    function first(v) {
      var m = /^\s*(\d+)/.exec(v || '');
      return m ? +m[1] : null;
    }
    return {
      kind: d.k === 't' ? 'trait' : d.k === 'v' ? 'villain-action' : d.got.type,
      bonus: d.got.power_roll ? SB().rollBonus(d.got.power_roll) || 0 : null,
      damage: [first(d.got.tier1), first(d.got.tier2), first(d.got.tier3)]
    };
  }

  var FIELD = { t: 'traits', v: 'villain_actions_json', a: 'abilities_json' };
  var WENT = 'That page changed in the meantime. Nothing was changed; try again.';

  // frame runs the maker as the whole of another app's window (Foundry's):
  // o is { campaignId, entityId, refs, ref, view }. The view 'pieces' is the
  // list alone, whose lines are carried out onto the app's own page. It hears
  // and answers Chronicle's build events on the document (static/js/notes_embed.js).
  function frame(el, o) {
    var S = SB(),
      ED = DrawSteelCreatureEditor,
      doc = el.ownerDocument,
      win = doc.defaultView,
      cid = o.campaignId,
      pieces = o.view === 'pieces',
      page = doc.createElement('div'),
      stage = doc.createElement('div'),
      sent = {},
      count = 0,
      undos = {},
      m = null,
      panel = null,
      watch = null,
      gone = false;
    injectStyles(doc);
    el.classList.add('mk-frame');
    el.classList.toggle('is-pieces', pieces);
    el.innerHTML = '';
    page.className = 'mk-frame-page';
    page.appendChild(stage);
    el.appendChild(page);

    function tell(type, detail) {
      doc.dispatchEvent(new win.CustomEvent('chronicle:' + type, { detail: detail, cancelable: true }));
    }
    function url(eid) {
      return '/api/v1/campaigns/' + encodeURIComponent(cid) + '/entities/' + encodeURIComponent(eid);
    }

    // open reads a creature's page as its own page on the site does: a variant
    // is brought up to date with its original first. Its stat block panel, never
    // drawn, then passes a save on to the variants made from it.
    function open(eid) {
      return S.getJSON(url(eid)).then(function (e) {
        var P = new S.Panel(doc.createElement('div'), { campaignId: cid, entityId: eid, isGm: true });
        P.entity = e;
        P.refs = o.refs;
        P.render = function () {};
        return P.loadVariant().then(function () {
          return P;
        });
      });
    }

    function narrow() {
      return el.clientWidth < 820;
    }
    function start(P, book) {
      if (gone) return;
      panel = P;
      m = mount({
        campaignId: cid,
        entityId: P ? o.entityId : '',
        entity: P ? P.entity : null,
        refs: o.refs,
        ref: o.ref,
        book: book,
        stage: stage,
        sheet: !pieces && narrow(),
        pieces: pieces,
        picture: function () {
          return S.pictures(panel && panel.entity);
        },
        onDirty: function (dirty) {
          if (!pieces) tell('build-dirty', { dirty: dirty });
        },
        onSaved: function (e) {
          if (!e) return;
          tell('built', { kind: 'monster', entityId: e.id, name: e.name });
          if (!panel) return;
          panel.entity = e;
          panel.refreshKids().then(function () {
            if (!gone && panel.vr.msg) m.say(panel.vr.msg);
          });
        },
        onClose: function () {
          tell('build-close', {});
        },
        onPiece: lifted
      });
      el.appendChild(m.el);
      if (pieces || !win.ResizeObserver) return;
      var was = narrow();
      watch = new win.ResizeObserver(function () {
        var now = narrow();
        if (now === was) return;
        was = now;
        m.toSheet(now);
      });
      watch.observe(el);
    }

    function lifted(t, phase, x, y, picture) {
      if (phase === 'lift' || phase === 'plus') {
        sent[++count] = t;
        tell('piece', { phase: phase, id: count, name: t.name, kind: kindOf(t), from: whereFrom(t), picture: picture, x: x, y: y });
      } else tell('piece', { phase: phase, id: count, x: x, y: y });
    }

    // put writes one list back to a page, on the copy it was read from.
    function put(P, field, parts) {
      var f = {};
      f[field] = JSON.stringify(parts);
      return S.apiFetch(url(P.eid), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields_data: f, expected_updated_at: P.entity.updated_at })
      }).then(function (res) {
        if (res.status === 409) throw new Error(WENT);
        if (!res.ok) throw new Error('Chronicle did not save this. Try again.');
        return res.json().then(function (e) {
          P.entity = e;
          return P.refreshKids().then(function () {
            return P.vr.msg || '';
          });
        });
      });
    }
    function onPage(P, t) {
      var st = ED.newState(P.entity.name, P.entity.fields_data || {}, o.refs, null),
        d = place(st, t);
      if (!d.got) throw new Error(d.message);
      d.st = st;
      return d;
    }

    var ACTS = {
      save: function () {
        if (pieces) return Promise.reject(new Error('There is nothing to save here.'));
        return m.save().then(function (e) {
          if (!e || !e.id) throw new Error(m.said());
          return { entityId: String(e.id), name: String(e.name || '') };
        });
      },
      // Which creature the list is for.
      'for': function (d) {
        if (!pieces) return Promise.reject(new Error('Only the list of pieces can change creature.'));
        return (d.entityId ? S.getJSON(url(d.entityId)) : Promise.resolve(null)).then(function (e) {
          if (!gone) m.fitTo(e);
          return {};
        });
      },
      // The figures a piece has on this creature; nothing is written.
      fit: function (d) {
        return S.getJSON(url(d.entityId)).then(function (e) {
          return { figures: figuresOf(onPage({ entity: e }, sent[d.piece])) };
        });
      },
      // The piece goes onto the creature's page, and so to all of its kind.
      give: function (d, key) {
        return open(d.entityId).then(function (P) {
          var t = sent[d.piece],
            r = onPage(P, t),
            field = FIELD[r.k],
            out = S.parseObjects(ED.toSave(r.st).fields[field]),
            now = S.parseObjects((P.entity.fields_data || {})[field]),
            mine = out[out.length - 1];
          if (now.length >= 50) throw new Error(P.entity.name + ' already has as many as a stat block holds.');
          // The page's own parts stay as they are written there. Prose, the
          // older way to write traits, is a list only once the editor read it.
          return put(P, field, out.length > now.length + 1 ? out : now.concat(mine)).then(function (said) {
            undos[key] = { eid: d.entityId, field: field, print: printOf(mine) };
            if (pieces && !gone) m.fitTo(P.entity, true);
            return { name: P.entity.name, text: said, written: r.written };
          });
        });
      },
      // Takes back what one `give` added, if the page still has it unchanged.
      undo: function (d) {
        var u = undos[d.of];
        if (!u) return Promise.reject(new Error('There is nothing to take back.'));
        return open(u.eid).then(function (P) {
          var now = S.parseObjects((P.entity.fields_data || {})[u.field]),
            at = now.map(printOf).lastIndexOf(u.print);
          if (at < 0) throw new Error(WENT);
          now.splice(at, 1);
          return put(P, u.field, now).then(function (said) {
            delete undos[d.of];
            if (pieces && !gone) m.fitTo(P.entity, true);
            return { name: P.entity.name, text: said };
          });
        });
      }
    };
    function onAsk(e) {
      var d = e.detail || {},
        act = Object.prototype.hasOwnProperty.call(ACTS, d.act) && ACTS[d.act];
      function answer(r) {
        r.key = d.key;
        tell('build-answer', r);
      }
      function no(err) {
        answer({ ok: false, text: (err && err.message && !/->/.test(err.message) && err.message) || 'Chronicle could not be reached. Try again.' });
      }
      if (!act || !m) return no(new Error('The builder isn’t ready yet. Try again in a moment.'));
      if ((d.act === 'fit' || d.act === 'give') && !(sent[d.piece] && d.entityId)) return no(new Error('That piece is no longer here. Drag it again.'));
      try {
        act(d, d.key).then(function (r) {
          r.ok = true;
          answer(r);
        }, no);
      } catch (err) {
        no(err);
      }
    }
    doc.addEventListener('chronicle:build-ask', onAsk);

    function failed() {
      if (!gone) page.innerHTML = '<p class="mk-none">This creature could not be loaded. Close this window and open it again.</p>';
    }
    if (!o.entityId) start(null, null);
    else
      open(o.entityId).then(function (P) {
        var slug = S.bookSource(P.entity.fields_data || {});
        if (pieces || !slug) return start(P, null);
        return read(cid, 'monsters').then(
          function (all) {
            var b = all.filter(function (x) {
              return x && x.slug === slug;
            })[0];
            start(P, (b && b.properties) || null);
          },
          function () {
            start(P, null);
          }
        );
      }).catch(failed);

    return {
      destroy: function () {
        gone = true;
        doc.removeEventListener('chronicle:build-ask', onAsk);
        if (watch) watch.disconnect();
        if (m) m.destroy();
        el.innerHTML = '';
      }
    };
  }

  return {
    mount: mount,
    frame: frame,
    place: place,
    printOf: printOf,
    whereFrom: whereFrom,
    figuresOf: figuresOf,
    element: element,
    readPictures: readPictures,
    pictureFor: pictureFor,
    kindOf: kindOf,
    asWritten: asWritten,
    texts: texts,
    samePrint: samePrint,
    asPrinted: asPrinted,
    ownWords: ownWords,
    wholeFrom: wholeFrom,
    keptWords: keptWords,
    MINION_NOTE: MINION_NOTE,
    CSS: CSS
  };
})();

// ── The burst ───────────────────────────────────────────────────────────────
/**
 * DrawSteelDropFx: the painted burst and the carried tile's sparks.
 *
 * One WebGL canvas over the page draws the burst from Chronicle's own painted
 * marks (cracks, spatter, dust, a brush stroke), eaten away along a rough edge
 * so it reads as paint. Chips and sparks are drawn in 2D. It plays only at full
 * motion, and does nothing without WebGL or the marks; the landing glow in the
 * page's own CSS stands without it.
 */
var DrawSteelDropFx = (function () {
  'use strict';
  // hue: hot core, body, dark edge (linear-ish, kept low so it stays grim). kind picks the marks.
  var EL = {
    fire: {
      c: [
        [1, 0.62, 0.2],
        [0.78, 0.2, 0.03],
        [0.13, 0.03, 0.02]
      ],
      kind: 0,
      chip: 'ember'
    },
    cold: {
      c: [
        [0.86, 0.95, 1],
        [0.3, 0.5, 0.66],
        [0.07, 0.13, 0.2]
      ],
      kind: 1,
      chip: 'shard'
    },
    lightning: {
      c: [
        [0.95, 0.97, 1],
        [0.38, 0.55, 0.95],
        [0.06, 0.08, 0.2]
      ],
      kind: 2,
      chip: 'spark'
    },
    acid: {
      c: [
        [0.78, 0.92, 0.3],
        [0.3, 0.48, 0.06],
        [0.06, 0.1, 0.02]
      ],
      kind: 3,
      chip: 'drop'
    },
    poison: {
      c: [
        [0.7, 0.9, 0.36],
        [0.2, 0.42, 0.1],
        [0.04, 0.1, 0.04]
      ],
      kind: 3,
      chip: 'drop'
    },
    corruption: {
      c: [
        [0.9, 0.3, 0.16],
        [0.2, 0.13, 0.15],
        [0.04, 0.02, 0.04]
      ],
      kind: 4,
      chip: 'ash'
    },
    psychic: {
      c: [
        [0.88, 0.74, 1],
        [0.42, 0.22, 0.66],
        [0.09, 0.04, 0.16]
      ],
      kind: 5,
      chip: 'spark'
    },
    sonic: {
      c: [
        [0.92, 0.92, 0.9],
        [0.42, 0.46, 0.5],
        [0.1, 0.11, 0.13]
      ],
      kind: 5,
      chip: 'ash'
    },
    holy: {
      c: [
        [1, 0.93, 0.7],
        [0.8, 0.58, 0.2],
        [0.22, 0.13, 0.04]
      ],
      kind: 6,
      chip: 'spark'
    },
    steel: {
      c: [
        [0.9, 0.92, 0.95],
        [0.36, 0.39, 0.43],
        [0.08, 0.09, 0.11]
      ],
      kind: 7,
      chip: 'sliver'
    }
  };
  function css(c, a) {
    return (
      'rgba(' +
      c
        .map(function (v) {
          return Math.round(255 * Math.pow(v, 1 / 1.7));
        })
        .join(',') +
      ',' +
      a +
      ')'
    );
  }
  // motion asks the editor how much may move: 'off', 'calm' or 'full'.
  function motion() {
    return typeof DrawSteelCreatureEditor !== 'undefined' ? DrawSteelCreatureEditor.motion(document) : 'off';
  }

  var FS =
    'precision highp float;varying vec2 v;uniform float k,seed,kind,dark;uniform vec3 hot,mid,low;uniform sampler2D A,B,L;' +
    'float h(vec2 p){p=fract(p*vec2(127.1,311.7));p+=dot(p,p+34.5);return fract(p.x*p.y);}' +
    'float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}' +
    'float fb(vec2 p){return n(p)*.5+n(p*2.1+3.)*.28+n(p*4.3+7.)*.15+n(p*9.+1.)*.07;}' +
    'mat2 r(float a){float s=sin(a),c=cos(a);return mat2(c,-s,s,c);}' +
    'vec3 at(sampler2D t,vec2 p,float a,float s){vec2 q=r(a)*p/s*.5+.5;q+=(vec2(n(p*5.+seed),n(p*5.+seed+9.))-.5)*.03;vec2 o=step(vec2(.0),q)*step(q,vec2(1.));return texture2D(t,q).rgb*o.x*o.y;}' +
    'void main(){vec2 p=v;float R=length(p),e=1.-pow(1.-k,3.);float no=fb(p*3.5+seed);float m=0.,g=0.,a0=seed*6.28;' +
    'float grow=.42+.6*e;' +
    // dust or spatter all round: two copies at different turns and sizes
    'float dust=max(at(B,p,a0,grow).g,at(B,p,a0+2.4,grow*.8).g*.85);' +
    'float spat=max(at(B,p,a0+.4,grow*.95).r,max(at(B,p,a0+2.6,grow*.8).r,at(B,p,a0+4.5,grow*.9).r));' +
    'float crack=max(at(A,p,a0,grow*1.05).b,at(A,p,a0+1.9,grow*.7).b*.8);' +
    'float fork=max(at(A,p,a0,grow).r,at(A,p,a0+2.2,grow*.95).g);' +
    'float ring=smoothstep(.07,.0,abs(R-.86*e+(no-.5)*.12))*(1.-k);' +
    'if(kind<.5){m=max(dust*1.05,spat);g=spat*.35+smoothstep(.85,.05,R+(no-.5)*.5)*1.15;}' +
    'else if(kind<1.5){m=max(crack,dust*.5);g=crack;}' +
    'else if(kind<2.5){m=max(fork,dust*.28);g=fork*1.3;}' +
    'else if(kind<3.5){m=max(spat*1.1,dust*.45);g=spat*.5;}' +
    'else if(kind<4.5){m=max(dust*1.1,crack*.9);g=crack*smoothstep(.75,.1,R)*1.1-.1;}' +
    'else if(kind<5.5){float w=0.;for(int i=0;i<3;i++){float f=float(i);float q=e*1.05-f*.2;float wd=.012+.03*n(vec2(atan(p.y,p.x)*4.+f*7.,seed*8.));w=max(w,smoothstep(wd,.0,abs(R-q+(no-.5)*.24))*step(0.02,q)*(1.-q*.75));}m=max(w*1.3,dust*.62*(1.-R*.5));g=w*1.2;}' +
    'else if(kind<6.5){float an=atan(p.y,p.x);float ray=pow(n(vec2(an*11.+seed*9.,2.)),2.)*.8+pow(n(vec2(an*31.,seed)),3.)*.7;float fall=smoothstep(.95*e+.05,.0,R);m=max(ray*fall*1.15+fall*fall*.35,dust*.3);g=ray*fall*1.3+fall*fall*.5;}' +
    'else{vec2 q=r(-.55)*p;float st=at(B,vec2(q.x*.95,q.y*3.4),0.,1.05).b;float sweep=smoothstep(-1.1+2.6*e,-1.5+2.6*e,q.x);m=max(st*sweep,dust*.45);g=st*sweep*.55*smoothstep(.12,.0,abs(q.y));}' +
    // eaten away from the middle out, along rough paint edges
    'float cut=smoothstep(.0,1.,(k-.14)/.78);float eat=smoothstep(cut*1.25-.16,cut*1.25+.05,no*.75+m*.3+R*.22);' +
    'float al=smoothstep(.12,.5,m)*eat*smoothstep(1.,.8,R);' +
    'float edge=(1.-smoothstep(cut*1.25,cut*1.25+.16,no*.75+m*.3+R*.22))*step(.02,cut);' +
    // paint has its own light and shade: the marks' value, broken by noise, picks the tone
    'float gr=fb(p*9.+seed*3.)*.6+fb(p*22.+seed)*.4;float val=clamp(m*.55+(gr-.5)*1.5+(.5-R)*.95,0.,1.);' +
    'float heat=clamp(g*(.95-k*1.2)*smoothstep(.75,.1,R)+(gr-.55)*.7*(1.-k)+edge*.5,0.,1.);' +
    'vec3 col=mix(low,mid*.55,smoothstep(.08,.42,val));col=mix(col,mid*1.15,smoothstep(.42,.85,val));col=mix(col,hot,smoothstep(.5,.95,heat));' +
    'al=max(al,ring*.55);col=mix(col,mid*.8,ring*.5);' +
    'float core=smoothstep(.3,.0,R+(gr-.5)*.16)*pow(1.-min(k*2.8,1.),2.)*.9;col=mix(col,hot,core);al=max(al,core);' +
    'al*=smoothstep(1.,.82,k);col=pow(col,vec3(1./1.7));gl_FragColor=vec4(col*al,al);}';

  var gl,
    prog,
    U = {},
    cv,
    ready = false,
    dead = false,
    c2,
    g2,
    dpr = 1;
  function img(src) {
    return new Promise(function (ok, no) {
      var i = new Image();
      i.onload = function () {
        ok(i);
      };
      i.onerror = no;
      i.src = src;
    });
  }
  // init makes the two canvases and loads the marks; done takes them away again.
  function init() {
    if (cv) return;
    c2 = document.createElement('canvas');
    c2.className = 'mk-chips';
    c2.setAttribute('aria-hidden', 'true');
    document.body.appendChild(c2);
    g2 = c2.getContext('2d');
    size();
    window.addEventListener('resize', size);
    cv = document.createElement('canvas');
    cv.className = 'mk-burst';
    cv.width = cv.height = 640;
    cv.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cv);
    gl = cv.getContext('webgl', { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
    if (!gl) {
      dead = true;
      return;
    }
    try {
      build();
    } catch (e) {
      dead = true;
      return;
    }
  }
  function done() {
    window.removeEventListener('resize', size);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    burst = null;
    bits = [];
    ready = false;
    dead = false;
    var lose = gl && gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    [cv, c2].forEach(function (c) {
      if (c && c.parentNode) c.parentNode.removeChild(c);
    });
    cv = c2 = gl = prog = null;
  }
  function build() {
    function sh(t, s) {
      var o = gl.createShader(t);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    }
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,-a.y);gl_Position=vec4(a,0.,1.);}'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(prog, 0, 'a');
    gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
    ['k', 'seed', 'kind', 'dark', 'hot', 'mid', 'low', 'A', 'B', 'L'].forEach(function (n) {
      U[n] = gl.getUniformLocation(prog, n);
    });
    Promise.all(
      ['marks-a', 'marks-b'].map(function (f) {
        return img('/static/img/fx/' + f + '.png');
      })
    )
      .then(function (is) {
        if (!gl) return;
        is.forEach(function (im, i) {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        });
        gl.uniform1i(U.A, 0);
        gl.uniform1i(U.B, 1);
        ready = true;
      })
      .catch(function () {
        dead = true;
      });
  }
  function size() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    c2.width = innerWidth * dpr;
    c2.height = innerHeight * dpr;
  }

  // ---- one clock for the burst and the chips; it stops when nothing is left
  var burst = null,
    bits = [],
    raf = 0,
    last = 0;
  function tick(t) {
    raf = 0;
    var dt = Math.min(0.05, (t - last) / 1000 || 0.016);
    last = t;
    if (burst) {
      burst.t += dt;
      var k = Math.min(1, burst.t / burst.len);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (k < 1) {
        gl.uniform1f(U.k, k);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        burst = null;
        cv.style.display = 'none';
      }
    }
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, innerWidth, innerHeight);
    bits = bits.filter(function (b) {
      b.age += dt;
      return b.age < b.life;
    });
    bits.forEach(function (b) {
      b.vy += b.g * dt;
      b.vx *= 1 - 2.2 * dt;
      b.vy *= 1 - 1.4 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.spin * dt;
      var q = b.age / b.life,
        a = q < 0.15 ? q / 0.15 : Math.pow(1 - (q - 0.15) / 0.85, 1.4),
        s = b.s;
      g2.save();
      g2.globalAlpha = a;
      g2.translate(b.x, b.y);
      g2.rotate(b.kind === 'spark' || b.kind === 'sliver' ? Math.atan2(b.vy, b.vx) : b.rot);
      g2.fillStyle = css(q < 0.35 ? b.c[0] : b.c[1], 1);
      if (b.kind === 'ember' || b.kind === 'ash') {
        g2.beginPath();
        g2.moveTo(-s, s * 0.3);
        g2.lineTo(-s * 0.2, -s);
        g2.lineTo(s, -s * 0.1);
        g2.lineTo(s * 0.3, s * 0.8);
        g2.fill();
        if (b.kind === 'ember' && document.documentElement.classList.contains('dark')) {
          g2.globalAlpha = a * 0.14;
          g2.beginPath();
          g2.arc(0, 0, s * 2.4, 0, 7);
          g2.fill();
        }
      } else if (b.kind === 'shard') {
        g2.beginPath();
        g2.moveTo(-s * 0.5, s * 1.4);
        g2.lineTo(0, -s * 2);
        g2.lineTo(s * 0.55, s * 0.9);
        g2.fill();
        g2.fillStyle = css(b.c[1], 0.7);
        g2.beginPath();
        g2.moveTo(0, -s * 2);
        g2.lineTo(s * 0.55, s * 0.9);
        g2.lineTo(s * 0.05, s * 0.4);
        g2.fill();
      } else if (b.kind === 'drop') {
        g2.beginPath();
        g2.ellipse(0, 0, s * 0.8, s * 1.2, 0, 0, 7);
        g2.fill();
      } else {
        g2.beginPath();
        g2.moveTo(-s * 3, 0);
        g2.lineTo(0, -s * 0.45);
        g2.lineTo(s * 1.6, 0);
        g2.lineTo(0, s * 0.45);
        g2.fill();
      }
      g2.restore();
    });
    if (burst || bits.length) raf = requestAnimationFrame(tick);
  }
  function wake() {
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  function chips(x, y, el, n, speed, dirx, diry) {
    var E = EL[el] || EL.steel;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.283,
        v = speed * (0.35 + Math.random());
      bits.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(a) * v + (dirx || 0),
        vy: Math.sin(a) * v + (diry || 0),
        g: E.chip === 'ember' ? -70 : E.chip === 'ash' ? 20 : 260,
        s: 1.6 + Math.random() * (E.chip === 'shard' ? 4 : 2.6),
        rot: a,
        spin: (Math.random() - 0.5) * 8,
        age: 0,
        life: 0.4 + Math.random() * 0.5,
        kind: E.chip,
        c: E.c
      });
    }
    wake();
  }
  return {
    EL: EL,
    css: css,
    init: init,
    done: done,
    // what falls off a tile as it is carried, more the faster it goes
    trail: function (x, y, el, vx, vy) {
      if (!c2 || motion() !== 'full') return;
      var sp = Math.min(1, Math.hypot(vx, vy) / 900);
      if (Math.random() < 0.25 + sp) chips(x, y, el, sp > 0.5 ? 2 : 1, 26, -vx * 0.12, -vy * 0.12);
    },
    burst: function (x, y, el, size, len) {
      if (!cv || motion() !== 'full' || dead || !ready) return;
      var E = EL[el] || EL.steel,
        px = size || 380;
      cv.style.display = 'block';
      cv.style.width = cv.style.height = px + 'px';
      cv.style.left = x - px / 2 + 'px';
      cv.style.top = y - px / 2 + 'px';
      gl.uniform1f(U.seed, Math.random());
      gl.uniform1f(U.kind, E.kind);
      gl.uniform3fv(U.hot, E.c[0]);
      gl.uniform3fv(U.mid, E.c[1]);
      gl.uniform3fv(U.low, E.c[2]);
      burst = { t: 0, len: len || 0.95 };
      chips(x, y, el, 26, 330, 0, -60);
      wake();
    }
  };
})();

// Test seam: inert in a browser (no CommonJS module).
if (typeof module !== 'undefined' && module.exports) module.exports = DrawSteelMonsterMaker;
