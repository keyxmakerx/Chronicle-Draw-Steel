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
globalThis.MonsterParty = require('../widgets/monster-party.js');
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
