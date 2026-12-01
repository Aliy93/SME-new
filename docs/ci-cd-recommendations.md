# NIB AppCore CI/CD: setup, gaps and recommendations

_Set up 19 October 2026 by carrying the NibTera pipeline (`nibtera`, `staging` at `251050d`) over to AppCore (`main` at `dd89408`)._

**Scope:** the GitLab pipeline, the staging deployment and the database migrations. It leaves out orchestration, Kubernetes and production deployment.

**What is in place:** every push builds and smoke-tests the three images. Merge requests into `dev`, `staging` and `main` run lint, type, contract and route checks, unit and API tests, SonarQube, Semgrep SAST, secret detection, the npm audit gate, a migration check, Trivy, and ZAP DAST against both the frontend and the backend API. All of them block the pipeline on findings. Pushes to `staging` deploy to the staging server.

It is NibTera's pipeline job for job, with the same pinned images, gates, waiver files and rules. This document records what changed for AppCore, what had to be fixed for AppCore to pass the gates, and what still needs GitLab settings or the staging server.

## How AppCore differs from NibTera

| | NibTera | AppCore |
| --- | --- | --- |
| Backend | port 3000; smoke test `GET /` | port 4000; smoke test `GET /health/live`; healthcheck `GET /health/ready` (database and Redis) |
| Frontend | port 3001 | port 3000 (UI and BFF); healthcheck `GET /api/health`; host port 3002 on staging |
| Configuration | `DATABASE_URL` | validated at startup; in production it refuses to start without its secrets, Redis, an explicit CORS list and an audit chain key |
| Key/value store | none | Redis: a `redis` service in both compose files and in `dast_api` |
| API definition for ZAP | hand-written `backend/openapi.json` | `contracts/openapi.json`, generated from the controllers; `contract:check` keeps it current |
| Other state | none | retention archives (`ARCHIVE_DIR`): the `archive-data` volume on staging |

**Secrets in CI.** Every job that starts the app generates its own random secrets, so nothing secret-shaped is committed and nothing has to be configured in GitLab for it:

- **Smoke tests:** written to a file the container reads, deleted straight after.
- **DAST service containers:** generated when the container starts (`node -e` entrypoints).
- **Lint and test jobs:** `backend/.env` and `frontend/.env.local` come from AppCore's own `setup --skip-install --skip-db`, the way a developer gets them.

**Jobs AppCore adds.** `test_tools` runs the generator and workspace CLI tests. The `lint` job also runs AppCore's own checks: `typecheck`, `format:check`, `contract:check` and `api:check` (API contract drift), `routes:list --check` (every endpoint declares its authorization) and `project:check` (configuration, translations, page access).

## Summary

| # | Recommendation | Priority | Where the change is made | Effort |
| --- | --- | --- | --- | --- |
| 1 | Protect the branches and the CI/CD variables | Must | GitLab settings | S |
| 2 | Deploy the image that was scanned, by commit SHA (**done**) | Must | `.gitlab-ci.yml`, compose file | M |
| 3 | Test migrations in the merge request (**done**) | Must | `.gitlab-ci.yml` | M |
| 4 | Back up the database before migrating (**done**) | Must | compose file, deploy script | S |
| 5 | Pin the staging server's SSH host key (**done**; needs the variable) | Must | `.gitlab-ci.yml`, CI/CD variable | S |
| 6 | Check that the deploy worked, one deploy at a time (**done**) | Must | backend, compose file, `.gitlab-ci.yml` | M |
| 7 | Lint and tests in CI (**done**) | Must | `.gitlab-ci.yml`, backend, frontend | M–L |
| 8 | Separate database users for migrations and the app | Must | SQL Server logins, env files, compose file | M |
| 9 | Expose less on the staging server (**partly done**) | Should | compose file | S |
| 10 | TLS for staging | **Must for AppCore** | nginx on the server | S–M |
| 11 | Pin tool image versions (**done**) | Should | `.gitlab-ci.yml`, compose files | S |
| 12 | Registry cleanup policy | Should | GitLab settings | S |
| 13 | Dependency updates and SBOMs (**done**; Renovate needs a token and a schedule) | Should | Renovate, `.gitlab-ci.yml` | M |
| 14 | Pipeline housekeeping, alerts and API DAST (**done**; alerts need GitLab settings) | Should | `.gitlab-ci.yml`, GitLab settings | S |

Effort is a rough estimate: S is under half a day, M is a day or two, L is longer.

