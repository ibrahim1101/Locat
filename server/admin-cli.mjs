import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { openDatabase } from './database.mjs';

const scrypt = promisify(scryptCb);
const dbPath = resolve(process.env.LOCAT_DATABASE_FILE ?? './server/data/locat.sqlite');
const pause = process.argv[2] === 'setup' && process.argv[3] === '--pause';
const [,, command, usernameArg, extra] = pause ? process.argv.slice(0,3) : process.argv;

function usage() {
  console.log(`Locat Admin CLI (local database: ${dbPath})
Usage:
  node server/admin-cli.mjs list
  node server/admin-cli.mjs setup
  node server/admin-cli.mjs promote <username>
  node server/admin-cli.mjs demote <username>
  node server/admin-cli.mjs enable <username>
  node server/admin-cli.mjs disable <username>
  node server/admin-cli.mjs reset-password <username>
`);
}

if (!command || ['help', '-h', '--help'].includes(command)) {
  usage();
  process.exit(0);
}

const db = openDatabase(dbPath);
try {
  if (command === 'list') {
    const users = db.adminUsers();
    if (!users.length) { console.log('No users found.'); }
    else {
      console.table(users.map(u => ({
        username: u.username,
        displayName: u.displayName,
        lcCode: `LC-${u.lcCode}`,
        role: u.role,
        status: u.status,
        sessions: u.sessions,
      })));
    }
    process.exit(0);
  }

  if (extra || command === 'create-admin') throw new Error('Run npm run admin. Passwords must never be passed as arguments.');
  if (command === 'setup' || command === 'reset-password') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Open an interactive terminal on the server.');
    if (command === 'setup' && db.adminUsers().some(u => u.role === 'admin')) throw new Error('Administrator already configured. Sign in or run node server/admin-cli.mjs reset-password USERNAME.');
    console.log('Locat server • ' + dbPath);
    let hidden = false;
    const output = new Writable({write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    }});
    const cli = createInterface({input:process.stdin, output, terminal:true, historySize:0});
    const secret = async label => {
      process.stdout.write(label);
      hidden = true;
      try { return await cli.question(''); }
      finally { hidden = false; console.log(); }
    };
    try {
      const username = (usernameArg ?? await cli.question('Administrator username: ')).trim().replace(/^@/, '').toLowerCase();
      if (!/^[a-z0-9_]{3,32}$/.test(username)) throw new Error('Use 3–32 letters, digits or underscores.');
      const user = db.userByName(username);
      if (command === 'setup' && user) throw new Error('Choose a new username. Existing accounts are never promoted automatically.');
      if (command === 'reset-password' && !user) throw new Error('Account not found.');
      const displayName = user ? user.displayName : (await cli.question('Display name (Enter to use username): ')).trim() || username;
      if (displayName.length > 80) throw new Error('Display name exceeds 80 characters.');
      const min = Math.max(12, db.getServerSettings().minPasswordLength);
      const password = await secret('Password (' + min + '–256 characters, input hidden): ');
      if (password.length < min || password.length > 256 || !password.trim()) throw new Error('Invalid password length or blank password.');
      if (password !== await secret('Confirm password: ')) throw new Error('Passwords did not match.');
      const salt = randomBytes(16).toString('hex');
      const hash = (await scrypt(password, salt, 64)).toString('hex');
      if (user) {
        db.adminResetPassword(user.id, salt, hash);
        db.audit(user.id, 'cli.user.password_reset', 'warn');
        console.log('Password reset. Previous sessions revoked.');
      } else {
        db.createFirstAdmin({id:randomBytes(16).toString('hex'),username,displayName,salt,hash});
        console.log('Administrator created. Sign in as @' + username + ' on this server.');
      }
    } finally { cli.close(); }
  } else {
  const username = (usernameArg || '').trim().toLowerCase();
  const user = db.userByName(username);
  if (!user) { console.error(`User not found: ${username}`); process.exit(1); }

  if (command === 'promote') {
    db.adminSetUserRole(user.id, 'admin');
    db.adminSetUserStatus(user.id, 'active');
    db.audit(user.id, 'cli.user.promoted', 'warn');
    console.log(`Promoted @${user.username} to active administrator.`);
  } else if (command === 'demote') {
    db.adminSetUserRole(user.id, 'user');
    db.audit(user.id, 'cli.user.demoted', 'warn');
    console.log(`Demoted @${user.username} to standard user.`);
  } else if (command === 'enable') {
    db.adminSetUserStatus(user.id, 'active');
    db.audit(user.id, 'cli.user.enabled', 'warn');
    console.log(`Enabled @${user.username}.`);
  } else if (command === 'disable') {
    db.adminSetUserStatus(user.id, 'disabled');
    db.audit(user.id, 'cli.user.disabled', 'warn');
    console.log(`Disabled @${user.username} and revoked all sessions.`);
  } else {
    console.error(`Unknown command: ${command}`);
    usage();
    process.exit(1);
  }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
  if (pause && process.stdin.isTTY) {
    const prompt = createInterface({input:process.stdin,output:process.stdout});
    try { await prompt.question('Press Enter to close.'); } finally { prompt.close(); }
  }
}
