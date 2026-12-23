import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('digest includes early-morning IST leads (00:00-05:29 IST) when server TZ is UTC', () => {
  // Run in a subprocess with TZ=UTC to match AWS Lambda production behavior,
  // even when the local machine is set to IST.
  const script = `
    import { openDb, migrate } from './server/db.js';
    import { createMailer } from './server/lib/mailer.js';
    import { runDigest } from './server/lib/digest.js';

    const db = openDb(':memory:');
    migrate(db);
    const insert = db.prepare(
      'INSERT INTO leads (name, email, message, team, created_at) VALUES (?, ?, ?, ?, ?)'
    );

    // Target IST day: 2026-06-14 (runs from 2026-06-13T18:30:00.000Z to 2026-06-14T18:29:59.999Z)
    insert.run('Before Day', 'before@example.com', 'hi', 'sales', '2026-06-13T18:29:59.999Z');   // 2026-06-13 23:59:59.999 IST (exclude)
    insert.run('After Midnight', 'late@example.com', 'hi', 'sales', '2026-06-13T18:30:00.000Z'); // 2026-06-14 00:00:00.000 IST (include)
    insert.run('Two AM IST', 'twoam@example.com', 'hi', 'sales', '2026-06-13T20:30:00.000Z');    // 2026-06-14 02:00:00.000 IST (include)
    insert.run('Midday IST', 'mid@example.com', 'hi', 'sales', '2026-06-14T06:30:00.000Z');      // 2026-06-14 12:00:00.000 IST (include)
    insert.run('Late Night IST', 'night@example.com', 'hi', 'sales', '2026-06-14T18:29:59.999Z');// 2026-06-14 23:59:59.999 IST (include)
    insert.run('Next Day', 'next@example.com', 'hi', 'sales', '2026-06-14T18:30:00.000Z');       // 2026-06-15 00:00:00.000 IST (exclude)

    // Digest runs at 2026-06-15 09:00 IST = 2026-06-15T03:30:00.000Z
    const result = await runDigest(db, createMailer(db, { delayMs: 0 }), new Date('2026-06-15T03:30:00.000Z'));
    console.log(JSON.stringify({
      date: result.date,
      count: result.count,
      names: result.leads.map((l) => l.name),
    }));
  `;

  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, TZ: 'UTC' },
    encoding: 'utf8',
  });
  const result = JSON.parse(output.trim());

  assert.equal(result.date, '2026-06-14');
  assert.equal(result.count, 4);
  assert.deepEqual(result.names, ['After Midnight', 'Two AM IST', 'Midday IST', 'Late Night IST']);
});
