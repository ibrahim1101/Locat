import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createMatrixAppserviceRegistration } from './matrixAppserviceConfig.mjs';
import { openDatabase } from './database.mjs';

const [,, serverNameArg, outPathArg] = process.argv;
if (!serverNameArg || !outPathArg || ['help', '-h', '--help'].includes(serverNameArg)) {
  console.log(`Locat Matrix Appservice Setup
Generates a strict, single-instance Matrix appservice registration file (mode 0600).

Usage:
  node server/matrix-setup.mjs <matrix-server-name> <output-file>

Example:
  node server/matrix-setup.mjs matrix.locat.home ./deploy/matrix-config/locat-appservice.json
`);
  process.exit(serverNameArg ? 0 : 1);
}

const dbPath = resolve(process.env.LOCAT_DATABASE_FILE ?? './server/data/locat.sqlite');
const db = openDatabase(dbPath);
try {
  const reg = createMatrixAppserviceRegistration(db.serverId, serverNameArg.trim());
  const out = resolve(outPathArg);
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  writeFileSync(out, JSON.stringify(reg, null, 2) + '\n', { mode: 0o600 });
  try { chmodSync(out, 0o600); } catch { /* Windows ACLs apply */ }
  console.log(`Generated Matrix appservice registration for serverId=${db.serverId} at:`);
  console.log(`  ${out}`);
  console.log('Keep this file private (never commit it or expose it to browsers).');
  console.log('Next: set LOCAT_MATRIX_APPSERVICE_FILE=' + out + ' when starting Locat with your Matrix sidecar.');
} finally {
  db.close();
}
