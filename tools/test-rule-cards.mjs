#!/usr/bin/env node
/**
 * The rule card and Rules at hand: a rule opens as one line, the whole rule is
 * one press away, and a stat block's drawer lists only the rules it uses.
 *
 * Run: `node --test tools/test-rule-cards.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const RefRenderer = require('../widgets/reference-renderer.js');
require('../widgets/monster-engine.js');
const S = require('../widgets/statblock-renderer.js');

const GLOSSARY = JSON.parse(readFileSync(new URL('../data/rules-glossary.json', import.meta.url), 'utf8'));

function realRef() {
  const r = new RefRenderer('', '');
  const map = Object.create(null);
  for (const e of GLOSSARY) map[e.slug] = e;
  map.charge = map.charge || { slug: 'charge', name: 'Charge', properties: { category: 'keyword' } };
  r._glossary = map;
  r._loaded = true;
  return r;
}

// ── The data: one line, then the whole rule ──────────────────────────────

test('every combat rule has a one-line form, not a paragraph', () => {
  const r = realRef();
  for (const e of GLOSSARY) {
    if (e.properties.category === 'subclass') continue;
    const s = r.shortOf(e);
    assert.ok(s.length > 0 && s.length <= 160, e.slug + ' opens with ' + s.length + ' characters');
  }
});

test('the rules the review found missing are written, with the page they come from', () => {
  const bySlug = new Map(GLOSSARY.map((e) => [e.slug, e]));
  for (const slug of ['damage-type', 'ending-combat', 'objective', 'unconscious', 'high-ground', 'line-of-effect',
    'grab', 'escape-grab', 'knockback', 'charge', 'signature-ability', 'aura', 'burst', 'cube', 'line', 'wall', 'distance', 'opportunity-attack']) {
    const e = bySlug.get(slug);
    assert.ok(e, slug + ' is missing');
    assert.match(e.source, /^Draw Steel Heroes Book, p\. \d+ \(mcdm\.heroes\.v1\)$/, slug + ' cites its page');
    assert.ok(e.description.length > e.summary.length, slug + ' has more than its one line');
  }
});

test('potency names all five characteristics', () => {
  const p = GLOSSARY.find((e) => e.slug === 'potency');
  for (const c of ['Might', 'Agility', 'Reason', 'Intuition', 'Presence']) assert.match(p.description, new RegExp(c));
});

test('slugs stay unique', () => {
  const seen = new Set();
  for (const e of GLOSSARY) { assert.ok(!seen.has(e.slug), 'duplicate ' + e.slug); seen.add(e.slug); }
});

// ── The card ─────────────────────────────────────────────────────────────

test('a card opens with the one line and offers More; More unfolds the whole rule with Less', () => {
  const r = realRef();
  const short = r.cardContent('grabbed');
  assert.equal(short.title, 'Grabbed');
  assert.equal(short.kind, 'Condition');
  assert.match(short.extraHTML, /class="dsr-short">Speed 0\./);
  assert.match(short.extraHTML, /data-dsr-more="grabbed">More</);
  assert.ok(!/dsr-full/.test(short.extraHTML));
  const full = r.cardContent('grabbed', { full: true });
  assert.match(full.extraHTML, /class="dsr-full"/);
  assert.match(full.extraHTML, /data-dsr-less="grabbed">Less</);
  assert.match(full.extraHTML, /data-ref-id="knockback"/, 'a rule word inside the whole rule opens the next card');
  assert.ok(!/data-ref-id="grabbed"/.test(full.extraHTML), 'the rule does not link to itself');
});

test('a card opened from inside another shows the way back and links nothing further', () => {
  const r = realRef();
  const child = r.cardContent('knockback', { from: 'grabbed' });
  assert.match(child.extraHTML, /data-dsr-back="grabbed">‹ Grabbed</);
  const childFull = r.cardContent('knockback', { full: true, from: 'grabbed' });
  assert.ok(!/class="ds-ref/.test(childFull.extraHTML), 'two cards deep at most');
});

test('a rule with nothing more than its line has no More', () => {
  const r = realRef();
  r._glossary.tiny = { slug: 'tiny', name: 'Tiny', summary: 'Just this.', description: 'Just this.', properties: { category: 'combat' } };
  assert.ok(!/data-dsr-more/.test(r.cardContent('tiny').extraHTML));
});

test('the card escapes what the glossary says', () => {
  const r = realRef();
  r._glossary.bad = { slug: 'bad', name: '<b>x', summary: '<img src=x onerror=alert(1)>', description: '<script>alert(1)</script>\n\nok', properties: { category: 'combat' } };
  const a = r.cardContent('bad'), b = r.cardContent('bad', { full: true });
  assert.ok(!/<img|<script/i.test(a.extraHTML + b.extraHTML));
  assert.ok(!/<img/i.test(r.cardContent('bad', { say: '"><img>' }).extraHTML), 'a use-specific line is escaped too');
});

test('a use-specific line replaces the general one', () => {
  const r = realRef();
  const c = r.cardContent('potency', { say: 'Lands only if the target’s Might is below 2.' });
  assert.match(c.extraHTML, /Might is below 2\./);
  assert.equal(c.text, 'Lands only if the target’s Might is below 2.');
});

test('without Chronicle’s hover card the cards stay off and the CSS tip is the fallback', () => {
  assert.equal(realRef().bindCards({ classList: { add() {} } }), null);
});

test('rule words can be reached by keyboard', () => {
  const r = realRef();
  assert.match(r.renderText('{@condition grabbed}'), /tabindex="0"/);
  assert.match(r.scanText('the target is grabbed'), /tabindex="0" data-ref-id="grabbed"/);
});

// ── The stat block ───────────────────────────────────────────────────────

const brawler = () => ({
  level: 1, organization: 'Platoon', role: 'Brute', ev: 6, size: '1M', stamina: 40, winded: 20, speed: 5, stability: 0,
  might: 2, agility: 1, reason: 0, intuition: 0, presence: 0, free_strike: '4 damage', immunities: 'Corruption 1, psychic 1',
  abilities_json: JSON.stringify([
    { name: 'Haymaker', type: 'signature', keywords: ['Melee', 'Strike', 'Weapon'], distance: 'Melee 1', target: 'One creature', power_roll: '2d10 + 2',
      tier1: '6 damage', tier2: '9 damage', tier3: '12 damage; M < 2 grabbed and a bane on the Escape Grab maneuver' },
    { name: 'Throw (1 Malice)', type: 'maneuver', keywords: ['Melee'], distance: 'Melee 1', target: 'One creature', effect: 'The brawler pushes the target up to 5 squares.' },
    { name: 'Roar', type: 'action', keywords: ['Area'], distance: '3 burst', target: 'Each enemy', effect: 'A < 1 frightened.' },
  ]),
});

test('the stat block lights its shorthand: potency, Malice, kinds of action, shapes and prose rules', () => {
  const html = S.html('Brawler', brawler(), { ref: realRef() });
  assert.match(html, /data-ref-id="potency" data-ref-say="Lands only if the target’s Might is below 2\."[^>]*>M &lt; 2</);
  assert.match(html, /data-ref-id="malice" data-ref-say="Costs the Director 1 Malice\."[^>]*>1 Malice</);
  assert.match(html, /data-ref-id="signature-ability"[^>]*>Signature</);
  assert.match(html, /data-ref-id="maneuver"[^>]*>Maneuver</);
  assert.match(html, /data-ref-id="burst"[^>]*>burst</);
  assert.match(html, /data-ref-id="escape-grab"[^>]*>Escape Grab</);
  assert.match(html, /data-ref-id="push"[^>]*>pushes</);
  assert.match(html, /data-ref-id="damage-immunity"[^>]*>Immunities</);
  assert.match(html, /data-ref-id="charge"|data-ref-id="area"/);
});

test('a lit word never lands inside another rule word or its attributes', () => {
  const r = realRef();
  const out = S.marks('<span class="ds-ref" data-ref-tip="M &lt; 2 pushes">M &lt; 2</span> then M &lt; 3', r);
  assert.equal((out.match(/data-ref-id="potency"/g) || []).length, 1);
  assert.match(out, /data-ref-tip="M &lt; 2 pushes">M &lt; 2<\/span> then <span/);
});

test('without a glossary the stat block is plain text', () => {
  const html = S.html('Brawler', brawler(), {});
  assert.ok(!/ds-ref/.test(html));
});

test('Rules at hand lists the rules this creature uses, once each, in order, without the everyday ones', () => {
  const r = realRef();
  const items = S.rulesAtHand(S.html('Brawler', brawler(), { ref: r }), r);
  const names = items.map((i) => i.name);
  for (const n of ['M < 2', 'Grabbed', '1 Malice', 'Signature Ability', 'Damage Immunity', 'Escape Grab', 'A < 1', 'Frightened']) assert.ok(names.includes(n), n + ' missing: ' + names.join(', '));
  for (const n of ['Size', 'Speed', 'Stability', 'Free Strike', 'Melee', 'Distance']) assert.ok(!names.includes(n), n + ' listed');
  assert.equal(new Set(names).size, names.length, 'once each');
  assert.ok(names.indexOf('Damage Immunity') < names.indexOf('M < 2'), 'in the order the block uses them');
  const m = items.find((i) => i.name === '1 Malice');
  assert.equal(m.kind, 'Director’s resource');
  assert.equal(m.line, 'Costs the Director 1 Malice.');
});

test('the drawer is a tab and a hidden drawer until opened, and a pressed line unfolds', () => {
  const r = realRef();
  const items = S.rulesAtHand(S.html('Brawler', brawler(), { ref: r }), r);
  const shut = S.rahHtml(items, 'Brawler', false, {}, 'e1');
  assert.match(shut, /class="sbx-rah-tab" data-sbx-act="rah" aria-expanded="false" aria-controls="sbx-rah-e1">Rules at hand</);
  assert.match(shut, /id="sbx-rah-e1" aria-label="Rules at hand" hidden>/);
  assert.match(shut, /Rules at hand · Brawler’s turn/);
  const open = S.rahHtml(items, 'Brawler', true, { 'grabbed|Grabbed': true }, 'e1');
  assert.ok(!/ hidden>/.test(open));
  assert.match(open, /data-sbx-rah-row="grabbed\|Grabbed" aria-expanded="true"/);
  assert.match(open, /class="sbx-rah-full"[^>]*><p>A creature who is grabbed has speed 0/);
  assert.equal(S.rahHtml([], 'X', true, {}, 'e1'), '', 'no rules, no tab');
});

test('the drawer escapes a creature name and rule text', () => {
  const items = [{ id: 'x', name: '<img>', kind: 'rule', line: '<script>', full: '<b>more</b>' }];
  const h = S.rahHtml(items, '<svg onload=1>', true, { 'x|<img>': true }, '"e');
  assert.ok(!/<img|<script|<svg|<b>more/.test(h));
  assert.ok(!/id="sbx-rah-"e"/.test(h), 'the id stays inside its attribute');
});
