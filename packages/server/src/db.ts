import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

/** Numbered, append-only migrations. Never edit an existing entry. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE kv_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    email TEXT NOT NULL,
    is_admin INTEGER NOT NULL,
    auth_type TEXT NOT NULL,           -- 'password' | 'apikey'
    immich_token TEXT NOT NULL,        -- encrypted
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE apps (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,              -- 'github' | 'upload' | 'dev'
    repo TEXT,                         -- owner/name for github
    version TEXT NOT NULL,
    manifest TEXT NOT NULL,            -- JSON
    enabled INTEGER NOT NULL DEFAULT 1,
    sha256 TEXT,
    dev_url TEXT,
    previous_version TEXT,
    available_version TEXT,
    available_manifest TEXT,
    last_checked_at INTEGER,
    last_error TEXT,
    installed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE app_grants (
    app_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    permissions TEXT NOT NULL,         -- JSON array granted (immich scopes)
    api_key_id TEXT,
    api_key TEXT,                      -- encrypted
    granted_at INTEGER NOT NULL,
    PRIMARY KEY (app_id, user_id)
  );
  CREATE TABLE pending_key_revocations (
    user_id TEXT NOT NULL,
    api_key_id TEXT NOT NULL,
    PRIMARY KEY (user_id, api_key_id)
  );
  CREATE TABLE app_storage (
    app_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (app_id, scope, key)
  );
  `,
];

export type DB = DatabaseSync;

export function openDb(dataDir: string): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "ica.db");
  const existed = fs.existsSync(file);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db, file, existed);
  return db;
}

export function openMemoryDb(): DB {
  const db = new DatabaseSync(":memory:");
  migrate(db, null, false);
  return db;
}

function migrate(db: DB, file: string | null, existed: boolean): void {
  const current = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (current >= MIGRATIONS.length) return;
  if (file && existed && current > 0) {
    // Back up before touching an existing database.
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}.backup-v${current}-${Date.now()}'`);
  }
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
