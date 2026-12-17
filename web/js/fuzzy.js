// A small fuzzy matcher for Find: about 3,400 spaces, 2,000 cities, 140 countries and 27
// capabilities is little enough for a hand-written one, so the map needs no search library.
// Pure: no state, no DOM. Tested in web/test/fuzzy.test.js.
//
//   fold("Zürich-Straße")         → "zurich strasse"   (case, accents and punctuation ignored)
//   matchWord("lueven", "leuven") → 0.7                (a typo still matches, below an exact word)
//   createIndex(items, fieldsOf)  → an index whose search(query) scores every item at once
//
// How a query matches: every word of the query must match a word of the item (in any field), as
// the whole word, its beginning, a part of it, or, when nothing matches better, with one typo
// (two in a long word). Each field has a weight (a space's name counts more than its country);
// an item whose first field begins with the query gets a bonus.

const SPECIAL = { 'ß': 'ss', 'æ': 'ae', 'ø': 'o', 'œ': 'oe', 'đ': 'd', 'ł': 'l', 'ı': 'i', 'þ': 'th', 'ð': 'd' };

// Lower case, accents off, anything that is not a letter or a digit is a space.
export function fold(s) {
  return String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[ßæøœđłıþð]/g, (c) => SPECIAL[c])
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// The folded words of a text.
export function words(s) {
  const f = fold(s);
  return f ? f.split(' ') : [];
}

// Optimal string alignment distance (Levenshtein plus a swap of two neighbours, "ie" for "ei"),
// stopped early: anything above `max` is returned as max + 1.
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = new Array(lb + 1).fill(0);
  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = prev2; prev2 = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

// A query word against a word, without typos: 1 the same word, about 0.8 to 0.95 its beginning,
// about 0.55 a part of it (three letters or more), 0 otherwise. One or two letters only match a
// beginning: "de" finds "Deutschland", not "Gouda".
export function directScore(q, w) {
  if (!q || !w) return 0;
  if (q === w) return 1;
  const ql = q.length;
  if (w.startsWith(q)) return ql === 1 ? 0.5 : 0.8 + 0.15 * (ql / w.length);
  if (ql >= 3 && w.includes(q)) return 0.55 + 0.1 * (ql / w.length);
  return 0;
}

// A query word against a word, with a typo: four letters or more, numbers never.
// One typo allowed, two from eight letters; the word may also be a beginning with a typo.
export function typoScore(q, w) {
  const ql = q.length;
  if (ql < 4 || /^\d+$/.test(q)) return 0;
  const k = ql >= 8 ? 2 : 1;
  const d = editDistance(q, w, k);
  if (d <= k) return d <= 1 ? 0.7 : 0.55;
  if (w.length > ql) {
    const dp = editDistance(q, w.slice(0, ql), k);
    if (dp <= k) return dp <= 1 ? 0.6 : 0.45;
  }
  return 0;
}

// The best of both for one pair of words.
export function matchWord(q, w) {
  return directScore(q, w) || typoScore(q, w);
}

// One query against one text, for a short list (0: no match). Every query word must match.
export function scoreText(query, text) {
  const qs = words(query), ws = words(text);
  if (!qs.length || !ws.length) return 0;
  let total = 0;
  for (const q of qs) {
    let best = 0;
    for (const w of ws) best = Math.max(best, matchWord(q, w));
    if (!best) return 0;
    total += best;
  }
  return total / qs.length;
}

// An index over items, built once. fieldsOf(item) gives [text, weight] pairs, the first being the
// item's name. search(query) returns a Float32Array of scores, one per item in the order given
// (0: no match), or null when the query has no words.
//
// The words of all items are kept once (a vocabulary), so a query word is compared with each
// distinct word once, whatever the number of items. Two neighbouring words are also kept joined,
// so "fablab" finds "Fab Lab". Typos are tried only for a query word that matched no word's
// beginning: "gent" does not also bring Kent, "lueven" still finds Leuven.
// options.partMinWeight: a part of a word ("gent" inside "Argentina") counts only in fields of at
// least this weight, so a space's name finds by a part, its country only by a whole word.
export function createIndex(items, fieldsOf, { partMinWeight = 0 } = {}) {
  const vocab = new Map();
  const vw = [];
  const idOf = (w) => {
    let id = vocab.get(w);
    if (id === undefined) { id = vw.length; vocab.set(w, id); vw.push(w); }
    return id;
  };
  const ids = new Array(items.length);
  const wts = new Array(items.length);
  const primary = new Array(items.length);
  items.forEach((item, i) => {
    const best = new Map();
    let first = null;
    const add = (w, wt) => {
      const id = idOf(w);
      if ((best.get(id) || 0) < wt) best.set(id, wt);
    };
    for (const [text, weight] of fieldsOf(item)) {
      const ws = words(text);
      if (first === null) first = ws.join(' ');
      ws.forEach((w, k) => {
        add(w, weight);
        if (k > 0) add(ws[k - 1] + w, weight * 0.95);
      });
    }
    ids[i] = Int32Array.from(best.keys());
    wts[i] = Float32Array.from(best.values());
    primary[i] = first || '';
  });

  const memo = new Map(); // the last few queries: one keystroke asks the same query several times
  function scoreVocab(q) {
    const s = new Float32Array(vw.length);
    const part = new Uint8Array(vw.length);
    let strong = false;
    for (let i = 0; i < vw.length; i++) {
      const v = directScore(q, vw[i]);
      s[i] = v;
      if (v >= 0.8) strong = true;
      else if (v > 0) part[i] = 1;
    }
    s.part = part;
    if (!strong) for (let i = 0; i < vw.length; i++) if (!s[i]) s[i] = typoScore(q, vw[i]);
    return s;
  }
  function search(query) {
    const qs = words(query);
    if (!qs.length) return null;
    const key = qs.join(' ');
    if (memo.has(key)) return memo.get(key);
    const per = qs.map(scoreVocab);
    const out = new Float32Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const id = ids[i], wt = wts[i];
      let total = 0;
      for (const ts of per) {
        let best = 0;
        for (let k = 0; k < id.length; k++) {
          if (partMinWeight && ts.part[id[k]] && wt[k] < partMinWeight) continue;
          const v = ts[id[k]] * wt[k];
          if (v > best) best = v;
        }
        if (!best) { total = -1; break; }
        total += best;
      }
      if (total <= 0) continue;
      let sc = total / qs.length;
      const p = primary[i];
      if (p === key) sc += 0.3;
      else if (p.startsWith(key)) sc += 0.15;
      out[i] = sc;
    }
    memo.set(key, out);
    if (memo.size > 6) memo.delete(memo.keys().next().value);
    return out;
  }
  return { size: items.length, vocabularySize: vw.length, search };
}

// The items of an index search, best first: [{item, score}], at most `limit`.
export function ranked(items, scores, limit = Infinity) {
  if (!scores) return [];
  const out = [];
  for (let i = 0; i < items.length; i++) if (scores[i] > 0) out.push({ item: items[i], score: scores[i] });
  out.sort((a, b) => b.score - a.score);
  return out.length > limit ? out.slice(0, limit) : out;
}
