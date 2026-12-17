// What a space can make, as the ontology's concepts (3D printing, laser cutting, woodworking…).
//
// A data file from the current pipeline carries them: each space's `capabilities` (concept ids)
// and the file's `capability_concepts` (id -> label, slug, group). An older file has only the
// spaces' own words (`specialties`: "3d-printing", "Laser cutting", "holz"…); then the words are
// folded into the same concepts here, with the map's copy of the dictionary (capability-vocab.js,
// generated from the pipeline's files). Pure, apart from the concept table the data sets once.
import { CONCEPTS, WORDS } from './capability-vocab.js';
import { createIndex } from './fuzzy.js';

// The pipeline's fold (capabilities.py): case and accents ignored, "-", "_" and spaces alike.
export function foldWord(word) {
  return String(word ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss').replace(/[\s_-]+/g, ' ').trim();
}

let _concepts = CONCEPTS;
// The data file's table when it has one (its labels win), else the map's copy.
export function setConcepts(fromData) {
  _concepts = fromData && typeof fromData === 'object' && Object.keys(fromData).length ? { ...CONCEPTS, ...fromData } : CONCEPTS;
  _wordsById = null;
  _index = null;
}
export function allConcepts() { return _concepts; }
export function conceptLabel(id) { return (_concepts[id] && _concepts[id].label) || String(id); }
export function conceptOf(word) { return WORDS[foldWord(word)] || null; }

// The dictionary's words for one concept ("holz", "menuiserie", "wood"…): what else finds it.
let _wordsById = null;
export function conceptWords(id) {
  if (!_wordsById) {
    _wordsById = {};
    for (const [w, cid] of Object.entries(WORDS)) (_wordsById[cid] = _wordsById[cid] || []).push(w);
  }
  return _wordsById[id] || [];
}

// A space's concepts: the file's when it says them, else its words folded here (once per space).
const _derived = new WeakMap();
export function capabilitiesOf(s) {
  if (!s) return [];
  if (Array.isArray(s.capabilities)) return s.capabilities;
  let caps = _derived.get(s);
  if (!caps) {
    caps = [];
    for (const w of s.specialties || []) {
      const c = conceptOf(w);
      if (c && !caps.includes(c)) caps.push(c);
    }
    _derived.set(s, caps);
  }
  return caps;
}

// The concepts a query names, best first: [{id, score}]. A concept is found by its label, its
// plain word, the dictionary's words for it ("holz" is Woodworking) and its group's name.
let _index = null, _ids = null;
export function searchCapabilities(query, limit = Infinity) {
  if (!_index) {
    _ids = Object.keys(_concepts);
    _index = createIndex(_ids, (id) => {
      const c = _concepts[id] || {};
      return [[c.label || id, 1], [c.slug || '', 0.9], ...conceptWords(id).map((w) => [w, 0.85]), [c.group_label || '', 0.45]];
    });
  }
  const scores = _index.search(query);
  if (!scores) return [];
  const out = [];
  for (let i = 0; i < _ids.length; i++) if (scores[i] > 0) out.push({ id: _ids[i], score: scores[i] });
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}
