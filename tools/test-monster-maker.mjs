// test-monster-maker.mjs: the monster maker's own decisions, away from a page:
// which painting an ability gets, which damage is the Director's to check, what
// counts as the same monster, and what a save does when someone else saved first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.DrawSteelFormulas = require('../widgets/monster-engine.js').Formulas;
const S = globalThis.DrawSteelStatblock = require('../widgets/statblock-renderer.js');
const ED = globalThis.DrawSteelCreatureEditor = require('../widgets/monster-builder.js');
const M = require('../widgets/monster-maker.js');
const data = (f) => JSON.parse(readFileSync(join(root, 'data', f), 'utf8'));
const LIB = data('creature-abilities.json'), BOOK = data('monsters.json');
const REFS = { orgs: data('organization-templates.json'), roles: data('role-templates.json') };
const SHEETS = data('ability-pictures.json'), PICS = M.readPictures(SHEETS);

// ── The pictures ─────────────────────────────────────────────────────────────

test('the pictures are six sheets of sixteen, small enough to send at once', () => {
  assert.equal(SHEETS.length, 6);
  assert.equal(PICS.length, 96);
  assert.equal(new Set(PICS.map((x) => x.name)).size, 96, 'two pictures share a name');
  assert.ok(statSync(join(root, 'data', 'ability-pictures.json')).size < 500 * 1024);
  for (const s of SHEETS) {
    assert.equal(s.source, 'custom', s.slug);
    // The maker puts this in a stylesheet, so nothing but base64 may follow.
    assert.match(s.properties.image, /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/, s.slug);
  }
});

const pick = (a) => M.pictureFor(PICS, a, M.element(a));

test('every ability in the library gets a picture, and always the same one', () => {
  const used = {};
  for (const a of LIB) {
    const x = pick(a);
    assert.ok(x, a.slug);
    used[x.name] = (used[x.name] || 0) + 1;
    delete a._pic; delete a._el;
    assert.equal(pick(a), x, a.slug);
  }
  assert.ok(Object.keys(used).length >= 90, 'most pictures are used');
  const most = Math.max(...Object.values(used));
  assert.ok(most <= LIB.length * 0.06, `one picture stands for ${most} abilities`);
});

test('a picture follows the name first, then the kind of damage', () => {
  const ab = (name, tier1, more) => ({ name, properties: { type: 'action', keywords: [], tier1, ...more } });
  assert.ok(pick(ab('Savage Bite', '5 damage')).words.includes('bite'));
  assert.equal(pick(ab('Zzyx', '5 fire damage')).element, 'fire');
  assert.equal(pick(ab('Zzyx', '5 cold damage')).element, 'cold');
  assert.equal(M.element(ab('Zzyx', '5 damage')), 'steel');
});

// ── Damage ───────────────────────────────────────────────────────────────────

test('only damage the formula does not move is marked to check', () => {
  assert.equal(M.asWritten({ auto_damage: true, tier1: '5 damage', effect: 'The target is slowed.' }), false);
  assert.equal(M.asWritten({ auto_damage: true, tier1: '5 damage', effect: 'Each enemy takes 3 fire damage.' }), true);
  assert.equal(M.asWritten({ auto_damage: false, tier1: '5 damage' }), true);
  assert.equal(M.asWritten({ description: 'It can move through walls.' }), false);
});

test('a part keeps its printed damage only on a monster of the same level, organization and role', () => {
  const from = { _of: { level: 3, organization: 'Minion', role: 'Brute' } };
  assert.equal(M.samePrint(from, { level: 3, organization: 'minion', role: 'brute' }), true);
  for (const c of [{ level: 4, organization: 'minion', role: 'brute' }, { level: 3, organization: 'horde', role: 'brute' }, { level: 3, organization: 'minion', role: 'harrier' }]) assert.equal(M.samePrint(from, c), false);
  assert.equal(M.samePrint({}, { level: 3, organization: 'minion', role: 'brute' }), false);
});

