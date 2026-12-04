# TARS Backend Handover

## Latest handover - 5 December 2026

### README refresh

Both project READMEs were rewritten against the current source, package scripts, environment examples, SQL setup/migrations, and development seed. They now cover role capabilities, installation, configuration, demo sign-in, notification events/read actions, scheduling, payments/appeals, project structure, checks, troubleshooting, and current external-integration limitations. The backend guide distinguishes fresh setup from existing-database upgrades, retains the historical fine-migration context, documents migration 003 and disposable database test flags, corrects the fresh administrator name to Jinea Saha, and removes the unused payment-secret setup requirement. The frontend guide reflects bell-only notification navigation, Payment History last, the removed manager rules page, and current header/button alignment. The existing three-tab alignment details below remain current.

This was documentation-only: only the two READMEs and two handovers were edited. Runtime, SQL, environment files, and test code were unchanged. README details were checked against local source; no application build, runtime test suite, browser session, database write, commit, or push was performed. Markdown formatting, local document links, and documentation whitespace were checked for this refresh. Earlier build/test results below describe prior implementation checks.

Project instruction update: the root `AGENTS.md` handover rules were revised at the user's request, including the commit-message treatment of routine handover updates. This documentation-only change did not modify runtime code or test code, and no runtime checks were rerun.

This section and the shared-notification section below supersede older routing/navigation summaries where they conflict. The notification implementation and requested UI corrections remain uncommitted in the two existing working trees. Preserve unrelated user changes, including the existing backend API guard removal and frontend lockfile/test-placeholder changes. No commit or push was made.

### Final three-tab button alignment

The latest UI adjustment is limited to the three tabs pictured by the user: My Vehicles (`/owner/vehicles`), Areas (`/admin/areas`), and Officer Assignments (`/manager/officers`). Add vehicle, Add area, and Assign/Create now align vertically with their notification bells. The bell positions are unchanged. The only implementation files changed for this final adjustment are frontend `src/app/owner/_components/workspace.tsx` (the vehicle-view-only add control), `src/app/admin/areas/page.tsx`, and `src/app/manager/officers/page.tsx`. No other tab, notification behavior, API, schema, or test code changed for this adjustment.

TypeScript, Prettier checks for those three files, and Git whitespace checks passed. Browser review against the existing local frontend on port 3000 confirmed the Add area alignment visually and measured the rendered control positions on all three tabs: the vehicle and officer action centers match their bell centers; Add area's center differs by less than one pixel. Later screenshot capture was unavailable, so the vehicle/officer checks used the actual rendered DOM and bounding rectangles. No forms were submitted to create or modify project records. No production build or backend suite was rerun after this styling-only adjustment; the build and 11 functional-test results below belong to the preceding notification correction.

### Commit scope

At the user's request, this handover refresh is supporting documentation for the notification implementation and UI corrections. Include it with that work when committing; do not count or describe the refresh as a separate completed task or make a separate task/commit for it. No commit is requested by this handover update.

This refresh inspected both Git working trees and the three current UI implementations. Only the two handover documents were edited for the refresh; documentation formatting/whitespace checks are the only checks run for it.

## Shared notifications - 5 December 2026

Follow-up correction: notification bells now sit inside page heading areas and do not add a separate row. Notifications are accessible from the bell, with no notification sidebar item for any role. The extra manager violation-types page and its API were removed at the user's request; fine/rule notifications stay in the inbox. Payment History remains the owner's last sidebar item. The follow-up passed all 11 notification integration tests and a clean production build. Browser review verified the owner, manager, officer and administrator heading/sidebar corrections, manager heading actions, and the owner inbox at desktop and mobile widths. No UI test code was added.

Implemented a shared in-app notification inbox and bell for administrators, managers, officers and owners. The owner inbox was replaced while preserving its existing persisted notifications. Payment History is now the owner's final sidebar item. The shared list supports status/type filters, newest/oldest/unread ordering, 25-row pagination, an envelope action to mark read without navigating, and mark-all-read. Bells and inboxes refresh every 30 seconds. Fine/rule messages remain in the manager notification inbox; no separate manager violation-types page is provided.

The additive `db/migrations/003_shared_notifications.sql` upgrade was applied to the local development database and is included in fresh setup. Other databases need that upgrade before running the updated API. PostgreSQL triggers capture assignment, fine schedule and appeal events transactionally. Durable jobs deliver scheduled manager/officer/violation activations; schedule edits and deletions replace/cancel pending jobs. The API worker delivers activations and expired documents at startup and every 30 seconds, with duplicate prevention. Document validity is inclusive through its date in Asia/Kolkata. Existing owner challan, simulated-payment, appeal-submission and appeal-status writes remain in place. SMS delivery remains unconfigured.

The notification table's legacy `owner_id` column now identifies every role's recipient. Deleting an account cascades its notifications, preserving existing manager-deletion behavior. Shared endpoints live in `src/modules/notifications` in the backend and the shared UI is `src/components/notifications.tsx` in the frontend. Legacy owner `GET /api/notifications` retains its array response; new pages use `/api/notifications/inbox`.

Verification: 11 new functional integration tests passed in disposable PostgreSQL databases. The full backend run had 68 passed, two optional database tests skipped and one pre-existing failure: `/api/v1/health` returns 401 because its guard was already removed in the working tree before this task; that user change was preserved. The frontend's existing six officer VM tests fail because they still read the previously removed `src/features/officer/officer-workspace.tsx`; no UI test code was added or changed. TypeScript and production builds passed. Changed-file formatting and Git whitespace checks passed; frontend-wide formatting still reports 10 unrelated existing files. Browser review covered all four role inboxes, owner challan navigation, unread empty state, and desktop/mobile layouts. Review servers used process-only overrides on ports 4002 and 3001; environment files were unchanged.

