import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('GET /api/leads avoids N+1 queries with hundreds of leads and returns accurate owner_name and notes_count', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    addUser(t.db, { id: 2, role: 'member', team: 'sales' });

    const insertLead = t.db.prepare(
      'INSERT INTO leads (name, email, message, team, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertNote = t.db.prepare(
      'INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)',
    );

    const totalLeads = 300;
    const baseTime = Date.parse('2026-06-14T10:00:00.000Z');
    for (let i = 0; i < totalLeads; i++) {
      const ownerId = i % 2 === 0 ? 2 : null;
      const created = new Date(baseTime - i * 60_000).toISOString();
      const { lastInsertRowid } = insertLead.run(
        `Lead ${i}`,
        `lead${i}@example.com`,
        'Hello',
        'sales',
        ownerId,
        created,
      );
      const noteCount = i % 3;
      for (let n = 0; n < noteCount; n++) {
        insertNote.run(lastInsertRowid, 2, `Note ${n}`, `Note ${n}`);
      }
    }

    // Count db.prepare() calls during GET /api/leads to reproduce the impact
    // of ~10ms per-query network round trips on a hosted SQLite service.
    const originalPrepare = t.db.prepare.bind(t.db);
    let queryCount = 0;
    t.db.prepare = (sql) => {
      queryCount += 1;
      return originalPrepare(sql);
    };

    const res = await t.request('/api/leads', { userId: 1 });
    t.db.prepare = originalPrepare;

    assert.equal(res.status, 200);
    assert.equal(res.body.length, totalLeads);

    // 1 query for currentUser + 1 query for the leads list (no N+1).
    assert.ok(queryCount <= 2, `Expected <= 2 queries for ${totalLeads} leads, got ${queryCount} (~${queryCount * 10}ms at 10ms/query)`);

    // Spot-check lead ordering (newest first), owner_name, and notes_count.
    assert.equal(res.body[0].name, 'Lead 0');
    assert.equal(res.body[0].owner_name, 'User 2');
    assert.equal(res.body[0].notes_count, 0);

    assert.equal(res.body[1].name, 'Lead 1');
    assert.equal(res.body[1].owner_name, null);
    assert.equal(res.body[1].notes_count, 1);

    assert.equal(res.body[2].name, 'Lead 2');
    assert.equal(res.body[2].owner_name, 'User 2');
    assert.equal(res.body[2].notes_count, 2);
  } finally {
    await t.close();
  }
});
