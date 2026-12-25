// test-negotiation-tracker.mjs — the negotiation tracker's rules come from
// data/negotiation.json, the public half never leaks what the GM has not
// shown, and the widget degrades quietly on an older Chronicle.
//
// Run: node --test tools/test-negotiation-tracker.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { installDom, makeChronicle, makeEl } from './_xss-harness.mjs';

installDom();
globalThis.Chronicle = makeChronicle();
const require = createRequire(import.meta.url);
const L = require('../widgets/negotiation-tracker.js');
const def = globalThis.Chronicle.registry['negotiation-tracker'];

const load = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const DATA = load('data/negotiation.json');
const rules = L.buildRules(DATA);
const bySlug = (s) => DATA.find((e) => e.slug === s).properties;
const NOW = '2026-01-01T00:00:00.000Z';

const base = (over) => L.normalizeGm(rules, Object.assign({
  attitude: 'neutral', interest: 3, patience: 3,
  motivations: ['greed', 'justice'], pitfalls: ['power'],
}, over));

test('rules are read from negotiation.json', () => {
  assert.ok(rules);
  assert.equal(rules.motivations.length, 12);
  assert.equal(rules.attitudes.length, 6);
  for (const a of rules.attitudes) {
    const p = bySlug('attitude-' + a.slug);
    assert.equal(a.interest, p.interest);
    assert.equal(a.patience, p.patience);
  }
  for (let i = 0; i <= 5; i++) assert.equal(rules.offers[i].response, bySlug('offer-interest-' + i).response);
  assert.equal(L.buildRules([]), null, 'missing data yields no rules rather than invented ones');
});

test('startFromAttitude resets meters to the data values and logs it', () => {
  for (const a of rules.attitudes) {
    const g = L.startFromAttitude(rules, base({ interest: 5, patience: 0, over: true, used: ['greed'] }), a.slug, NOW);
    assert.equal(g.attitude, a.slug);
    assert.equal(g.interest, a.interest);
    assert.equal(g.patience, a.patience);
    assert.equal(g.over, false);
    assert.deepEqual(g.used, []);
    assert.match(g.log[g.log.length - 1].text, /Starting attitude/);
  }
});

test('appeal and no-motivation deltas equal the data tiers', () => {
  const cases = [['appeal', 'argument-appeal-to-motivation'], ['none', 'argument-no-motivation']];
  for (const [type, slug] of cases) {
    for (const t of [1, 2, 3]) {
      const d = bySlug(slug).tiers['t' + t];
      const g = L.applyArgument(rules, base(), { type, slug: 'greed', tier: t }, NOW);
      assert.equal(g.interest, 3 + d.interest, `${slug} t${t} interest`);
      assert.equal(g.patience, 3 + d.patience, `${slug} t${t} patience`);
    }
  }
});

test('flat outcomes (pitfall, lie, reused) equal the data', () => {
  let g = L.applyArgument(rules, base(), { type: 'pitfall', slug: 'power' }, NOW);
  assert.equal(g.interest, 3 + bySlug('argument-pitfall-used').interest);
  assert.equal(g.patience, 3 + bySlug('argument-pitfall-used').patience);
  assert.deepEqual(g.found.pitfalls, ['power']);
  g = L.applyArgument(rules, base(), { type: 'lie' }, NOW);
  assert.equal(g.interest, 3 + bySlug('argument-caught-in-lie').interest);
  assert.equal(g.patience, 3);
  g = L.applyArgument(rules, base({ used: ['greed'] }), { type: 'appeal', slug: 'greed', tier: 3 }, NOW);
  assert.equal(g.interest, 3 + bySlug('argument-motivation-reused').interest);
  assert.equal(g.patience, 3 + bySlug('argument-motivation-reused').patience);
});

