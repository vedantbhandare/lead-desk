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
