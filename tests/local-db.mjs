// Только для проверок. Используются все миграции и отдельная база в памяти для каждого сценария.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Для тестов миграций создаём состояние схемы 0004 напрямую. Текущий
// обработчик подключения уже требует 0010, а старые cookie должны работать.
export function seedEarlierFamily(db) {
  const journalId = crypto.randomUUID(), now = Date.now();
  db.prepare('INSERT INTO journals (id, created_at, recovery_hash) VALUES (?, ?, ?)')
    .run(journalId, now, 'synthetic');
  function member(name, token) {
    const deviceId = crypto.randomUUID(), hash = createHash('sha256').update(token).digest('hex');
    db.prepare(`INSERT INTO devices (id, journal_id, token_hash, name, created_at, last_seen)
      VALUES (?, ?, ?, ?, ?, ?)`).run(deviceId, journalId, 'session:' + hash, name, now, now);
    db.prepare('INSERT INTO sessions (token_hash, device_id, expires_at) VALUES (?, ?, ?)')
      .run(hash, deviceId, now + 90 * 864e5);
    return { journalId, deviceId, cookie: '__Host-hvostik=' + token };
  }
  return { a: member('А', 'a'.repeat(43)), b: member('Б', 'b'.repeat(43)) };
}

export function localDB({ through = Infinity, snapshot = null } = {}) {
  const db = new DatabaseSync(snapshot ?? ':memory:');
  if (snapshot) {
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw new Error('incomplete test backup');
    through=0;
  }
  const dir = new URL('../migrations/', import.meta.url);
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  for (const name of files.slice(0, through)) db.exec(readFileSync(new URL(name, dir), 'utf8'));

  class Statement {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...args) { return new Statement(this.sql, args); }
    async first(column) {
      const row = db.prepare(this.sql).get(...this.args);
      return (column ? row?.[column] : row) ?? null;
    }
    runNow() {
      const results = db.prepare(this.sql).all(...this.args);
      const { changes } = db.prepare('SELECT changes() AS changes').get();
      return { results, meta: { changes }, success: true };
    }
    async all() { return this.runNow(); }
    async run() { return this.runNow(); }
  }

  const DB = {
    prepare(sql) { return new Statement(sql); },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(s => s.runNow());
        db.exec('COMMIT');
        return results;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  };
  return { db, DB, Statement };
}

// Миграционный тест может сохранить историческое состояние, проверить его
// и только затем запустить сервер текущего выпуска на полной схеме.
export function finishMigrations(db,after) {
  const dir = new URL('../migrations/',import.meta.url);
  for (const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort().slice(after))
    db.exec(readFileSync(new URL(name,dir),'utf8'));
}
