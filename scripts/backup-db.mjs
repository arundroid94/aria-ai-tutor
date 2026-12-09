#!/usr/bin/env node
// Consistent online backup of the learning memory (SQLite) — safe while the server is running.
// Uses SQLite's VACUUM INTO (a compact, transaction-consistent copy). Keeps the newest N copies.
//   node scripts/backup-db.mjs [backupDir] [keep]
//   env: MEMORY_DB (default data/learning.db), BACKUP_DIR, BACKUP_KEEP (default 14)
import { mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = path.resolve(root, process.env.MEMORY_DB || 'data/learning.db');
const dir = path.resolve(process.argv[2] || process.env.BACKUP_DIR || path.join(path.dirname(src), 'backups'));
const keep = Number(process.argv[3] || process.env.BACKUP_KEEP || 14);

if (!existsSync(src)) { console.error(`No database at ${src}`); process.exit(1); }
const emit = process.emitWarning;
process.emitWarning = (w, ...r) => (/SQLite/i.test(String(w?.message ?? w)) ? undefined : emit.call(process, w, ...r));
const { DatabaseSync } = await import('node:sqlite');
process.emitWarning = emit;

mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
const out = path.join(dir, `learning-${stamp}.db`);
const db = new DatabaseSync(src, { readOnly: true });
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup written: ${out}`);

const old = readdirSync(dir).filter((f) => /^learning-.*\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) rmSync(path.join(dir, f));
if (old.length) console.log(`Removed ${old.length} old backup(s)`);
