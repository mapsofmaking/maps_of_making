// node --test: the two spaces we run ourselves say so on their card (web/js/labels.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownSpaceLabel } from '../js/labels.js';

test('Mother Sands and Mother Sand each have their own label', () => {
  assert.equal(ownSpaceLabel('mother-sands').title, 'Test space');
  assert.equal(ownSpaceLabel('mother-sand').title, 'Demo space');
});

test('no other space has one', () => {
  for (const id of ['openfab', 'mother-sand-2', 'constructor', undefined]) assert.equal(ownSpaceLabel(id), null);
});
