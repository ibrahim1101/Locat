import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, mkdtempSync, renameSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { createServerBackup } from './createBackup.mjs';
import { verifyServerBackup } from './verifyBackup.mjs';
import { openDatabase } from './database.mjs';

// Offline only. Never expose this operation over HTTP.
const file = process.env.LOCAT_DATABASE_FILE;
if (process.argv.length !== 3 || process.argv[2] !== '--archive-and-reset' ||
    !file || !isAbsolute(file) || !lstatSync(file).isFile()) {
  throw new Error('Select an existing offline database by absolute path and specify --archive-and-reset');
}
const archive = mkdtempSync(join(dirname(file), 'pre-reset-'));
const fresh = join(archive, 'new.sqlite');
const next = openDatabase(fresh);
try {
  if (!next.health().accessible || next.adminUsers().length) throw new Error('New database failed verification');
} finally { next.close(); }
const snapshot = join(archive, 'backup.sqlite');
const original = join(archive, 'original.sqlite');
const before = new DatabaseSync(file);
try {
  if (before.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw new Error('Database busy');
  const version = before.prepare('PRAGMA data_version').get().data_version;
  const { sha256 } = await createServerBackup(file, snapshot);
  const report = await verifyServerBackup(snapshot, { expectedSha256: sha256 });
  if (!report.expectedHashMatched || version !== before.prepare('PRAGMA data_version').get().data_version) {
    throw new Error('Database changed during backup');
  }
  console.log('Verified backup', snapshot, sha256, report.counts);
} finally { before.close(); }
for (const path of [file, fresh]) {
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix))) {
    throw new Error('SQLite sidecars still present. Stop all database clients first.');
  }
}
renameSync(file, original);
try { renameSync(fresh, file); }
catch (error) {
  if (!existsSync(file)) renameSync(original, file);
  throw error;
}
console.log('Empty database ready. Previous database archived at', original);
