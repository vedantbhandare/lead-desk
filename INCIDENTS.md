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
