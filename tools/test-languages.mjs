// Pins data/languages.json: the book's groups, unique names and slugs, and
// that every language a culture names is listed, so a hero's pick resolves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => JSON.parse(readFileSync(join(root, 'data', f), 'utf8'));
const langs = load('languages.json');
const GROUPS = new Set(['Common tongue', 'Playable peoples', 'Other speaking peoples', 'Human languages', 'Dead languages']);

test('every entry is a full ReferenceItem in one of the book\'s groups', () => {
  const slugs = new Set();
  const names = new Set();
  for (const l of langs) {
    for (const k of ['slug', 'name', 'summary', 'description', 'source']) assert.ok(typeof l[k] === 'string' && l[k], `${l.slug}: ${k}`);
    assert.ok(GROUPS.has(l.properties.group), `${l.slug}: group ${l.properties.group}`);
    assert.ok(l.properties.spoken_by, `${l.slug}: spoken_by`);
    if ('foundry_key' in l.properties) assert.match(l.properties.foundry_key, /^[a-z][A-Za-z]*$/, `${l.slug}: foundry_key`);
    assert.ok(!slugs.has(l.slug) && !names.has(l.name.toLowerCase()), `duplicate ${l.slug}`);
    slugs.add(l.slug);
    names.add(l.name.toLowerCase());
  }
  for (const g of GROUPS) assert.ok(langs.some((l) => l.properties.group === g), `group ${g} empty`);
});

test('every language a culture names is listed', () => {
  const names = new Set(langs.map((l) => l.name.toLowerCase()));
  for (const c of load('cultures.json')) {
    const text = c.properties.languages || c.properties.language;
    if (typeof text !== 'string') continue;
    for (const part of text.split(/,| and /).map((w) => w.trim()).filter(Boolean)) {
      if (/^plus /.test(part)) continue;
      assert.ok(names.has(part.toLowerCase()), `${c.slug}: ${part} not in languages.json`);
    }
  }
});