test('any appeal uses the motivation up and makes it known, whatever the roll', () => {
  // Heroes book: a successful appeal is one with no pitfall and no lie; the roll doesn't decide it.
  for (const tier of [1, 2, 3]) {
    const g = L.applyArgument(rules, base(), { type: 'appeal', slug: 'greed', tier }, NOW);
    assert.deepEqual(g.used, ['greed'], `tier ${tier}`);
    assert.deepEqual(g.found.motivations, ['greed'], `tier ${tier}`);
  }
  const again = L.applyArgument(rules, L.applyArgument(rules, base(), { type: 'appeal', slug: 'greed', tier: 1 }, NOW),
    { type: 'appeal', slug: 'greed', tier: 3 }, NOW);
  assert.equal(again.interest, 3 + bySlug('argument-appeal-to-motivation').tiers.t1.interest + bySlug('argument-motivation-reused').interest);
  assert.match(again.log[again.log.length - 1].text, /again/);
});

test('no motivation: a natural 19 or 20 keeps patience, as the data says', () => {
  const nat = bySlug('argument-no-motivation').natural;
  assert.deepEqual(nat.rolls, [19, 20]);
  for (const natural of [19, 20, true]) {
    const g = L.applyArgument(rules, base(), { type: 'none', tier: 3, natural }, NOW);
    assert.equal(g.patience, 3 + nat.patience, `natural ${natural}`);
    assert.equal(g.interest, 3 + bySlug('argument-no-motivation').tiers.t3.interest);
    assert.match(g.log[g.log.length - 1].text, /natural/);
  }
  const plain = L.applyArgument(rules, base(), { type: 'none', tier: 3, natural: 18 }, NOW);
  assert.equal(plain.patience, 3 + bySlug('argument-no-motivation').tiers.t3.patience);
  const appeal = L.applyArgument(rules, base(), { type: 'appeal', slug: 'greed', tier: 2, natural: 20 }, NOW);
  assert.equal(appeal.patience, 3 + bySlug('argument-appeal-to-motivation').tiers.t2.patience, 'only arguments with no motivation');
});

test('no motivation: the same argument again is an automatic tier 1, with no natural rule', () => {
  const p = bySlug('argument-no-motivation');
  assert.equal(p.repeat_tier, 1);
  const g = L.applyArgument(rules, base(), { type: 'none', tier: 3, natural: 20, repeat: true }, NOW);
  assert.equal(g.interest, 3 + p.tiers.t1.interest);
  assert.equal(g.patience, 3 + p.tiers.t1.patience);
  assert.match(g.log[g.log.length - 1].text, /Same argument again/);
});

test('language: patience +1 for one or two speakers, +2 for three or more, at most 5', () => {
  const bonus = bySlug('language-and-patience').patience_bonus;
  assert.deepEqual(bonus, [{ speakers: 1, patience: 1 }, { speakers: 3, patience: 2 }]);
  assert.equal(L.languageBonus(rules, 0), 0);
  assert.equal(L.languageBonus(rules, 1), 1);
  assert.equal(L.languageBonus(rules, 2), 1);
  assert.equal(L.languageBonus(rules, 3), 2);
  const neutral = rules.attitudes.find((a) => a.slug === 'neutral');
  let g = L.startFromAttitude(rules, base({ speakers: 3 }), 'neutral', NOW);
  assert.equal(g.patience, Math.min(5, neutral.patience + 2));
  assert.match(g.log[g.log.length - 1].text, /language/);
  // Set after the start: patience moves by the change in the bonus, and back.
  g = L.setSpeakers(rules, base({ patience: 2 }), 1, NOW);
  assert.equal(g.patience, 3);
  assert.equal(g.speakers, 1);
  g = L.setSpeakers(rules, g, 3, NOW);
  assert.equal(g.patience, 4);
  g = L.setSpeakers(rules, g, 0, NOW);
  assert.equal(g.patience, 2);
  assert.equal(L.setSpeakers(rules, base({ patience: 5 }), 3, NOW).patience, 5);
  // At the cap: only the bonus that got through is taken back, whatever the order.
  const trusting = rules.attitudes.find((x) => x.patience === 5);
  let capped = L.startFromAttitude(rules, base(), trusting.slug, NOW);
  capped = L.setSpeakers(rules, capped, 3, NOW);
  assert.equal(capped.patience, 5);
  assert.equal(L.setSpeakers(rules, capped, 0, NOW).patience, 5);
  const four = rules.attitudes.find((x) => x.patience === 4);
  if (four) {
    const f = L.setSpeakers(rules, L.startFromAttitude(rules, base({ speakers: 3 }), four.slug, NOW), 1, NOW);
    assert.equal(f.patience, 5);
    assert.equal(L.setSpeakers(rules, f, 0, NOW).patience, 4);
  }
  // Start over keeps who speaks the language.
  assert.equal(L.startOver(rules, base({ speakers: 1 }), NOW).speakers, 1);
});

