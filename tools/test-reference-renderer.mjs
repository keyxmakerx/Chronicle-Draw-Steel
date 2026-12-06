#!/usr/bin/env node
/**
 * XSS regression tests for widgets/reference-renderer.js.
 *
 * The resolved glossary label (entry.name) must be escaped before insertion
 * into HTML element content: unescaped, a malicious glossary entry can inject
 * script into every renderer resolving a {@category term} token (statblock,
 * character sheet, bestiary). scanText must also not pass the glossary
 * description as a String.replace *replacement* string, where a `$1`/`$&`
 * would be interpreted as a replacement pattern.
 *
 * Run: `node --test tools/test-reference-renderer.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RefRenderer = require('../widgets/reference-renderer.js');

// Build a renderer with an injected glossary (bypasses the async load()).
function makeRenderer(glossary) {
  const r = new RefRenderer('', '');
  r._glossary = glossary;
  r._loaded = true;
  return r;
}

const XSS = '<img src=x onerror=alert(document.cookie)>';

// ── H-6: unescaped glossary label ─────────────────────────────────────────
test('H-6: renderText escapes a malicious glossary label (entry.name)', () => {
  const r = makeRenderer({ foo: { slug: 'foo', name: XSS, description: 'a benign tip' } });
  const out = r.renderText('{@condition foo}');
  assert.ok(!/<img/i.test(out), 'raw <img must not survive into the rendered label');
  assert.ok(/&lt;img/.test(out), 'the label must be HTML-escaped');
});

test('H-6: a display override (already-escaped caller text) still renders verbatim', () => {
  // Benign-content invariant: {@cat term|Label} shows "Label" unchanged.
  const r = makeRenderer({ taunted: { slug: 'taunted', name: 'Taunted', description: 'd' } });
  const out = r.renderText('{@condition taunted|taunts}');
  assert.ok(/>taunts</.test(out), 'display override text must render unchanged');
});

test('H-6: a benign glossary name renders unchanged (no double-escaping)', () => {
  const r = makeRenderer({ prone: { slug: 'prone', name: 'Prone', description: 'd' } });
  const out = r.renderText('{@condition prone}');
  assert.ok(/>Prone</.test(out), 'benign label must render exactly');
});

// ── L-5: scanText $-replacement quirk ─────────────────────────────────────
test('L-5: scanText treats a $-sequence in the description literally', () => {
  const r = makeRenderer({
    slowed: { slug: 'slowed', name: 'Slowed', category: 'condition', description: 'Costs $1 extra' }
  });
  const out = r.scanText('The target is Slowed now');
  assert.ok(/data-ref-tip="Costs \$1 extra"/.test(out),
    'the $1 in the description must be preserved literally, not treated as a capture-group ref');
});

test('a term named like an Object method finds no glossary entry', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ json: async () => [{ slug: 'prone', name: 'Prone', description: 'd' }] });
  try {
    const r = new RefRenderer('/pkg/', '');
    await r.load();
    for (const term of ['constructor', 'toString', '__proto__']) {
      const out = r.renderText('{@condition ' + term + '}');
      assert.ok(!/Object|function/.test(out), term + ' must not resolve to a prototype member: ' + out);
    }
    assert.ok(/>Prone</.test(r.renderText('{@condition prone}')));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('rule terms share the accent link shade; no per-category hue, and no fixed red', () => {
  let css = '';
  const prev = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, set textContent(v) { css = v; } }), head: { appendChild() {} } };
  try { makeRenderer([]).injectStyles(); } finally { globalThis.document = prev; }
  assert.ok(css.includes('.ds-ref { color: var(--color-accent-link,'), css);
  for (const cat of ['condition', 'movement', 'duration', 'resource', 'action', 'combat']) {
    assert.ok(!css.includes('.ds-ref--' + cat), cat + ' has its own colour');
  }
  assert.ok(!/color: #/.test(css.replace(/background[^;]*;|\.ds-ref\[data-ref-tip\]:hover::after[\s\S]*?\}/g, '')), 'a fixed hex text colour outside the tooltip');
});

// ── scanText works on text between tags only ──────────────────────────────
test('scanText never lands inside a ds-ref span or its tooltip attribute', () => {
  const r = makeRenderer({
    prone: { slug: 'prone', name: 'Prone', description: 'A prone creature is flat. Also taunted > bane.', properties: { category: 'condition' } },
    taunted: { slug: 'taunted', name: 'Taunted', description: 'd', properties: { category: 'condition' } }
  });
  const marked = r.renderText('if they are {@condition prone} and taunted, stand up');
  const out = r.scanText(marked);
  assert.equal((out.match(/data-ref-id="prone"/g) || []).length, 1, 'the marker stays one span');
  assert.equal((out.match(/<span class="ds-ref/g) || []).length, 2, 'only the bare taunted word gains a span');
  assert.ok(/data-ref-tip="A prone creature is flat\. Also taunted > bane\."/.test(out), 'tooltip text is untouched');
  assert.equal(r.scanText(out), out, 'scanning twice changes nothing');
});

test('scanText skips a term the marker pass already rendered', () => {
  const r = makeRenderer({ prone: { slug: 'prone', name: 'Prone', description: 'd', properties: { category: 'condition' } } });
  const out = r.scanText(r.renderText('{@condition prone} then prone again'));
  assert.equal((out.match(/<span class="ds-ref/g) || []).length, 1);
});
