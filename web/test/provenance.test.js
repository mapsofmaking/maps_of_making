// node --test: network names and listed-versus-registered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkSlug, networkDisplayName, listedByNames, isListedOnly } from '../js/provenance.js';
import { listedByPhrase, leftDirectoryPhrase, registerInvite, registerHref, joinHref, REGISTER_INVITE } from '../js/labels.js';

const registry = {
  vow: { iri: 'urn:mak:network/vow', name: 'Vlaamse Open Werkplaatsen', registered: false, listed: true },
  maakbib: { iri: 'urn:mak:network/maakbib', name: 'MaakBib', registered: true },
  'fab-tafel': { iri: 'urn:mak:network/fab-tafel', name: '' },
};

test('networkSlug', () => {
  assert.equal(networkSlug('urn:mak:network/vow'), 'vow');
  assert.equal(networkSlug('vow'), 'vow');
  assert.equal(networkSlug(''), '');
});

test('networkDisplayName: the registry, then the network on the map, then the slug', () => {
  assert.equal(networkDisplayName('urn:mak:network/maakbib', registry), 'MaakBib');
  assert.equal(networkDisplayName('urn:mak:network/other', registry, () => ({ name: 'Other Net' })), 'Other Net');
  assert.equal(networkDisplayName('urn:mak:network/fab-tafel', registry), 'FAB TAFEL', 'an empty name is no name');
  assert.equal(networkDisplayName('urn:mak:network/vow', undefined), 'VOW', 'an older file has no registry');
  assert.equal(networkDisplayName('urn:mak:network/vow', registry, () => ({ name: 'ignored' })), 'Vlaamse Open Werkplaatsen');
});

test('listedByNames', () => {
  assert.deepEqual(listedByNames({ registered: false, listed_by: ['vow', 'maakbib'] }, registry), ['Vlaamse Open Werkplaatsen', 'MaakBib']);
  assert.deepEqual(listedByNames({ registered: false, listed_by: ['spaceapi'] }, registry), ['SPACEAPI']);
  assert.deepEqual(listedByNames({ registered: true, listed_by: [] }, registry), []);
  assert.deepEqual(listedByNames(undefined, registry), []);
  assert.deepEqual(listedByNames({ listed_by: ['vow', 'vow'] }, registry), ['Vlaamse Open Werkplaatsen']);
});

test('isListedOnly: only when the file says the space did not register itself', () => {
  assert.ok(isListedOnly({ provenance: { registered: false, via: 'list', listed_by: ['vow'] } }));
  assert.ok(!isListedOnly({ provenance: { registered: true, via: 'pod', listed_by: [] } }));
  assert.ok(!isListedOnly({}), 'an older file has no provenance: nothing is claimed');
  assert.ok(!isListedOnly({ provenance: { registered: false, via: 'canary' } }));
  assert.ok(!isListedOnly({ provenance: { registered: false, via: 'list' }, test: true }));
  assert.ok(!isListedOnly({ provenance: { registered: false, via: 'list' }, kind: 'network' }));
  assert.ok(!isListedOnly(null));
});

test('listedByPhrase', () => {
  assert.equal(listedByPhrase(['VOW']), 'Listed from VOW, not yet registered');
  assert.equal(listedByPhrase(['FabNet', 'VOW']), 'Listed from FabNet and VOW, not yet registered');
  assert.equal(listedByPhrase(['A', 'B', 'C']), 'Listed from A, B and C, not yet registered');
  assert.equal(listedByPhrase([]), 'Listed, not yet registered');
  assert.equal(listedByPhrase(undefined), 'Listed, not yet registered');
});

test('leftDirectoryPhrase', () => {
  assert.match(leftDirectoryPhrase('2026-12-01T04:30:00Z', 'en'), /^No longer in the SpaceAPI directory since .*2026/);
  assert.equal(leftDirectoryPhrase('garbage'), 'No longer in the SpaceAPI directory.');
});

test('a space SpaceAPI lists is not "not yet registered": it is offered a Solid pod', () => {
  assert.equal(listedByPhrase(['SpaceAPI'], ['spaceapi']), 'Listed from SpaceAPI');
  assert.equal(listedByPhrase([], ['spaceapi']), 'Listed');
  assert.equal(registerInvite(['spaceapi']), 'Register this space with a Solid pod.');
  // every other source keeps today's words
  assert.equal(listedByPhrase(['Verbund Offener Werkstätten'], ['vow']), 'Listed from Verbund Offener Werkstätten, not yet registered');
  assert.equal(registerInvite(['vow']), REGISTER_INVITE);
  assert.equal(registerInvite(undefined), REGISTER_INVITE);
});

test('Register this space links to home, with the space id', () => {
  assert.equal(registerHref('hackerspace-gent'), 'https://home.mapsofmaking.org/?space=hackerspace-gent');
  assert.equal(registerHref('a b&c'), 'https://home.mapsofmaking.org/?space=a%20b%26c');
  assert.equal(registerHref(''), 'https://home.mapsofmaking.org/');
});

test('Request to join links to the backoffice, with the address of the collective', () => {
  assert.equal(joinHref('https://vulca.pod.mapsofmaking.org/collective.ttl'),
    'https://backoffice.mapsofmaking.org/?collective=https://vulca.pod.mapsofmaking.org/collective.ttl');
  // what would break the link is encoded, and reads back the same
  const odd = 'https://pod.example/a b/config.ttl?x=1&y=2#z+é';
  assert.equal(joinHref(odd), 'https://backoffice.mapsofmaking.org/?collective=https://pod.example/a%20b/config.ttl%3Fx%3D1%26y%3D2%23z%2B%C3%A9');
  assert.equal(new URL(joinHref(odd)).searchParams.get('collective'), odd);
});

test('no join link without a full https address', () => {
  for (const bad of [undefined, null, '', 42, {}, 'http://vulca.pod.mapsofmaking.org/collective.ttl', 'javascript:alert(1)',
    'vulca.pod.mapsofmaking.org/collective.ttl', '/collective.ttl', 'https:', 'https://', 'https://exa mple/collective.ttl']) {
    assert.equal(joinHref(bad), null, String(bad));
  }
});