test('interest and patience clamp to 0..5', () => {
  let g = L.applyArgument(rules, base({ interest: 4, patience: 5 }), { type: 'appeal', slug: 'greed', tier: 3 }, NOW);
  assert.equal(g.interest, 5);
  assert.equal(g.patience, 5);
  g = L.setMeter(rules, base(), 'interest', 99, NOW);
  assert.equal(g.interest, 5);
  g = L.setMeter(rules, base(), 'patience', -4, NOW);
  assert.equal(g.patience, 0);
  assert.equal(L.normalizeGm(rules, { interest: 17, patience: -2 }).interest, 5);
});

test('ending rules: interest 5 or patience 0 is a final offer, interest 0 is no deal', () => {
  let g = L.applyArgument(rules, base({ interest: 4 }), { type: 'appeal', slug: 'greed', tier: 3 }, NOW);
  assert.equal(g.over, true);
  assert.match(g.log[g.log.length - 1].text, /Interest reached 5/);
  g = L.applyArgument(rules, base({ interest: 1 }), { type: 'pitfall', slug: 'power' }, NOW);
  assert.equal(g.over, true);
  assert.match(g.log[g.log.length - 1].text, /Interest dropped to 0/);
  g = L.applyArgument(rules, base({ patience: 1 }), { type: 'appeal', slug: 'greed', tier: 1 }, NOW);
  assert.equal(g.over, true);
  assert.match(g.log[g.log.length - 1].text, /Patience ran out/);
  const again = L.applyArgument(rules, g, { type: 'lie' }, NOW);
  assert.deepEqual(again, g, 'no argument applies once the negotiation is over');
  assert.equal(L.setMeter(rules, g, 'patience', 2, NOW).over, false, 'raising a meter by hand reopens it');
});

test('log keeps the newest 20', () => {
  let g = base({ interest: 2, patience: 5 });
  for (let i = 0; i < 40; i++) g = L.pushLog(g, 'x' + i, NOW) || g;
  assert.equal(g.log.length, 20);
  assert.equal(g.log[19].text, 'x39');
  assert.equal(g.log[0].text, 'x20');
  assert.equal(L.normalizeGm(rules, { log: Array.from({ length: 50 }, (_, i) => ({ at: '', text: 't' + i })) }).log.length, 20);
});

test('public is derived from gm: no unfound names, no meters unless shown', () => {
  const gm = base({
    shown: false, interest: 4, patience: 2,
    found: { motivations: ['greed'], pitfalls: [] },
  });
  let pub = L.derivePublic(rules, gm);
  assert.deepEqual(pub, { shown: false, motivationsFound: ['Greed'], pitfallsFound: [] });
  assert.ok(!('interest' in pub) && !('patience' in pub) && !('response' in pub));
  const text = JSON.stringify(pub);
  assert.ok(!/Justice|Power/.test(text), 'unfound motivations and pitfalls never appear');
  pub = L.derivePublic(rules, Object.assign({}, gm, { shown: true }));
  assert.equal(pub.interest, 4);
  assert.equal(pub.patience, 2);
  assert.equal(pub.response, bySlug('offer-interest-4').response);
  assert.ok(!('gm' in pub) && !('impression' in pub) && !('log' in pub));
});

test('startOver clears what was learned but keeps who the NPC is', () => {
  const g = L.startOver(rules, base({ shown: true, used: ['greed'], found: { motivations: ['greed'], pitfalls: [] } }), NOW);
  assert.equal(g.shown, false);
  assert.deepEqual(g.found, { motivations: [], pitfalls: [] });
  assert.deepEqual(g.motivations, ['greed', 'justice']);
  assert.equal(g.log.length, 1);
});

