// The legend's three rows are also a filter by activity. Pure: no DOM, no state (web/test/legend.test.js).
//
// Each row stands for a set of markers (freshness.js computeMarker gives a space exactly one), so the
// three rows never overlap and together cover every marker:
//   open       Open now: the space's own feed says it is open right now (SpaceAPI state.open). That
//              wins over everything but staleness, so a claimed space that is open shows here, not
//              under Claimed, and a listed SpaceAPI space that reports open does too.
//   seeded     Unclaimed: on the map from someone else's list, no live data of its own.
//   confirmed  Claimed: every other marker (claimed, closed now, unchanged for 6 months to 2 years, unreachable).
// The filter is Find's own `statuses` set, so the Find count, the tokens, presets and embeds
// (?status=…) all follow it. An empty set means every state, as everywhere else.
import { KINDS } from './labels.js';

export const LEGEND_ROWS = ['seeded', 'confirmed', 'open'];
export const LEGEND_KINDS = {
  seeded: ['seeded'],
  open: ['open'],
  confirmed: KINDS.filter((k) => k !== 'seeded' && k !== 'open'),
};

// Is this row's dot drawn? With no state chosen, yes; otherwise when any of its markers is chosen.
export function legendRowOn(statuses, row) {
  if (!statuses || !statuses.size) return true;
  return LEGEND_KINDS[row].some((k) => statuses.has(k));
}

// The statuses after a click on a row: a new Set, never the one passed in.
// Off -> on adds the row's markers; on -> off takes them away. When every marker ends up chosen the
// set is emptied (= all, so the address stays short). The last row on stays on: an empty map is
// not a filter anyone asks for, and an empty set would mean "everything" anyway.
export function toggleLegendRow(statuses, row) {
  const cur = new Set(statuses && statuses.size ? statuses : KINDS);
  const on = legendRowOn(statuses, row);
  if (on) {
    const othersOn = LEGEND_ROWS.filter((r) => r !== row && legendRowOn(statuses, r));
    if (!othersOn.length) return new Set(statuses || []);
    for (const k of LEGEND_KINDS[row]) cur.delete(k);
  } else {
    for (const k of LEGEND_KINDS[row]) cur.add(k);
  }
  return KINDS.every((k) => cur.has(k)) ? new Set() : cur;
}
