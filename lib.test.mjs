import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOUR, availabilityHash, buildCapture, capturePath, captureReasons, classify, deadlineCapture, playerRecords, seasonLabel, validate } from './lib.mjs';
import { listCaptures, readCapture, writeCapture } from './store.mjs';

const player = (id, over = {}) => ({
  id, code: 1000 + id, team: 1, element_type: 2, web_name: `P${id}`, status: 'a',
  chance_of_playing_this_round: null, chance_of_playing_next_round: null,
  news: '', news_added: null, can_select: true, removed: false, scout_risks: [], scout_news_link: '', ...over,
});
const bootstrap = (over = {}) => ({
  elements: Array.from({ length: 600 }, (_, i) => player(i + 1)),
  teams: Array.from({ length: 20 }, (_, i) => ({ id: i + 1 })),
  events: Array.from({ length: 38 }, (_, i) => ({ id: i + 1, deadline_time: `2026-0${i ? 9 : 8}-15T17:30:00Z`, is_current: i === 10, is_next: i === 11 })),
  ...over,
});
const fixtures = Array.from({ length: 380 }, (_, i) => ({ id: i + 1, event: 12, kickoff_time: '2026-11-28T15:00:00Z', team_h: 1, team_a: 2 }));
const make = (over = {}) => buildCapture({
  bootstrapText: JSON.stringify(bootstrap()), fixturesText: JSON.stringify(fixtures),
  capturedAt: '2026-11-26T18:15:06.000Z', serverDate: null, label: 'scheduled', reasons: ['first'], ...over,
});

test('rejects short, duplicated or id-less data', () => {
  assert.ok(validate(bootstrap({ elements: [] }), fixtures).length);
  const dup = bootstrap();
  dup.elements[1].id = 1;
  assert.match(validate(dup, fixtures).join(), /duplicate/);
  const noCode = bootstrap();
  delete noCode.elements[0].code;
  assert.ok(validate(noCode, fixtures).length);
  assert.deepEqual(validate(bootstrap(), fixtures), []);
});

test('season label comes from the first deadline', () => {
  assert.equal(seasonLabel(bootstrap().events), '2026-27');
});

test('a field FPL did not send stays null and is listed', () => {
  const el = player(1);
  delete el.news_added;
  const { players, missingFields } = playerRecords([el]);
  assert.equal(players[0].news_added, null);
  assert.deepEqual(missingFields, ['news_added']);
});

test('the hash ignores prices and changes with a flag', () => {
  const base = playerRecords([player(1)]).players;
  const priced = playerRecords([{ ...player(1), now_cost: 99 }]).players;
  const flagged = playerRecords([player(1, { status: 'd' })]).players;
  assert.equal(availabilityHash(base, 11, 12), availabilityHash(priced, 11, 12));
  assert.notEqual(availabilityHash(base, 11, 12), availabilityHash(flagged, 11, 12));
});

test('path carries season, gameweek and time', () => {
  assert.equal(capturePath(make()), 'captures/2026-27/gw12/20261126T181506Z.json.gz');
});

test('capture reasons: first, change, interval, deadline, kickoff, none', () => {
  const now = Date.parse('2026-11-27T10:00:00Z');
  const last = { availabilityHash: 'x', capturedAt: new Date(now - HOUR).toISOString() };
  const base = { now, last, hash: 'x', nextDeadline: '2026-11-27T18:30:00Z', fixtures: [] };
  assert.deepEqual(captureReasons({ ...base, last: null }), ['first']);
  assert.deepEqual(captureReasons(base), []);
  assert.deepEqual(captureReasons({ ...base, hash: 'y' }), ['changed']);
  assert.deepEqual(captureReasons({ ...base, last: { ...last, capturedAt: new Date(now - 6 * HOUR).toISOString() } }), ['interval']);
  assert.deepEqual(captureReasons({ ...base, nextDeadline: new Date(now + 3 * HOUR).toISOString() }), ['deadline-window']);
  assert.deepEqual(captureReasons({ ...base, nextDeadline: new Date(now - HOUR).toISOString() }), []);
  assert.deepEqual(captureReasons({ ...base, fixtures: [{ kickoff_time: new Date(now + HOUR).toISOString() }] }), ['pre-kickoff']);
});

test('classification never assumes availability', () => {
  const c = {
    currentEvent: 11, nextEvent: 12,
    players: [
      player(1), player(2, { status: 'i' }), player(3, { status: 's' }), player(4, { status: 'd' }),
      player(5, { status: 'u' }), player(6, { chance_of_playing_next_round: 75 }), player(7, { status: 'z' }),
    ],
  };
  assert.equal(classify(c, 1, 12), 'reported_available');
  assert.equal(classify(c, 2, 12), 'reported_unavailable_injury');
  assert.equal(classify(c, 3, 12), 'reported_suspended');
  assert.equal(classify(c, 4, 12), 'doubtful_unknown');
  assert.equal(classify(c, 5, 12), 'not_eligible');
  assert.equal(classify(c, 6, 12), 'unknown');
  assert.equal(classify(c, 6, 11), 'reported_available');
  assert.equal(classify(c, 7, 12), 'unknown');
  assert.equal(classify(c, 99, 12), 'unknown');
  assert.equal(classify(c, 1, 14), 'unknown');
  assert.equal(classify(null, 1, 12), 'unknown');
});

test('deadline capture is graded and never taken after the deadline', () => {
  const d = '2026-11-27T18:30:00Z';
  const at = capturedAt => ({ nextEvent: 12, capturedAt });
  assert.equal(deadlineCapture([at('2026-11-27T17:00:00Z'), at('2026-11-27T19:00:00Z')], 12, d).grade, 'deadline');
  assert.equal(deadlineCapture([at('2026-11-26T20:00:00Z')], 12, d).grade, 'early');
  assert.equal(deadlineCapture([at('2026-11-25T10:00:00Z')], 12, d).grade, 'none');
  assert.equal(deadlineCapture([at('2026-11-27T19:00:00Z')], 12, d).grade, 'none');
  assert.equal(deadlineCapture([at('2026-11-27T17:00:00Z')], 13, d).grade, 'none');
});

test('an existing capture is never overwritten', () => {
  const root = mkdtempSync(join(tmpdir(), 'avail-'));
  try {
    writeCapture(root, make());
    const before = readCapture(listCaptures(root)[0]);
    assert.throws(() => writeCapture(root, make({ label: 'manual' })), /EEXIST/);
    assert.deepEqual(readCapture(listCaptures(root)[0]), before);
    writeCapture(root, make({ capturedAt: '2026-11-26T19:00:00.000Z' }));
    assert.equal(listCaptures(root).length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