test('manifest registers the widget and the NPC panel', () => {
  const m = load('manifest.json');
  const w = m.widgets.find((x) => x.slug === 'negotiation-tracker');
  assert.equal(w.script_file, 'widgets/negotiation-tracker.js');
  assert.ok(m.entity_panels.some((p) => p.widget === 'negotiation-tracker' && p.applies_to === 'npc'));
});

// ── mounted behaviour ────────────────────────────────────────

function mount({ el = makeEl(), isGm, status = 200, state, rulesOk = true }) {
  el.dataset = { campaignId: 'c1', entityId: 'e1', isGm: String(isGm) };
  const urls = [];
  globalThis.Chronicle.apiFetch = (url) => {
    urls.push(url);
    if (/system-state/.test(url)) {
      return Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(state) });
    }
    return Promise.resolve({ ok: rulesOk, status: 200, json: () => Promise.resolve(DATA) });
  };
  const inst = Object.create(def);
  inst.init(el, {});
  return new Promise((r) => setTimeout(() => r({ el, urls, inst }), 20));
}

test('404 from an older Chronicle: nothing for players, one quiet line for the GM', async () => {
  let r = await mount({ isGm: false, status: 404 });
  assert.equal(r.el.innerHTML, '');
  r = await mount({ isGm: true, status: 404 });
  assert.match(r.el.innerHTML, /This needs a newer Chronicle\./);
  assert.ok(!/Make the argument/.test(r.el.innerHTML));
});

test('player with nothing found and meters hidden sees nothing', async () => {
  const r = await mount({ isGm: false, state: { isGm: false, public: { shown: false, motivationsFound: [], pitfallsFound: [] } } });
  assert.equal(r.el.innerHTML, '');
  assert.ok(r.urls.every((u) => /system-state/.test(u)), 'players never fetch the rules');
});

test('player card shows only public data, escaped', async () => {
  const r = await mount({ isGm: false, state: { isGm: false, gm: { motivations: ['greed'] }, public: {
    shown: true, interest: 3, patience: 2, response: 'Yes, but...', motivationsFound: ['<img src=x onerror=alert(1)>'], pitfallsFound: [] } } });
  assert.match(r.el.innerHTML, /Yes, but\.\.\./);
  assert.ok(!/<img/.test(r.el.innerHTML));
  assert.ok(!/Make the argument/.test(r.el.innerHTML));
  const hidden = await mount({ isGm: false, state: { isGm: false, public: { shown: false, motivationsFound: ['Greed'], pitfallsFound: [] } } });
  assert.match(hidden.el.innerHTML, /hasn't shown the meters yet/);
});

test('GM view needs isGm and the gm half from the server, and escapes the log', async () => {
  const r = await mount({ isGm: true, state: { isGm: true, public: {}, gm: {
    attitude: 'open', motivations: ['greed'], pitfalls: ['power'],
    log: [{ at: NOW, text: '<script>alert(1)</script>' }] } } });
  assert.match(r.el.innerHTML, /Make the argument/);
  assert.match(r.el.innerHTML, /Show players the meters/);
  assert.match(r.el.innerHTML, /Start over/);
  assert.ok(!/<script>alert/.test(r.el.innerHTML));
  assert.ok(r.urls.some((u) => u === '/campaigns/c1/systems/drawsteel/data/negotiation.json'));
  // dataset says GM but the server says player: no GM controls.
  const p = await mount({ isGm: true, state: { isGm: false, public: { shown: true, interest: 2, patience: 2, response: 'No, but...', motivationsFound: [], pitfallsFound: [] } } });
  assert.ok(!/Make the argument/.test(p.el.innerHTML));
});

test('GM card starts as a closed bar showing the meters, and opening is remembered per page', async () => {
  const store = new Map();
  globalThis.window = { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) } };
  try {
    const r = await mount({ isGm: true, state: { isGm: true, public: {}, gm: { attitude: 'open', interest: 2, patience: 3 } } });
    assert.match(r.el.innerHTML, /class="dsn"/, 'closed by default');
    assert.match(r.el.innerHTML, /aria-expanded="false"/);
    assert.match(r.el.innerHTML, /Interest<\/span>.*<span>2<\/span>/s);
    assert.match(r.el.innerHTML, /Hidden from players/);
    assert.match(r.el.innerHTML, / inert>/, 'closed controls are out of the tab order');
    r.el.__negotiationTracker._toggle();
    assert.equal(store.get('dsn-open:e1'), '1');
    const again = await mount({ isGm: true, state: { isGm: true, public: {}, gm: { attitude: 'open' } } });
    assert.match(again.el.innerHTML, /class="dsn open"/, 'reopens where the GM left it');
    // Blocked storage falls back to closed rather than failing.
    globalThis.window = { localStorage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } };
    const blocked = await mount({ isGm: true, state: { isGm: true, public: {}, gm: { attitude: 'open' } } });
    assert.match(blocked.el.innerHTML, /class="dsn"/);
  } finally {
    delete globalThis.window;
  }
});

