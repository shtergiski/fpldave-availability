// Reading and writing capture files. A capture file is written once and never replaced.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { capturePath } from './lib.mjs';

export function listCaptures(root) {
  const dir = join(root, 'captures');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter(f => f.endsWith('.json.gz'))
    .map(f => join(dir, f))
    .sort((a, b) => basename(a).localeCompare(basename(b)));
}

export const readCapture = file => JSON.parse(gunzipSync(readFileSync(file)).toString('utf-8'));

/** Writes to a temporary file, then links it into place: the link fails if the name is already taken. */
export function writeCapture(root, capture) {
  const relative = capturePath(capture);
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, gzipSync(JSON.stringify(capture)), { flag: 'wx' });
  try {
    linkSync(temp, target);
  } finally {
    unlinkSync(temp);
  }
  return relative;
}
