#!/usr/bin/env node
/**
 * The hero's portrait: it draws the page picture (image_path), falling back
 * to the Foundry token art, then to the tag stand-in. For a viewer the host lets change the picture,
 * clicking a set picture opens a menu (see it full size, change it, make its
 * token) and an empty one opens the picker. Anyone else gets the art full
 * size, and an empty portrait does nothing for them.
 *
 * Run: `node --test tools/test-character-sheet-portrait.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { makeChronicle } from './_xss-harness.mjs';

globalThis.window = { Chronicle: makeChronicle() };
const require = createRequire(import.meta.url);
const cs = require('../widgets/character-sheet.js');

const MEDIA = '0b7c2e9a-1d2f-4a3b-8c4d-5e6f7a8b9c0d';

test('portraitSrc: the page picture wins, then the token art', () => {
  const cases = [
    { name: 'bare media id', data: { imagePath: MEDIA, fields: { portrait_url: 'worlds/x/token.png' } }, want: '/media/' + MEDIA },
    { name: 'dated path', data: { imagePath: '2026/03/' + MEDIA.toUpperCase() + '.jpg', fields: {} }, want: '/media/' + MEDIA },
    { name: 'no picture: token art', data: { imagePath: '', fields: { portrait_url: '/art/bren.png' } }, want: '/art/bren.png' },
    { name: 'neither', data: { fields: {} }, want: '' },
    { name: 'no art: the tag stand-in', data: { imagePath: '', standInPath: MEDIA, fields: {} }, want: '/media/' + MEDIA },
    { name: 'token art beats the stand-in', data: { standInPath: MEDIA, fields: { portrait_url: '/art/bren.png' } }, want: '/art/bren.png' },
    { name: 'a stand-in that is not a media id is dropped', data: { standInPath: 'javascript:alert(1)', fields: {} }, want: '' },
    { name: 'a picture that is not a media id falls back', data: { imagePath: 'javascript:alert(1)', fields: {} }, want: '' },
  ];
  for (const c of cases) assert.equal(cs.portraitSrc(c.data), c.want, c.name);
});

// Each role as the host reports it: the hero's owner and the Director team
// may change the picture; another player and a visitor may not.
const ROLES = [
  { who: 'claimed owner', canChangeImage: true },
  { who: 'Director', canChangeImage: true },
  { who: 'another player', canChangeImage: false },
  { who: 'visitor', canChangeImage: false },
];

for (const draw of [
  { name: 'band', html: (d) => cs.rIdentity({}, d) },
  { name: 'paper sheet', html: (d) => cs.paperSheetHtml(d).match(/<header class="sh-top[^"]*">([^]*?)<\/header>/)[1] },
]) {
  for (const r of ROLES) {
    test(`${draw.name}, ${r.who}: what a portrait click does`, () => {
      globalThis.window.Chronicle.sheetMotion = draw.name === 'paper sheet' ? {} : undefined;
      const base = { name: 'Bren', canChangeImage: r.canChangeImage, fields: { class: 'Tactician', level: 1 } };
      const set = draw.html(Object.assign({}, base, { imagePath: MEDIA }));
      const portrait = set.match(/<img[^>]*data-cs-portrait[^>]*>/);
      assert.ok(portrait, 'the page picture is drawn');
      assert.ok(portrait[0].includes('src="/media/' + MEDIA + '"'));
      // Someone who may change a picture that is there gets the menu (full
      // picture, change, token), so they can see it full size too.
      assert.equal(/data-cs-portrait-menu="\/media\//.test(portrait[0]), r.canChangeImage, 'the menu only when allowed');
      assert.ok(/aria-haspopup="menu"/.test(portrait[0]) === r.canChangeImage, 'the menu says it is one');
      assert.ok(!/data-cs-change-image/.test(portrait[0]), 'a set picture never opens the picker straight away');
      assert.equal(/data-cs-portrait-view=/.test(portrait[0]), !r.canChangeImage, 'otherwise opens the art full size');

      const empty = draw.html(base);
      const ph = empty.match(/<(?:div|span)[^>]*data-cs-portrait[^>]*>/)[0];
      assert.equal(/data-cs-change-image/.test(ph), r.canChangeImage, 'an empty portrait opens the picker only when allowed');
      if (!r.canChangeImage) {
        assert.ok(!/data-cs-portrait-view/.test(ph), 'an empty portrait opens nothing for anyone else');
        assert.ok(!/tabindex/.test(ph), 'an empty portrait is not focusable for anyone else');
      }
    });
  }
}

// Where Chronicle has the Editor, it is the way to change the picture: a plain
// Editor tab on the portrait and no menu, no change-picture words.
for (const draw of [
  { name: 'band', html: (d) => cs.rIdentity({}, d) },
  { name: 'paper sheet', html: (d) => cs.paperSheetHtml(d).match(/<header class="sh-top[^"]*">([^]*?)<\/header>/)[1] },
]) {
  for (const r of ROLES) {
    for (const stage of [true, false]) {
      test(`${draw.name}, ${r.who}, ${stage ? 'with' : 'without'} the Editor: tab or old menu`, () => {
        const C = globalThis.window.Chronicle;
        const prior = C.heroStage;
        C.heroStage = stage ? { open() {} } : undefined;
        C.sheetMotion = draw.name === 'paper sheet' ? {} : undefined;
        try {
          const data = { name: 'Bren', canChangeImage: r.canChangeImage, campaignId: 'c1', entityId: 'e1', imagePath: MEDIA, fields: { class: 'Tactician', level: 1 } };
          const html = draw.html(data);
          const tab = /<button[^>]*class="cs-edtab"[^>]*data-cs-hero-editor/.test(html);
          const portrait = html.match(/<img[^>]*data-cs-portrait[^>]*>/)[0];
          const editor = stage && r.canChangeImage;
          assert.equal(tab, editor, 'the Editor tab only with the Editor and the right to change');
          assert.equal(/data-cs-portrait-menu/.test(portrait), !editor && r.canChangeImage, 'the old menu only without the Editor');
          assert.equal(/data-cs-portrait-view=/.test(portrait), !r.canChangeImage, 'a viewer still sees the full size');
          if (editor) {
            assert.ok(/aria-label="Open the editor for Bren: token, picture and effects"/.test(html));
            assert.ok(!/Change picture/.test(html) && !/data-cs-change-image/.test(html));
            assert.ok(/cs-notoken/.test(html), 'the no-token mark stays');
            assert.ok(!/role="button"/.test(portrait), 'the picture itself is no longer a control');
          }
          if (draw.name === 'paper sheet') {
            // The paper styles draw no portrait, so their quiet word is the way in.
            const whole = cs.paperSheetHtml(data);
            assert.equal(/<button[^>]*class="sh-idpick sh-fq" data-cs-hero-editor[^>]*>Editor<\/button>/.test(whole), editor, 'paper styles: the Editor word');
            assert.equal(/class="sh-idpick sh-fq" data-cs-change-image/.test(whole), !editor && r.canChangeImage, 'paper styles: Change picture only without the Editor');
          }
          const none = draw.html(Object.assign({}, data, { imagePath: '' }));
          assert.ok(!/cs-edtab/.test(none), 'no picture: no Editor tab');
          assert.equal(/data-cs-change-image/.test(none), r.canChangeImage, 'no picture: the picker opens on click');
        } finally { C.heroStage = prior; }
      });
    }
  }
}

// Drawn in a real Chromium, because what shows is decided by container
// queries; skips when playwright is missing.
let pw = null;
try { pw = require('playwright'); } catch (e) { /* skipped below */ }

