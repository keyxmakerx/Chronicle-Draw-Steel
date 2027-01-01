// Pins which scripts Chronicle loads only on sight. A script that reads another
// script's global must list it in `needs`, or the page shows a widget without
// its helper; one that adds to a Chronicle widget must say so in `loads_with`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

const all = [
  ...manifest.text_renderers.map((t) => ({ slug: t.slug, src: read(t.file), def: t })),
  ...manifest.widgets.map((w) => ({ slug: w.slug, src: read(w.script_file), def: w, widget: true })),
];
// Which script defines each shared global.
const OWNER = {
  DrawSteelRefRenderer: 'rules-reference',
  DrawSteelFormulas: 'monster-engine',
  MonsterEngine: 'monster-engine',
  MonsterParty: 'monster-engine',
  RulebookFoldEngine: 'rulebook-fold-engine',
  RulebookExamplePlayer: 'rulebook-example-player',
  DrawSteelCreatureEditor: 'monster-builder',
  DrawSteelStatblock: 'statblock-renderer',
};
const uses = (s) => Object.keys(OWNER).filter((g) => new RegExp(`\\b${g}\\b`).test(s.src)).map((g) => OWNER[g]);

// Everything a script reaches through the scripts it uses.
function reach(slug, seen = new Set()) {
  for (const n of uses(all.find((s) => s.slug === slug))) {
    if (!seen.has(n)) { seen.add(n); reach(n, seen); }
  }
  seen.delete(slug);
  return seen;
}

test('every script loads on sight', () => {
  assert.deepEqual(all.filter((s) => s.def.on_sight !== true).map((s) => s.slug), []);
});

test('each widget lists every script it uses, and those scripts use', () => {
  for (const s of all.filter((x) => x.widget)) {
    const missing = [...reach(s.slug)].filter((n) => !(s.def.needs || []).includes(n));
    assert.deepEqual(missing, [], `${s.slug} uses these without listing them in needs`);
  }
});

test('a script that adds to a Chronicle widget loads with it', () => {
  const HOSTS = [[/Chronicle\.homebrewActions\[/, 'homebrew-drawer'], [/Chronicle\.sheetChecks\./, 'import-sheet-check'], [/chronicle:encounter-draft/, 'encounters']];
  for (const s of all) {
    for (const [re, host] of HOSTS) {
      if (re.test(s.src)) assert.ok((s.def.loads_with || []).includes(host), `${s.slug} needs loads_with "${host}"`);
    }
  }
});

// Anything in `needs` goes to everyone who sees the widget. The monster maker
// is a Director's tool, so the stat block fetches it when one opens the editor.
test('no page is sent the monster maker before a Director asks for it', () => {
  for (const s of all) assert.ok(!(s.def.needs || []).includes('monster-maker'), s.slug);
  assert.ok(manifest.text_renderers.some((t) => t.slug === 'monster-maker'), 'Chronicle only serves scripts the manifest names');
  assert.match(read('widgets/statblock-renderer.js'), /\/systems\/drawsteel\/widgets\/monster-maker\.js/);
});
