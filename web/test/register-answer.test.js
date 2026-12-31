import test from 'node:test';
import assert from 'node:assert/strict';
import { registerRefusal } from '../js/register-answer.js';

test('a request waiting for a person is not a failure', () => {
  const waiting = registerRefusal({ error: 'name_taken', review: 'pending' }, 409);
  assert.equal(waiting.waiting, true);
  assert.doesNotMatch(waiting.text, /failed|name_taken/);
  for (const review of ['refused', undefined]) {
    const said = registerRefusal({ error: 'name_taken', review }, 409);
    assert.equal(said.waiting, false);
    assert.doesNotMatch(said.text, /name_taken/);
  }
});

test('any other refusal keeps its code', () => {
  assert.equal(registerRefusal({ error: 'triplestore_unavailable' }, 503).text, 'Registration failed: triplestore_unavailable');
  assert.equal(registerRefusal(undefined, 422).text, 'Registration failed: HTTP 422');
});
