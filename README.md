# TARS API

The TARS (Traffic Administration and Regulation System) API powers the [Next.js web app](https://github.com/Rajdeep1745/tars-frontend). It handles staff and vehicle-owner sign-in, violation types and effective-dated fines, jurisdiction assignments, e-challans, payments, appeals, notifications, and audit activity. Express serves the API and PostgreSQL stores application data; the server has no in-memory database fallback.

## Run locally

You need Node.js 20 or newer, npm, and PostgreSQL with permission to enable `pgcrypto`.

1. Clone this repository and create a PostgreSQL database named `tars`:

   ```bash
   git clone https://github.com/Rajdeep1745/tars-backend.git
   cd tars-backend
   createdb -U postgres tars
   ```

   If `createdb` is not on your path, create `tars` through pgAdmin instead. Use your PostgreSQL role in place of `postgres` if needed.

2. For a fresh database, connect pgAdmin Query Tool to `tars` and run [`db/pgadmin-setup.sql`](db/pgadmin-setup.sql). This one file creates the current schema and all development demo records. No migrations or separate seed files are needed.
3. Copy `.env.example` to `.env`. Set `DATABASE_URL` to the local database connection string and replace the example `SESSION_SECRET` and `PAYMENT_SIMULATOR_SECRET` values. `WEB_ORIGIN` must match the frontend URL; it defaults to `http://localhost:3000`.
4. Install and start the API:

   ```bash
   npm ci
   npm run dev
   ```

5. Check `http://localhost:4000/api/health`. `npm run dev` uses `nodemon` to restart the API after backend source changes. You can also start both services from the sibling `tars-frontend` folder with `npm run both` after installing dependencies in both folders. The frontend's `NEXT_PUBLIC_API_URL` must point to `http://localhost:4000/api` when using the default API port.

The API checks PostgreSQL connectivity before listening. If startup fails, check `DATABASE_URL`, that PostgreSQL is running, and that the `tars` database exists.

## Database setup

Run `db/pgadmin-setup.sql` once in a newly created local `tars` database. It creates the current schema, staff and owner accounts, jurisdiction and officer assignments, violation types, vehicles, documents, challans, payments, appeals, notifications, and audit examples in one transaction. The sample police officer is assigned to the sample manager's Bengaluru Central area. The script can be rerun without duplicating these records, but it is intended for a fresh development database, not as an upgrade for an existing environment.

`psql` is an alternative to pgAdmin:

```bash
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/pgadmin-setup.sql
```

The files in `db/migrations` and `db/seeds` are retained for historical upgrades and reference. They are not part of fresh database setup. Do not run the demo setup against production.

To add manager workflow cases to an existing development database, run `db/seeds/005_manager_scenarios.sql` after the current schema is installed. It adds an active manager with an officer, a scheduled manager, an unassigned manager, an unassigned officer, an available area, two challans (paid and unpaid), and a pending appeal. Challan and appeal rows use the sample vehicles from the development setup. The seed is safe to rerun and leaves existing accounts and assignments unchanged.

For additional appeal cases, run `db/seeds/006_appeal_scenarios.sql` after seed 005. It adds four Demo North Ward challans and appeals in Submitted, Under Review, Approved, and Rejected stages, with status history and one viewable sample evidence image. The seed uses the development owner vehicles and is safe to rerun. It does not replace appeals already edited by a manager. Keep these sample records out of production.

For an existing database, `db/migrations/009_unique_area_manager_areas.sql` adds the unique index that prevents two open manager assignments for one area. First resolve any existing duplicate open assignments; otherwise the index cannot be created. The admin manager screen shows the names holding each area and lets a system administrator remove stale assignments. The API also rejects new duplicate assignments before this migration is applied.

`db/migrations/010_remove_user_active_status.sql` removes the user account status column. `db/migrations/011_unified_mobile_users.sql` adds a unique mobile and fixed text role to each user, remaps owner references to users, removes legacy identity tables and credentials, and deletes closed assignment rows. Both were applied to the local development database. Fresh databases use the consolidated setup script. Existing sessions must sign in again after migration.

`db/migrations/012_bootstrap_admin_mobile.sql` reserves `0000000000` for the existing development administrator. `db/migrations/013_area_schedule_and_address.sql` adds `areas.address`, removes `area_manager_assignments.active_to`, and makes manager and area assignments unique across all rows. Apply these migrations in order to an existing database after checking for duplicate manager or area assignments. Existing areas receive an empty address and should be edited by an administrator to add their real address. Manager assignment status is calculated from `active_from`: future dates are scheduled; today and earlier dates are active. Reassignment replaces the previous row.

`db/migrations/014_remove_development_auth_records.sql` drops `otp_challenges` and `login_attempts` from an existing database. Development sign-in now returns a random six-digit code on screen and verifies it using a five-minute encrypted challenge token; neither codes nor attempts are stored in PostgreSQL. A token cannot be revoked or marked used without server-side storage, so this flow is development-only. Production sign-in returns `OTP_UNAVAILABLE` until a delivery and verification service is integrated. Applying migration 014 removes any existing rows in those two tables.

`db/migrations/015_officer_account_status.sql` adds the officer-only access flag to existing databases. An area manager can edit an assigned officer's name and mobile, activate or deactivate that account, and remove the officer's area assignment. Deactivated or unassigned officers cannot sign in or use existing sessions. Removing an assignment retains the officer account and past challans; the officer becomes available for reassignment.

Apply `db/migrations/016_officer_assignment_start_dates.sql` after migration 015 on existing databases before running the updated API. It removes `officer_area_assignments.area_id` and `active_to`; the area now follows the assigned manager. Before dropping those columns, it archives mismatched, orphaned, or ended assignment rows in `officer_assignment_orphans_016` and removes them from active assignments. It leaves officer accounts and historical challans untouched. New assignments require `activeFrom`; future assignments show Scheduled and do not grant officer access until that date. `PATCH /api/manager/assignments/:officerId` changes the start date for an officer assigned to the current manager.

`PATCH /api/manager/officers/:id` accepts optional `activeFrom` alongside name and mobile, so the combined manager edit dialog saves all three fields in one transaction. Future officer assignments set the account enabled; the roster shows Scheduled until the start date, then Active or Inactive according to the account flag.

Apply `db/migrations/017_enable_scheduled_officers.sql` after migration 016 on existing databases. It enables any already scheduled officer accounts so they become Active on their start date. The manager account-status endpoint only changes accounts whose assignment date has arrived.

The manager's `GET /api/manager/challans` endpoint lists all challans in their assigned area, including challans with approved appeals. It accepts `q`, `officerId`, `paymentStatus`, `from`, `to`, and `page` filters and returns 25 records per page with the total and officer choices. `GET /api/manager/activity?page=` lists dated challan issuance, payment, and appeal-status events for that area, also 25 per page. Both require an active area-manager assignment.

## Demo sign-in

The local setup creates these staff accounts. Each signs in with mobile and a one-time code shown only in development:

| Role                 | Mobile       |
| -------------------- | ------------ |
| System administrator | `0000000000` |
| Area manager         | `0000000004` |
| Police officer       | `0000000005` |

The setup also creates a vehicle owner with mobile `9876543210` and driving licence `KA01 20210001234`. Owners must provide both mobile and licence before OTP. Development codes appear on the sign-in screen; SMS delivery is not integrated. Development staff numbers are placeholders and must be replaced before real delivery.

For the first administrator sign-in, open `/staff/sign-in`, enter `0000000000`, then enter the one-time code shown on that page in development. Migration 012 changes an existing development administrator from `0000000009` to this bootstrap number. Production sign-in requires an SMS delivery provider and a reachable administrator number; the on-screen development code is disabled there.

## API and tests

The active base path is `/api`. The app exposes role-scoped routes under `/api/admin`, `/api/manager`, and `/api/officer`, along with owner routes such as `/api/challans`, `/api/payments`, `/api/appeals`, and `/api/notifications`. Responses use `{ data }` on success and `{ error }` on failure. See the [project handover](https://github.com/Rajdeep1745/tars-frontend/blob/main/HANDOVER.md) for the route inventory and architecture notes.

System administrators can list areas with `GET /api/admin/areas`, add one with `POST /api/admin/areas`, and edit its name, address, or status with `PATCH /api/admin/areas/:id`. The write bodies contain `name`, `address`, and boolean `isActive`. Assigned managers appear in the list response with a date-derived active or scheduled status. Manager assignments with a future `active_from` do not grant manager access until that date.

```bash
npm test
```
