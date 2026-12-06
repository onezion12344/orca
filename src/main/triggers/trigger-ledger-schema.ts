// The trigger ledger file: a current-state row per Trigger plus an append-only attempt log. Payload
// updates and every delete are refused by the database itself, so history cannot be rewritten.
import type SyncDatabase from '../sqlite/sync-database'
import {
  migrateSqliteSchema,
  type SqliteMigration,
  type SqliteSchemaAccess
} from '../sqlite/sqlite-schema-write-floor'

export const TRIGGER_LEDGER_MIGRATIONS: readonly SqliteMigration[] = [
  {
    raisesWriteFloor: true,
    sql: `
  CREATE TABLE triggers (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    source_event_id TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    actor_kind TEXT CHECK(actor_kind IN ('human','bot','service')),
    actor_id TEXT,
    actor_name TEXT,
    thread_key TEXT,
    human INTEGER NOT NULL,
    addresses_agent INTEGER NOT NULL,
    payload TEXT NOT NULL,
    payload_ref TEXT,
    status TEXT NOT NULL
      CHECK(status IN ('received','blocked','skipped','failed','executed','exhausted')),
    attempts INTEGER NOT NULL DEFAULT 0,
    eval_decision TEXT CHECK(eval_decision IN ('would-pass','would-block')),
    eval_reason TEXT,
    eval_mode TEXT CHECK(eval_mode IN ('off','shadow','enforce')),
    eval_enforced INTEGER,
    eval_at INTEGER,
    execution_kind TEXT CHECK(execution_kind IN ('automation_run','webhook_call','dispatch','item')),
    execution_id TEXT,
    execution_automation_id TEXT,
    execution_thread_key TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(source, source_event_id)
  );
  CREATE INDEX idx_triggers_thread ON triggers(thread_key, received_at DESC);
  CREATE INDEX idx_triggers_status ON triggers(status, received_at DESC);

  CREATE TABLE trigger_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trigger_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('blocked','skipped','failed','executed')),
    reason TEXT,
    eval_decision TEXT NOT NULL CHECK(eval_decision IN ('would-pass','would-block')),
    eval_reason TEXT NOT NULL,
    eval_mode TEXT NOT NULL CHECK(eval_mode IN ('off','shadow','enforce')),
    eval_enforced INTEGER NOT NULL,
    eval_at INTEGER NOT NULL,
    execution_kind TEXT CHECK(execution_kind IN ('automation_run','webhook_call','dispatch','item')),
    execution_id TEXT,
    execution_automation_id TEXT,
    execution_thread_key TEXT,
    UNIQUE(trigger_id, attempt)
  );
  CREATE INDEX idx_trigger_attempts_trigger ON trigger_attempts(trigger_id, attempt);
  `
  }
]

/** Added once the tables exist, so the baseline shape stays one migration. */
const TRIGGER_LEDGER_GUARDS = `
CREATE TRIGGER IF NOT EXISTS trigger_payload_immutable
BEFORE UPDATE OF payload ON triggers
BEGIN
  SELECT RAISE(ABORT, 'trigger payload is immutable');
END;
CREATE TRIGGER IF NOT EXISTS trigger_no_delete
BEFORE DELETE ON triggers
BEGIN
  SELECT RAISE(ABORT, 'triggers are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trigger_attempts_no_update
BEFORE UPDATE ON trigger_attempts
BEGIN
  SELECT RAISE(ABORT, 'trigger attempts are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trigger_attempts_no_delete
BEFORE DELETE ON trigger_attempts
BEGIN
  SELECT RAISE(ABORT, 'trigger attempts are append-only');
END;
`

export function migrateTriggerLedger(db: SyncDatabase): SqliteSchemaAccess {
  const access = migrateSqliteSchema(db, TRIGGER_LEDGER_MIGRATIONS)
  if (access === 'current') {
    db.exec(TRIGGER_LEDGER_GUARDS)
  }
  return access
}
