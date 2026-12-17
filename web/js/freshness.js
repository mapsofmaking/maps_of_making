// Live freshness (Story 3.10): a space's marker, computed in the browser from the raw tokens
// in spaces.geojson (observed_at, last_fetch_status, updated_at, open_now) against the file's
// thresholds block, at view time. Storage holds raw tokens only, never a bucket.
//
// Pure: each function takes `now` (epoch ms, Date.now() by default) so a test can pin the clock.
// tests/test_canary_three_axis_e2e.py mirrors these rules in Python. Both run the cases in
// web/test/fixtures/freshness-cases.json, so the two cannot drift apart.

// Single named fallback for the missing-thresholds error path (AC 6).
// Numbers mirror infra/link_handler/config.yaml so a missing header degrades visibly
// but does not silently render everything `confirmed`. Real values come from the
// file-level `thresholds` block in spaces.geojson.
export const FALLBACK_THRESHOLDS = {
  endpoint_health: {
    unresponsive_minutes_threshold: 10,
    warning_minutes_threshold: 30,
    broken_minutes_threshold: 60,
  },
  operational_state: {
    aging_days_threshold: 180,
    zombie_days_threshold: 365,
    dead_days_threshold: 730,
  },
};

// An ISO timestamp as epoch ms; one without a zone (no Z) is read as UTC. null if unreadable.
function isoMs(iso) {
  const t = new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime();
  return isNaN(t) ? null : t;
}

export function ageMinutes(iso, now = Date.now()) {
  if (!iso) return null;
  const t = isoMs(iso);
  return t == null ? null : (now - t) / 60000;
}

// Axis A — endpoint health. Returns 'broken'|'warning'|'unresponsive'|'fresh'.
export function computeAxisA(s, thresholds, now = Date.now()) {
  if (!s) return 'broken';
  if (s.last_fetch_status === 'unreachable') return 'broken';
  if (!s.observed_at) return 'broken'; // never-observed → cannot claim healthy
  const t = (thresholds && thresholds.endpoint_health) || FALLBACK_THRESHOLDS.endpoint_health;
  const age = ageMinutes(s.observed_at, now);
  if (age == null) return 'broken';
  if (age >= t.broken_minutes_threshold) return 'broken';
  if (age >= t.warning_minutes_threshold) return 'warning';
  if (age >= t.unresponsive_minutes_threshold) return 'unresponsive';
  return 'fresh';
}

// Returns updated_at as epoch ms, or null. Single anchor for Axis B and the
// status-bar "updated X ago" line. updated_at is set by the pipeline at first
// fetch (backfill) or on content change — both paths produce reliable ISO timestamps
// (an epoch in seconds is read too).
// last_open_change (state.lastchange) is intentionally excluded: spaces self-report
// it unreliably (stale 2013–2019 timestamps) and the pipeline backfill makes it
// unnecessary as a fallback.
export function lastActivity(s) {
  if (!s || s.updated_at == null) return null;
  const v = s.updated_at;
  const n = Number(v);
  if (!isNaN(n) && n > 1e8) return n * 1000;
  return isoMs(String(v));
}

// The operational_state thresholds for a space. Story 3.10 B1: a per-feature override beats
// the file's thresholds; canary demo mode uses it to compress aging/zombie/dead to seconds
// so the bucket walk is observable in a live demo.
export function operationalThresholds(s, thresholds) {
  const override = s && s.thresholds_override && s.thresholds_override.operational_state;
  return override || (thresholds && thresholds.operational_state) || FALLBACK_THRESHOLDS.operational_state;
}

// Axis B — content lifecycle. Returns 'dead'|'zombie'|'aging'|'confirmed'.
// Null lastActivity → oldest supported state (never observed to change). Per AC 2
// Dev Notes: do NOT crash, do NOT silently render `confirmed`.
export function computeAxisB(s, thresholds, now = Date.now()) {
  const t = operationalThresholds(s, thresholds);
  if (!s) return 'dead';
  const lastMs = lastActivity(s);
  if (lastMs == null) return 'dead';
  const age = (now - lastMs) / 86400000;
  if (age >= t.dead_days_threshold) return 'dead';
  if (age >= t.zombie_days_threshold) return 'zombie';
  if (age >= t.aging_days_threshold) return 'aging';
  return 'confirmed';
}

// Axis C — operational liveness. Current source claim, does not age.
// 'open'  = state.open=true   → green dot
// 'shut'  = state.open=false  → dimmed green dot (operator-declared closed-right-now)
// 'opt-out' = state field absent/unknown → C contributes nothing, fall through.
export function computeAxisC(s) {
  if (!s || s.open_now === undefined || s.open_now === null) return 'opt-out';
  return s.open_now === true ? 'open' : 'shut';
}

// Combined marker — precedence (per user, Axis C iteration):
//   dead/zombie/aging (B) → broken (A) → open/shut (C) → confirmed → seeded.
// Rationale: long-term silence (B) is louder than a transient endpoint blip (A);
// a broken endpoint is louder than the current open/shut claim (we can't trust it).
export function computeMarker(s, thresholds, now = Date.now()) {
  if (!s) return 'seeded';
  const b = computeAxisB(s, thresholds, now);
  if (lastActivity(s) != null && (b === 'dead' || b === 'zombie' || b === 'aging')) return b;
  const a = computeAxisA(s, thresholds, now);
  if (a === 'broken' && s.observed_at) return 'broken';
  const c = computeAxisC(s);
  if (c === 'open') return 'open';
  if (c === 'shut') return 'shut';
  if (lastActivity(s) != null || s.observed_at) return 'confirmed';
  return 'seeded';
}

// "over 2 years", from the threshold that made this space `dead` (a canary may override it).
export function silentFor(s, thresholds) {
  const days = Number(operationalThresholds(s, thresholds).dead_days_threshold);
  if (days >= 730) return `over ${Math.floor(days / 365)} years`;
  if (days >= 365) return 'over a year';
  return 'a long time';
}

// "5m", "3h", "12d": how long ago, for "updated … ago" lines. 'never' with no timestamp.
export function timeAgo(iso, now = Date.now()) {
  if (!iso) return 'never';
  const t = new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime();
  if (isNaN(t)) return 'unknown';
  const sec = (now - t) / 1000;
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}