Updated on 4 December 2026. Frontend routes and UI details are in `../tars-frontend/HANDOVER.md`. Keep credentials, tokens, and other secrets out of source control. Preserve user changes in both working trees.

This handover includes chronological history. Read Latest verified state first for overview login destinations, frontend navigation snapshots and health integration. The dated sections retain the fine scheduling, appeal-note, ownership and payment history. Older untracked-migration warnings are superseded by the current Git verification.

## Latest verified state - 4 December 2026

This section supersedes earlier chronological notes about migration tracking, frontend route ownership, draft persistence and current checks.

### Changes from the routing and UI session

Frontend navigation follow-up: each role layout now shares completed server-response snapshots across its route pages. Pages render those values immediately and revalidate with the existing APIs in the background, avoiding repeated whole-workspace loading flashes. Owner workspace initialization also warms its existing payments/appeals/notifications reads; an unrelated optional read failure does not fail the overview. Cache scope ends with the role layout and resets across owner sign-in. This does not restore officer drafts: unsaved forms and lookup selections still reset when changing sections. There are no backend endpoint/schema changes. Authenticated browser review checked every role's sidebar transitions and officer form reset. No test code or backend runtime code changed for this follow-up; the backend suite was not rerun for it.

Staff OTP verification returns /admin/overview, /manager/overview or /officer/overview; owner OTP verification and signup return /owner/overview. The role/assignment checks and signed sessions are unchanged. All four login destinations were verified in the browser earlier in this conversation; signup's destination was inspected without creating an account.

All role sidebar sections now have concrete frontend App Router pages. Screen code lives in the respective page.tsx files, shared hooks/shells remain route-local, and the old four feature workspace modules are removed. The temporary officer draft provider was subsequently removed at the user's request; moving between officer pages clears unfinished local form state and vehicle selection. Admin's large Tailwind selector bundle and static input/button class variables were replaced by utilities on the relevant JSX elements. These changes do not alter backend business logic or schemas. The frontend handover contains the current route/component map.

### Health API integration

The homepage's operational pill now uses the existing public GET /api/health endpoint from src/app.js. The response is data: { service: tars-api, status: ok, timestamp: ISO timestamp }. This endpoint reports API liveness; it does not execute a database query on each health request. Backend startup still checks PostgreSQL before listening.

The frontend checks at the start of each browser document/app session and every 15 minutes, retains polling across client-side navigation, and checks overdue health when a suspended tab becomes visible. It uses the configured NEXT_PUBLIC_API_URL, no-store requests and a 10-second timeout. Green means a valid healthy response; amber means checking; red means unavailable, including network/CORS failures, non-success responses and invalid payloads. No backend endpoint, authentication rule or database migration was added. WEB_ORIGIN must match the actual frontend origin.

Current pill copy, verified from the latest frontend source, is **System Operational**, **Checking System…**, and **Server Unavailable**. The user's copy edits do not change the health contract or polling logic. Earlier online/offline browser checks used the original wording; these latest labels were not separately browser-reviewed.

### Preserved fine and appeal behavior

Current fine amounts/dates remain in violation_types; pending changes remain in scheduled_fine_changes. Promotion and cancellation preserve existing challan snapshots and use the established serialization/auditing rules. Pending cancellation remains system-admin-only. Manager notes remain optional except for rejection, which requires five trimmed characters. User-edited short cancellation labels and removed helper text are preserved in the frontend.

The earlier read-only local schema check confirmed the final fine schema and nullable appeal notes; this task did not rerun that check or apply migrations. Both db/migrations/001_effective_dated_fine_rates.sql and 002_current_and_scheduled_fines.sql are now tracked in Git, superseding old untracked-migration warnings. Other environments must still be checked against their own schema before upgrades; do not rerun 001 on the final schema.

## Current validation and follow-up

### Handover refresh

This refresh only updates the two handovers. It compared the current health route, OTP redirect destinations, frontend role/layout and provider implementations, and both Git working trees. No runtime/test code, environment file or database data changed. No build, TypeScript check, test suite, browser session or schema check was rerun for this documentation-only request. Documentation formatting and whitespace checks were run; the implementation results below describe earlier runs.

The backend working tree has a modified handover and no runtime-source changes for the health/navigation follow-ups. Both fine migrations are tracked. Frontend health/navigation changes include untracked provider and role-layout files that must accompany the modified source when committing; see the frontend handover for the list. Existing frontend placeholder-file deletions were preserved. No commit or push was made during this refresh.

### Earlier implementation checks

The standard backend suite was rerun during the health-pill implementation: 58 passed, two optional database tests skipped, including existing health-route coverage. No test code was added or modified. Earlier disposable PostgreSQL integration results remain historical and were not rerun. The later frontend navigation fix did not rerun the backend suite.

Frontend TypeScript, production build and changed-file formatting passed for the health integration. The final frontend-wide Prettier check reports 11 unrelated existing files. Live browser checks against a review API on port 4002 and frontend on 3001 verified green/online and red/offline health status and visually inspected mobile layout. Review API configuration used process-only PORT/WEB_ORIGIN overrides, and the frontend used a process-only NEXT_PUBLIC_API_URL override; environment files were unchanged. The existing API on port 4000 was left running. No operational form or database mutation was submitted for the review. A full 15-minute polling cycle and the request-timeout path were not timed in the browser; scheduling and cleanup were inspected from source.

The frontend officer VM harness still needs an authorized update for the moved route implementation. See the frontend handover for production build and final formatting results. Earlier browser reviews verified routing, form reset and inline Tailwind styling; these are distinct from the latest health-pill review.

## Runtime

Node.js, Express 5, Zod, `pg`, Vitest, PostgreSQL, and `pgcrypto`. Entry points are `src/index.js`, `src/app.js`, `src/modules`, and `db`. The active API base is `/api`.

```text
npm run dev
npm start
npm test
```