Before the first pipeline, do the one-time setup at the end of this document.

---

## Must have

### 1. Protect the branches and the CI/CD variables

**Why.** The checks only run on merge requests, but nothing stops a direct `git push` to `staging`, which builds and deploys straight away and skips every scan. Any developer can also push a branch whose `.gitlab-ci.yml` prints `$STAGING_SSH_PRIVATE_KEY`, unless the variable is protected.

**What to do.** The same as NibTera:

- **Settings → Repository → Protected branches.** For `dev`, `staging` and `main`, set _Allowed to push_ to **No one** and _Allowed to merge_ to **Maintainers**.
- **Settings → Merge requests → Merge checks.** Turn on **Pipelines must succeed** and **All threads must be resolved**.
- **Settings → CI/CD → Variables.** Mark `STAGING_SSH_PRIVATE_KEY`, `STAGING_SERVER`, `STAGING_USER`, `STAGING_SSH_PORT` and `STAGING_SSH_KNOWN_HOSTS` as **Protected**.
- **`SONAR_TOKEN` can't be protected** (MR pipelines run on unprotected branches). Mask it, and use a project analysis token that can only _Execute Analysis_ on `appcore`.

### 2. Deploy the image that was scanned, by commit SHA

**Status: done,** as in NibTera.

- **Scans in the `staging` pipeline.** `container_scan`, `dast` and `dast_api` also run on the `staging` branch, so they scan the build that is deployed.
- **Deploy by SHA.** `docker-compose.staging.yml` takes its tag from `IMAGE_TAG`, with no fallback to `:staging`, and `deploy_staging` sets it to `$CI_COMMIT_SHA`.
- **The image check, adapted.** AppCore's `backend` depends on `redis`, so `docker compose config --images` lists the Redis image too. The deploy therefore requires exactly the three images this pipeline built (`backend-migrate`, `backend`, `frontend`) to carry the commit SHA. NibTera's check, which required every listed line to end in the SHA, would have refused every AppCore deploy. Redis is pinned by digest in the compose file itself.
- **Rollback.** Retry `deploy_staging` in an older pipeline, or use **Operate → Environments → staging → Rollback**. Migrations are not undone (see item 4).

### 3. Test migrations in the merge request

**Status: done.** `migration_check` runs inside the `backend-migrate` image the pipeline built, against an empty SQL Server. It applies every migration, runs the setup a second time, and fails when `schema.prisma` has a change no migration contains.

- **`backend/scripts/db-setup.js`** is new in AppCore, ported from NibTera. It creates the database when it is missing, then runs `prisma migrate deploy`. The migrate container, `migration_check`, `dast_api` and the API tests' global setup all run it. `npm run db:setup` / `db:setup:staging` run it locally.
- **`backend/prisma.config.ts` changed.** It used Prisma's `env('DATABASE_URL')`, which throws when the variable is unset, so `npm ci` failed in its `postinstall` (`prisma generate`) on any fresh checkout: CI and the Docker build. Like NibTera, it now leaves the datasource out when `DATABASE_URL` is unset.
- **AppCore's raw SQL** (the T-SQL trigger that makes `audit_logs` append-only, the audit sequence) applies on SQL Server 2022, and Prisma's diff ignores triggers, so they don't count as drift. On an existing SME database, `db-setup.js` records the baseline migration as applied instead of running it.

### 4. Back up the database before migrating

