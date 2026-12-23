import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { addUser } from './helpers.js';

test('new migration backfills empty notes.content from body without overwriting existing content', async () => {
  const tempMigrations = mkdtempSync(join(tmpdir(), 'lead-desk-mig-'));
  let server;
  try {
    // Stage only migrations 001..003 to simulate the production DB right after 003 ran.
    for (const file of ['001_init.sql', '002_notes.sql', '003_notes_content.sql']) {
      copyFileSync(join('server/migrations', file), join(tempMigrations, file));
    }

    const db = openDb(':memory:');
    migrate(db, tempMigrations);

    addUser(db, { id: 1, role: 'admin', team: 'sales' });
    const leadId = Number(
      db
        .prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)')
        .run('Priya', 'priya@example.com', 'Need quote', 'sales').lastInsertRowid,
    );

    // Existing note created before/after 003: content stayed NULL because 003 had inverted WHERE.
    db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, NULL)').run(
      leadId,
      1,
      'Called client back',
    );
    // Note that already has non-null content must NOT be overwritten.
    db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)').run(
      leadId,
      1,
      'Old body',
      'New content preserved',
    );

    // Now run all pending migrations (004+).
    migrate(db);

    const app = createApp({ db, mailer: createMailer(db, { delayMs: 0 }) });
    server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/leads/${leadId}`, {
      headers: { 'x-user-id': '1' },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(
      body.notes.map((n) => n.text),
      ['Called client back', 'New content preserved'],
    );
  } finally {
    if (server) await new Promise((r) => server.close(r));
    rmSync(tempMigrations, { recursive: true, force: true });
  }
});