test('printed damage replaces the formula’s, and the formula stays where they agree', () => {
  const a = { auto_damage: true, tier1: '3 damage', tier2: '4 damage', tier3: '5 damage' };
  assert.equal(M.asPrinted(a, { tier1: '3 damage', tier2: '4 damage', tier3: '5 damage' }), false);
  assert.equal(a.auto_damage, true);
  assert.equal(M.asPrinted(a, { tier1: '1 damage', tier2: '2 damage', tier3: '3 damage' }), true);
  assert.deepEqual([a.tier1, a.tier2, a.tier3, a.auto_damage], ['1 damage', '2 damage', '3 damage', false]);
});

// The published text we hold has every strike add the highest characteristic.
// The book's minions mostly don't. The formula stands; the maker only says what
// was counted, and only while the count holds.
test('most of the book’s minions are printed without the characteristic', () => {
  const n = {};
  for (const m of BOOK) {
    const st = ED.newState(m.name, m.properties, REFS), v = st.pr.damage.value;
    const a = st.c.abilities.find((x) => x.type === 'signature' && /^\d+ (\w+ )?damage/.test(x.tier1 || ''));
    if (!v || !a || !ED.isStrike(a)) continue;
    const k = st.c.organization, t = n[k] = n[k] || { all: 0, withIt: 0, without: 0 };
    const high = Math.max(...S.CHARS.map((k) => Number(st.c[k]) || 0)), got = parseInt(a.tier1, 10);
    t.all++;
    if (got === v.tier1 + high) t.withIt++;
    if (got === v.tier1) t.without++;
  }
  console.log('strikes equal to the formula, by organization: ' + JSON.stringify(n));
  assert.ok(n.minion.without > n.minion.all / 2, JSON.stringify(n.minion));
  assert.ok(n.minion.withIt < n.minion.all / 20, JSON.stringify(n.minion));
  for (const k of ['elite', 'platoon']) assert.ok(n[k].withIt > n[k].all * 0.75, k + ' ' + JSON.stringify(n[k]));
  assert.match(M.MINION_NOTE, /^Many minions in the book/);
});

// ── Words ────────────────────────────────────────────────────────────────────

test('only the words that changed are lit', () => {
  const lit = (was, now) => now.match(/\S+/g).filter((_, i) => !M.keptWords(was, now)[i]);
  assert.deepEqual(lit('8 damage', '8 fire damage'), ['fire']);
  assert.deepEqual(lit('8 damage; push 1', '8 damage; push 1'), []);
  assert.deepEqual(lit('', 'New words'), ['New', 'words']);
});

test('a Malice feature the book files as a trait is called what it is', () => {
  const t = (name, type) => ({ name, properties: { type } });
  assert.equal(M.kindOf(t('Brutal Cleave (3 Malice)', 'trait')), 'Malice feature');
  assert.equal(M.kindOf(t('Crafty', 'trait')), 'Trait');
});

// ── Saving ───────────────────────────────────────────────────────────────────

const PAGE = { level: 3, organization: 'elite', role: 'brute', speed: 5, stability: 2, stamina: 120, winded: 60, might: 2, abilities_json: '[]', stamina_current: 90 };
const page = (over, time) => ({ id: 'e1', name: 'Ash Warden', updated_at: time || 't1', fields_data: { ...PAGE, ...over } });

// A Chronicle that holds one page; `answers` can refuse a save with a status.
function server(now, answers = []) {
  const sent = [];
  globalThis.Chronicle = {
    apiFetch: (url, o) => {
      if (!o || !o.method || o.method === 'GET') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(typeof now === 'function' ? now(sent.length) : now) });
      const body = JSON.parse(o.body), status = answers[sent.length] || 200;
      sent.push(body);
      return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve({ id: 'e1', name: body.name, updated_at: 't9', fields_data: body.fields_data }) });
    }
  };
  return sent;
}
const opened = (e) => ({ name: e.name, fields: e.fields_data });
const save = (e, change) => { const st = ED.newState(e.name, e.fields_data, REFS); change(st.c); return ED.save(st, { campaignId: 'c', entityId: 'e1', opened: opened(e) }); };

test('someone else’s change is named, in the words on the page', () => {
  const was = opened(page());
  assert.deepEqual(ED.changedSince(was, opened(page())), []);
  assert.deepEqual(ED.changedSince(was, opened(page({ speed: 7, stamina: 130, winded: 65 }))), ['Stamina', 'the speed']);
  assert.deepEqual(ED.changedSince(was, { name: 'Renamed', fields: was.fields }), ['the name']);
});