test('GM card offers the language count, and the repeat and natural rules for an argument with no motivation', async () => {
  const r = await mount({ isGm: true, state: { isGm: true, public: {}, gm: { attitude: 'open', motivations: ['greed'], speakers: 3 } } });
  const html = r.el.innerHTML;
  assert.match(html, /Heroes who speak their language/);
  assert.match(html, /<option value="3" selected>Three or more<\/option>/);
  // Nothing is picked until the GM answers, so neither rule shows yet.
  assert.ok(!/Same argument again/.test(html));
  const t = r.el.__negotiationTracker;
  t.ui.sel = 'none';
  t._render();
  assert.match(r.el.innerHTML, /Same argument again \(automatic tier 1\)/);
  assert.match(r.el.innerHTML, /Natural 19 or 20 \(patience stays\)/);
  t.ui.repeat = true;
  t._render();
  assert.ok(!/data-act="tier"/.test(r.el.innerHTML), 'a repeated argument takes no roll');
  assert.ok(!/data-act="natural"/.test(r.el.innerHTML));
  t.ui.repeat = false;
  t.ui.sel = 'appeal:greed';
  t._render();
  assert.ok(!/data-act="repeat"/.test(r.el.innerHTML) && !/data-act="natural"/.test(r.el.innerHTML), 'only for no motivation');
});

const fakeTarget = (attrs) => {
  const el = { getAttribute: (k) => (k in attrs ? attrs[k] : null), value: attrs.value, parentNode: attrs.parentNode };
  return { closest: () => el };
};
const gmMount = (gm) => mount({ isGm: true, state: { isGm: true, public: {}, gm } });
const live = { attitude: 'neutral', interest: 3, patience: 2, motivations: ['greed', 'justice'], pitfalls: ['power'] };

test('the Next line says what to do: set up first, then argue, with patience left', async () => {
  let r = await gmMount({ attitude: 'neutral' });
  assert.match(r.el.innerHTML, /class="dsn-next"/);
  assert.match(r.el.innerHTML, /Set up first: pick their attitude, then add their motivations \(at least two\) and pitfalls \(at least one\)/);
  r = await gmMount(live);
  assert.match(r.el.innerHTML, /Record each argument below\. Patience is 2: most arguments use 1/);
  assert.match(r.el.innerHTML, /How this works/, 'the overview drawer is there');
  assert.ok(r.el.innerHTML.includes(DATA.find((e) => e.slug === 'negotiation-stats').description.split('\n')[0].slice(0, 60)));
});

test('an ended negotiation says why, in the right tone, with Start over beside it and no Next line or argument controls', async () => {
  const cases = [
    [{ interest: 0, patience: 1 }, 'bad', /No deal\.<\/strong> Interest hit 0/],
    [{ interest: 5, patience: 2 }, "good", /Final offer\.<\/strong> Interest reached 5, so they make their best offer: Yes, and\.\.\./],
    [{ interest: 3, patience: 0 }, 'mid', /Out of patience\.<\/strong> Patience hit 0, so they make their final offer now: Yes, but\.\.\./],
  ];
  for (const [m, tone, words] of cases) {
    const r = await gmMount(Object.assign({}, live, m, { over: true }));
    const html = r.el.innerHTML;
    assert.match(html, new RegExp('class="dsn-end ' + tone + '"'));
    assert.match(html, words);
    assert.match(html, /data-act="reset" data-k="reset-end"/);
    assert.ok(!/class="dsn-next"/.test(html), 'the Next line goes away');
    assert.ok(!/Make the argument/.test(html));
  }
});

