import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate } from '../server/db.js';
import { startTestServer, addUser } from './helpers.js';

test('concurrent double-submit with same submission_id creates one lead and sends one email', async () => {
  const t = await startTestServer();
  try {
    const payload = {
      name: 'Rohan',
      email: 'rohan@example.com',
      message: 'Need a quote',
      submission_id: 'sub-double-tap-001',
    };

    const [first, second] = await Promise.all([
      t.request('/api/leads', { method: 'POST', body: payload }),
      t.request('/api/leads', { method: 'POST', body: payload }),
    ]);

    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(first.body.id, second.body.id);
  } finally {
    await t.close();
  }
});

test('sequential retry with same submission_id does not duplicate lead or email', async () => {
  const t = await startTestServer();
  try {
    const payload = {
      name: 'Anika',
      email: 'anika@example.com',
      message: 'Follow up',
      submission_id: 'sub-retry-002',
    };

    const first = await t.request('/api/leads', { method: 'POST', body: payload });
    const second = await t.request('/api/leads', { method: 'POST', body: payload });

    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(first.body.id, second.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});

test('distinct submission_ids and omitted submission_ids both create separate leads', async () => {
  const t = await startTestServer();
  try {
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'A', email: 'a@example.com', message: 'Hi', submission_id: 'id-1' },
    });
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'B', email: 'b@example.com', message: 'Hi', submission_id: 'id-2' },
    });
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'C', email: 'c@example.com', message: 'Hi' },
    });
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'D', email: 'd@example.com', message: 'Hi' },
    });

    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 4);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 4);
  } finally {
    await t.close();
  }
});

test('migration 006 preserves existing duplicate leads and notes while clearing duplicate submission_ids', () => {
  const tempMigrations = mkdtempSync(join(tmpdir(), 'lead-desk-mig006-'));
  try {
    for (const file of [
      '001_init.sql',
      '002_notes.sql',
      '003_notes_content.sql',
      '004_indexes.sql',
      '005_backfill_notes_content.sql',
    ]) {
      copyFileSync(join('server/migrations', file), join(tempMigrations, file));
    }

    const db = openDb(':memory:');
    migrate(db, tempMigrations);
    addUser(db, { id: 1, role: 'admin', team: 'sales' });

    const insertLead = db.prepare(
      'INSERT INTO leads (name, email, message, team, submission_id) VALUES (?, ?, ?, ?, ?)',
    );
    const insertNote = db.prepare(
      'INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)',
    );

    // Duplicate group 1 (3 rows)
    const dup1a = Number(insertLead.run('Dup 1A', 'd1@e.com', 'm1', 'sales', 'dup-1').lastInsertRowid);
    const dup1b = Number(insertLead.run('Dup 1B', 'd1@e.com', 'm1', 'sales', 'dup-1').lastInsertRowid);
    const dup1c = Number(insertLead.run('Dup 1C', 'd1@e.com', 'm1', 'sales', 'dup-1').lastInsertRowid);
    // Duplicate group 2 (2 rows)
    const dup2a = Number(insertLead.run('Dup 2A', 'd2@e.com', 'm2', 'accounts', 'dup-2').lastInsertRowid);
    const dup2b = Number(insertLead.run('Dup 2B', 'd2@e.com', 'm2', 'accounts', 'dup-2').lastInsertRowid);
    // Non-duplicate and NULL rows
    const uniq = Number(insertLead.run('Uniq', 'u@e.com', 'mu', 'sales', 'uniq-1').lastInsertRowid);
    const null1 = Number(insertLead.run('Null 1', 'n1@e.com', 'mn', 'sales', null).lastInsertRowid);
    const null2 = Number(insertLead.run('Null 2', 'n2@e.com', 'mn', 'sales', null).lastInsertRowid);

    // Attach notes to duplicate rows (including higher-id rows).
    insertNote.run(dup1a, 1, 'Note on 1A', 'Note on 1A');
    insertNote.run(dup1b, 1, 'Note on 1B', 'Note on 1B');
    insertNote.run(dup2b, 1, 'Note on 2B', 'Note on 2B');

    // Applying pending migration 006 must succeed without deleting leads or notes.
    migrate(db);

    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 8);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 3);

    const rows = Object.fromEntries(
      db.prepare('SELECT id, submission_id FROM leads').all().map((r) => [r.id, r.submission_id]),
    );
    assert.equal(rows[dup1a], 'dup-1');
    assert.equal(rows[dup1b], null);
    assert.equal(rows[dup1c], null);
    assert.equal(rows[dup2a], 'dup-2');
    assert.equal(rows[dup2b], null);
    assert.equal(rows[uniq], 'uniq-1');
    assert.equal(rows[null1], null);
    assert.equal(rows[null2], null);

    // Verify all notes remain attached to their original lead ids.
    assert.deepEqual(
      db
        .prepare('SELECT lead_id, content FROM notes ORDER BY lead_id')
        .all()
        .map((r) => ({ lead_id: r.lead_id, content: r.content })),
      [
        { lead_id: dup1a, content: 'Note on 1A' },
        { lead_id: dup1b, content: 'Note on 1B' },
        { lead_id: dup2b, content: 'Note on 2B' },
      ],
    );

    // Verify unique index is enforced after migration.
    assert.throws(() => insertLead.run('Dup 1D', 'd1@e.com', 'm1', 'sales', 'dup-1'), /UNIQUE constraint failed/);
  } finally {
    rmSync(tempMigrations, { recursive: true, force: true });
  }
});
