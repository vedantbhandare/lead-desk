# Incidents

## Setup Note: `npm test` failed on Node v24.9.0 (Windows)

- **How it was found:** Running `npm test` right after cloning failed with `MODULE_NOT_FOUND: Cannot find module '...\lead-desk\test'`.
- **Cause:** `package.json` had `"test": "node --test test/"`. On Node v24.9.0 on Windows, passing the directory path `test/` causes Node's loader to try resolving it as a CommonJS module instead of discovering test files inside it.
- **Fix:** Changed the `test` script in `package.json` to `"node --test"`, which automatically discovers `*.test.js` files under `test/` on Node 22.13+ across platforms.
- **Remaining limits:** None.

## 1. Late-night leads missing from next morning's summary

- **How it was found:** Reading `server/lib/digest.js` alongside the production claims in `README.md`. `README.md` claimed AWS Lambda in `ap-south-1` runs on an IST clock, which contradicts official AWS Lambda documentation (Lambda execution environments always run in UTC by default regardless of region).
- **Cause:** In `server/lib/digest.js:8`, `const start = new Date(\`${ymd}T00:00:00\`)` omitted the `+05:30` timezone offset (unlike `end` on line 9). On a UTC host, `start` resolved to `00:00:00Z` (`05:30:00 IST`), silently dropping every lead arriving between `00:00:00 IST` and `05:29:59.999 IST` (`18:30:00Z`–`23:59:59.999Z` the previous UTC evening).
- **Fix:** Added the explicit `+05:30` offset to `start` in `server/lib/digest.js` (`new Date(\`${ymd}T00:00:00+05:30\`)`) and updated the comment and the incorrect claim in `README.md`. Added `test/digest.test.js`, which runs the digest inside a subprocess with `TZ=UTC` to reproduce production conditions even on an IST machine.
- **Remaining limits:** `POST /api/internal/digest` is still unauthenticated and not idempotent per day (multiple calls on the same morning send duplicate digest emails). It also assumes India's fixed UTC+05:30 offset.

## 2. "Leads today" counter drops to zero on the live site

- **How it was found:** Reading `server/app.js` alongside `README.md`, which describes multiple concurrent AWS Lambda instances that are frozen and recycled when idle.
- **Cause:** `server/app.js:13-14, 52-56, 61-63` kept `leadsToday` and `counterDay` in process memory instead of the database. Any cold start, recycle, or request routed to a different Lambda instance returned `0` (or only the leads that single instance had handled). It also used `clock().toDateString()` (UTC on Lambda, not IST), and `GET /api/stats` never reset on a day boundary when no new lead arrived.
- **Fix:** Removed the in-memory counter and changed `GET /api/stats` to query `COUNT(*)` from the `leads` table for the current IST day (`00:00:00+05:30` to `23:59:59.999+05:30`). Also passed `clock().toISOString()` as `created_at` when inserting leads so timestamps consistently follow the injected clock. Added `test/stats.test.js` covering both multiple app instances sharing a database and IST midnight rollover.
- **Remaining limits:** `GET /api/stats` does not require authentication and returns the global count across both teams. An index on `leads(created_at)` would help at larger scale (added in the performance fix).

## 3. Leads list takes several seconds to load with a few hundred leads

- **How it was found:** Reading `GET /api/leads` in `server/app.js` alongside `README.md`, which notes every query against the hosted SQLite database costs about 10 ms in network round-trip latency.
- **Cause:** `server/app.js:65-78` fetched all leads and then looped over each lead with `leads.map(...)`, executing two separate queries per row (`SELECT name FROM users WHERE id = ?` and `SELECT COUNT(*) AS count FROM notes WHERE lead_id = ?`). For 300 leads with half assigned, that ran 452 queries (~4.5 s at 10 ms/query). Additionally, `notes(lead_id)` and `leads(created_at)` had no indexes.
- **Fix:** Replaced the N+1 loop with a single SQL query using `LEFT JOIN users` and a grouped `LEFT JOIN` subquery on `notes` to compute `owner_name` and `notes_count` in one round trip. Added migration `004_indexes.sql` with indexes on `notes(lead_id)` and `leads(created_at)`. Added `test/leads-performance.test.js`, which asserts `GET /api/leads` runs at most 2 queries (`currentUser` + leads query) for 300 leads and verifies `owner_name` and `notes_count` values.
- **Remaining limits:** `GET /api/leads` is still unpaginated. With tens of thousands of leads, response payload size and rendering time in the browser would become the next bottleneck.

## 4. Sales manager can see leads belonging to the Accounts team

