#!/usr/bin/env node
/**
 * A companion's "At the table" box on its stat block: who sees it, its bounds,
 * and how a press of − or + is saved. The server checks every write against
 * the creature's play block, which `test-manifest-play.mjs` pins.
 *
 * Run: `node --test tools/test-creature-companion-play.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installDom, makeChronicle } from './_xss-harness.mjs';

installDom();
globalThis.Chronicle = makeChronicle();
const require = createRequire(import.meta.url);
const Engine = require('../widgets/monster-engine.js');
globalThis.DrawSteelFormulas = Engine.Formulas;
globalThis.MonsterEngine = Engine;
globalThis.MonsterParty = require('../widgets/monster-engine.js').Party;
const S = require('../widgets/statblock-renderer.js');
globalThis.DrawSteelStatblock = S;

function panel(cfg, fields, owner) {
  const p = new S.Panel({ querySelector: () => null }, Object.assign({ campaignId: 'c1', entityId: 'e1' }, cfg));
  p.entity = { name: 'Ash', fields_data: fields, owner_user_id: owner };
  p.render = () => {};
  p.focus = () => {};
  p.said = [];
  p.say = (m, k) => p.said.push([m, k]);
  return p;
}

test('who gets the box', async (t) => {
  const f = { stamina: 20, stamina_current: 14 };
  const cases = [
    ['the page’s player', { isOwner: true }, 'u1', true],
    ['the Director on a held page', { isGm: true }, 'u1', true],
    ['the Director on a plain monster', { isGm: true }, undefined, false],
    ['another player', {}, 'u1', false],
  ];
  for (const [name, cfg, owner, want] of cases) {
    await t.test(name, () => {
      const html = panel(cfg, f, owner).playHtml();
      assert.equal(html.includes('At the table'), want, html);
      if (want) assert.ok(html.includes('14 / 20'), html);
    });
  }
});

test('the buttons stop at 0 and at the most', () => {
  const at0 = panel({ isOwner: true }, { stamina: 20, stamina_current: 0 }, 'u1').playHtml();
  assert.match(at0, /data-sbx-play="-1"[^>]*disabled/);
  const full = panel({ isOwner: true }, { stamina: 20 }, 'u1').playHtml();
  assert.ok(full.includes('20 / 20'), 'no current value reads as full');
  assert.match(full, /data-sbx-play="1"[^>]*disabled/);
});

test('conditions are shown, escaped', () => {
  const html = panel({ isOwner: true }, { stamina: 9, conditions_json: '["slowed","<img src=x>"]' }, 'u1').playHtml();
  assert.ok(html.includes('Slowed'));
  assert.ok(!html.includes('<img'));
});

test('presses in a row save once, as a patch of only current Stamina', async () => {
  const calls = [];
  globalThis.Chronicle.apiFetch = (url, opts) => { calls.push({ url, opts }); return Promise.resolve({ ok: true }); };
  const p = panel({ isOwner: true }, { stamina: 20, stamina_current: 14 }, 'u1');
  p.nudge(-1); p.nudge(-1); p.nudge(-1);
  clearTimeout(p.play.timer);
  p.savePlay();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/campaigns/c1/entities/e1/fields');
  assert.equal(calls[0].opts.method, 'PUT');
  assert.deepEqual(calls[0].opts.body, { fields_patch: { stamina_current: 11 } });
  assert.equal(p.fields().stamina_current, 11);
  assert.equal(p.play.cur, null);
});

test('a refused save puts the saved number back and says so', async () => {
  globalThis.Chronicle.apiFetch = () => Promise.resolve({ ok: false, status: 403 });
  const p = panel({ isOwner: true }, { stamina: 20, stamina_current: 14 }, 'u1');
  p.nudge(1);
  clearTimeout(p.play.timer);
  p.savePlay();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(p.playStamina().cur, 14);
  assert.equal(p.said[0][1], 'error');
});

test('a press past a bound does nothing', () => {
  const p = panel({ isOwner: true }, { stamina: 20, stamina_current: 20 }, 'u1');
  p.nudge(1);
  assert.equal(p.play.cur, null);
  assert.equal(p.play.timer, null);
});

const OPTS = ['dazed', 'prone', 'bleeding'];

test('Change shows only when the server lists conditions for the player', () => {
  const without = panel({ isOwner: true }, { stamina: 9 }, 'u1');
  assert.ok(!without.playHtml().includes('data-sbx-cond-open'), 'no play block, no control');
  const p = panel({ isOwner: true }, { stamina: 9, conditions_json: '["prone"]' }, 'u1');
  p.condOptions = OPTS;
  assert.match(p.playHtml(), /data-sbx-cond-open aria-expanded="false"/);
  p.play.condOpen = true;
  const open = p.playHtml();
  assert.match(open, /data-sbx-cond="prone" aria-pressed="true"/);
  assert.match(open, /data-sbx-cond="dazed" aria-pressed="false"/);
});

test('the type’s play block gives the options; a block for someone else gives none', () => {
  const play = { edit: 'owner', kind: 'conditions', options: OPTS };
  assert.deepEqual(S.condOptions({ fields: [{ key: 'conditions_json', play }] }), OPTS);
  assert.deepEqual(S.condOptions({ fields: [{ key: 'conditions_json', play: { ...play, edit: 'gm' } }] }), []);
  assert.deepEqual(S.condOptions({ fields: [{ key: 'conditions_json' }] }), []);
  assert.deepEqual(S.condOptions(null), []);
});

test('a condition press saves the whole list once, dropping entries the server would refuse', async () => {
  const calls = [];
  globalThis.Chronicle.apiFetch = (url, opts) => { calls.push({ url, opts }); return Promise.resolve({ ok: true }); };
  const p = panel({ isOwner: true }, { stamina: 9, conditions_json: '["prone","winded"]' }, 'u1');
  p.condOptions = OPTS;
  p.toggleCondition('dazed');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/campaigns/c1/entities/e1/fields');
  assert.deepEqual(calls[0].opts.body, { fields_patch: { conditions_json: '["prone","dazed"]' } });
  p.toggleCondition('prone');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls[1].opts.body, { fields_patch: { conditions_json: '["dazed"]' } });
  p.toggleCondition('dead');
  assert.equal(calls.length, 2, 'a condition the server does not list is never sent');
});

test('a refused condition save puts the list back and says so', async () => {
  globalThis.Chronicle.apiFetch = () => Promise.resolve({ ok: false, status: 400 });
  const p = panel({ isOwner: true }, { stamina: 9, conditions_json: '["prone"]' }, 'u1');
  p.condOptions = OPTS;
  p.toggleCondition('dazed');
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(p.fields().conditions_json, '["prone"]');
  assert.equal(p.said.at(-1)[1], 'error');
});

const WOLF = {
  stamina: 20, level: 1, organization: 'retainer', role: 'harrier', might: 2,
  abilities_json: JSON.stringify([{ name: 'Bite', type: 'signature', power_roll: '+2', tier1: '3 damage', tier2: '5 damage', tier3: '7 damage' }]),
};

test('the page’s player gets roll buttons; another viewer does not', () => {
  const mine = S.html('Ash', WOLF, { roll: true });
  assert.match(mine, /data-sbx-roll="a0"/);
  assert.ok(!/data-sbx-ab=/.test(mine), 'roll buttons alone, no bestiary hover hooks');
  assert.ok(!/data-sbx-roll/.test(S.html('Ash', WOLF, {})));
});

test('a roll goes to the Table as the creature, as a plain power roll, and the panel names the ability and tier', async () => {
  const calls = [];
  globalThis.Chronicle.apiFetch = (url, opts) => {
    calls.push({ url, opts });
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ total: 15, dice: [{ value: 6, sides: 10 }, { value: 7, sides: 10 }] }) });
  };
  const p = panel({ isOwner: true }, WOLF, 'u1');
  p.rollAbility('a0');
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls[0].url, '/campaigns/c1/rolls');
  assert.deepEqual(calls[0].opts.body, { formula: '2d10+2', label: 'Power roll', mode: 'public', characterId: 'e1', critTags: ['main-action'] });
  assert.deepEqual(p.said.at(-1), ['Bite: Tier 2 · 15. In the Table’s log.', 'ok']);
});

const KINDS = {
  stamina: 20, level: 1, organization: 'retainer', role: 'harrier', might: 2,
  abilities_json: JSON.stringify([
    { name: 'Bite', type: 'signature', power_roll: '+2', tier1: '3', tier2: '5', tier3: '7' },
    { name: 'Slam', type: 'action', power_roll: '+2', tier1: '3', tier2: '5', tier3: '7' },
    { name: 'Lunge', type: 'maneuver', power_roll: '+2', tier1: '3', tier2: '5', tier3: '7' },
    { name: 'Riposte', type: 'triggered', power_roll: '+2', tier1: '3', tier2: '5', tier3: '7' },
  ]),
  villain_actions_json: JSON.stringify([{ name: 'Rend', power_roll: '+2', tier1: '3', tier2: '5', tier3: '7' }]),
};

test('only a main action sends the crit tag', async () => {
  for (const [key, tagged] of [['a0', true], ['a1', true], ['a2', false], ['a3', false], ['v0', false]]) {
    const calls = [];
    globalThis.Chronicle.apiFetch = (url, opts) => { calls.push(opts.body); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); };
    const p = panel({ isOwner: true }, KINDS, 'u1');
    p.rollAbility(key);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls.length, 1, key);
    assert.deepEqual(calls[0].critTags, tagged ? ['main-action'] : undefined, key);
  }
});

test('a critical hit says the creature takes another main action', async () => {
  const roll = (crit) => ({ total: 22, dice: [{ value: 10, sides: 10, crit }, { value: 10, sides: 10, crit }] });
  for (const [crit, said] of [['succ', 'Bite: Tier 3 · 22. In the Table’s log. Critical hit: Bite takes another main action now.'], ['', 'Bite: Tier 3 · 22. In the Table’s log.']]) {
    globalThis.Chronicle.apiFetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(roll(crit)) });
    const p = panel({ isOwner: true }, WOLF, 'u1');
    p.rollAbility('a0');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(p.said.at(-1), [said, 'ok']);
  }
});

test('a refused roll says the server’s reason', async () => {
  globalThis.Chronicle.apiFetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({ message: 'You don’t play this creature.' }) });
  const p = panel({ isOwner: true }, WOLF, 'u1');
  p.rollAbility('a0');
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(p.said.at(-1), ['You don’t play this creature.', 'error']);
});
