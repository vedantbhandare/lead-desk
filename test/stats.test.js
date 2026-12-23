import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  }
  return { request, close: () => new Promise((r) => server.close(r)) };
}

test('leadsToday stays consistent across multiple app instances sharing the same database', async () => {
  const db = openDb(':memory:');
  migrate(db);
  const now = new Date('2026-06-14T10:00:00.000Z'); // 15:30 IST
  const clock = () => now;

  // Instance A handles the lead submission.
  const instanceA = await listen(createApp({ db, mailer: createMailer(db, { delayMs: 0 }), clock }));
  // Instance B is a fresh/cold instance handling the dashboard poll.
  const instanceB = await listen(createApp({ db, mailer: createMailer(db, { delayMs: 0 }), clock }));

  try {
    const created = await instanceA.request('/api/leads', {
      method: 'POST',
      body: { name: 'Aarav', email: 'aarav@example.com', message: 'Quote please' },
    });
    assert.equal(created.status, 201);

    const statsB = await instanceB.request('/api/stats');
    assert.equal(statsB.status, 200);
    assert.equal(statsB.body.leadsToday, 1);
  } finally {
    await instanceA.close();
    await instanceB.close();
  }
});

test('leadsToday resets on IST midnight and counts only current IST day leads', async () => {
  const db = openDb(':memory:');
  migrate(db);
  let now = new Date('2026-06-14T18:29:00.000Z'); // 2026-06-14 23:59 IST
  const clock = () => now;

  const instance = await listen(createApp({ db, mailer: createMailer(db, { delayMs: 0 }), clock }));

  try {
    await instance.request('/api/leads', {
      method: 'POST',
      body: { name: 'Yesterday', email: 'y@example.com', message: 'Hi' },
    });
    assert.equal((await instance.request('/api/stats')).body.leadsToday, 1);

    // Move past IST midnight to 2026-06-15 00:01 IST (still 2026-06-14T18:31:00Z in UTC).
    now = new Date('2026-06-14T18:31:00.000Z');
    assert.equal((await instance.request('/api/stats')).body.leadsToday, 0);

    await instance.request('/api/leads', {
      method: 'POST',
      body: { name: 'Today', email: 't@example.com', message: 'Hi' },
    });
    assert.equal((await instance.request('/api/stats')).body.leadsToday, 1);
  } finally {
    await instance.close();
  }
});
