// Only the host launcher reads stdout. Never log this capability or put it in a query string.
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database.mjs';
const path = process.env.LOCAT_DATABASE_FILE ?? './server/data/locat.sqlite';
const check = new DatabaseSync(path,{readOnly:true});
check.close();
const db = openDatabase(path);
try {
  const ticket = db.issueHostTicket();
  process.stdout.write(ticket ? '/server#host=' + ticket : '/server');
} finally { db.close(); }