Backend variable names in `.env.example`: `PORT`, `HOST`, `WEB_ORIGIN`, `SESSION_SECRET`, and `DATABASE_URL`. `dotenv` loads before repositories in `src/index.js` and `src/app.js`. `src/shared/db.js#requireDatabase()` requires a PostgreSQL pool, and `src/index.js` tests connectivity before listening.

## Backend architecture

### Application composition

`src/app.js` configures JSON parsing (25 MB limit for base64-encoded appeal evidence), CORS, API mounts, and structured 404 responses.

```text
/api/auth       -> authRouter
/api/dashboard  -> dashboardRouter
/api/admin      -> administrationRouter
/api/manager    -> managerRouter
/api/officer    -> officerRouter
/api            -> ownerRouter
```

The dedicated `/api/manager` mount is required: mounting `managerRouter` at generic `/api` makes its router-wide `area_manager` authorization intercept owner requests. `/api/v1/*` is deliberately a structured 404 compatibility guard; do not revive it without changing client configuration and tests together.

The CORS middleware permits credentials and `GET, POST, PATCH, DELETE, OPTIONS`. Keep `PATCH`: manager appeal decisions depend on browser PATCH preflight.

`src/shared/http.js` returns success as `{ data }` and failures as `{ error: { code, message, fields? } }`.

### Authentication and authorization

Files:

- `src/modules/auth/auth.service.js` — signed session helpers `makeSession`, `verifyToken`, `publicSession`.
- `src/modules/auth/auth.middleware.js` — session parsing, role authorization, and database account verification on protected requests.
- `src/modules/auth/auth.repository.js` — stateless encrypted development OTP challenges and account lookup during verification.
- `src/modules/auth/staff.repository.js` — staff mobile lookup with manager/officer assignment and officer-enabled checks.
- `src/modules/auth/auth.routes.js` — endpoint handlers.

Staff use `POST /api/auth/staff/start` with mobile, then `POST /api/auth/staff/verify-otp`. Area managers require an active assigned jurisdiction. Officers require both an active area assignment and `users.officer_enabled=true`; protected requests recheck these conditions so deactivation or unassignment also invalidates existing access. Redirects are `system_admin -> /admin/overview`, `area_manager -> /manager/overview`, and `police_officer -> /officer/overview`. Owner verification and signup return `/owner/overview`.

Owner login is mobile + driving licence + OTP:

1. `POST /api/auth/owner/start`
2. `POST /api/auth/owner/verify-otp`

The owner identity lookup checks mobile and licence in `users` and `driver_licences`. `auth.repository.js#createChallenge` and `verifyChallenge` serve both staff and owners. Development returns the six-digit code on screen and an encrypted challenge token; neither the code nor login attempts are stored in PostgreSQL. The token expires after five minutes, but without server-side storage it cannot be marked used or revoked. Production start routes return `OTP_UNAVAILABLE` until a delivery and verification service is integrated.

Other endpoints: `GET /api/auth/session`, `POST /api/auth/logout`.

## API inventory

All paths are relative to `/api`.

### Infrastructure

| Method  | Path      | Notes               |
| ------- | --------- | ------------------- |
| GET     | `/health` | API health response |
| OPTIONS | Any route | CORS preflight      |

### Administrator (`system_admin`)

Router: `src/modules/administration/administration.routes.js`; repository: `administration.repository.js`.

| Method    | Path                                         | Notes                                                                |
| --------- | -------------------------------------------- | -------------------------------------------------------------------- |
| GET       | `/admin/overview`                            | Overview metrics and recent audit activity                           |
| GET, POST | `/admin/violation-types`                     | Includes the required fine amount and effective date                 |
| PATCH     | `/admin/violation-types/:id`                 | Updates violation details, fine fields, or active status             |
| GET, POST | `/admin/areas`                               | Area list and creation                                               |
| PATCH     | `/admin/areas/:id`                           | Update area name, address, or status                                 |
| GET, POST | `/admin/area-managers`                       | Manager list and provisioning                                        |
| POST      | `/admin/area-manager-assignments`            | Manager jurisdiction assignment                                      |
| DELETE    | `/admin/area-manager-assignments/:managerId` | Permanently removes the area assignment without deleting the account |
| DELETE    | `/admin/area-managers/:id`                   | Permanently deletes the manager and linked assignments               |
| GET       | `/admin/audit-logs`                          | Audit trail                                                          |

Only the system administrator provisions area managers. `POST /admin/area-managers` uses a transaction to create the mobile account with the fixed `area_manager` role and its jurisdiction assignment. Do not add public manager registration.

`DELETE /admin/area-managers/:id` deletes the manager user and their area manager assignment; officers retain their direct area assignments. Audit events remain, with deleted actors' names in audit context. `DELETE /admin/area-manager-assignments/:managerId` deletes only the manager assignment, leaving the account unable to sign in as a manager until reassigned. Reassigning deletes the prior manager assignment before insertion. Both actions write audit events.

The disposable PostgreSQL integration test exercised mobile OTP, assignment replacement, unassignment, and permanent account deletion.

`GET /admin/overview` returns cards in this order: active violation types, scheduled violation types, assigned area managers, and deactivated violation types. The manager count includes scheduled assignments. For violation types, active means `is_active=true` with `fine_effective_from <= CURRENT_DATE`; scheduled means `is_active=true` with a later effective date; deactivated means `is_active=false`, regardless of date. The audit event count is no longer an overview card, but recent audit activity and the audit trail remain available. `GET /admin/violation-types` includes `effectiveFrom`; the admin table displays that date in its own **Active from** column for every type, including scheduled types.

### Area manager (`area_manager`)

Router: `src/modules/manager/manager.routes.js`; repository: `manager.repository.js`.