- **How it was found:** Checking `server/lib/access.js` and auditing every route in `server/app.js` that reads or modifies leads.
- **Cause:**
  1. `server/lib/access.js:6` returned `{ where: '1 = 1', params: [] }` for both `admin` and `manager`, contradicting its own documented rule that managers only see their own team's leads.
  2. `GET /api/leads/:id` and `POST /api/leads/:id/notes` in `server/app.js` only checked `requireUser` and fetched leads strictly by `id` without applying `leadScope(req.user)`, allowing any signed-in user to read or comment on any lead by ID (IDOR).
- **Fix:** Updated `leadScope` so `manager` is scoped to `leads.team = ?` (`user.team`). Applied `leadScope(req.user)` to both `GET /api/leads/:id` and `POST /api/leads/:id/notes`, returning `404` when a lead does not exist or is outside the caller's scope. Added `test/access.test.js` covering admin, sales manager, accounts manager, member, and unauthenticated access across all three endpoints.
- **Remaining limits:** Authentication still trusts the raw `x-user-id` header because the app has no login system (per `README.md`), so real authentication/sessions would be required before production exposure. `GET /api/users` and `GET /api/stats` also remain unauthenticated.

## 5. Notes on every lead show up empty after the latest migration

- **How it was found:** Reading `server/migrations/003_notes_content.sql`, `server/app.js` (`GET /api/leads/:id`), and `server/seed.js`.
- **Cause:** `server/migrations/003_notes_content.sql:4` ran `UPDATE notes SET content = body WHERE content IS NOT NULL;` right after adding the nullable `content` column. Because every existing row had `content IS NULL`, the inverted `WHERE` clause updated zero rows. `GET /api/leads/:id` selects `notes.content AS text`, so all existing notes returned `null` and displayed blank boxes. In addition, `server/seed.js:35` only inserted `body` and omitted `content`, leaving freshly seeded notes with `content = NULL` as well.
- **Fix:** Left applied migration `003_notes_content.sql` untouched and added a new migration, `server/migrations/005_backfill_notes_content.sql`, running `UPDATE notes SET content = body WHERE content IS NULL;` so only missing values are backfilled and any existing non-null `content` is preserved. Updated `server/seed.js` to populate both `body` and `content`. Added `test/notes-migration.test.js`, which stages migrations `001`–`003`, inserts both a NULL-content legacy note and a note with existing content, runs pending migrations, and asserts the API returns both texts accurately.
- **Remaining limits:** Both `body` and `content` columns remain on `notes` until a future release drops `body`. Existing local databases created by running the old `seed.js` will be fixed automatically on the next `npm run migrate` (or server startup).

## 6. Duplicate thank-you email and duplicate lead on submit

- **How it was found:** Reading `POST /api/leads` in `server/app.js`, `server/migrations/001_init.sql`, and `web/src/EnquiryForm.jsx`.
- **Cause:**
  1. `leads.submission_id` had no `UNIQUE` index/constraint, and `POST /api/leads` never checked for an existing row with the same `submission_id`.
  2. `await mailer.send(...)` ran *before* `INSERT INTO leads`, so two concurrent requests with the same `submission_id` (double-tap on a slow connection or retry) both sent emails and both inserted rows.
  3. On the frontend, `EnquiryForm.jsx` had no in-flight guard and never disabled the Send button while submitting.
- **Fix:** Added migration `006_unique_submission_id.sql`, which first clears `submission_id` to `NULL` on all but the lowest `id` in each duplicate non-null `submission_id` group (without deleting any leads or notes), and then creates a partial unique index `ON leads(submission_id) WHERE submission_id IS NOT NULL` (so multiple NULLs remain allowed). Updated `POST /api/leads` to insert atomically with `INSERT OR IGNORE` before sending the thank-you email; if `changes === 0` for a non-null `submission_id`, it returns `200 { id, duplicate: true }` without sending another email. Also trimmed string inputs safely and passed trimmed `email` to the mailer. In `EnquiryForm.jsx`, added a `submitting` guard and disabled the Send button while in flight. Added `test/idempotency.test.js` covering concurrent double-submits, sequential retries, distinct IDs, omitted IDs, and migrating a database that already contains duplicate `submission_id` rows with notes.
- **Remaining limits:** Old duplicate lead rows and their notes are intentionally kept (not deleted) so they stay visible for the team to review and merge manually if needed. If `mailer.send` fails after the lead row is inserted, the lead is saved without a thank-you email (a retry with the same `submission_id` won't resend it); an outbox/retry queue would make email delivery fully durable.
