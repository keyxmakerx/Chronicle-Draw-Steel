#!/usr/bin/env node
/**
 * An NPC page can fight as a monster: the choice is the gm half of the page's
 * system state, the stat block panel shows the director the borrowed stat
 * block (players see none), and the director can change it, copy it to edit,
 * or stop with Undo. The Foundry module reads the same state, so its shape is
 * pinned here.
 *
 * Run: `node --test tools/test-fights-as.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installDom, makeChronicle, makeEl, assertNoInjection } from './_xss-harness.mjs';

installDom();
globalThis.Chronicle = makeChronicle();
const require = createRequire(import.meta.url);
const Engine = require('../widgets/monster-engine.js');
globalThis.DrawSteelFormulas = Engine.Formulas;
globalThis.MonsterEngine = Engine;
globalThis.MonsterParty = require('../widgets/monster-engine.js').Party;
const S = require('../widgets/statblock-renderer.js');
globalThis.DrawSteelStatblock = S;

const XSS = '<img src=x onerror=alert(1)>';
const brawlerProps = {
  level: 1, organization: 'Platoon', role: 'Brute', ev: 6, size: '1M', keywords: 'Human, Humanoid', stamina: 40, speed: 5, stability: 0,
  might: 2, agility: 1, reason: 0, intuition: 0, presence: 0, free_strike: '4 damage',
  abilities_json: JSON.stringify([{ name: 'Haymaker', type: 'signature', distance: 'Melee 1', target: 'One creature or object', tier1: '6 damage', tier2: '9 damage', tier3: '12 damage' }]),
};
const bookChoice = { from: 'book', id: 'human-brawler', name: 'Human Brawler', stats: S.toFields(S.normalize(brawlerProps)), level: 1, organization: 'Platoon', role: 'Brute', ev: 6 };

test('fightsAs reads the shape the Foundry module reads', () => {
  assert.equal(S.FIGHTS_AS_KEY, 'fights_as');
  const got = S.fightsAs(JSON.stringify(bookChoice));
  assert.equal(S.fightsAs(bookChoice).id, 'human-brawler');
  assert.equal(got.from, 'book');
  assert.equal(got.id, 'human-brawler');
  assert.equal(got.stats.stamina, 40);
  assert.deepEqual(S.fightsAs({ from: 'foundry', name: ' Ogre ', level: '3' }), { from: 'foundry', name: 'Ogre', id: '', pack: '', level: 3 });
  assert.equal(S.fightsAs({ from: 'page', id: 'e2', name: 'Goblin Boss', stats: { level: 9 } }).stats, undefined, 'only a book choice carries numbers');
  for (const bad of [undefined, '', '{', '[]', {}, { from: 'web', name: 'x' }, { from: 'book', name: 'x' }, { from: 'page', name: 'x' }, { from: 'foundry', name: '' }]) {
    assert.equal(S.fightsAs(bad), null, JSON.stringify(bad));
  }
  assert.equal(S.fightsAs(null), null);
});

test('the summary line reads like the picker in the mockup', () => {
  assert.equal(S.fightsAsSummary({ level: 1, organization: 'Platoon', role: 'Brute', ev: 6 }), 'Level 1 Platoon Brute · EV 6');
  assert.equal(S.fightsAsSummary({ level: '3', organization: 'leader', role: 'brute', ev: '20' }), 'Level 3 Leader · EV 20', 'a leader has no role');
  assert.equal(S.fightsAsSummary({ ev: 4 }), 'EV 4');
  assert.equal(S.fightsAsSummary({}), '');
});

// A panel on a stand-in mount; `pages` answers the reads, `choice` is the
// page's state (gm half), field saves land in `saves` and state saves in
// `states`.
const STATE = '/campaigns/c1/entities/e1/system-state/drawsteel/fights_as';
function panel({ fields = {}, choice = {}, isGm = true, pages = {}, name = 'Gannet Holl', failState = false } = {}) {
  const saves = [];
  const states = [];
  pages.e1 = { id: 'e1', name, fields_data: fields };
  let stored = choice;
  globalThis.Chronicle.apiFetch = (url, opts = {}) => {
    const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    if (url === STATE) {
      if (opts.method === 'PUT') {
        if (failState) return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
        stored = JSON.parse(opts.body).gm;
        states.push(JSON.parse(opts.body));
        return ok({ gm: stored, public: {} });
      }
      return isGm ? ok({ gm: stored, public: {}, isGm: true }) : ok({ public: {}, isGm: false });
    }
    if (opts.method === 'PUT') {
      const body = JSON.parse(opts.body);
      saves.push(body.fields_data);
      pages.e1 = { ...pages.e1, fields_data: body.fields_data };
      return ok({});
    }
    const m = /entities\/([^/?]+)$/.exec(url);
    const hit = m && pages[m[1]];
    return hit ? ok(JSON.parse(JSON.stringify(hit))) : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  };
  const el = makeEl();
  el.ownerDocument = { head: makeEl(), querySelector: () => null, getElementById: () => null, createElement: () => makeEl() };
  el.classList = { contains: () => true, add() {}, remove() {} };
  const p = new S.Panel(el, { campaignId: 'c1', entityId: 'e1', isGm });
  p.entity = JSON.parse(JSON.stringify(pages.e1));
  p.vr.loaded = true;
  if (isGm) p.fa.choice = choice;
  return { p, el, saves, states, pages };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const settled = async () => { for (let i = 0; i < 6; i++) await settle(); };

test('the director sees whose stat block it is, where it comes from, and the three quiet words', () => {
  const { p, el } = panel({ choice: bookChoice });
  p.render();
  const h = el.innerHTML;
  assert.ok(h.includes('Fights as <b>Human Brawler</b>'), h);
  assert.ok(h.includes('· from the Draw Steel book'));
  for (const act of ['fa-change', 'fa-own', 'fa-stop']) assert.ok(h.includes(`data-sbx-act="${act}"`), act);
  assert.ok(h.includes('Borrowed, not copied. <b>Gannet Holl</b> keeps its own name, picture and page.'));
  assert.ok(h.includes('Only you see this'));
  assert.ok(h.includes('Haymaker') && h.includes('Human Brawler'), 'the borrowed stat block is drawn');
  assert.ok(!h.includes('btn-secondary'), 'no bordered button opens anything here');
});

test('the choice is read from the page state when the panel starts, for the director only', async () => {
  const { p } = panel({ choice: bookChoice });
  p.fa.choice = null;
  await p.loadFightsAs();
  assert.equal(S.fightsAs(p.fa.choice).name, 'Human Brawler');

  const failed = panel();
  globalThis.Chronicle.apiFetch = () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
  await failed.p.loadFightsAs();
  assert.equal(failed.p.fa.choice, null);
  failed.p.render();
  assert.ok(failed.el.innerHTML.includes('Could not read which monster this NPC fights as'));
  assert.ok(!failed.el.innerHTML.includes('data-sbx-act="fa-open"'), 'no choice is offered over one that could not be read');
  failed.p.openFightsAs();
  assert.equal(failed.p.fa.picker, null);
});

test('a player sees nothing of a borrowed stat block', async () => {
  const { p, el } = panel({ choice: bookChoice, isGm: false });
  p.fa.choice = bookChoice; // even if it were somehow known
  p.render();
  assert.equal(el.hidden, true);
  assert.ok(!el.innerHTML.includes('Human Brawler') && !el.innerHTML.includes('Haymaker'));
});

test('a borrowed creature page is read as it is now; one that is gone says so', async () => {
  const goblin = { id: 'e2', name: 'Goblin Boss', fields_data: { level: 2, organization: 'leader', stamina: 80, abilities_json: '[]' } };
  let { p, el } = panel({ choice: { from: 'page', id: 'e2', name: 'Goblin Boss' }, pages: { e2: goblin } });
  p.render();
  assert.ok(el.innerHTML.includes('Loading the stat block'));
  assert.ok(!el.innerHTML.includes('data-sbx-act="fa-own"'), 'nothing to copy until it is read');
  await settle(); await settle();
  assert.ok(el.innerHTML.includes('· a creature in this campaign') && el.innerHTML.includes('80'), el.innerHTML);
  assert.ok(el.innerHTML.includes('data-sbx-act="fa-own"'));

  ({ p, el } = panel({ choice: { from: 'page', id: 'gone', name: XSS } }));
  p.render(); await settle(); await settle();
  assert.ok(el.innerHTML.includes('Could not open'));
  assertNoInjection(assert, el.innerHTML, 'a gone page\'s name');
});

test('Stop clears the page state without touching the page, and Undo puts the choice back', async () => {
  const { p, el, saves, states } = panel({ choice: bookChoice, fields: { faction: 'Guild' } });
  p.render();
  p.stopFightsAs();
  await settled();
  assert.deepEqual(states[0], { gm: {} });
  assert.deepEqual(saves, [], 'the page\'s fields are not written');
  assert.ok(el.innerHTML.includes('has no stat block yet') && el.innerHTML.includes('No longer fights as Human Brawler'), el.innerHTML);
  assert.ok(el.innerHTML.includes('data-sbx-act="fa-undo"') && el.innerHTML.includes('data-sbx-act="fa-open"'));
  p.undoStop();
  await settled();
  assert.deepEqual(states[1], { gm: bookChoice });
  assert.ok(el.innerHTML.includes('Fights as <b>Human Brawler</b>'));
});

test('a Stop that cannot be saved leaves the choice as it was and says so', async () => {
  const { p, el } = panel({ choice: bookChoice, failState: true });
  p.render();
  p.stopFightsAs();
  await settled();
  assert.ok(el.innerHTML.includes('Fights as <b>Human Brawler</b>') && el.innerHTML.includes('Could not save that'));
});

test('Copy to edit makes the book monster the page\'s own, remembering the entry, then clears the choice', async () => {
  const { p, saves, states } = panel({ choice: bookChoice, fields: { faction: 'Iron Guild', notes: 'kept' } });
  p.render();
  p.copyFightsAs();
  await settled();
  const own = saves[0];
  assert.equal(own.book_source, 'human-brawler');
  assert.equal(own.stamina, 40);
  assert.equal(own.organization, 'platoon');
  assert.equal(own.faction, 'Iron Guild', 'the NPC keeps its own faction');
  assert.equal(own.notes, 'kept');
  assert.equal(own.with_captain, undefined, 'blank stat lines are not written');
  assert.ok(S.hasStatblock(own), 'the page now has its own stat block');
  assert.deepEqual(states, [{ gm: {} }]);
});

test('a creature page offers no Fights as; an NPC page with none offers it beside Build', () => {
  let { p, el } = panel();
  p.render();
  assert.ok(el.innerHTML.includes('data-sbx-act="fa-open"') && el.innerHTML.includes('Build its stat block'));
  ({ p, el } = panel());
  p.creaturePage = true;
  p.render();
  assert.ok(!el.innerHTML.includes('data-sbx-act="fa-open"'));
});

test('the picker lists the book, this campaign\'s creatures with a stat block, and Foundry\'s monsters', async () => {
  const { p } = panel();
  const book = [{ slug: 'human-brawler', name: 'Human Brawler', properties: brawlerProps }, { slug: 'x', name: XSS, properties: brawlerProps }];
  p.fa.picker = { tab: 'book', cache: {}, rows: [], seq: 0 };
  globalThis.Chronicle.apiFetch = (url) => {
    let body = null;
    if (url.endsWith('/systems/drawsteel/data/monsters.json')) body = book;
    else if (url.includes('/entity-types')) body = [{ id: 7, slug: 'drawsteel-creature', preset_category: 'creature' }];
    else if (url.includes('/entities?type_id=7')) body = { data: [{ id: 2, name: 'Goblin Boss', fields_data: { level: 2, organization: 'leader' } }, { id: 3, name: 'Blank', fields_data: {} }], total: 2 };
    else if (url.includes('/foundry-monsters?q=og')) body = { data: [{ name: 'Ogre', pack: 'Monsters', level: '3', organization: 'elite', role: 'brute', ev: '12' }, { name: 'Gob', linked: true, page: '2' }, { name: 'Gannet Holl' }] };
    return Promise.resolve(body ? { ok: true, status: 200, json: () => Promise.resolve(body) } : { ok: false, status: 404, json: () => Promise.resolve({}) });
  };
  const rows = await p.pickerRows('book', 'brawl');
  assert.deepEqual(rows.map((r) => [r.name, r.sub]), [['Human Brawler', 'Level 1 Platoon Brute · EV 6']]);
  const choice = rows[0].choice();
  assert.equal(choice.from, 'book');
  assert.equal(choice.stats.stamina, 40);
  assert.ok(S.hasStatblock(choice.stats));
  const camp = await p.pickerRows('campaign', '');
  assert.deepEqual(camp.map((r) => r.choice), [{ from: 'page', id: '2', name: 'Goblin Boss', level: 2, organization: 'leader' }], 'a creature with no stat block is left out');
  const fvtt = await p.pickerRows('foundry', 'og');
  assert.deepEqual(fvtt.map((r) => r.choice), [
    { from: 'foundry', name: 'Ogre', pack: 'Monsters', level: '3', organization: 'elite', role: 'brute', ev: '12' },
    { from: 'page', id: '2', name: 'Gob' },
  ], 'a creature page\'s own actor is that page, and the NPC itself is not offered');
  assert.equal(fvtt[0].sub, 'Level 3 Elite Brute · EV 12 · in the Monsters compendium');
});

test('a copy whose old choice cannot be cleared says the page still names it', async () => {
  const { p, el, saves } = panel({ choice: bookChoice, failState: true });
  const said = [];
  p.say = (m) => said.push(m);
  p.render();
  p.copyFightsAs();
  await settled();
  assert.equal(saves.length, 1, 'the numbers were saved');
  assert.match(said[0], /still names Human Brawler/);
  assert.ok(!el.innerHTML.includes('Could not save that'));
});