**Status: done.** Before `migrate` runs, the `db-backup` service (`backend/scripts/db-backup.js`, in the migrate image) has SQL Server write a COPY_ONLY, checksummed full backup of the database to `DB_BACKUP_DIR` on the database server (default: the server's backup directory) and checks it with `RESTORE VERIFYONLY`. COPY_ONLY leaves the DBA's backup chain untouched. It skips a database that does not exist yet and stops the deploy on any other failure. The login needs `db_backupoperator`; removing old files is the server's maintenance plan's job.

**Restoring after a bad migration.** Stop the application, then a DBA restores the backup taken before the bad deploy (its file name is in the deploy job's log) on the database server:

```sh
docker compose -f docker-compose.staging.yml stop backend frontend
```

```sql
ALTER DATABASE [SME_L] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [SME_L] FROM DISK = N'<backup dir>/SME_L-YYYYMMDD-HHMMSS.bak' WITH REPLACE, CHECKSUM;
ALTER DATABASE [SME_L] SET MULTI_USER;
```

Then redeploy the build that matches that schema (item 2). Restoring needs more than the application login (`dbcreator` or `sysadmin`), which is why it is a DBA step.

### 5. Pin the staging server's SSH host key

**Status: done in the pipeline,** as in NibTera. The deploy refuses to run until `STAGING_SSH_KNOWN_HOSTS` holds the server's host key.

**One-time setup:**

1. **Record the key** from a machine you trust: `ssh-keyscan -p <STAGING_SSH_PORT> <STAGING_SERVER> > staging_known_hosts`, then `ssh-keygen -lf staging_known_hosts`.
2. **Check the fingerprints on the server itself:** `for key in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$key"; done`. They must match.
3. **Create the variable** `STAGING_SSH_KNOWN_HOSTS` with the file's contents: Protected yes, Masked no.

If AppCore deploys to the same server as NibTera, the same value works for both projects.

### 6. Check that the deploy worked, one deploy at a time

**Status: done,** as in NibTera: `resource_group: staging`, the compose file sent from the commit, healthchecks on both services, a post-deploy wait for both to be healthy, and `.env` naming the last healthy build. AppCore adds two steps of its own:

- **Before anything changes:** the release checks `backend/.env.staging` with its own `config:check`. A setting the release needs and the file lacks, a template placeholder left in, a key reused for two purposes, or the development database password all stop the deploy before the backup and the migrations. Warnings (plain HTTP, Redis without TLS, no `sslmode`) are printed and do not stop it.
- **After it is healthy:** `permissions:sync` adds the permissions and standard roles the release defines and the database lacks. It changes nothing that exists. The audit trail records it as `CLI_PERMISSIONS_SYNC` under `cli:gitlab-ci.<GitLab user>`. On a first deploy it loads the whole catalogue.

The healthchecks are `GET /health/ready` (database and Redis) for the backend, and `GET /api/health` for the frontend. The frontend's probe only answers when the BFF's secrets validate.

### 7. Lint and tests in CI

**Status: done.** The `test` stage runs four jobs on merge requests into `dev`, `staging` and `main`:

| Job | Runs | Fails when |
| --- | --- | --- |
| `lint` | eslint and tsc in both projects, prettier on the frontend, `contract:check`, `api:check`, `routes:list --check`, `project:check` | any check fails |
| `test_backend` | 384 unit tests, then 103 API tests against SQL Server | any test fails |
| `test_frontend` | 248 unit tests | any test fails |
| `test_tools` | 8 generator and workspace CLI tests | any test fails |

- **New: the backend API tests** (`backend/test/app.e2e-spec.ts`, `vitest.e2e.config.ts`, `test/global-setup.ts`).
  - They boot the whole app over HTTP, set up as `main.ts` sets it up, against a throwaway SQL Server database (created when missing), migrated and seeded first. Requests are signed the way the BFF signs them.
  - Covered: both probes; the security headers on probes, refusals, unknown routes and paths outside the API; the BFF signature (unsigned, tampered body, replayed nonce); sign-in, the profile with and without a token, a wrong password, and a login body with an extra field.
  - **They refuse to run unless the database name ends in `_test`, `_ci` or `_e2e`:** the audit trail is append-only, so never point them at a shared database.
  - Locally: `DATABASE_URL="sqlserver://localhost:1433;database=appcore_test;user=sa;password={…};encrypt=true;trustServerCertificate=true" npm run test:e2e`.
  - Nest resolves dependencies from decorator metadata, which Vitest's default compiler does not emit, so the API tests run through SWC (`unplugin-swc`, `@swc/core`), as NibTera's do.
- **The unit tests need an environment.** Importing the configuration module validates the environment, so `npm test` on a checkout without `backend/.env` reported an unhandled error and failed. CI creates the file first (see Secrets in CI); developers have it from `npm run appcore -- setup`.
- **Coverage:** JUnit reports show on the merge request; lcov goes to SonarQube with paths relative to the repository root. Left out of coverage, with the reasons in `sonarqube_check`: config files, and the files the pipeline runs as their own process (`main.ts`, `openapi-export.ts`, the two CLI entry points, `backend/scripts`, the seed, `frontend/scripts`).
- **Coverage today** (line coverage, from the CI run): backend about 50% (unit tests 28% and API tests 29%, merged), frontend 25%.

**The SonarQube Quality Gate.** NibTera's gate requires 80% coverage on new code, and AppCore's existing code is below that. If the server counts the whole codebase as new on the first analysis, as a "Number of days" new-code definition would (the history is days old), the first `sonarqube_check` fails. Before the first analysis, set the `appcore` project's **New Code** definition to **Previous version** or a reference branch, so the gate measures changes from then on. Keep the gate at 80% for new code.

### 8. Separate database users for migrations and the app

**Why.** As in NibTera, `migrate` and `backend` read the same `DATABASE_URL`, so the running API holds the privileges migrations need.

**What to do.** Create `appcore_migrator`, which owns the schema and is used only by `migrate`, and `appcore_app`, which can only read and write rows:

```sql
GRANT USAGE ON SCHEMA public TO appcore_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO appcore_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO appcore_app;
ALTER DEFAULT PRIVILEGES FOR ROLE appcore_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO appcore_app;
ALTER DEFAULT PRIVILEGES FOR ROLE appcore_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO appcore_app;
```

Give `migrate` its own env file and drop the shared `x-database` block for it. `db-setup.js` creates the database when it is missing, which needs `CREATEDB`: grant it to the migrator only, or create the database once by hand. After the split, run the retention job once (_Security & compliance → Background jobs_) to confirm it can still purge through the audit trigger.

---

## Should have

### 9. Expose less on the staging server

**Done for AppCore:** the backend is published on `127.0.0.1:4000` only (browsers never call it; the BFF does, over the Compose network), and Redis is not published at all.

**Still to do:** the container hardening from NibTera's item 9 (`no-new-privileges`, `cap_drop: [ALL]`, `read_only` with `tmpfs` for `/tmp`, memory limits, log rotation). The backend writes only to `/app/storage` (a volume); the Next.js server needs a writable `.next/cache`. Test `read_only` before rolling it out.

### 10. TLS for staging (**a must for AppCore**)

**Why.** The deploy works over plain HTTP: the healthchecks are server-side. A browser cannot use the site that way, though. In a production build:

- the Content-Security-Policy carries `upgrade-insecure-requests`, so the browser fetches every script and stylesheet of `http://<server>:3002` over `https://` instead, which fails;
- the session cookie is `__Host-appcore.session` and Secure (the local test confirmed it), so a browser drops it over HTTP and sign-in cannot complete;
- HSTS is sent.

Browsers treat `localhost` as a secure origin and exempt it from all three, which is why `docker-compose.local.yml` works in a browser.

**What to do.** Put staging behind the nginx already on the server, with an internal certificate:

```nginx
server {
    listen 443 ssl;
    server_name appcore-staging.nibbank.com.et;            # your name for it
    ssl_certificate     /etc/nginx/tls/appcore-staging.crt;
    ssl_certificate_key /etc/nginx/tls/appcore-staging.key;

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

Then:

- set `AUTH_URL` (frontend), `PUBLIC_APP_URL` and `CORS_ORIGINS` (backend) to the `https://` address;
- bind the frontend to `127.0.0.1:3002:3000` in `docker-compose.staging.yml`;
- change `environment:url` in `deploy_staging` to the `https://` address;
- `DAST_EXTERNAL_TARGET_URL` can then point the frontend scan at the deployed site.

### 11. Pin tool image versions

**Status: done.** Every pin is NibTera's (the same versions and digests), plus one image AppCore needs:

| Image | Pinned to | Released | Used by |
| --- | --- | --- | --- |
| `redis` | 8.10.2-alpine | 2026-09-24 | the `redis` service in both compose files; `dast_api` (`CI_REDIS_IMAGE`) |

The Dockerfiles' `FROM node:24-alpine` base images are left for Renovate to pin, as in NibTera.

### 12. Registry cleanup policy

AppCore's three images (`backend`, `backend-migrate`, `frontend`) are tagged with the commit SHA and the branch on every push, as NibTera's are. In **Settings → Packages and registries → Container registry cleanup policies**, keep tags matching `^(dev|staging|main)$`, keep the 10 most recent per image, and remove the rest after 30 days.

### 13. Dependency updates and SBOMs

**Status: done; Renovate needs a one-time setup.**

- **Renovate:** the same job and schedule as NibTera. `renovate.json` groups NestJS, Prisma, Next.js, React, Vitest and typescript-eslint, and adds AppCore's own guard rails:
  - TypeScript stays on 6 (the NestJS 12 CLI requires it);
  - `@types/node` stays on 24;
  - the CI database stays on SQL Server 2022 (pinned to a digest on Renovate's first run);
  - Redis is picked up through the `# renovate:` comment above `CI_REDIS_IMAGE`, and in both compose files.
- **SBOMs:** `container_scan` writes one CycloneDX SBOM per image, kept for a year.

**One-time setup:**

1. **Token:** a project access token `renovate-bot` (role Developer, scopes `api` and `write_repository`), saved as the masked, protected variable `RENOVATE_TOKEN`.
2. **Schedule:** a pipeline schedule on `dev` (for example daily at 06:00 Africa/Addis_Ababa) with the variable `RENOVATE` = `true`.

**Dependencies changed to pass the npm audit gate.** The first run blocked on 7 advisories, most reaching production code:

| Advisory | Package | Fix |
| --- | --- | --- |
| GHSA-cjq9-62q9-8jv4 (high) | `next` < 16.3.8 | `next` and `@next/eslint-plugin-next` 16.3.6 → 16.3.8 |
| GHSA-wq5f-xc86-pv6w (high) | `sharp` < 0.35.5 (under `next`) | 0.35.4 → 0.35.5 in the lockfile |
| GHSA-p6vx-979v-rg4c (critical), GHSA-jp82-f5mq-hwhp (high) | `seroval` ≤ 1.6.2 (under `@tanstack/react-query-devtools` → `solid-js`) | `overrides` to 1.6.8 in `frontend/package.json` |
| GHSA-68fv-2mgg-jv7q (high) | `source-map-js` < 1.2.2 | 1.2.1 → 1.2.2 in both lockfiles |
| GHSA-3f6p-5ww8-9rcr (high), GHSA-ggr8-5vv4-36mx (high) | `mysql2`, `deepmerge-ts` (under `prisma`) | NibTera's two `overrides` in `backend/package.json` |
| GHSA-vfj7-8cjw-p6xm (high) | `braces` (dev only, no fix exists) | waived in `.npm-audit/waivers.tsv`, as in NibTera |

- **The `seroval` override** stays only until `solid-js` 1.9.16, which depends on the fixed `seroval` itself, is 14 days old (it was published 2026-10-06): then drop the override.
- **The two-week rule.** Every version added or changed was published on or before 5 October 2026, at least two weeks earlier, as NibTera's rule requires.

### 14. Pipeline housekeeping, alerts and API DAST

**Status: done in the repository;** alerts need GitLab settings, as in NibTera (pipeline status emails, or Teams/Slack notifications for broken pipelines and deployments).

**SAST and secret detection.** The first scans (GitLab's Semgrep and secrets analyzers, version 7) found nothing in the files the pipeline adds, and these in AppCore's existing code:

- **Secrets:** 4 "Password in URL" findings: the documented development password in `backend/.env.example`, and test fixtures in `backend/src/cli/support/support.spec.ts`. The full history (3 commits) holds the same four, all from the first commit. They are waived by file, for that rule only.
- **SAST:** 48 findings at medium or above. 19 were in developer tooling that never ships (`tools/`, and `frontend/src/cli`, which the standalone build leaves out). `SAST_EXCLUDED_PATHS` skips both, as it skips tests. The other 29 (18 rule and file pairs) were read in context and are false positives. Each is waived in `.security-gate/waivers.tsv` with its reason, expiring after six months.

`backend/src/cli` ships (`node dist/cli/main.js`) and is still scanned.

**DAST (frontend), `.zap/rules.tsv`.** Two findings of the first baseline scan were fixed in code:

- **Credentials in the URL (10024).** The sign-in form had no `method`, so a submission before hydration was a `GET` with the password in the query string. The shared form, the wizard and the MFA form now `POST`.
- **Missing header (90004).** `Cross-Origin-Embedder-Policy: require-corp` was missing. It costs nothing, since `next/font` serves the font from the app's own origin.

Also, NibTera's `/api` `Cache-Control: no-store` rule was added to `next.config.ts`. The remaining alerts are recorded in `.zap/rules.tsv` with their reasons: five informational or not-applicable rules are ignored, and the deliberate `style-src 'unsafe-inline'` stays visible as INFO.

**API DAST (`dast_api`).** It scans the backend as deployed:

- **Target:** every operation in `contracts/openapi.json` (245 URLs), against the backend running as in production, with SQL Server, Redis and the migrations.
- **Effect of the BFF signature.** Every `/api` call requires the BFF's HMAC signature, so the active scan exercises that gate. Each request must be refused cleanly, whatever ZAP sends.
- **Fixed in code** (`backend/src/bootstrap/setup-app.ts`), both covered by the API tests:
  - paths outside `/api` got Express' HTML "Cannot GET" page, which names the framework. They now get the JSON error envelope.
  - `Cross-Origin-Resource-Policy` was `same-site` and is now `same-origin`.
- **Result:** 119 rules pass, with no overrides.
- **Next step:** a deeper, authenticated scan would need a ZAP script that signs requests.

---

## One-time setup before the first staging deploy

1. **CI/CD variables** (**Settings → CI/CD → Variables**; protected unless noted):
   - `STAGING_SSH_PRIVATE_KEY`, `STAGING_SERVER`, `STAGING_USER`, `STAGING_SSH_PORT` and `STAGING_SSH_KNOWN_HOSTS` (item 5);
   - `SONAR_HOST_URL` and `SONAR_TOKEN` (masked, not protected, item 1);
   - `RENOVATE_TOKEN` (item 13).
2. **SonarQube:** create the `appcore` project and set its New Code definition (item 7).
3. **The server directory** `/home/getayet/appcore`, with:
   - `backend/.env.staging`, from `backend/.env.staging.example`;
   - `frontend/.env.staging`, from `frontend/.env.staging.example`.

   Fill the secrets with fresh values from `cd backend && npm run keys:generate`: the service identity and the payload key ring must match in both files. Add the database user and password, and the `https://` addresses (item 10). These files never go into git.
4. **Registry access from the server:** `docker login cicdtesttwo.nibbank.com.et`, as the user the deploy logs in as, with a deploy token that can read AppCore's registry (`read_registry`). NibTera's login on the same server may not cover the AppCore project.
5. **The runner's network.** The frontend build downloads its font from Google at build time (`next/font/google` in `frontend/src/app/layout.tsx`), so the Docker-in-Docker build must reach `fonts.googleapis.com` and `fonts.gstatic.com`. If it cannot, switch to `next/font/local` with the font file committed.
6. **The first administrator,** after the first deploy (which has loaded the permissions):

   ```sh
   cd /home/getayet/appcore
   docker compose -f docker-compose.staging.yml exec backend node dist/cli/main.js users:create \
     --phone 0911223344 --email admin@nib.et --full-name "Administrator" --role SUPER_ADMIN \
     --operator "<your name>" --reason "initial setup" --yes
   ```

   The temporary password is shown once and must be changed at first sign-in. The development seed refuses to run in production.

## Verified locally

> **Before the move to SQL Server.** This record is from AppCore's original PostgreSQL pipeline. The SQL Server jobs (`test_backend`, `migration_check`, `dast_api` with an `mcr.microsoft.com/mssql/server` service) have not run in GitLab yet: the first pipeline is their test. Locally the same test suites pass against SQL Server 2022.

All of this ran on a copy of the repository with LF line endings, as GitLab checks it out, in the pinned images:

- **`lint`, `test_backend`, `test_frontend`, `test_tools`:** the job scripts as written, in `node:24.21.0-alpine`. `test_backend` ran against a PostgreSQL 17.11 service aliased `postgres`. The JUnit and lcov files appeared where the CI file expects them.
- **Images:** all three build. The backend smoke test passed in production mode with only generated secrets (`argon2` and `pdfkit` work in the runtime image). The frontend smoke test passed with no backend.
- **`migration_check`:** passed. A model added to `schema.prisma` without a migration failed it, naming the table.
- **`container_scan`:** Trivy 0.75.0 found no fixable HIGH or CRITICAL vulnerability in any of the three images.
- **`dependency_scan`:** the npm audit gate passed, with the one `braces` waiver.
- **`security_report_gate`:** passed against the real Semgrep and secrets reports, including the full-history secrets report.
- **`dast` and `dast_api`:** passed, with the services started as the CI file defines them. The DAST entrypoints generate their secrets as written.
- **`docker-compose.local.yml`:** came up against a stand-in for the host's PostgreSQL. The first user was bootstrapped with the CLI, and a sign-in through the BFF reached a session and the profile.
- **`deploy_staging`:** the server-side script, extracted from `.gitlab-ci.yml` and expanded as the runner expands it, ran against a scratch server directory with a stand-in database. Only `pull` and the image cleanup were skipped (they need the registry).
  - First deploy: the backup was skipped, the catalogue was loaded, and both services became healthy.
  - Second deploy: a valid dump was written, `.previous` was kept, and the sync reported nothing to do.
  - A placeholder left in `backend/.env.staging` stopped the deploy at `config:check`, before the backup, with the old build still running.

**Not verifiable here:** GitLab itself (template versions, runner, registry, SonarQube server), SSH to the real server, and Renovate against GitLab's API.
