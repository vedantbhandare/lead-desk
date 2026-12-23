# Incidents

## Setup Note: `npm test` failed on Node v24.9.0 (Windows)

- **How it was found:** Running `npm test` right after cloning failed with `MODULE_NOT_FOUND: Cannot find module '...\lead-desk\test'`.
- **Cause:** `package.json` had `"test": "node --test test/"`. On Node v24.9.0 on Windows, passing the directory path `test/` causes Node's loader to try resolving it as a CommonJS module instead of discovering test files inside it.
- **Fix:** Changed the `test` script in `package.json` to `"node --test"`, which automatically discovers `*.test.js` files under `test/` on Node 22.13+ across platforms.
- **Remaining limits:** None.
