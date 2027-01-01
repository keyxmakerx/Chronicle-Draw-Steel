#!/usr/bin/env node
// Writes the character preset's `creator_build` in manifest.json: what a pick
// brings along in Chronicle's hands-on hero creator, and the signs its lists
// show (tools/_hero-build.mjs). `--check` only says whether it is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { heroSuggestions, heroSigns } from './_hero-build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = (n) => JSON.parse(readFileSync(join(root, 'data', n + '.json'), 'utf8'));
const read = { classes: data('classes'), features: data('class-features'), kits: data('kits'), cultures: data('cultures'), careers: data('careers') };

// One line per entry, as the rest of the manifest is written.
const j = (v) => JSON.stringify(v, null, 1).replace(/\n\s*/g, ' ');
const rows = (o, pad) => Object.entries(o).map(([k, v]) => `${pad}${JSON.stringify(k)}: ${v}`).join(',\n');
const steps = (o) => `{\n${rows(o, '          ')}\n        }`;
const suggest = Object.fromEntries(Object.entries(heroSuggestions(read)).map(([step, list]) =>
  [step, `{\n${rows(Object.fromEntries(Object.entries(list).map(([n, v]) => [n, j(v)])), '            ')}\n          }`]));
const signs = Object.fromEntries(Object.entries(heroSigns(read)).map(([step, list]) => [step, j(list)]));
const block = `      "creator_build": {\n        "sheet": "character-sheet",\n        "suggest": ${steps(suggest)},\n        "icons": ${steps(signs)}\n      },\n`;

const path = join(root, 'manifest.json'), before = readFileSync(path, 'utf8');
const bare = before.replace(/^ {6}"creator_build": \{\n[^]*?^ {6}\},\n/m, '');
const at = bare.indexOf('      "creator_numbers": {\n');
if (at < 0) throw new Error('manifest.json: could not find "creator_numbers"');
const after = bare.slice(0, at) + block + bare.slice(at);
JSON.parse(after);
if (process.argv.includes('--check')) {
  if (after !== before) { console.error('manifest.json: creator_build is stale\nrun: node tools/build-hero-build.mjs'); process.exit(1); }
  console.log('creator_build is up to date');
} else {
  if (after !== before) writeFileSync(path, after);
  console.log(after === before ? 'no changes' : 'rewrote creator_build in manifest.json');
}