test('rule hints come from negotiation.json, pin on click and close on Escape', async () => {
  const r = await gmMount(live);
  const t = r.el.__negotiationTracker;
  const patience = DATA.find((e) => e.slug === 'patience').description.split('\n')[0];
  assert.ok(r.el.innerHTML.includes(patience.slice(0, 80)), 'the patience hint is the book text');
  assert.match(r.el.innerHTML, /data-act="term" data-term="patience"[^>]*aria-expanded="false"/);
  t._handle({ target: fakeTarget({ 'data-act': 'term', 'data-term': 'patience' }) }, 'click');
  assert.equal(t.ui.tip, 'patience');
  assert.match(r.el.innerHTML, /class="dsn-term pinned" data-act="term" data-term="patience"[^>]*aria-expanded="true"/);
  t._key({ key: 'Escape' });
  assert.equal(t.ui.tip, '');
  // The argument's hint follows the pick.
  t.ui.sel = 'pitfall:power';
  t._render();
  assert.ok(r.el.innerHTML.includes('it automatically fails'));
  // No rule text, no hint: never an empty bubble.
  assert.ok(!/data-term="impression"/.test(r.el.innerHTML));
});

test('the preview uses the recording rules, waits for both answers, and shows each roll until the roll is known', async () => {
  const r = await gmMount(live);
  const t = r.el.__negotiationTracker;
  assert.ok(!/class="dsn-preview"/.test(r.el.innerHTML), 'nothing picked, no preview');
  assert.match(r.el.innerHTML, /data-act="argue" data-k="argue" disabled/);
  t.ui.sel = 'appeal:greed';
  t._render();
  let html = r.el.innerHTML;
  assert.match(html, /<strong>If they roll<\/strong>/);
  for (const [tier, words] of [[1, '11 or less'], [2, '12 to 16'], [3, '17 or more']]) {
    const next = L.applyArgument(rules, L.normalizeGm(rules, live), { type: 'appeal', slug: 'greed', tier }, NOW);
    assert.ok(html.includes(words + ":</span> Interest 3 → " + next.interest + ", Patience 2 → " + next.patience), words + " in " + html.slice(html.indexOf("If they roll"), html.indexOf("If they roll") + 700));
  }
  assert.match(html, /data-act="argue" data-k="argue" disabled/, 'no roll, no recording');
  t.ui.tier = 3;
  t._render();
  html = r.el.innerHTML;
  assert.match(html, /<strong>This will:<\/strong> Interest 3 → 4, Patience 2 → 2\. They would answer: Yes\./);
  assert.match(html, /aria-live="polite"><p class="dsn-preview">/);
  assert.ok(!/data-act="argue" data-k="argue" disabled/.test(html));
  // A pitfall needs no roll, and the preview says when it would end things.
  t.ui.sel = 'pitfall:power';
  t.ui.tier = 0;
  t._render();
  assert.match(r.el.innerHTML, /This will:<\/strong> Interest 3 → 2, Patience 2 → 1\./);
  t.gm = L.normalizeGm(rules, Object.assign({}, live, { interest: 1 }));
  t._render();
  assert.match(r.el.innerHTML, /That ends it: No deal\./);
});

test('recording an argument clears the questions for the next one', async () => {
  const r = await gmMount(live);
  const t = r.el.__negotiationTracker;
  t._save = () => {};
  t.ui.sel = 'appeal:greed';
  t.ui.tier = 2;
  t._render();
  t._handle({ target: fakeTarget({ 'data-act': 'argue' }) }, 'click');
  assert.equal(t.gm.interest, 4);
  assert.equal(t.ui.sel, '');
  assert.equal(t.ui.tier, 0);
  if (t.timer) clearTimeout(t.timer);
});

