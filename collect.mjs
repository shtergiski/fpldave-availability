// Collects one availability capture if one is due.
//
//   node collect.mjs                       scheduled run
//   node collect.mjs --force --label manual
//   node collect.mjs --from <dir> --captured-at <ISO> --label early-import --note "..."
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { availabilityHash, buildCapture, captureReasons, playerRecords } from './lib.mjs';
import { listCaptures, readCapture, writeCapture } from './store.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const value = name => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);

const FPL = 'https://fantasy.premierleague.com/api';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Accept: 'application/json',
};

async function get(path) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, attempt * 10_000));
    try {
      const res = await fetch(`${FPL}${path}`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${path}`);
      const text = await res.text();
      JSON.parse(text);
      return { text, date: res.headers.get('date') };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function main() {
  const from = value('from');
  let bootstrapText, fixturesText, serverDate = null, capturedAt;
  if (from) {
    capturedAt = value('captured-at');
    if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) throw new Error('--from needs --captured-at <ISO time>');
    bootstrapText = readFileSync(join(from, 'bootstrap-static.json'), 'utf-8');
    fixturesText = readFileSync(join(from, 'fixtures.json'), 'utf-8');
  } else {
    const b = await get('/bootstrap-static/');
    const f = await get('/fixtures/');
    bootstrapText = b.text;
    fixturesText = f.text;
    serverDate = b.date;
    capturedAt = new Date().toISOString();
  }

  const files = listCaptures(root);
  const last = files.length ? readCapture(files[files.length - 1]) : null;
  let reasons;
  if (from) reasons = ['import'];
  else if (flag('force')) reasons = ['manual'];
  else {
    const bootstrap = JSON.parse(bootstrapText);
    const current = bootstrap.events.find(e => e.is_current)?.id ?? null;
    const next = bootstrap.events.find(e => e.is_next) ?? null;
    reasons = captureReasons({
      now: Date.parse(capturedAt),
      last,
      hash: availabilityHash(playerRecords(bootstrap.elements).players, current, next?.id ?? null),
      nextDeadline: next?.deadline_time,
      fixtures: JSON.parse(fixturesText),
    });
  }
  if (!reasons.length) {
    console.log(`Nothing due. Last capture ${last.capturedAt}; availability unchanged.`);
    return;
  }

  const capture = buildCapture({
    bootstrapText, fixturesText, capturedAt, serverDate,
    label: value('label') ?? 'scheduled', note: value('note'), reasons,
  });
  const path = writeCapture(root, capture);
  console.log(`Stored ${path} (${capture.players.length} players, next GW ${capture.nextEvent}, reasons: ${reasons.join(', ')})`);
}

main().catch(err => {
  console.error(`Capture failed: ${err.message}`);
  process.exitCode = 1;
});