| Method    | Path                                              | Behavior                                            |
| --------- | ------------------------------------------------- | --------------------------------------------------- |
| GET       | `/manager/overview`                               | Metrics and recent activity for active area         |
| GET, POST | `/manager/officers`                               | List/provision assigned officers                    |
| GET       | `/manager/assignable-officers`                    | Unassigned officers only                            |
| PATCH     | `/manager/officers/:id`                           | Edit scoped officer name and optional mobile        |
| PATCH     | `/manager/officers/:id/status`                    | Activate/deactivate scoped officer                  |
| DELETE    | `/manager/officers/:id/assignment`                | Remove assignment, retain account and challans      |
| GET, POST | `/manager/assignments`                            | List/create officer assignments                     |
| PATCH     | `/manager/assignments/:officerId`                 | Change an assigned officer's start date             |
| GET       | `/manager/reports`                                | Assigned-area data; optional `paymentStatus` filter |
| GET       | `/manager/appeals`                                | Appeals in assigned area                            |
| GET       | `/manager/appeals/:appealId/evidence/:evidenceId` | Jurisdiction-scoped inline evidence view            |
| PATCH     | `/manager/appeals/:id/status`                     | Status + note required only for rejection           |

`manager.routes.js#requireScope` calls `manager.repository.js#findScope` before every manager operation. Managers can only list, update, report on, and retrieve evidence for their assigned area. `assignOfficer` refuses to move an officer with an active assignment in another area. An officer remains assigned to their area when that area's manager changes or is removed. A manager cannot access administrator or owner routes through the server-side role middleware.

`owner.repository.js#updateManagerAppeal` is transactional: it scope-checks the appeal, changes its status, writes `appeal_status_history`, and creates the owner notification. Approved appeals remove the linked challan from owner challan/dashboard/history/payment views and manager violation report totals; the appeal itself remains in appeal history.

`appeals.appeal_reference` is the human-readable case number shown to owners and managers and included in activity and notifications. The internal appeal UUID is used for scoped API routes. The reference is generated when an owner submits an appeal and is not an access token. The manager evidence route checks the current area before returning the stored file.

Officer provisioning is area-derived: `POST /manager/officers` accepts name, a unique 10-digit mobile number, and `activeFrom`. The repository resolves the signed-in manager's area inside its transaction, then creates a user with the fixed `police_officer` role and its assignment. Do not reintroduce a client-controlled area ID. The manager form retains its form element before awaiting the create request so a successful database create is not incorrectly shown as a client-side error.

The manager can edit an assigned officer's name/mobile or assignment start date, change that officer's enabled flag, or delete that officer's assignment. These writes are scoped to the manager's active area and audited. Unassignment leaves the user and past challans intact and makes the officer available for reassignment. `/manager/assignable-officers` lists only officers without any assignment; the assignment write still refuses an officer assigned to another area. An officer with a future `active_from` is Scheduled in the roster and cannot sign in or access officer routes until that date.

The manager officer edit endpoint also accepts optional `activeFrom`, allowing name, mobile, and start date to save in one transaction. Saving a future start date sets `officer_enabled=true`; future officer assignments do the same. The UI shows Scheduled until the date arrives, then derives Active or Inactive from `officer_enabled`. Existing scheduled officers in the local development database were checked on 2 December 2026; none had a disabled account.

Migration 017 enables any previously disabled account with a future officer assignment. It was applied to the local development database on 2 December 2026; the pre-check found zero affected rows. The account-status endpoint now refuses to toggle scheduled assignments, matching the UI, which hides that action until the start date.

`GET /manager/reports` returns the manager's area identity plus persisted challan, violation, payment, and officer activity data. Payment-status counts use `count(c.id)` so zero-record statuses return zero. Officer activity groups historical challans by officer in the area, so removing an assignment does not erase past report activity. Approved-appeal challans remain excluded under the existing report rules. The frontend currently shows summary and breakdowns, without a separate challan-record panel.

### Police officer (`police_officer`)

Router: `src/modules/officer/officer.routes.js`; repository: `officer.repository.js`.