test('the quiet look shows the portrait and its Editor tab at every width', { skip: !pw && 'playwright not installed' }, async (t) => {
  const C = globalThis.window.Chronicle, before = { stage: C.heroStage, motion: C.sheetMotion };
  C.heroStage = { open() {} };
  C.sheetMotion = {};
  const browser = await pw.chromium.launch();
  t.after(async () => { C.heroStage = before.stage; C.sheetMotion = before.motion; await browser.close(); });
  const own = { name: 'Bren', canChangeImage: true, campaignId: 'c1', entityId: 'e1', imagePath: MEDIA, fields: { class: 'Elementalist', subclass: 'Fire', level: 1 } };
  const viewer = Object.assign({}, own, { canChangeImage: false });
  const noArt = (d) => Object.assign({}, d, { imagePath: '' });
  const page = await browser.newPage();
  const see = async (data, width, style) => {
    await page.setViewportSize({ width, height: 800 });
    await page.setContent('<style>body{margin:0}' + cs.dashCss().join('\n') + '</style>' + cs.paperSheetHtml(data).replace('data-sheet>', `data-sheet data-sheet-style="${style || 'modern'}">`));
    return page.evaluate(() => {
      const shown = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).length;
      const box = document.querySelector('.sh-top .sh-port').getBoundingClientRect();
      return { frame: box.width >= 100 && box.height >= 100, tab: shown('.cs-edtab'), word: shown('.sh-idpick[data-cs-hero-editor]') };
    });
  };
  for (const w of [360, 390, 768, 819, 820, 1360]) {
    assert.deepEqual(await see(own, w), { frame: true, tab: 1, word: 0 }, `the owner at ${w}px`);
    assert.equal((await see(viewer, w)).frame, true, `another player at ${w}px`);
  }
  assert.equal((await see(noArt(own), 390)).frame, true, 'no picture: whoever may add one gets the frame to press');
  assert.equal((await see(noArt(viewer), 390)).frame, false, 'no picture: nobody else gets an empty frame on a phone');
  const paper = await see(own, 390, 'parchment');
  assert.deepEqual([paper.frame, paper.word], [false, 1], 'a paper style keeps its face, with the word as the way in');
});

