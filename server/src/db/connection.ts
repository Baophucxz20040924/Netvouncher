import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { MIGRATIONS } from './migrations.ts';

export type DB = DatabaseSync;
export type Params = Record<string, SQLInputValue>;

const stmtCache = new WeakMap<DB, Map<string, StatementSync>>();

function stmt(db: DB, sql: string): StatementSync {
  let cache = stmtCache.get(db);
  if (!cache) {
    cache = new Map();
    stmtCache.set(db, cache);
  }
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

export function one<T>(db: DB, sql: string, params: Params = {}): T | undefined {
  return stmt(db, sql).get(params) as T | undefined;
}

export function all<T>(db: DB, sql: string, params: Params = {}): T[] {
  return stmt(db, sql).all(params) as T[];
}

export function run(db: DB, sql: string, params: Params = {}): { changes: number; lastInsertRowid: number } {
  const r = stmt(db, sql).run(params);
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

/**
 * Chạy fn trong một transaction. fn phải là hàm đồng bộ (không await bên trong),
 * nhờ vậy mọi thao tác trong transaction không xen kẽ với request khác.
 */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error('tx() không nhận hàm async');
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function openDb(file: string): DB {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

export function schemaVersion(db: DB): number {
  return Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
}

function migrate(db: DB): void {
  const current = schemaVersion(db);
  for (let v = current; v < MIGRATIONS.length; v++) {
    tx(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}