| Method | Path                                               | Behavior                                                                                                                    |
| ------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/officer/overview`                                | Area-scoped field metrics and recent issued records                                                                         |
| GET    | `/officer/violations`                              | Active violation types with the currently effective fine                                                                    |
| GET    | `/officer/vehicles?registration=`                  | Normalized registration lookup, documents, and pending challan count                                                        |
| GET    | `/officer/vehicles/:id/history`                    | Recorded violation history for the searched vehicle                                                                         |
| GET    | `/officer/vehicles/:id/unpaid-challans`            | Unpaid challans for the searched vehicle                                                                                    |
| GET    | `/officer/vehicles/:id/documents/:documentId/file` | Scoped uploaded document file for preview and download                                                                      |
| POST   | `/officer/vehicles/:id/verifications`              | Persists document-verification outcomes and audit entry                                                                     |
| POST   | `/officer/challans`                                | Transactionally issues an e-challan, snapshots configured fines, records evidence/audit data, and notifies the linked owner |
| GET    | `/officer/challans?q=`                             | Officer's own issued challans with current payment status                                                                   |

Every officer endpoint requires an active `officer_area_assignments` record. Challan creation accepts one to ten distinct active violation IDs and up to five base64 PDF, PNG, or JPEG evidence files (15 MB each). Fine totals are calculated server-side; neither the browser nor the officer submits an amount.

### Vehicle owner (`vehicle_owner`)

Router: `src/modules/owner/owner.routes.js`; repository: `owner.repository.js`.

| Method    | Path                                       | Notes                                                                      |
| --------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| GET       | `/dashboard`                               | Owner summary, challans, and vehicles                                      |
| GET, POST | `/vehicles`                                | List or create directly owned vehicles                                     |
| GET       | `/vehicles/:id/documents`                  | Current vehicle uploads and shared driving licence                         |
| POST      | `/vehicles/:id/documents`                  | Upload a new document                                                      |
| PUT       | `/vehicles/:id/documents/:documentId`      | Update one existing document                                               |
| GET       | `/vehicles/:id/documents/:documentId/file` | Scoped document file for preview and download                              |
| GET       | `/profile`                                 | Legacy profile API; no owner profile navigation                            |
| GET       | `/challans`                                | Challans with optional payment status filter                               |
| GET       | `/challans/:id`                            | Challan detail                                                             |
| GET       | `/vehicles/:id/history`                    | Vehicle challan history                                                    |
| POST      | `/challans/:id/simulated-payment`          | Records a demo payment and marks the challan paid atomically               |
| GET       | `/payments`                                | Payment history                                                            |
| GET       | `/payments/:id`                            | Payment detail                                                             |
| GET, POST | `/appeals`                                 | POST accepts up to five PDF, PNG, or video files (15 MB each, base64 JSON) |
| GET       | `/notifications`                           | Owner notifications                                                        |
| PATCH     | `/notifications/:id/read`                  | Mark a notification read                                                   |
| POST      | `/notifications/read-all`                  | Mark all notifications read                                                |

The current owner handlers call the PostgreSQL repository. The simulated payment route creates one payment and changes the challan to Paid in a transaction; there is no provider callback or intermediate payment state. Owner appeals and manager decisions read/write the same persisted data. An owner can submit only one appeal per challan. This includes rejected appeals: the challan remains unpaid until the demo payment action, but it cannot be appealed again.

`src/modules/dashboard/dashboard.routes.js` serves role-aware data under `/api/dashboard`.

## Database

For a **new local development database**, create `tars` and run `tars-backend/db/pgadmin-setup.sql`. It creates the current schema and only the administrator (`0000000000`). Run `tars-backend/db/master-seed.sql` separately for three area managers, five officers (only Arjun assigned to Vikram's area), two owners with one vehicle each, and linked documents, violations, challans, payments, appeals, notifications, and audit examples. The seed is repeatable. The historical migration and seed files were removed at the user's request. Neither SQL file upgrades an existing database.

The paragraphs below preserve historical context from earlier development. Paths under `db/migrations` and `db/seeds` in that history no longer exist.

The historical migrations remain for existing deployments. Migration 011 upgrades the legacy identity schema to mobile OTP and a text role. Migration 013 adds area addresses and removes the manager assignment end date. Migration 014 drops the legacy `otp_challenges` and `login_attempts` tables; it removes their existing rows. Migration 015 adds the officer-specific `users.officer_enabled BOOLEAN NOT NULL DEFAULT TRUE` flag. Fresh setup includes this flag and creates neither OTP table. Seeds are development references and are not needed for the base consolidated setup; do not load them into production.

`db/seeds/005_manager_scenarios.sql` is an optional, repeatable development seed for the current schema. It adds active, scheduled, and unassigned manager cases, assigned and unassigned officers, an available area, and sample challan/appeal records. It leaves existing manager assignments unchanged and depends on sample vehicles from the development setup. Run it only when those extra cases are wanted, after the current schema is installed. The current local development database has been used with these demo records; their current assignment and appeal states may have changed during UI work.

Optional seed `db/seeds/006_appeal_scenarios.sql` adds appeals in several stages. It now attaches a small PNG to `APL-DEMO-STAGE-001` so the manager evidence preview can be checked. It is idempotent and was applied to the local development database; the evidence file was verified at 507 bytes.

**Verified locally:** the consolidated script ran twice against a disposable PostgreSQL database without duplicate records. It created seven violation types, nine challans, three payments, four appeals, and four vehicle document records. The default officer's active assignment and the default owner's licence matched the frontend sign-in examples. The disposable database was removed after the test. This does not establish the state of any other database/environment.

## Validation performed

### Latest administration follow-up

`GET /api/admin/overview` returns `assignmentSummary.assigned` from all current manager assignment rows, and the Area managers metric uses the same count. It also returns `assignmentSummary.scheduled` for future start dates. `GET /api/admin/areas` returns each area's assignment holder and date-derived status. The system-admin-only manager routes reject new assignments to occupied areas with a 409 response naming their holders. Managers with accounts remain visible so administrators can remove assignments or accounts.

On 30 November 2026, an earlier read-only query found three managers with open assignments, including a duplicate for Bengaluru Central. After that cleanup, only Meera Iyer remained assigned; later work added another assignment. Migration 009's unique-area index and migration 013's unconditional replacement indexes have been applied to the local development database. New databases get the current indexes from `db/pgadmin-setup.sql`.

`db/migrations/010_remove_user_active_status.sql` and `011_unified_mobile_users.sql` were applied to the local development database. `users` now stores unique `mobile` and a checked text `role`; `email`, `password_hash`, and `is_active` are gone, as are `owners`, `roles`, and `user_roles`. Owner foreign keys point directly to users. Manager and officer assignment tables retain only current rows. Manager deletion removes the user and their assignments; audit events remain. Existing sessions must sign in again.

The initial system administrator, Ananya Rao, uses the reserved development mobile `0000000000`. The other eight existing staff accounts received temporary numbers: Meera Iyer `0000000001`, Rajdeep `0000000002`, Rohan Das `0000000003`, Vikram Menon `0000000004`, Inspector Arjun Shah `0000000005`, Inspector Kavya Rao `0000000006`, Inspector Nikhil Sen `0000000007`, and Rajdeep Sarkar `0000000008`. Replace these before real SMS delivery. Existing owners retained their mobile numbers: Arun Kumar `9888800001` and Sneha Bose `9876543210`.

`db/migrations/012_bootstrap_admin_mobile.sql` was applied to the local database on 1 December 2026. It changes only the former development administrator number `0000000009` to `0000000000` and does not override a separately configured number. Migration 011 now reserves `0000000000` before assigning development numbers to other staff. The fresh setup seeds the administrator with the same number. Staff sign in at `/staff/sign-in`; development displays the generated OTP on the second step. Production still needs an SMS provider and a reachable number.

`db/migrations/013_area_schedule_and_address.sql` was applied to the local database on 1 December 2026. It adds `areas.address` with an empty default for existing rows, drops `area_manager_assignments.active_to`, and replaces the two partial unique indexes with unconditional unique manager and area indexes. Reassignment deletes the previous assignment and inserts one new row. Manager assignment status is derived from `active_from` relative to `CURRENT_DATE`; scheduled managers do not receive manager-scoped access before their start date. The latest browser view then showed two assigned managers, one scheduled, across four areas. Existing area addresses are blank until an administrator edits them.

Migration 016 was applied to the local development database on 2 December 2026. At that stage it replaced `officer_area_assignments.area_id` with `manager_id`, removed `active_to`, and archived one orphaned assignment for Inspector Nikhil Sen. Migration 020 later replaced `manager_id` with direct `area_id`. Fresh setup and optional seeds 004–006 use the migration 020 schema; historical seed 003 remains for its older schema stage.

System administrators can add and edit areas through `POST /api/admin/areas` and `PATCH /api/admin/areas/:id` with `name`, `address`, and boolean `isActive`. `GET /api/admin/areas` now returns the address and assigned manager status. The area list and overview were verified in the local browser. A disposable database setup run verified the new schema, area create/update, and scheduled manager access behavior.

### Development authentication cleanup

Migration 014 was applied to the local database on 1 December 2026. It dropped `otp_challenges` (eight old rows) and `login_attempts` (zero rows). Fresh setup no longer creates either table. Staff and owner start routes return a random six-digit development code and a short-lived encrypted challenge token; verification checks the token, expiry, code, and current user record without storing OTP or login-attempt rows. Wrong and tampered codes were rejected in tests, and the local browser showed a wrong code rejected followed by a successful administrator sign-in with the displayed code. Because there is no server-side challenge record, a valid token can be reused until it expires. Production start routes return `OTP_UNAVAILABLE` until an SMS or equivalent delivery service is implemented.

`npm run dev` now starts the API with `nodemon`. From the sibling frontend folder, `npm run both` starts both services after dependencies are installed in each folder.

### Officer access and area report update

Migration 015 was applied to the local development database on 1 December 2026. `db/pgadmin-setup.sql` also defines `officer_enabled` for fresh databases. Manager officer edit, status, and assignment-removal endpoints are role- and area-scoped; a disabled or unassigned officer is excluded from staff OTP lookup/verification and from protected officer requests. The local manager browser review displayed assigned officers and available officers separately, opened the edit and confirmation dialogs, and showed a live report for Demo North Ward. It did not submit a deactivate or remove action during that review.

The report's payment breakdown was corrected after a browser check exposed nonzero counts for empty statuses. The browser then showed Paid 1, Unpaid 0, and Awaiting Confirmation 0 for the local demo area at that moment. This is a snapshot of mutable development data, not a fixed expectation for other environments. The officer breakdown is derived from challan history rather than only current assignment rows.

### Officer vehicle violation history — 2 December 2026

Added `GET /api/officer/vehicles/:id/history` in `src/modules/officer/officer.routes.js` and `vehicleHistory` in `src/modules/officer/officer.repository.js`. Existing authentication, police-officer role, current account, and operational-assignment checks protect the endpoint. The vehicle ID must be a UUID. Responses distinguish invalid ID (400), missing vehicle (404), assignment rejection (403), and database failure (503); unauthenticated/non-officer access is rejected by middleware.

The repository returns one row per recorded vehicle violation, newest challans first, including violation ID, challan number, violation code/name/description, issued timestamp, location, payment status, and fine snapshot. The query covers that vehicle's history across officers and areas, consistent with the existing officer vehicle lookup; it is deliberately separate from the signed-in officer's issued-challans list. A left join preserves entries whose violation type is unavailable, using fallback labels. No schema change, migration, or seed was required.

The frontend now requests history on demand from Verify documents. Its issued-challan number/date/payment filters operate on already loaded officer records; no change was made to the existing issued-challans endpoint for those filters.

### Earlier backend test run

```text
cd tars-backend && npm test
```

Result on 2 December 2026 after migrations 016–017 and the combined officer edit: 12 files passed, with 34 tests passed and one optional database integration test skipped in the standard run. Prettier and `git diff --check` passed for modified backend files. No new test code was added. Earlier, the setup integration test was run separately against a disposable local PostgreSQL database with `TARS_TEST_SETUP=1`: both tests in that file passed. It verified the then-current unified schema, repeatable base seed data, staff and owner OTP, manager assignment replacement/removal, and physical manager deletion with retained audit events. That older integration run did not cover migrations 015–017 or optional scenario seeds; the updated fresh setup has not been rerun as part of this change.

Current tests are under `tars-backend/tests`:

- `auth.service.test.mjs`
- `persistence.repositories.test.mjs`
- `app.routes.test.mjs`
- `manager.routes.test.mjs`
- `owner.routes.test.mjs`
- `jurisdiction-and-owner-workflows.test.mjs`
- `officer.repository.test.mjs`
- `officer.routes.test.mjs`
- `officer-history.test.mjs`
- `officer-history.routes.test.mjs`
- `administration-violations.test.mjs`
- `administration-overview.test.mjs`
- `violation-category-removal.test.mjs`
- `database-setup.test.mjs`

### Latest officer history test run

On 2 December 2026, after the officer history endpoint and frontend follow-up, `npm test` passed all 14 backend test files: **43 passed, one optional database integration test skipped**. Added repository tests in `tests/officer-history.test.mjs` for full vehicle history, bound IDs, assignment denial, missing vehicle versus empty history, and database failures. Added handler tests in `tests/officer-history.routes.test.mjs` for success, UUID validation, assignment denial, missing vehicles, and service errors. Extended `tests/officer.routes.test.mjs` to verify anonymous and manager requests cannot access history. These tests use mocked database/repository behavior; they do not prove the new SQL against a live database. Modified files were formatted with Prettier and `git diff --check` passed.

A subsequent local browser verification attempt could not sign in. Starting `npm run dev` confirmed the API could not connect to PostgreSQL; the temporary process was stopped. Live history/API and authenticated UI checks remain pending until the database connection is restored. The earlier successful database checks below describe earlier sessions, not current connectivity. No database writes or migrations were performed for this history feature.

### Local API/database checks

- Active manager records and Bengaluru Central assignments were read successfully.
- After migration 003, `manager.repository.js#overview` produced metrics/activity.
- A fresh manager sign-in followed by `GET /api/manager/overview` returned HTTP 200.

