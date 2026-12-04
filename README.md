# TARS API

The backend for **TARS — Traffic Administration and Regulation System**. It powers the [TARS web application](https://github.com/Rajdeep1745/tars-frontend) with role-scoped authentication, jurisdiction management, effective-dated fines, e-challans, appeals, simulated payments, documents, audit activity, and in-app notifications.

The API uses Express 5, PostgreSQL through `pg`, Zod validation, and Node.js cryptography. Application records are persisted in PostgreSQL; there is no in-memory data fallback.

## Features

| Role                 | Capabilities                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| System administrator | Manage areas, violation types, fine amounts and schedules, manager accounts/assignments, overview and audit logs                                 |
| Area manager         | Provision and manage officers within the assigned area, schedule assignments, review challans and appeals/evidence, inspect reports and activity |
| Police officer       | Search vehicles, review history and documents, record document verification, issue challans with evidence, search issued challans                |
| Vehicle owner        | Access linked vehicles/documents, view challans, submit appeals, record simulated payments, view payment and appeal history                      |
| All roles            | Recipient-scoped notification inbox, unread count, individual and bulk read actions                                                              |

## Prerequisites

- Node.js 20 or newer and npm
- PostgreSQL with permission to enable `pgcrypto`
- The [frontend repository](https://github.com/Rajdeep1745/tars-frontend) for the browser interface

## Quick start

```bash
git clone https://github.com/Rajdeep1745/tars-backend.git
cd tars-backend
npm ci
```

Create the database and initialize its schema using the steps below. Then copy the environment template:

```powershell
Copy-Item .env.example .env
```

On Bash, use `cp .env.example .env`. Set `DATABASE_URL` and replace the example `SESSION_SECRET`, then start the API:

```bash
npm run dev
```

Check [API health](http://localhost:4000/api/health). Startup verifies PostgreSQL connectivity and runs scheduled updates before listening. The public health endpoint reports process liveness; it does not execute a database query on each request.

Install the sibling `tars-frontend` repository alongside this one, configure its `NEXT_PUBLIC_API_URL=http://localhost:4000/api`, and run `npm run both` there to start both development servers together.

## Configuration

| Variable         | Purpose                                                                                   | Default                                                           |
| ---------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `DATABASE_URL`   | PostgreSQL connection string                                                              | Required                                                          |
| `SESSION_SECRET` | Signs sessions and derives the development OTP encryption key                             | Set a unique value in `.env`; the code has a development fallback |
| `PORT`           | API listener port                                                                         | `4000`                                                            |
| `HOST`           | Optional listener host                                                                    | Node.js default listener behavior                                 |
| `WEB_ORIGIN`     | Allowed browser origin for credentialed CORS requests                                     | `http://localhost:3000`                                           |
| `NODE_ENV`       | Runtime mode; production uses secure session cookies and blocks unconfigured OTP delivery | Inherited from the process                                        |

Example local values, with placeholders to replace:

```dotenv
PORT=4000
WEB_ORIGIN=http://localhost:3000
SESSION_SECRET=replace-with-a-long-random-secret
DATABASE_URL=postgresql://postgres:YOUR_POSTGRES_PASSWORD@localhost:5432/tars
```

There is no payment-simulator secret required by the current implementation. Environment files are ignored by Git. Use matching origins/ports and restart the affected services after configuration changes.

## Database setup

### Fresh database

Create `tars` in pgAdmin, connect its Query Tool, and run:

1. [`db/pgadmin-setup.sql`](db/pgadmin-setup.sql) — the current schema, functions, notification triggers/jobs, and administrator account.
2. [`db/master-seed.sql`](db/master-seed.sql) — optional development records.

Command-line equivalent:

```bash
createdb -U postgres tars
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/pgadmin-setup.sql
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/master-seed.sql
```

Replace `postgres` with your database role if necessary. The setup script is intended for a fresh database, not as a general upgrade script.

The master seed provides three areas, three assigned managers, five officers, two owners with one vehicle each, documents, violation types, challans, payments, appeals, and notification/audit examples. Arjun is the only initially assigned officer; the other four are available for assignment. Stable identities and references make the master seed safe to rerun without duplicating its sample records.

### Existing databases and migrations

Inspect the existing schema and preserve its data before selecting migrations. Stop the API while applying upgrades. Migrations are applied manually; `npm start` does not apply SQL migration files.

| File                                                                                       | Purpose                                                                                   |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| [`001_effective_dated_fine_rates.sql`](db/migrations/001_effective_dated_fine_rates.sql)   | Historical conversion to the intermediate versioned fine-rate model                       |
| [`002_current_and_scheduled_fines.sql`](db/migrations/002_current_and_scheduled_fines.sql) | Conversion from that intermediate model to current fine fields and pending fine changes   |
| [`003_shared_notifications.sql`](db/migrations/003_shared_notifications.sql)               | Shared recipient notifications, duplicate protection, event triggers, and activation jobs |

A database already using `violation_types.fine_amount`, `violation_types.fine_effective_from`, and `scheduled_fine_changes` needs migration **003** for the shared notification system:

```bash
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/migrations/003_shared_notifications.sql
```

Fresh setup already includes those notification objects. Do not rerun historical migration 001 on the current fine schema. Older installations must follow the upgrade path matching their actual schema rather than blindly running every migration.

Migration 003 preserves existing owner notification history. Its legacy `notifications.owner_id` column identifies the recipient for every role. Notification records are removed when their recipient account is deleted.

## Demo sign-in

The schema setup creates administrator **Jinea Saha**, mobile `0000000000`. The following other accounts come from the optional master seed:

| Role                       | Name                 | Mobile       | Driving licence    |
| -------------------------- | -------------------- | ------------ | ------------------ |
| Administrator              | Jinea Saha           | `0000000000` | Not required       |
| Manager, Bengaluru Central | Vikram Menon         | `0000000004` | Not required       |
| Manager, Bengaluru East    | Meera Iyer           | `0000000006` | Not required       |
| Manager, Bengaluru South   | Rohan Das            | `0000000007` | Not required       |
| Assigned officer           | Inspector Arjun Shah | `0000000005` | Not required       |
| Vehicle owner              | Priya Nair           | `9876543210` | `KA01 20210001234` |
| Vehicle owner              | Arun Kumar           | `9888800001` | `KA01 20220005678` |

These describe fresh setup/seed data; existing local accounts may have been edited. Staff use mobile plus OTP; owners use mobile, driving licence, and OTP. Development codes are shown by the frontend and expire after five minutes. Signed sessions use an HTTP-only cookie with an eight-hour lifetime. Manager access requires an active jurisdiction assignment; officers also require an enabled account.

## API overview

The active base path is `/api`. Authentication uses the `tars_session` cookie. Requests from the frontend include credentials; protected operations also verify account and role/scope requirements.

Successful JSON responses use `{ "data": ... }`, optionally with pagination metadata. Failures use `{ "error": { "code": "...", "message": "...", "fields": ... } }`; field details are included when applicable. Binary document/evidence routes return the file content.

| Route group    | Main endpoints                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health         | `GET /health`                                                                                                                                                                                            |
| Authentication | `POST /auth/staff/start`, `/auth/staff/verify-otp`, `/auth/owner/start`, `/auth/owner/verify-otp`, `/auth/owner/signup/start`, `/auth/owner/signup/verify-otp`; `GET /auth/session`; `POST /auth/logout` |
| Administrator  | `/admin/overview`, `/admin/violation-types`, `/admin/areas`, `/admin/area-managers`, `/admin/area-manager-assignments`, `/admin/audit-logs`                                                              |
| Manager        | `/manager/overview`, `/manager/officers`, `/manager/assignable-officers`, `/manager/assignments`, `/manager/challans`, `/manager/appeals`, `/manager/reports`, `/manager/activity`                       |
| Officer        | `/officer/overview`, `/officer/violations`, `/officer/vehicles`, vehicle history/documents/verifications, `/officer/challans`                                                                            |
| Owner          | `/dashboard`, `/profile`, `/vehicles`, vehicle documents/history, `/challans`, `/appeals`, `/payments`                                                                                                   |
| Notifications  | `/notifications/inbox`, `/notifications/unread-count`, `/notifications/:id/read`, `/notifications/read-all`                                                                                              |

Collection routes support the methods defined in their role router; the table is an index rather than a promise of every CRUD method. See [`src/modules`](src/modules) for validation and request bodies.

## Core workflows

### Fine and assignment scheduling

Current fine values and their effective dates are stored on `violation_types`; future fine updates live in `scheduled_fine_changes`. Due updates are promoted with database locking and audit records. Challans preserve fine snapshots, so later rate changes do not rewrite previously issued fines. Administrators can cancel pending fine changes.

Manager and officer assignments use start dates. Future assignments remain scheduled and do not grant access early. Officer assignments are tied to areas; changing an area's manager does not remove its officers. Manager writes resolve the signed-in manager's active area on the server.

### Documents and evidence

Owners can upload driving licences, registration, insurance, pollution certificates, and other named documents. Document uploads accept PDF, PNG, or JPEG files up to 5 MiB each. Officers can review persisted documents and save verification outcomes.

Appeal evidence accepts PDF, PNG, or video files, with up to five files and a 15 MiB per-file limit. The JSON request parser also enforces a 25 MB total request limit, including base64 encoding overhead, so the per-file maximum does not imply every combination fits in one request. Officer challan evidence has its own validation in the officer module.

### Appeals and payments

Owners may submit one appeal per challan. Managers can read appeal evidence and update status only within their jurisdiction. Rejection requires a note of at least five trimmed characters; notes for other supported decisions are optional. Approved appeals remain in appeal history while the related challan is excluded from applicable owner, payment, and report views.

`POST /challans/:id/simulated-payment` records a demo payment and marks an eligible owner challan paid in one transaction. Duplicate payments are rejected. This does not collect real funds or contact a payment gateway.

## Shared in-app notifications

| Recipient     | Events                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| Administrator | Scheduled violation types/fine changes becoming active; scheduled managers becoming active                     |
| Manager       | Scheduled officers becoming active; scheduled violation/fine updates; area assignments; new owner appeals      |
| Officer       | Area assignment and a new manager for the assigned area                                                        |
| Owner         | New challans, expired documents/licences, appeal submission and status changes, simulated-payment confirmation |

Immediate event writes are transactional with the associated business action. Durable jobs handle manager/officer/violation activation, and the API worker checks scheduled updates and document expiry at startup and every 30 seconds. Schedule edits or deletions replace/cancel pending jobs. Event keys and recipient indexes prevent repeated job/expiry delivery. Document expiry is evaluated in Asia/Kolkata after the full validity date has passed; renewal can produce a later notification for the new expiry date.

| Method | Endpoint                      | Result                                                          |
| ------ | ----------------------------- | --------------------------------------------------------------- |
| GET    | `/notifications/inbox`        | Recipient-scoped list, total, unread count, page, and page size |
| GET    | `/notifications/unread-count` | Current recipient's unread count                                |
| PATCH  | `/notifications/:id/read`     | Mark one owned notification read, idempotently                  |
| POST   | `/notifications/read-all`     | Mark the recipient's unread notifications read                  |
| GET    | `/notifications`              | Legacy owner-only paginated array response                      |

Inbox query parameters:

| Parameter | Values                                                                               | Default  |
| --------- | ------------------------------------------------------------------------------------ | -------- |
| `status`  | `all`, `unread`, `read`                                                              | `all`    |
| `type`    | `all`, `assignment`, `fine`, `violation`, `appeal`, `challan`, `document`, `payment` | `all`    |
| `sort`    | `newest`, `oldest`, `unread`                                                         | `newest` |
| `page`    | Positive integer; 25 items per page                                                  | `1`      |

The frontend places the bell beside page headings. Notification inboxes are not sidebar tabs. Managers receive fine/rule details through notification messages; there is no manager violation-types screen or extra rule-list endpoint. SMS delivery is not configured.

## Commands and testing

| Command              | Purpose                                   |
| -------------------- | ----------------------------------------- |
| `npm run dev`        | Start the API with nodemon                |
| `npm start`          | Start the API without the file watcher    |
| `npm test`           | Run Vitest functional/regression coverage |
| `npm run test:watch` | Run Vitest in watch mode                  |

### Testing

The standard suite skips optional database integration scenarios unless explicitly enabled. Notification integration coverage creates and removes its own disposable local PostgreSQL database; the configured database role needs database-creation permission. It reads the local `.env` connection settings and rejects a non-local database host.

PowerShell:

```powershell
$env:TARS_TEST_NOTIFICATIONS='1'
npx vitest run tests/notifications.integration.test.mjs
Remove-Item Env:TARS_TEST_NOTIFICATIONS
```

Bash:

```bash
TARS_TEST_NOTIFICATIONS=1 npx vitest run tests/notifications.integration.test.mjs
```

The historical schema/seed and fine-conversion integration tests are separately enabled with `TARS_TEST_SETUP=1`. Run them only with the same local disposable-database permissions. All automated test code is kept under `tests/`.

The latest recorded notification integration run passed 11 tests. The full backend run recorded in [HANDOVER.md](HANDOVER.md) had an existing `/api/v1/health` regression: that unsupported legacy path returns 401 instead of the test's expected 404. These are recorded results, not a claim that tests were rerun for documentation edits.

## Project structure

```text
src/
  index.js             Startup, listener, and periodic scheduled updates
  app.js               Express composition, CORS, health, and API mounts
  shared/              PostgreSQL transactions and HTTP response helpers
  modules/
    auth/              Staff/owner identity, OTP challenges, signed sessions
    administration/    Areas, managers, violation types, and fine schedules
    manager/           Jurisdiction-scoped officer, appeal, and reporting flows
    officer/           Vehicle/document checks and challan issuance
    owner/             Vehicles, documents, challans, appeals, and payments
    notifications/     Shared recipient inbox and read-state operations
    dashboard/         Dashboard endpoints
db/
  pgadmin-setup.sql     Current fresh-install schema
  master-seed.sql       Optional development sample records
  migrations/          Existing-database upgrades
tests/                 Functional, repository, route, and integration coverage
```

## Current limitations

- Production OTP requests return `OTP_UNAVAILABLE` until a delivery/verification provider is integrated. Development OTP challenges are encrypted but stateless; the current implementation does not persist single-use consumption or retry/rate-limit counters.
- Payments are simulated. No live gateway, payment-failure delivery flow, or SMS notification service is connected.
- Notifications are checked periodically rather than pushed through a real-time connection. The API must remain running for scheduled processing; missed due jobs are checked on startup.
- Local database-backed document/evidence storage is implemented; external storage and vehicle-information providers are not configured here.

## Troubleshooting

| Symptom                                    | Check                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Startup fails before listening             | PostgreSQL availability, `DATABASE_URL`, and required schema/functions, including notification migration 003 |
| Browser requests fail                      | `WEB_ORIGIN`, frontend API URL, consistent hostnames, and credentialed cookies                               |
| Scheduled events do not appear             | API worker logs, persisted source schedules/jobs, and relevant account/area status                           |
| Staff sign-in fails despite a valid mobile | Active assignment, active area, officer enabled status, and OTP expiry                                       |
| Health is healthy but database reads fail  | Health is a liveness check; inspect the affected database-backed API response                                |

See [HANDOVER.md](HANDOVER.md) for verified state, outstanding issues, and previous validation details. The [frontend README](https://github.com/Rajdeep1745/tars-frontend) covers browser setup and workspace navigation.
