import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

function seedScenario(db) {
  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  addUser(db, { id: 2, role: 'manager', team: 'sales' });
  addUser(db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(db, { id: 4, role: 'member', team: 'sales' });
  addUser(db, { id: 5, role: 'member', team: 'accounts' });

  const insertLead = db.prepare(
    'INSERT INTO leads (name, email, message, team, owner_id) VALUES (?, ?, ?, ?, ?)',
  );
  const salesMine = Number(insertLead.run('Sales Mine', 'sm@e.com', 'hi', 'sales', 4).lastInsertRowid);
  const salesOther = Number(insertLead.run('Sales Manager Owned', 'so@e.com', 'hi', 'sales', 2).lastInsertRowid);
  const salesUnassigned = Number(insertLead.run('Sales Unassigned', 'su@e.com', 'hi', 'sales', null).lastInsertRowid);
  const accountsLead = Number(insertLead.run('Accounts Secret', 'ac@e.com', 'billing', 'accounts', 5).lastInsertRowid);
  return { salesMine, salesOther, salesUnassigned, accountsLead };
}

test('admin can list, read, and comment on all leads', async () => {
  const t = await startTestServer();
  try {
    const ids = seedScenario(t.db);
    const list = await t.request('/api/leads', { userId: 1 });
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 4);

    assert.equal((await t.request(`/api/leads/${ids.accountsLead}`, { userId: 1 })).status, 200);
    assert.equal(
      (await t.request(`/api/leads/${ids.accountsLead}/notes`, { method: 'POST', userId: 1, body: { text: 'Admin note' } })).status,
      201,
    );
  } finally {
    await t.close();
  }
});

test('sales manager sees only sales leads and cannot access accounts leads by id', async () => {
  const t = await startTestServer();
  try {
    const ids = seedScenario(t.db);
    const list = await t.request('/api/leads', { userId: 2 });
    assert.equal(list.status, 200);
    assert.ok(list.body.every((l) => l.team === 'sales'));
    assert.equal(list.body.length, 3);

    // Allowed: own team lead
    assert.equal((await t.request(`/api/leads/${ids.salesMine}`, { userId: 2 })).status, 200);

    // Denied: accounts lead detail & note creation
    assert.equal((await t.request(`/api/leads/${ids.accountsLead}`, { userId: 2 })).status, 404);
    assert.equal(
      (await t.request(`/api/leads/${ids.accountsLead}/notes`, { method: 'POST', userId: 2, body: { text: 'Snooping' } })).status,
      404,
    );
  } finally {
    await t.close();
  }
});

test('accounts manager sees only accounts leads and cannot access sales leads by id', async () => {
  const t = await startTestServer();
  try {
    const ids = seedScenario(t.db);
    const list = await t.request('/api/leads', { userId: 3 });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.map((l) => l.id), [ids.accountsLead]);

    assert.equal((await t.request(`/api/leads/${ids.salesMine}`, { userId: 3 })).status, 404);
    assert.equal(
      (await t.request(`/api/leads/${ids.salesMine}/notes`, { method: 'POST', userId: 3, body: { text: 'Cross-team' } })).status,
      404,
    );
  } finally {
    await t.close();
  }
});

test('member sees only own or unassigned leads in their team across all endpoints', async () => {
  const t = await startTestServer();
  try {
    const ids = seedScenario(t.db);
    const list = await t.request('/api/leads', { userId: 4 });
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.body.map((l) => l.id).sort((a, b) => a - b),
      [ids.salesMine, ids.salesUnassigned].sort((a, b) => a - b),
    );

    assert.equal((await t.request(`/api/leads/${ids.salesMine}`, { userId: 4 })).status, 200);
    assert.equal((await t.request(`/api/leads/${ids.salesUnassigned}`, { userId: 4 })).status, 200);
    assert.equal((await t.request(`/api/leads/${ids.salesOther}`, { userId: 4 })).status, 404);
    assert.equal((await t.request(`/api/leads/${ids.accountsLead}`, { userId: 4 })).status, 404);
    assert.equal(
      (await t.request(`/api/leads/${ids.accountsLead}/notes`, { method: 'POST', userId: 4, body: { text: 'No' } })).status,
      404,
    );
  } finally {
    await t.close();
  }
});

test('unauthenticated requests to lead endpoints return 401', async () => {
  const t = await startTestServer();
  try {
    const ids = seedScenario(t.db);
    assert.equal((await t.request('/api/leads')).status, 401);
    assert.equal((await t.request(`/api/leads/${ids.salesMine}`)).status, 401);
    assert.equal(
      (await t.request(`/api/leads/${ids.salesMine}/notes`, { method: 'POST', body: { text: 'Hi' } })).status,
      401,
    );
  } finally {
    await t.close();
  }
});