## Unfinished work and cautions

- **Historical officer-history verification:** the earlier history-specific browser run was blocked by PostgreSQL connectivity. Connectivity succeeded for the 4 December read-only schema check, but a new authenticated history check covering multiple officers and an empty-history vehicle was not performed during this handover review. Do not assume the earlier demo rows are still present.

1. **Production OTP:** start routes deliberately return `OTP_UNAVAILABLE`. Integrate a real delivery and verification provider, rate limiting, monitoring, and secure production handling before production sign-in can work. The development token has no server-side attempt limit or one-time consumption.
2. **Existing database upgrades:** `db/pgadmin-setup.sql` is for a new local development database. Existing environments need their own upgrade process using the historical migrations as appropriate to their current state.
3. **Officer evidence and document data:** the officer workflow uses owner-uploaded documents. There is no live document-verification provider. Uploaded evidence remains PostgreSQL `BYTEA` in the present capped development workflow.
4. **Evidence storage:** uploaded evidence is currently stored in PostgreSQL as `BYTEA` and sent as base64 JSON. This is appropriate for the present capped development workflow; assess object storage, malware scanning, retention policy, and upload streaming before production use.
5. **Seeds:** development seed files must not be applied blindly to production.
6. **Working tree:** preserve user changes. Never use `git reset --hard`, `git checkout --`, force push, or other destructive operations without explicit approval.