// Chronicle hands over the picture of the hero's class, for a hero with none.
const FURY = { url: '/campaigns/c/systems/drawsteel/pictures/fury.webp', small: '/s.webp', motion: { sparks: 1 } };
const paper = (d) => cs.paperSheetHtml(d).match(/<header class="sh-top[^"]*">([^]*?)<\/header>/)[1];

test('the class picture comes last, and is taken only as Chronicle wrote it', () => {
  assert.equal(cs.portraitSrc({ classPicture: FURY, fields: {} }), FURY.url);
  assert.equal(cs.portraitSrc({ classPicture: FURY, standInPath: MEDIA, fields: {} }), '/media/' + MEDIA);
  assert.deepEqual(cs.readPicture(JSON.stringify(FURY)), FURY);
  for (const bad of ['', undefined, '{', '[]', '{"url":5}']) assert.equal(cs.readPicture(bad), null);
  assert.equal(cs.portraitSrc({ classPicture: { url: 'javascript:alert(1)' }, fields: {} }), '');
  assert.ok(paper({ name: 'Ada', classPicture: FURY, fields: { class: 'Fury' } }).includes('fury.webp'));
});

test('only the class picture moves', () => {
  const mounted = [], attrs = {};
  const el = { querySelector: () => ({ setAttribute: (k, v) => { attrs[k] = v; } }) };
  globalThis.window.Chronicle.mountWidget = (b) => mounted.push(b);
  cs.movePortrait(el, { classPicture: FURY, imagePath: MEDIA, fields: {} });
  cs.movePortrait(el, { fields: {} });
  assert.equal(mounted.length, 0);
  cs.movePortrait(el, { classPicture: FURY, fields: {} });
  assert.equal(mounted.length, 1);
  assert.equal(attrs['data-widget'], 'hero-portrait');
  assert.deepEqual(JSON.parse(attrs['data-picture']), FURY);
  delete globalThis.window.Chronicle.mountWidget;
});

test('in the hero creator the sheet leaves the picture to the hero above it', () => {
  assert.doesNotMatch(paper({ name: 'Ada', inCreator: true, classPicture: FURY, fields: { class: 'Fury' } }), /sh-dport|fury\.webp/);
});

