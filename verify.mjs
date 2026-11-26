// Checks every stored capture is readable and consistent with its own name and contents.
import { dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION, availabilityHash, capturePath } from './lib.mjs';
import { listCaptures, readCapture } from './store.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const files = listCaptures(root);
const problems = [];

for (const file of files) {
  const name = relative(root, file).replaceAll('\\', '/');
  try {
    const c = readCapture(file);
    if (c.schemaVersion !== SCHEMA_VERSION) problems.push(`${name}: unknown schema ${c.schemaVersion}`);
    if (capturePath(c) !== name) problems.push(`${name}: contents belong at ${capturePath(c)}`);
    if (availabilityHash(c.players, c.currentEvent, c.nextEvent) !== c.availabilityHash) problems.push(`${name}: availability hash mismatch`);
    if (new Set(c.players.map(p => p.id)).size !== c.players.length) problems.push(`${name}: duplicate player ids`);
    if (c.players.length < 500) problems.push(`${name}: only ${c.players.length} players`);
  } catch (err) {
    problems.push(`${name}: ${err.message}`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`${files.length} captures verified.`);
}
