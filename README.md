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

2. For a fresh database, connect pgAdmin Query Tool to `tars` and run [`db/pgadmin-setup.sql`](db/pgadmin-setup.sql). This file creates the current schema and administrator only. Run `db/master-seed.sql` separately for sample data.
3. Copy `.env.example` to `.env`. Set `DATABASE_URL` to the local database connection string and replace the example `SESSION_SECRET` and `PAYMENT_SIMULATOR_SECRET` values. `WEB_ORIGIN` must match the frontend URL; it defaults to `http://localhost:3000`.
4. Install and start the API:

   ```bash
   npm ci
   npm run dev
   ```

5. Check `http://localhost:4000/api/health`. `npm run dev` uses `nodemon` to restart the API after backend source changes. You can also start both services from the sibling `tars-frontend` folder with `npm run both` after installing dependencies in both folders. The frontend's `NEXT_PUBLIC_API_URL` must point to `http://localhost:4000/api` when using the default API port.

The API checks PostgreSQL connectivity before listening. If startup fails, check `DATABASE_URL`, that PostgreSQL is running, and that the `tars` database exists.

## Database setup

For a fresh local database, run `db/pgadmin-setup.sql` in pgAdmin Query Tool. It creates the current schema and only the system administrator (`0000000000`, Ananya Rao). To populate development examples, run `db/master-seed.sql` afterward. The seed creates three area managers, five officers, two owners with one vehicle each, plus documents, violations, challans, payments, appeals, notifications, and audit activity. Arjun is the only assigned officer; four officers remain unassigned. The seed is safe to rerun without duplicating its records.

```bash
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/pgadmin-setup.sql
psql -U postgres -d tars -v ON_ERROR_STOP=1 -f db/master-seed.sql
```

Both scripts target fresh local development databases. They do not upgrade an existing database. The historical migration and individual seed files have been removed. Preserve an existing database and plan its upgrade separately before adopting this schema.

## Demo sign-in

Staff sign in with their mobile number and the development OTP displayed by the app. The administrator uses `0000000000`; the assigned manager uses `0000000004`; the assigned officer uses `0000000005`. One owner uses mobile `9876543210` and driving licence `KA01 20210001234`. SMS delivery is not integrated; production sign-in requires a delivery provider and real mobile numbers.

## API and tests

The active base path is `/api`. The app exposes role-scoped routes under `/api/admin`, `/api/manager`, and `/api/officer`, along with owner routes such as `/api/challans`, `/api/payments`, `/api/appeals`, and `/api/notifications`. Responses use `{ data }` on success and `{ error }` on failure. See the [project handover](https://github.com/Rajdeep1745/tars-frontend/blob/main/HANDOVER.md) for the route inventory and architecture notes.

System administrators can list areas with `GET /api/admin/areas`, add one with `POST /api/admin/areas`, and edit its name, address, or status with `PATCH /api/admin/areas/:id`. The write bodies contain `name`, `address`, and boolean `isActive`. Assigned managers appear in the list response with a date-derived active or scheduled status. Manager assignments with a future `active_from` do not grant manager access until that date.

```bash
npm test
```
