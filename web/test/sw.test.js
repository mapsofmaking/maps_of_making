// node --test: the service worker's precache list (web/sw.js) matches the files it names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const web = new URL('../', import.meta.url);
const sw = readFileSync(new URL('sw.js', web), 'utf8');
const html = readFileSync(new URL('maps-of-making.html', web), 'utf8');
const listOf = (name) => {
  const m = sw.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\];'));
  assert.ok(m, name + ' not found in sw.js');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};

test('every module the page loads is precached', () => {
  const shell = listOf('SHELL');
  for (const f of readdirSync(new URL('js/', web)).filter((f) => f.endsWith('.js'))) {
    assert.ok(shell.includes('/js/' + f), '/js/' + f + ' missing from SHELL in sw.js');
  }
  assert.ok(shell.includes('/app.js'));
});

test('every precached path exists in web/', () => {
  for (const p of listOf('SHELL')) {
    if (p === '/') continue;
    assert.ok(existsSync(new URL('.' + p, web)), p + ' is precached but not in web/');
  }
});

test('the data files are served network-first, the index and the detail file included', () => {
  for (const p of ['/data/spaces.index.json', '/data/spaces.detail.json', '/data/spaces.geojson']) {
    assert.ok(sw.includes("'" + p + "'"), p + ' is not in sw.js');
  }
  assert.match(sw, /DATA_FILES\.includes\(url\.pathname\)/);
});

test('the vendor files are the ones the page pins', () => {
  for (const u of listOf('VENDOR')) assert.ok(html.includes('"' + u + '"'), u + ' is not in maps-of-making.html');
});