test('Stamina Foundry sends back during a fight is not someone else’s change', () => {
  assert.deepEqual(ED.changedSince(opened(page()), opened(page({ stamina_current: 12, conditions_json: '["slowed"]' }))), []);
});

test('a save over someone else’s change is stopped before anything is written', async () => {
  const sent = server(page({ speed: 7 }, 't2'));
  await assert.rejects(save(page(), (c) => { c.stability = 4; }), (e) => { assert.deepEqual(e.changed, ['the speed']); assert.equal(e.page.fields_data.speed, 7); return true; });
  assert.equal(sent.length, 0);
});

test('a save carries the time of the page it was compared with, and what Foundry wrote', async () => {
  const sent = server(page({ stamina_current: 12 }, 't2'));
  await save(page(), (c) => { c.stability = 4; });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].expected_updated_at, 't2');
  assert.equal(sent[0].fields_data.stability, 4);
  assert.equal(sent[0].fields_data.stamina_current, 12);
});

test('a field the editor never shows is not put back to what it was', async () => {
  // Another Director wrote a note, and gave the page a token, after this editor opened it.
  const sent = server(page({ gm_notes: 'The widow lied.' }, 't2'));
  await save(page({ gm_notes: 'Ask the widow.' }), (c) => { c.stability = 4; });
  assert.equal(sent[0].fields_data.gm_notes, 'The widow lied.');
  assert.equal(sent[0].fields_data.stability, 4);
  // Nor by saving over the change they were asked about.
  const was = page({ gm_notes: 'Ask the widow.' }), st = ED.newState(was.name, was.fields_data, REFS);
  const over = server(page({ gm_notes: 'The widow lied.', speed: 7 }, 't2'));
  await ED.save(st, { campaignId: 'c', entityId: 'e1', read: opened(was), opened: opened(page({ gm_notes: 'The widow lied.', speed: 7 })) });
  assert.equal(over[0].fields_data.speed, 5);
  assert.equal(over[0].fields_data.gm_notes, 'The widow lied.');
});

test('taking someone else’s page keeps the token they gave it', () => {
  const A = '6f1c2b3a-0000-4000-8000-000000000001', B = '6f1c2b3a-0000-4000-8000-000000000002', C = '6f1c2b3a-0000-4000-8000-000000000003';
  const mine = ED.newPics(page({ token_image: A }));
  assert.equal(ED.picFields({ token_image: B }, mine).token_image, B, 'an untouched token is not written');
  mine.token = C;
  assert.equal(ED.picFields({ token_image: B }, mine).token_image, C, 'a new one is');
  mine.token = '';
  assert.equal(ED.picFields({ token_image: B }, mine).token_image, '', 'and so is taking it off');
});

test('a save that lands in between is read and compared again', async () => {
  // Refused once because Foundry wrote Stamina: compared again, then saved.
  let sent = server((n) => page(n ? { stamina_current: 30 } : {}, n ? 't3' : 't2'), [409]);
  await save(page(), (c) => { c.stability = 4; });
  assert.deepEqual(sent.map((b) => b.expected_updated_at), ['t2', 't3']);
  assert.equal(sent[1].fields_data.stamina_current, 30);
  // Refused once because another Director saved: asked, not written.
  sent = server((n) => page(n ? { speed: 9 } : {}, n ? 't3' : 't2'), [409]);
  await assert.rejects(save(page(), (c) => { c.stability = 4; }), (e) => { assert.deepEqual(e.changed, ['the speed']); return true; });
  assert.equal(sent.length, 1);
});

