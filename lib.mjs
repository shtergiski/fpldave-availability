// Pure logic for the availability collector. No network, no file system.
import { createHash } from 'node:crypto';

export const SCHEMA_VERSION = 1;
export const CLASSIFIER_VERSION = 1;

/** Copied from FPL as they are. A field FPL did not send is stored as null and listed in `missingFields`. */
export const PLAYER_FIELDS = [
  'id', 'code', 'team', 'element_type', 'web_name', 'status',
  'chance_of_playing_this_round', 'chance_of_playing_next_round',
  'news', 'news_added', 'can_select', 'removed', 'scout_risks', 'scout_news_link',
];

export const FIXTURE_FIELDS = [
  'id', 'event', 'kickoff_time', 'provisional_start_time', 'team_h', 'team_a',
  'started', 'finished', 'finished_provisional',
];

export const HOUR = 3_600_000;
export const INTERVAL_HOURS = 6;
export const WINDOW_HOURS = 3;
export const EARLY_HOURS = 24;

export const sha256 = text => createHash('sha256').update(text).digest('hex');

export function validate(bootstrap, fixtures) {
  const problems = [];
  const elements = bootstrap?.elements;
  if (!Array.isArray(elements) || elements.length < 500) problems.push(`players: ${elements?.length ?? 'missing'}`);
  if (!Array.isArray(bootstrap?.teams) || bootstrap.teams.length < 18) problems.push('teams missing');
  if (!Array.isArray(bootstrap?.events) || bootstrap.events.length < 38) problems.push('events missing');
  if (!Array.isArray(fixtures) || fixtures.length < 100) problems.push('fixtures missing');
  if (Array.isArray(elements)) {
    const ids = new Set();
    for (const el of elements) {
      if (!Number.isInteger(el?.id) || !Number.isInteger(el?.code)) { problems.push('a player has no id or code'); break; }
      if (ids.has(el.id)) { problems.push(`duplicate player id ${el.id}`); break; }
      ids.add(el.id);
    }
  }
  return problems;
}

export function seasonLabel(events) {
  const first = [...events].sort((a, b) => a.id - b.id)[0];
  const year = new Date(first.deadline_time).getUTCFullYear();
  return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
}

function pick(source, fields) {
  const out = {};
  const missing = [];
  for (const key of fields) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
    else { out[key] = null; missing.push(key); }
  }
  return { out, missing };
}

export function playerRecords(elements) {
  const missingFields = new Set();
  const players = elements.map(el => {
    const { out, missing } = pick(el, PLAYER_FIELDS);
    for (const m of missing) missingFields.add(m);
    return out;
  }).sort((a, b) => a.id - b.id);
  return { players, missingFields: [...missingFields].sort() };
}

/** Changes only when something about availability changes (not prices, points or names). */
export function availabilityHash(players, currentEvent, nextEvent) {
  const rows = players.map(p => [
    p.id, p.code, p.team, p.status, p.chance_of_playing_this_round, p.chance_of_playing_next_round,
    p.news, p.news_added, p.can_select, p.removed,
  ]);
  return sha256(JSON.stringify([currentEvent, nextEvent, rows]));
}

export function buildCapture({ bootstrapText, fixturesText, capturedAt, serverDate, label, note, reasons }) {
  const bootstrap = JSON.parse(bootstrapText);
  const fixtures = JSON.parse(fixturesText);
  const problems = validate(bootstrap, fixtures);
  if (problems.length) throw new Error(`Refusing to store a capture: ${problems.join('; ')}`);
  const current = bootstrap.events.find(e => e.is_current) ?? null;
  const next = bootstrap.events.find(e => e.is_next) ?? null;
  const { players, missingFields } = playerRecords(bootstrap.elements);
  return {
    schemaVersion: SCHEMA_VERSION,
    label,
    note: note ?? null,
    reasons,
    capturedAt,
    serverDate: serverDate ?? null,
    source: {
      bootstrap: 'https://fantasy.premierleague.com/api/bootstrap-static/',
      fixtures: 'https://fantasy.premierleague.com/api/fixtures/',
      bootstrapSha256: sha256(bootstrapText),
      fixturesSha256: sha256(fixturesText),
    },
    season: seasonLabel(bootstrap.events),
    currentEvent: current?.id ?? null,
    nextEvent: next?.id ?? null,
    nextDeadline: next?.deadline_time ?? null,
    availabilityHash: availabilityHash(players, current?.id ?? null, next?.id ?? null),
    missingFields,
    players,
    fixtures: fixtures.map(f => pick(f, FIXTURE_FIELDS).out).sort((a, b) => a.id - b.id),
  };
}

const compactTime = iso => iso.replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');

export function capturePath(capture) {
  const gw = capture.nextEvent == null ? 'gw-none' : `gw${String(capture.nextEvent).padStart(2, '0')}`;
  return `captures/${capture.season}/${gw}/${compactTime(capture.capturedAt)}.json.gz`;
}

/** Why a new capture is due. An empty list means nothing needs storing. */
export function captureReasons({ now, last, hash, nextDeadline, fixtures }) {
  const reasons = [];
  if (!last) return ['first'];
  if (last.availabilityHash !== hash) reasons.push('changed');
  if (now - Date.parse(last.capturedAt) >= INTERVAL_HOURS * HOUR) reasons.push('interval');
  const soon = iso => {
    const t = Date.parse(iso ?? '');
    return Number.isFinite(t) && t > now && t - now <= WINDOW_HOURS * HOUR;
  };
  if (soon(nextDeadline)) reasons.push('deadline-window');
  if (fixtures.some(f => soon(f.kickoff_time))) reasons.push('pre-kickoff');
  return reasons;
}

/**
 * How a player stood for one gameweek in one capture. Anything FPL does not state is unknown.
 * "reported_available" is FPL's report, not proof of fitness.
 */
export function classify(capture, playerId, eventId) {
  const p = capture?.players.find(x => x.id === playerId);
  if (!p) return 'unknown';
  const field = eventId === capture.currentEvent ? 'chance_of_playing_this_round'
    : eventId === capture.nextEvent ? 'chance_of_playing_next_round' : null;
  if (!field) return 'unknown';
  if (p.status === 'i') return 'reported_unavailable_injury';
  if (p.status === 's') return 'reported_suspended';
  if (p.status === 'u' || p.status === 'n') return 'not_eligible';
  if (p.status === 'd') return 'doubtful_unknown';
  if (p.status === 'a') return p[field] == null || p[field] === 100 ? 'reported_available' : 'unknown';
  return 'unknown';
}

/** The last capture before a gameweek's deadline, graded by how old it was at the deadline. */
export function deadlineCapture(captures, eventId, deadline) {
  const limit = Date.parse(deadline);
  const best = captures
    .filter(c => c.nextEvent === eventId && Date.parse(c.capturedAt) < limit)
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0] ?? null;
  if (!best) return { capture: null, grade: 'none' };
  const age = (limit - Date.parse(best.capturedAt)) / HOUR;
  if (age <= WINDOW_HOURS) return { capture: best, grade: 'deadline' };
  if (age <= EARLY_HOURS) return { capture: best, grade: 'early' };
  return { capture: null, grade: 'none' };
}