### Uploaded-document consolidation — 2 December 2026

Owner signup now requires a name, mobile number, and driving licence number. The name is stored in `users.display_name`. Signup and sign-in normalize licence case, spaces, and hyphens; signup checks for an existing mobile or normalized licence and relies on the database's unique licence constraint for newly stored canonical numbers. The registration challenge carries the name through OTP verification.

`owner_document_uploads` is the source for document files and metadata. The former `vehicle_documents` table held legacy vehicle document metadata without the uploaded file; it was redundant for the current owner upload workflow. Migration `019_uploaded_document_verifications.sql` archives its rows and all old verification rows in `retired_document_records`, removes `vehicle_documents`, and replaces `document_verifications` with one current row per uploaded document. `document_verifications.document_id` is its primary key and references `owner_document_uploads.id`; `area_id`, `vehicle_id`, and `document_type` were removed from current reviews. The officer verification endpoint validates each document ID against the searched vehicle or its owner's shared licence, then upserts the review. Audit events still record each save. Legacy metadata-only documents no longer appear as officer-verifiable uploads.

Migration 019 was applied to the local development database. Before migration it contained zero `vehicle_documents`, four uploads, and six old verification rows. After migration the legacy table was absent, all six old reviews were archived, and two latest reviews could be matched to uploaded documents as current reviews. The other archived reviews remain available for audit or recovery. Fresh `db/pgadmin-setup.sql` creates the new schema and seeds four uploaded demo files; it no longer creates `vehicle_documents`.

`tests/database-setup.test.mjs` was updated with the user's explicit permission to check the new schema and seed, verify that an upsert keeps a single current document review, reject a licence duplicate written with hyphens, and correct its outdated officer assignment query. The optional fresh PostgreSQL setup test passed both cases against a disposable database. The standard backend suite passed 43 tests with one optional integration case skipped. This verifies setup and existing mocked flows; the migrated officer save endpoint has not been exercised in an authenticated browser session.

### Direct ownership, area assignments, and payments — 3 December 2026

Migration `020_direct_ownership_and_simulated_payments.sql` is applied to the local development database. It checks for ambiguous vehicle ownership, missing officer areas, and challans without area data before changing the schema. `vehicles.owner_id` is now required; `owner_vehicles` is removed. The owner link rows, payment events and attempts, and notification delivery rows are copied to `retired_operational_records` before the old tables/columns are removed. The local migrated database had five owned vehicles, thirteen challan jurisdiction snapshots, and five retained successful payments. Existing production databases still need this migration applied through their normal deployment process.

`challans.area_id` is now a required foreign key to `areas`, preserving the area at issue time even if an officer later moves. The separate `challan_jurisdictions` table and `challan_records` view were removed in the follow-up simplification on 3 December. Repositories query `challans` directly; creation writes the issuing area in the same insert. `db/move-challan-area.sql` upgrades the previous schema transactionally, copying and validating historical areas before removing the old table/view. It was applied to the local development database with all four current challans and their jurisdictions preserved. Fresh setup and master seed use the column directly. Existing environments using the separate table must run this upgrade with the API stopped before deploying the updated backend. `officer_area_assignments.area_id` replaces `manager_id`; the officer's authentication and operational scope now depend directly on the active area, even when its manager assignment is removed. `officer_assignments_with_manager` derives the current manager for manager screens. Manager removal no longer removes an officer's area assignment.

`notification_deliveries` and `payment_events` are removed. A payment record now contains one challan, amount, and payment timestamp, with no provider reference or payment status. An owner payment request writes that record and marks the challan paid in one transaction; a repeated request returns `CHALLAN_ALREADY_PAID`. The old payment intent and callback endpoints and simulator secret are removed. **This is a deliberate demo payment simulation with no external charge or provider confirmation.** It must be replaced or protected before accepting real payments. The direct paid flow is available wherever the application runs, including production mode, as explicitly requested.

