import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import dotenv from "dotenv";
import pg from "pg";
import { expect, it } from "vitest";

it.skipIf(process.env.TARS_TEST_SETUP !== "1")(
  "migrates existing snapshots and applies rates only from their issue date",
  async () => {
    const env = dotenv.parse(await readFile(".env"));
    const url = new URL(env.DATABASE_URL);
    if (!["localhost", "127.0.0.1", "::1"].includes(url.hostname))
      throw new Error("Local PostgreSQL required");
    const admin = new pg.Client({ connectionString: url.toString() });
    const name = `tars_rates_test_${randomBytes(6).toString("hex")}`;
    await admin.connect();
    let created = false;
    let client;
    let database;
    const oldUrl = process.env.DATABASE_URL;
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
      created = true;
      url.pathname = `/${name}`;
      client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      await client.query(await readFile("db/pgadmin-setup.sql", "utf8"));
      await client.query(await readFile("db/master-seed.sql", "utf8"));
      const before = (
        await client.query(
          "SELECT id,fine_snapshot FROM challan_violations ORDER BY id",
        )
      ).rows;
      // Exercise conversion from 001, including a future pending rate.
      await client.query(
        await readFile(
          "db/migrations/001_effective_dated_fine_rates.sql",
          "utf8",
        ),
      );
      const migratedId = (
        await client.query(
          "SELECT id FROM violation_types ORDER BY code LIMIT 1",
        )
      ).rows[0].id;
      await client.query(
        "INSERT INTO violation_fine_rates(violation_type_id,amount,effective_from) VALUES ($1,2345,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date),($1,3456,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date+7)",
        [migratedId],
      );
      const migration = await readFile(
        "db/migrations/002_current_and_scheduled_fines.sql",
        "utf8",
      );
      await client.query(migration);
      await client.query(migration);
      expect(
        (
          await client.query(
            "SELECT id,fine_snapshot FROM challan_violations ORDER BY id",
          )
        ).rows,
      ).toEqual(before);
      expect(
        Number(
          (
            await client.query(
              "SELECT fine_amount FROM violation_types WHERE id=$1",
              [migratedId],
            )
          ).rows[0].fine_amount,
        ),
      ).toBe(2345);
      expect(
        Number(
          (
            await client.query(
              "SELECT amount FROM scheduled_fine_changes WHERE violation_type_id=$1",
              [migratedId],
            )
          ).rows[0].amount,
        ),
      ).toBe(3456);
      expect(
        (
          await client.query(
            "SELECT to_regclass('violation_fine_rates') AS name",
          )
        ).rows[0].name,
      ).toBeNull();
      process.env.DATABASE_URL = url.toString();
      const require = createRequire(import.meta.url);
      database = require("../src/shared/db.js");
      const administration = require("../src/modules/administration/administration.repository.js");
      const officer = require("../src/modules/officer/officer.repository.js");
      const actor = (
        await client.query("SELECT id FROM users WHERE role='system_admin'")
      ).rows[0].id;
      const officerId = (
        await client.query(
          "SELECT officer_id FROM officer_area_assignments LIMIT 1",
        )
      ).rows[0].officer_id;
      const vehicleId = (await client.query("SELECT id FROM vehicles LIMIT 1"))
        .rows[0].id;
      const dates = (
        await client.query(
          "SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date::text AS today, ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date+1)::text AS tomorrow, ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date-1)::text AS yesterday",
        )
      ).rows[0];
      const input = {
        code: "RATE-TEST",
        name: "Rate test",
        description: "",
        amount: 2000,
        effectiveFrom: dates.yesterday,
      };
      const rule = await administration.createViolation(input, actor);
      const issue = () =>
        officer.createChallan(officerId, {
          vehicleId,
          location: "Test",
          violationIds: [rule.id],
        });
      expect((await administration.overview()).metrics).toHaveLength(4);
      const old = await issue();
      await administration.updateViolation(
        rule.id,
        { ...input, amount: 4000, effectiveFrom: dates.tomorrow },
        actor,
      );
      expect(
        (await officer.listViolationTypes()).find((v) => v.id === rule.id)
          .amount,
      ).toBe("2000.00");
      expect(Number((await issue()).total)).toBe(2000);
      await administration.updateViolation(
        rule.id,
        { ...input, amount: 3000, effectiveFrom: dates.today },
        actor,
      );
      const fresh = await issue();
      expect(Number(fresh.total)).toBe(3000);
      expect(
        Number(
          (
            await client.query(
              "SELECT total_amount FROM challans WHERE id=$1",
              [old.id],
            )
          ).rows[0].total_amount,
        ),
      ).toBe(2000);
      await expect(
        administration.updateViolation(
          rule.id,
          { ...input, amount: 5000, effectiveFrom: dates.tomorrow },
          actor,
        ),
      ).rejects.toMatchObject({ code: "23505" });
      await expect(
        administration.updateViolation(
          rule.id,
          { ...input, amount: 5000 },
          actor,
        ),
      ).rejects.toMatchObject({ code: "INVALID_FINE_DATE" });
      const listed = (await administration.listViolationTypes()).find(
        (v) => v.id === rule.id,
      );
      expect(listed.amount).toBe(3000);
      expect(listed.scheduledChanges).toHaveLength(1);
      const pending = listed.scheduledChanges[0];
      expect(
        await administration.cancelScheduledFineChange(
          migratedId,
          pending.id,
          actor,
        ),
      ).toBeNull();
      expect(
        await administration.cancelScheduledFineChange(
          rule.id,
          pending.id,
          actor,
        ),
      ).toMatchObject({ id: pending.id });
      expect(
        await administration.cancelScheduledFineChange(
          rule.id,
          pending.id,
          actor,
        ),
      ).toBeNull();
      expect(
        (await administration.listViolationTypes()).find(
          (v) => v.id === rule.id,
        ).scheduledChanges,
      ).toHaveLength(0);
      expect(
        (
          await client.query(
            "SELECT fine_amount FROM violation_types WHERE id=$1",
            [rule.id],
          )
        ).rows[0].fine_amount,
      ).toBe("3000.00");
      expect(
        (
          await client.query(
            "SELECT id FROM audit_logs WHERE action='SCHEDULED_FINE_CANCELLED' AND resource_id=$1",
            [rule.id],
          )
        ).rows,
      ).toHaveLength(1);
      await administration.updateViolation(
        rule.id,
        { ...input, amount: 4000, effectiveFrom: dates.tomorrow },
        actor,
      );
      await client.query("SELECT apply_due_fine_changes($1)", [dates.tomorrow]);
      expect(
        Number(
          (
            await client.query(
              "SELECT fine_amount FROM violation_types WHERE id=$1",
              [rule.id],
            )
          ).rows[0].fine_amount,
        ),
      ).toBe(4000);
      expect(
        (
          await client.query(
            "SELECT * FROM scheduled_fine_changes WHERE violation_type_id=$1",
            [rule.id],
          )
        ).rows,
      ).toHaveLength(0);
      expect(
        (
          await client.query(
            "SELECT * FROM audit_logs WHERE resource_id=$1 AND action='SCHEDULED_FINE_APPLIED'",
            [rule.id],
          )
        ).rows,
      ).toHaveLength(1);
      await client.query("SELECT apply_due_fine_changes($1)", [dates.tomorrow]);
      expect(
        (
          await client.query(
            "SELECT * FROM audit_logs WHERE resource_id=$1 AND action='SCHEDULED_FINE_APPLIED'",
            [rule.id],
          )
        ).rows,
      ).toHaveLength(1);
      const ownerRepository = require("../src/modules/owner/owner.repository.js");
      const appealScope = (
        await client.query(
          "SELECT ap.id,ama.manager_id FROM appeals ap JOIN challans c ON c.id=ap.challan_id JOIN area_manager_assignments ama ON ama.area_id=c.area_id WHERE ap.status='submitted' AND ama.active_from <= CURRENT_DATE LIMIT 1",
        )
      ).rows[0];
      expect(appealScope).toBeTruthy();
      await ownerRepository.updateManagerAppeal(
        appealScope.manager_id,
        appealScope.id,
        { status: "approved" },
      );
      expect(
        (
          await client.query(
            "SELECT note FROM appeal_status_history WHERE appeal_id=$1 AND status='approved'",
            [appealScope.id],
          )
        ).rows[0].note,
      ).toBeNull();
      expect(
        (
          await client.query(
            "SELECT id FROM notifications WHERE reference=(SELECT appeal_reference FROM appeals WHERE id=$1) AND title='Appeal status updated'",
            [appealScope.id],
          )
        ).rows,
      ).toHaveLength(1);
    } finally {
      if (database) await database.requireDatabase().end();
      if (oldUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldUrl;
      if (client) await client.end();
      if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.end();
    }
  },
  30000,
);
