import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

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