Updating an owner document clears a prior `issue_found` or `not_available` review for that document. The upload is then current again unless it has expired. The officer document file endpoint remains authenticated and scoped to the searched vehicle; the frontend now previews the file before offering a download.

`db/pgadmin-setup.sql` now creates the final schema directly and can run twice on a fresh local database. Optional scenario seeds 004–006 were updated for the new tables. Seeds 002–003 remain historical examples for an earlier schema and are not part of the current fresh setup. `tests/database-setup.test.mjs` was updated with the user's explicit authorization. Its disposable PostgreSQL run passed both cases, including fresh setup repeatability, optional seed loading, owner and manager overview, officer login/scope after manager removal, clearing a flagged upload on owner update, and direct paid/idempotency behavior. The standard backend suite passed 43 tests with one optional database case skipped; run `TARS_TEST_SETUP=1 npm test -- --run tests/database-setup.test.mjs` to exercise that case. Modified JS and SQL were formatted with Prettier.

### Current and scheduled fine amounts - 4 December 2026

The current fine amount and effective date are authoritative in `violation_types.fine_amount` and `fine_effective_from`. `scheduled_fine_changes` contains pending updates with amount, effective date, administrator and creation timestamp. Admin edits taking effect today update the current fields immediately; future edits insert a pending row. Duplicate pending dates are rejected; changed rates cannot be backdated. Metadata edits with unchanged current amount/date remain allowed.

`apply_due_fine_changes()` promotes due entries in date order, writes `SCHEDULED_FINE_APPLIED` audit events, and deletes those entries in one transaction. It uses an advisory transaction lock shared with administrator updates and challan issuance to serialize pricing writes across API instances. Startup and a 30-second interval process due changes. Admin overview/list, officer violation list, and challan issuance also synchronize before reading prices, so downtime and timer delays cannot leave new challans using an outdated fine. Dates use Asia/Kolkata. The API must be running for the background timer; after downtime startup catches up.

Challan totals and `fine_snapshot` remain frozen, including unpaid challans. New records no longer reference a disposable rate row. The admin violation list displays current fine/date and all future changes separately; Active/Inactive still describes the violation's availability, not the pending price.

Existing databases: stop the API, back up the database, run `db/migrations/001_effective_dated_fine_rates.sql` if not previously applied, then `db/migrations/002_current_and_scheduled_fines.sql`, and restart the updated API. If 001 is already applied, run only 002. Do not rerun 001 after 002. Migration 002 copies future rates into pending changes, restores the latest effective rate into violation_types, archives the old versioned rows in audit_logs, and removes the old rate table and challan rate link. Existing challan snapshots, totals and payments are untouched. Migration 002 is transactional and repeatable. Fresh setup creates the final model directly. The agent did not apply these migrations to the application database during implementation. A later read-only handover check confirmed that the configured local database now has the final schema; see Latest verified state.

Validation: standard backend suite passes 47 tests with two optional database tests skipped. The dedicated local PostgreSQL integration test verifies migration conversion/repeatability, snapshot preservation, admin overview SQL, current/future pricing, promotion, deletion, audit events, repeated promotion, duplicate pending dates, and backdating rejection. A future date is passed to the SQL promotion function only in the disposable test database; the host clock is unchanged. An authenticated browser review against an isolated API/disposable database verified the current/pending display at desktop and mobile widths. Frontend TypeScript passes. Project-wide frontend Prettier reports 22 unrelated existing files; the modified component is formatted.

### Scheduled fine cancellation and optional appeal notes - 4 December 2026

System administrators can cancel a pending fine change through `DELETE /api/admin/violation-types/:id/scheduled-changes/:changeId`. The operation takes the same transaction lock as promotion, applies already-due entries first, deletes only the specified violation's still-future change, and records `SCHEDULED_FINE_CANCELLED`. Already-applied, missing or previously cancelled changes return 404. Current amounts and historical challan snapshots are untouched. The edit dialog exposes each pending amount/date with an explicit cancellation confirmation, busy/error feedback, and an updated empty state.

Manager appeal notes are optional for under_review and approved, including omitted or whitespace-only values. Rejected still requires at least five characters after trimming; all notes retain the 1000-character limit. Blank optional notes are saved as SQL NULL in appeal_status_history. Jurisdiction checks, status history and owner notifications remain intact. No database migration is needed for these two changes; the pending table from migration 002 and nullable history note already support them.

Validation: 58 standard backend tests passed, with two optional database tests skipped. The dedicated PostgreSQL integration test separately passed, covering cancellation identity matching/idempotency/current-fine preservation/auditing and null-note approval history plus notification. Authenticated browser checks against a disposable database cancelled a pending fine, saved Under Review without a note, blocked a blank rejection, and saved a valid rejection. Desktop and 390px manager layouts were inspected; no horizontal page overflow was observed. TypeScript passed. No application-database writes were performed for these checks.

### Handover verification and manual-edit review - 4 December 2026

Reviewed tracked diffs in both repositories and the untracked migration/test files against this conversation. The cancellation endpoint still validates both UUIDs, uses the promotion lock, only cancels future entries for the specified violation, and audits removal. Rejection-only note validation still trims input and retains the 1000-character cap; optional blank notes persist as NULL. No implementation or test code was changed during this documentation review.

Checks rerun for the current working tree: `npm test` passed 58 tests with two optional database tests skipped; frontend `npm run typecheck` and Prettier checks of the three modified workspace components passed. The PostgreSQL integration test and authenticated UI checks recorded in the preceding section passed earlier in this conversation and were not rerun for this handover-only update. The local schema check in Latest verified state was read-only. No production build was run.
