#!/usr/bin/env node
/**
 * The data-route contract for every widget that loads a data/*.json file.
 *
 * Chronicle serves packaged data at exactly one route (SystemDataAPI):
 *
 *     GET /campaigns/:id/systems/drawsteel/data/<file>.json
 *
 * Its extension-asset route (ServeAsset) only allowlists
 * .svg .png .webp .jpg .jpeg .css .js (400s on .json) and resolves under the
 * EXTENSIONS directory, not SYSTEM packages — so any widget fetching under
 * `extensions/drawsteel/assets/` or `/api/v1/campaigns/:id/extensions/...`
 * hits a route that does not exist. That failure is silent: it looks like a
 * server problem, not a client bug, and no other test catches it.
 *
 * Run: `node --test tools/test-widget-data-routes.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const W = (f) => join(HERE, '..', 'widgets', f);

// Every widget that reads a packaged data file or the glossary.
const DATA_WIDGETS = [
  'rulebook-frontpage.js',
  'monster-builder.js',
  'bestiary-browser.js',
  'statblock-renderer.js',
  'character-sheet.js',
  'reference-renderer.js',
  'negotiation-tracker.js',
  'class-fights.js',
];

// Strip comments so the prose explaining the dead route cannot trip the guard
// that forbids it. Walks the source rather than using two regexes: these
// files contain the literal text `data/*.json` inside strings too, and a
// naive `/*` match inside it would open a block comment that swallows real
// code up to the next `*/`. String literals are tracked so that doesn't
// happen.
//
// Regex literals ARE tracked, imperfectly but conservatively: after a
// character that can end an expression (identifier, ')', ']', quote), a '/'
// is division; anywhere else it opens a regex literal, copied through
// verbatim honouring escapes and classes — otherwise something like
// `.replace(/"/g, '&quot;')` desyncs the walker into phantom string mode.
// The self-test below pins it.
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      // Copy the whole string literal through, honouring escapes.
      const quote = c;
      out += c;
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        out += src[i];
        if (src[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '/') {
      // Division or regex? Look back at the last significant character.
      let j = out.length - 1;
      while (j >= 0 && /\s/.test(out[j])) j--;
      const prev = j >= 0 ? out[j] : '';
      const isDivision = /[\w)\]'"`]/.test(prev);
      if (!isDivision) {
        // Regex literal: copy through, honouring escapes and char classes.
        out += c;
        i++;
        let inClass = false;
        while (i < src.length) {
          if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
          out += src[i];
          if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          else if (src[i] === '/' && !inClass) { i++; break; }
          i++;
        }
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

test('stripComments survives a regex literal containing a quote', () => {
  const sample = `var x = s.replace(/"/g, '&quot;');\nvar MARKER_AFTER_REGEX = 1; // gone\nvar y = '/extensions/kept-in-string/';`;
  const out = stripComments(sample);
  assert.ok(out.includes('MARKER_AFTER_REGEX'),
    'code after a quote-bearing regex literal was swallowed — the walker desynced');
  assert.ok(!out.includes('// gone'), 'line comments must still strip');
  assert.ok(out.includes('/extensions/kept-in-string/'),
    'string contents must survive (the guard reads them)');
});

test('no widget builds a URL under the dead extension-asset path', () => {
  for (const f of DATA_WIDGETS) {
    const code = stripComments(readFileSync(W(f), 'utf8'));
    assert.ok(
      !code.includes('extensions/drawsteel/assets'),
      `${f} builds a URL under /extensions/drawsteel/assets/. Chronicle has no ` +
      `such route for .json: the /api/v1/... form does not exist, and the real ` +
      `extension-asset route refuses .json and looks in the extensions dir ` +
      `while this package installs as a system package. Use ` +
      `/campaigns/:id/systems/drawsteel/data/<file>.json instead.`);
  }
});

test('every data fetch uses the systems route Chronicle actually serves', () => {
  // Not just "mentions the path": the URL must be BUILT campaign-first, as
  // '/campaigns/' + <id> + '/systems/drawsteel/data/<file>'. A repoint to a
  // plausible sibling ('/api/v1/campaigns/:id/systems/...' does not exist
  // either) would keep a loose substring check green while every fetch 404s.
  const buildRe = /'\/campaigns\/'\s*\+\s*encodeURIComponent\([^)]+\)\s*\+\s*'\/systems\/drawsteel\/data\/'/;
  for (const f of ['rulebook-frontpage.js', 'statblock-renderer.js']) {
    const code = stripComments(readFileSync(W(f), 'utf8'));
    assert.match(code, buildRe,
      `${f} no longer builds '/campaigns/' + encodeURIComponent(id) + '/systems/drawsteel/data/'`);
    assert.ok(!/['"]\/api\/v1\/campaigns\/['"]?\s*\+[^;]*systems\/drawsteel\/data/.test(code),
      `${f} prefixes the systems data route with /api/v1, which has no route behind it`);
  }
  // character-sheet builds its one data URL inline with a plain campaignId.
  const cs = stripComments(readFileSync(W('character-sheet.js'), 'utf8'));
  assert.ok(cs.includes("'/systems/drawsteel/data/skills.json'"),
    'character-sheet.js no longer builds the systems data route');
  assert.ok(!cs.includes("+ 'data/skills.json'"),
    "character-sheet.js regrew the base + 'data/skills.json' fallback, which has no route behind it");
});

test('the stat block loads its templates over the systems route, and fetches nothing without a campaign', async () => {
  // The builder and the bestiary read organization and role templates through
  // DrawSteelStatblock.loadRefs, so this is the one place they are fetched.
  const seen = [];
  const sandbox = {
    console,
    Chronicle: {
      register: () => {},
      apiFetch: (url) => {
        seen.push(url);
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      },
    },
  };
  vm.runInNewContext(readFileSync(W('statblock-renderer.js'), 'utf8') + '\n;globalThis.__S = DrawSteelStatblock;', sandbox);
  const S = sandbox.__S;
  await S.loadRefs('camp-1');
  assert.deepEqual(seen.sort(), [
    '/campaigns/camp-1/systems/drawsteel/data/organization-templates.json',
    '/campaigns/camp-1/systems/drawsteel/data/role-templates.json',
  ]);

  // Without a campaign id there is no route: no fetch, and empty templates,
  // which leave every provenance mark off rather than guessing.
  seen.length = 0;
  const empty = await S.loadRefs('');
  assert.deepEqual(seen, []);
  assert.deepEqual(JSON.parse(JSON.stringify(empty)), { orgs: [], roles: [] });
});

test('the reference renderer loads the glossary over the systems route', async () => {
  const sandbox = { console };
  vm.runInNewContext(
    readFileSync(W('reference-renderer.js'), 'utf8') + '\n;globalThis.__R = DrawSteelRefRenderer;',
    sandbox);
  const R = sandbox.__R;

  const seen = [];
  sandbox.Chronicle = {
    apiFetch: (url) => { seen.push(url); return Promise.resolve({ json: () => Promise.resolve([]) }); },
  };
  // The renderer reads Chronicle from its own scope, so install it there.
  vm.runInNewContext('globalThis.Chronicle = C;', Object.assign(sandbox, { C: sandbox.Chronicle }));

  const ref = new R('', 'camp-2');
  await ref.load();
  // The ability keywords come second, from the package data route, so every
  // keyword on a stat block has a card.
  assert.deepEqual(seen, ['/campaigns/camp-2/systems/drawsteel/rules-glossary', '/campaigns/camp-2/systems/drawsteel/data/ability-keywords.json']);
});

test('with neither a campaign id nor a base path the renderer degrades, it does not guess', async () => {
  const sandbox = { console };
  vm.runInNewContext(
    readFileSync(W('reference-renderer.js'), 'utf8') + '\n;globalThis.__R = DrawSteelRefRenderer;',
    sandbox);
  const R = sandbox.__R;

  let fetched = false;
  vm.runInNewContext('globalThis.fetch = function () { globalThis.__f = true; };', sandbox);

  const ref = new R('', '');
  await ref.load();
  fetched = sandbox.__f === true;
  assert.equal(fetched, false, 'it must not fetch a URL it cannot construct');
  assert.deepEqual(ref.getEntry('anything'), null);
});

test('a player never fetches the director-only templates', async () => {
  const seen = [];
  const sandbox = {
    console,
    Chronicle: { register: () => {}, apiFetch: (url) => { seen.push(url); return Promise.resolve({ ok: false, status: 404 }); } },
  };
  vm.runInNewContext(readFileSync(W('statblock-renderer.js'), 'utf8') + '\n;globalThis.__S = DrawSteelStatblock;', sandbox);
  const refs = await sandbox.__S.loadRefs('camp-1', false);
  assert.deepEqual(seen, []);
  assert.deepEqual(JSON.parse(JSON.stringify(refs)), { orgs: [], roles: [] });
  await sandbox.__S.loadRefs('camp-2', true);
  assert.equal(seen.length, 2);
});
