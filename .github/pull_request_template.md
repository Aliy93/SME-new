## What changes

<!-- One or two sentences a reviewer can check the diff against. One feature per pull request. -->

## How it was checked

- [ ] `npm run check` in `backend/` (types, lint, unit tests, contract)
- [ ] `npm run check` in `frontend/` (contract types, types, lint, format, tests, translations)
- [ ] `npm run test:e2e` in `backend/` against a `*_test` database, when the API changed
- [ ] `node tools/migration/e2e-smoke.mjs`, when lending screens or BFF routes changed
- [ ] Money figures shown to borrowers checked against the loan engine (`backend/src/modules/lending/domain/engine.ts`)

## Notes for the reviewer

<!-- Anything the diff does not show: settings to change, migrations to run, a decision taken. -->