test('the maker’s own notes on a part are never saved', () => {
  const st = ED.newState('X', PAGE, REFS);
  ED.addFromLibrary(st, LIB.find((a) => a.properties.type === 'signature'));
  Object.assign(st.c.abilities[0], { _chk: 'x', _twist: true, _typed: true });
  const out = ED.toSave(st).fields;
  assert.doesNotMatch(out.abilities_json + out.traits, /"_/);
  assert.equal(st.c.abilities[0]._twist, true, 'the open editor keeps them');
});

// ── What the page may say ────────────────────────────────────────────────────

test('the maker evaluates no formula of its own', () => {
  const src = readFileSync(join(root, 'widgets', 'monster-maker.js'), 'utf8');
  assert.doesNotMatch(src, /damageTiers|encounterValue\(|organization_modifier/);
  assert.match(src, /ED\.STANDING_LINE/, 'what’s missing always says it is no balance check');
  assert.match(ED.STANDING_LINE, /don’t judge whether the fight is balanced/);
});

test('its pieces can be used in an older script engine', () => {
  const src = readFileSync(join(root, 'widgets', 'monster-maker.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/'(?:\\.|[^'\\\n])*'/g, "''");
  assert.doesNotMatch(src, /^\s*(let|const)\s|=>/m);
});

// ── A campaign's own creatures ─────────────────────────────────────────────

const OWN = { level: 3, organization: 'War Band', role: 'Mourner', ev: 21, stamina: 133, winded: 66, free_strike: '9 damage', might: 2 };
const reopened = (fields, refs) => ED.toSave(ED.newState('Grief Hound', fields, refs || REFS)).fields;
const lines = (fields) => JSON.parse(reopened(fields).abilities_json);

test('an organization the book doesn’t have keeps its name and its figures', () => {
  for (const organization of ['War Band', '']) {
    const out = reopened({ ...OWN, organization });
    for (const k of ['ev', 'stamina', 'winded', 'free_strike', 'role']) assert.equal(out[k], OWN[k], `${organization || 'none'}: ${k}`);
    assert.equal(out.organization, organization);
  }
  assert.equal(reopened({ ...OWN, organization: 'Elite' }).organization, 'elite', 'the book’s own word is still read in any case');
});

test('figures stay when the templates did not load', () => {
  const out = reopened({ ...OWN, organization: 'elite', role: 'brute' }, { orgs: [], roles: [] });
  for (const k of ['ev', 'stamina', 'winded', 'free_strike']) assert.equal(out[k], OWN[k], k);
});

test('an own organization is offered in its list, and abilities are offered for it', () => {
  assert.deepEqual(ED.withOwn(['elite'], 'War Band'), ['elite', 'War Band']);
  assert.deepEqual(ED.withOwn(['elite'], 'elite'), ['elite']);
  const st = ED.newState('X', OWN, REFS), rows = ED.libraryRows(st, LIB, {});
  assert.ok(rows.length > 1000, String(rows.length));
  assert.ok(rows.every((r) => r.t.properties.type !== 'villain-action'));
});

test('opening keeps damage and a power roll that are not the formula’s', () => {
  const bite = { name: 'Bite', type: 'signature', keywords: 'Melee, Strike', power_roll: '2d10 + 5', tier1: '2 damage', tier2: '3 damage', tier3: '4 cold damage; R<2 slowed', auto_damage: true };
  const at = { level: 1, organization: 'platoon', role: 'support', might: 2, abilities_json: JSON.stringify([bite]) };
  const [a] = lines(at);
  assert.deepEqual([a.tier1, a.tier2, a.tier3, a.power_roll], [bite.tier1, bite.tier2, bite.tier3, bite.power_roll]);
  assert.deepEqual([a.auto_damage, a.auto_roll], [false, false]);
  const leader = { ...at, organization: 'leader', role: '', abilities_json: '[]', villain_actions_json: JSON.stringify([{ ...bite, order: 'opener' }]) };
  assert.equal(JSON.parse(reopened(leader).villain_actions_json)[0].tier1, '2 damage', 'a villain action too');
});

test('opening fills blank tiers from the formula, and opening what it saved changes nothing', () => {
  const at = { level: 1, organization: 'platoon', role: 'support', might: 2, abilities_json: JSON.stringify([{ name: 'Bite', type: 'signature', keywords: 'Strike', tier1: '', tier2: '', tier3: '', auto_damage: true }]) };
  const once = reopened(at);
  assert.match(JSON.parse(once.abilities_json)[0].tier1, /^\d+ damage$/);
  assert.equal(JSON.parse(once.abilities_json)[0].auto_damage, true);
  assert.deepEqual(reopened(once), once);
});

test('a copy keeps the figures no formula covers, and works out the rest', () => {
  for (const [kind, kept] of [[{}, true], [{ organization: 'swarm', role: '' }, true], [{ organization: 'elite', role: 'brute' }, false]]) {
    const st = ED.startFrom(ED.newState('Copy', null, REFS), '', { ...OWN, ...kind });
    for (const k of ['ev', 'stamina', 'winded', 'free_strike']) assert.equal(st.c[k] === OWN[k], kept, `${kind.organization || 'own'}: ${k}`);
  }
});

test('a campaign ability comes across with its own damage and Malice', () => {
  const raw = { name: 'Howl', type: 'signature', keywords: 'Strike, Sorrow', tier1: '2 sorrow damage', tier2: '3 sorrow damage', tier3: '4 sorrow damage', power_roll: '+1', auto_damage: true, spend_vp: 2, spend_effect: 'The burst is 4.', flavor: 'It weeps.' };
  const fitted = () => ({ name: 'Howl', type: 'action', tier1: '8 sorrow damage', tier2: '12 sorrow damage', tier3: '15 sorrow damage', power_roll: '2d10 + 2', auto_damage: true, auto_roll: true });
  for (const same of [true, false]) {
    const a = M.ownWords(fitted(), raw, same);
    assert.deepEqual([a.tier1, a.tier2, a.tier3], [raw.tier1, raw.tier2, raw.tier3]);
    assert.deepEqual([a.auto_damage, a.type, a.power_roll], [false, 'action', '2d10 + 2']);
    assert.deepEqual([a.spend_vp, a.spend_effect, a.flavor], [2, 'The burst is 4.', 'It weeps.']);
  }
  const onFormula = { ...raw, tier1: '8 sorrow damage', tier2: '12 sorrow damage', tier3: '15 sorrow damage' };
  assert.equal(M.ownWords(fitted(), onFormula, true).auto_damage, true, 'still follows the formula on the same level and kind');
  assert.equal(M.ownWords(fitted(), onFormula, false).auto_damage, false);
  const trait = M.ownWords({ name: 'Veil', description: '' }, { name: 'Veil', description: 'Hidden.' }, true);
  assert.deepEqual(trait, { name: 'Veil', description: 'Hidden.' });
});

test('the campaign’s list reads every page of every kind that carries a stat block', async () => {
  const fields = ['organization', 'abilities_json'].map((key) => ({ key }));
  const types = [{ id: 1, preset_category: 'creature', fields }, { id: 2, slug: 'character', preset_category: 'character', fields: [] }, { id: 3, slug: 'place', fields: [] }];
  const block = { level: 1, organization: 'elite' };
  const pages = { 1: [...Array(130)].map((_, i) => ({ id: 'c' + i, name: 'C' + String(i).padStart(3, '0'), fields_data: i ? block : {} })), 2: [{ id: 'n', name: 'Ada', fields_data: block }, { id: 'm', name: 'Plain', fields_data: { abilities_json: '[{"name":"Hop"}]' } }] };
  const asked = [];
  let cut = Infinity;
  globalThis.Chronicle = { apiFetch: async (u) => {
    asked.push(u);
    const q = new URL(u, 'http://x').searchParams;
    if (/entity-types$/.test(u)) return { ok: true, json: async () => types };
    const all = pages[q.get('type_id')], n = Number(q.get('page'));
    return { ok: true, json: async () => ({ data: n > cut ? [] : all.slice((n - 1) * 100, n * 100), total: all.length }) };
  } };
  try {
    const rows = await ED.campaignRows('c');
    assert.equal(rows.length, 130, '129 creatures with a stat block and the one NPC with a stat block');
    assert.equal(rows[0].name, 'Ada');
    assert.equal(rows.unloaded, 0);
    assert.ok(!asked.some((u) => /type_id=3/.test(u)), 'a kind with no stat block fields is not read');
    cut = 1;
    assert.equal((await ED.campaignRows('c')).unloaded, 30, 'pages not read are counted');
  } finally { delete globalThis.Chronicle; }
});

// ── Starting from a whole monster ──────────────────────────────────────────

const whole = (m, book, st) => M.wholeFrom(st || ED.newState('Mine', null, REFS), m, REFS, book === undefined ? m.properties : book);
const figures = (c) => [c.ev, c.stamina, c.winded, c.free_strike];

test('starting from any of the book’s monsters keeps everything as it is printed', () => {
  assert.equal(BOOK.length, 394);
  let apart = 0;
  for (const m of BOOK) {
    const st = whole(m), printed = S.normalize(m.properties), out = ED.toSave(st).fields;
    assert.deepEqual([st.c.ev, st.c.stamina, st.c.free_strike], [printed.ev, printed.stamina, printed.free_strike], m.slug);
    assert.deepEqual(S.bookDiffs(out, m.properties), [], m.slug);
    assert.equal(out.book_source, m.slug);
    // The same again once it is saved and opened.
    assert.deepEqual(S.bookDiffs(ED.toSave(ED.newState('Mine', out, REFS, m.properties)).fields, m.properties), [], m.slug + ' reopened');
    for (const k of ['ev', 'stamina', 'free_strike']) {
      if (!st.own[k]) continue;
      assert.ok(st.fromBook[k], m.slug + ' ' + k + ' is the book’s, not the Director’s');
      if (st.pr[k].value !== null) apart++;
    }
  }
  assert.ok(apart > 100, 'the book and the formula differ often enough to matter: ' + apart);
});

test('the book’s figures say so, and give way to a new level, organization or role', () => {
  const m = BOOK.find((x) => x.slug === 'dwarf-launcher'), at = () => whole(m);
  const printed = figures(at().c);
  assert.deepEqual(printed.slice(0, 2), [8, 39]);
  assert.match(S.html('Mine', at().c, { refs: REFS, book: m.properties, key: true }), /Stamina is the Monsters book’s \(the published formula gives 20\)/);
  assert.match(ED.editorHtml(at(), {}), /From the Monsters book \(the formula gives 20\)/);
  for (const [k, v] of [['level', 5], ['organization', 'elite'], ['role', 'brute']]) {
    const st = at(), fresh = ED.newState('F', { level: st.c.level, organization: st.c.organization, role: st.c.role, [k]: v }, REFS);
    st.c[k] = v;
    ED.derive(st);
    assert.deepEqual([st.c.ev, st.c.stamina, st.c.winded, S.freeStrikeNumber(st.c.free_strike)], [fresh.c.ev, fresh.c.stamina, fresh.c.winded, S.freeStrikeNumber(fresh.c.free_strike)], k);
  }
  const same = at();
  same.c.speed = 9;
  ED.derive(same);
  assert.deepEqual(figures(same.c), printed, 'another change leaves them');
  const asked = at();
  ED.useFormula(asked, 'stamina');
  assert.deepEqual([asked.c.stamina, asked.c.winded, asked.c.ev], [20, 10, 8], 'the formula is used only where it was asked for');
  const typed = at();
  ED.setFigure(typed, 'stamina', '50');
  typed.c.level = 5;
  ED.derive(typed);
  assert.equal(typed.c.stamina, 50, 'a number the Director typed stays at any level');
});

test('a figure no formula covers stays the book’s at a new level', () => {
  // The book prints no swarm of its own organization, so one is made here.
  const m = { slug: 'x', properties: { ...BOOK[0].properties, organization: 'swarm', ev: 7, stamina: 41, winded: 20 } }, st = whole(m), was = figures(st.c);
  st.c.level += 1;
  ED.derive(st);
  assert.deepEqual(figures(st.c), was);
});

test('the page names the entry its stat block came from, and no other', () => {
  const m = BOOK[0], page = { ...OWN, book_source: BOOK[5].slug };
  assert.equal(whole(m, undefined, ED.newState('P', page, REFS)).base.book_source, m.slug);
  const own = { own: true, slug: 'page-1', name: 'Grief Hound', properties: OWN };
  assert.equal(whole(own, null, ED.newState('P', page, REFS)).base.book_source, '', 'the old entry is cleared, since a save keeps what it isn’t told about');
  assert.ok(!('book_source' in whole(own, null).base));
  const kept = whole(own, null);
  assert.deepEqual(figures(kept.c), [21, 133, 66, '9 damage']);
  assert.deepEqual(kept.fromBook.ev, undefined, 'a campaign’s own figures are not the book’s');
});

// ── Inside another app's window (Foundry) ────────────────────────────────────

const WARDEN = { level: 3, organization: 'elite', role: 'brute', might: 2, agility: 0, reason: -1, intuition: 1, presence: 0, abilities_json: '[]' };
const libPart = (slug) => JSON.parse(JSON.stringify(LIB.find((a) => a.slug === slug)));

test('a fingerprint ignores the order of keys and nothing else', () => {
  const a = { name: 'Hex', tier1: '3 damage', keywords: ['Magic', 'Ranged'] };
  assert.equal(M.printOf(a), M.printOf({ keywords: ['Magic', 'Ranged'], tier1: '3 damage', name: 'Hex' }));
  assert.match(M.printOf(a), /^[0-9a-f]{16}$/);
  for (const b of [{ ...a, tier1: '4 damage' }, { ...a, keywords: ['Ranged', 'Magic'] }, { ...a, extra: '' }])
    assert.notEqual(M.printOf(a), M.printOf(b));
  // Foundry's module works the same value out for itself.
  assert.equal(M.printOf({ name: 'Hex', n: 1, list: [true, null, 'é'] }), '3020d9ee98086d5e');
});

test('a dragged piece says where it is written, never what it says', () => {
  assert.deepEqual(M.whereFrom(libPart('quick-strike')), { book: 'quick-strike' });
  const at = { book: 'angulotl-cleaver', field: 'abilities_json', name: 'Hop and Chop', nth: 1 };
  assert.deepEqual(M.whereFrom({ slug: 'angulotl-cleaver-Hop and Chop', name: 'Hop and Chop', _from: null, _at: at }), at, 'a book monster\'s own part is found in the monster');
  const raw = { name: 'Hex', tier1: '3 damage' };
  const own = { slug: 'p1-Hex', name: 'Hex', _raw: raw, _from: { page: 'p1', name: 'Hag', field: 'abilities_json', nth: 2 } };
  assert.deepEqual(M.whereFrom(own), { page: 'p1', field: 'abilities_json', name: 'Hex', nth: 2, print: M.printOf(raw) });
});

test('only the kind, the roll and the damage leave the window as figures', () => {
  const st = ED.newState('Ash Warden', WARDEN, REFS, null);
  const d = M.place(st, libPart('quick-strike'));
  const got = M.figuresOf(d);
  assert.deepEqual(Object.keys(got), ['kind', 'bonus', 'damage']);
  assert.equal(got.kind, 'signature');
  assert.equal(got.bonus, 2);
  const f = st.pr.damage.value;
  assert.deepEqual(got.damage, [f.tier1 + 2, f.tier2 + 2, f.tier3 + 2]);
  assert.match(M.place(st, libPart('quick-strike')).message, /already has/);
  const trait = M.figuresOf(M.place(st, LIB.find((a) => a.properties.type === 'trait')));
  assert.deepEqual(trait, { kind: 'trait', bonus: null, damage: [null, null, null] });
});

test('a save from that window sends only what changed, and the page\'s time', async () => {
  const sent = [];
  const page = { id: 'e1', name: 'Ash Warden', updated_at: 'T1', fields_data: { ...WARDEN, stamina_current: 7, my_own_field: 'kept' } };
  globalThis.Chronicle = {
    embed: { token: 't' },
    apiFetch: (url, opts) => {
      if (opts && opts.method === 'PUT') sent.push(JSON.parse(opts.body));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(page))) });
    },
  };
  try {
    const st = ED.newState(page.name, page.fields_data, REFS, null);
    st.c.speed = 9;
    await ED.save(st, { campaignId: 'c', entityId: 'e1', opened: { name: page.name, fields: page.fields_data } });
  } finally {
    delete globalThis.Chronicle;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].expected_updated_at, 'T1');
  assert.equal(sent[0].fields_data.speed, 9);
  for (const k of ['level', 'might', 'stamina_current', 'my_own_field']) assert.ok(!(k in sent[0].fields_data), k);
});
