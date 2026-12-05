#!/usr/bin/env node
/**
 * "See the full picture" on the hero sheet opens the picture over the page
 * and never leaves it: no new tab, no navigation. Escape, the close button
 * and a click outside close it, and focus goes back to the portrait. Drawn
 * in a real Chromium; skips when playwright or the browser is missing.
 *
 * Run: `node --test tools/test-character-sheet-picview.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let pw = null;
try { pw = require('playwright'); } catch (e) { /* skipped below */ }
const SRC = readFileSync(new URL('../widgets/character-sheet.js', import.meta.url), 'utf8');
const PIC = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#8a2f2f"/></svg>');

test('the full picture opens over the page and closes back to the portrait', { skip: !pw && 'playwright not installed' }, async (t) => {
  const browser = await pw.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The sheet injects its styles when it mounts; this page carries the one
  // rule a click outside the picture depends on.
  await page.setContent('<style>.ds-picview{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px}.ds-picview-img{max-width:50%;max-height:50%}</style><button id="portrait">portrait</button>');
  await page.evaluate(() => {
    window.module = { exports: {} };
    window.Chronicle = { register() {}, escapeHtml: (s) => String(s) };
    window.opened = [];
    window.open = (u) => { window.opened.push(u); };
  });
  await page.addScriptTag({ content: SRC });
  const start = page.url();
  for (const how of ['Escape', 'button', 'outside']) {
    await page.evaluate((src) => window.module.exports.showPicture(src, 'Bren <b>', document.getElementById('portrait')), PIC);
    const v = await page.evaluate(() => {
      const d = document.querySelector('.ds-picview');
      return d && { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), label: d.getAttribute('aria-label'), img: !!d.querySelector('img.ds-picview-img'), focus: document.activeElement.className };
    });
    assert.deepEqual(v, { role: 'dialog', modal: 'true', label: 'Bren <b>, full picture', img: true, focus: 'ds-picview-x' }, how);
    if (how === 'Escape') await page.keyboard.press('Escape');
    else if (how === 'button') await page.click('.ds-picview-x');
    else await page.mouse.click(5, 5);
    assert.equal(await page.evaluate(() => !!document.querySelector('.ds-picview')), false, `${how} did not close it`);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'portrait', `${how}: focus did not come back`);
  }
  assert.equal(page.url(), start, 'the page navigated');
  assert.deepEqual(await page.evaluate(() => window.opened), [], 'a new tab was opened');
  assert.deepEqual(errors, []);
});

test('no portrait path opens a new tab', () => {
  assert.ok(!/window\.open\(/.test(SRC), 'the sheet still calls window.open');
});
