import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import dotenv from "dotenv";
import pg from "pg";
import { describe, expect, it } from "vitest";

const { Client } = pg;
const setupPath = "db/pgadmin-setup.sql";

describe("single-file development database setup", () => {
  it("includes the frontend's default staff and owner identities with officer scope", async () => {
    const setup = await readFile(setupPath, "utf8");

    expect(setup).toMatch(/CREATE TABLE IF NOT EXISTS\s+vehicle_documents/i);
    expect(setup).toMatch(/'admin@tars\.local'/);
    expect(setup).toMatch(/'manager@tars\.local'/);
    expect(setup).toMatch(/'officer@tars\.local'/);
    expect(setup).toMatch(/'9876543210'/);
    expect(setup).toMatch(/'KA01 20210001234'/);
    expect(setup).toMatch(/INSERT INTO\s+officer_area_assignments/i);
    expect(setup).toMatch(/INSERT INTO\s+vehicle_documents/i);
    expect(setup).toMatch(/INSERT INTO\s+payments/i);
    expect(setup).toMatch(/INSERT INTO\s+appeals/i);
    expect(setup).toMatch(/\bCOMMIT;\s*$/);
  });

  it.skipIf(process.env.TARS_TEST_SETUP !== "1")(
    "creates a usable, repeatable database without migrations or separate seeds",
    async () => {
      const env = dotenv.parse(await readFile(".env"));
      const connectionString = env.DATABASE_URL;
      if (!connectionString)
        throw new Error("DATABASE_URL is required in .env");

      const databaseUrl = new URL(connectionString);
      if (!["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname)) {
        throw new Error(
          "The setup integration test requires local PostgreSQL.",
        );
      }

      const databaseName = `tars_setup_test_${randomBytes(6).toString("hex")}`;
      const setup = await readFile(setupPath, "utf8");
      const admin = new Client({ connectionString });
      let created = false;

      try {
        await admin.connect();
        await admin.query(`CREATE DATABASE "${databaseName}"`);
        created = true;

        databaseUrl.pathname = `/${databaseName}`;
        const client = new Client({ connectionString: databaseUrl.toString() });

        try {
          await client.connect();
          await client.query(setup);

          const firstCounts = await client.query(`
            SELECT
              (SELECT count(*)::int FROM violation_types) AS violations,
              (SELECT count(*)::int FROM challans) AS challans,
              (SELECT count(*)::int FROM payments) AS payments,
              (SELECT count(*)::int FROM appeals) AS appeals,
              (SELECT count(*)::int FROM vehicle_documents) AS documents
          `);
          expect(firstCounts.rows[0]).toMatchObject({
            violations: 7,
            challans: 9,
            payments: 3,
            appeals: 4,
            documents: 4,
          });

          const officer = await client.query(`
            SELECT officer.email, manager.email AS "managerEmail", area.name AS area
              FROM users officer
              JOIN officer_area_assignments assignment ON assignment.officer_id = officer.id AND assignment.active_to IS NULL
              JOIN users manager ON manager.id = assignment.manager_id
              JOIN areas area ON area.id = assignment.area_id
             WHERE officer.email = 'officer@tars.local'
          `);
          expect(officer.rows).toEqual([
            {
              email: "officer@tars.local",
              managerEmail: "manager@tars.local",
              area: "Bengaluru Central",
            },
          ]);

          const owner = await client.query(`
            SELECT licence.licence_number AS licence
              FROM owners owner
              JOIN driver_licences licence ON licence.owner_id = owner.id
             WHERE owner.mobile = '9876543210'
          `);
          expect(owner.rows[0]?.licence).toBe("KA01 20210001234");

          await client.query(setup);
          const secondCounts = await client.query(`
            SELECT
              (SELECT count(*)::int FROM violation_types) AS violations,
              (SELECT count(*)::int FROM challans) AS challans,
              (SELECT count(*)::int FROM payments) AS payments,
              (SELECT count(*)::int FROM appeals) AS appeals,
              (SELECT count(*)::int FROM vehicle_documents) AS documents
          `);
          expect(secondCounts.rows[0]).toEqual(firstCounts.rows[0]);
        } finally {
          await client.end();
        }
      } finally {
        if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
        await admin.end();
      }
    },
  );
});