test('narrow columns stack the panel with a container query', () => {
  const src = readFileSync(new URL('../widgets/negotiation-tracker.js', import.meta.url), 'utf8');
  assert.match(src, /\.dsn \{ container-type:inline-size; \}/);
  assert.match(src, /@container \(max-width: 420px\)/);
});

test('the panel shows the newest 3 log lines and keeps the rest behind Earlier', async () => {
  const log = Array.from({ length: 8 }, (_, i) => ({ at: '', text: 'line ' + i }));
  const r = await gmMount(Object.assign({}, live, { log }));
  const html = r.el.innerHTML;
  const first = html.slice(html.indexOf('aria-label="Negotiation log"'), html.indexOf('class="dsn-earlier"'));
  assert.deepEqual(first.match(/line \d/g), ['line 7', 'line 6', 'line 5'], 'newest first, three of them');
  assert.match(html, /data-act="earlier" data-k="earlier">Earlier \(5\)<\/summary>/);
  const short = await gmMount(Object.assign({}, live, { log: log.slice(0, 3) }));
  assert.ok(!/class="dsn-earlier"/.test(short.el.innerHTML), 'no Earlier word with three lines or fewer');
});

test('no tint is a fixed pale colour, which dark mode\'s white text would vanish on', () => {
  const src = readFileSync(new URL('../widgets/negotiation-tracker.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /-light\s*,/);
  assert.match(src, /\.dsn-chip\.found \{ background:color-mix\(/);
});

// ── where Chronicle runs talks ───────────────────────────────

// withTalks runs fn on a page whose layout carries Chronicle's talk listener.
async function withTalks(fn) {
  const was = document.querySelector, mounted = [];
  document.querySelector = (s) => (s === '[data-widget="npc-talk"]' ? makeEl() : null);
  document.activeElement = null;
  Chronicle.mountWidget = (el) => mounted.push(el);
  Chronicle.destroyWidget = (el) => mounted.splice(mounted.indexOf(el), 1);
  try { await fn(mounted); } finally {
    document.querySelector = was;
    delete Chronicle.mountWidget;
    delete Chronicle.destroyWidget;
  }
}

// cardEl is a widget root whose card's parts stay the same between renders.
function cardEl() {
  const part = () => Object.assign(makeEl(), { contains: () => false });
  const top = part(), inner = part(), card = part(), el = part();
  Object.defineProperty(top, 'firstChild', { get: () => (top.innerHTML ? {} : null) });
  card.querySelector = (s) => ({ '.dsn-top': top, '.dsn-inner': inner }[s] || part());
  el.querySelector = (s) => (s === '.dsn-talks' && /dsn-talks/.test(el.innerHTML.split('</style>')[1] || '') ? card : null);
  return Object.assign(el, { top, inner });
}

test('with talks, the GM card holds Chronicle\'s box only while it is open, and none of this panel', async () => {
  await withTalks(async (mounted) => {
    const el = cardEl();
    await mount({ el, isGm: true, state: { isGm: true, public: {}, gm: base() } });
    const inst = el.__negotiationTracker;
    assert.match(el.top.innerHTML, /Talk to them/);
    assert.ok(!/Make the argument/.test(el.innerHTML + el.top.innerHTML));
    assert.equal(mounted.length, 0, 'a closed card asks Chronicle for nothing');
    inst.ui.open = true;
    inst._render();
    inst._render();
    assert.equal(mounted.length, 1, 'one box, however often the card is drawn');
    inst._seen({ interest: 4, patience: 1, over: false, live: true });
    assert.match(el.top.innerHTML, /On the players' screens/);
    assert.match(el.top.innerHTML, /<span>4<\/span>/, 'the closed line shows what the box shows');
    inst._shutBox();
    assert.equal(mounted.length, 0);
  });
});

test('with talks, a player\'s card does not promise meters, and still lists what was found', async () => {
  await withTalks(async () => {
    const r = await mount({ isGm: false, state: { isGm: false, public: { shown: false, motivationsFound: ['Greed'], pitfallsFound: [] } } });
    assert.match(r.el.innerHTML, /Greed/);
    assert.ok(!/shown the meters yet/.test(r.el.innerHTML));
  });
});
