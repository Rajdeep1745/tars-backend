import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import dotenv from "dotenv";
import pg from "pg";
import { describe, expect, it } from "vitest";

const { Client } = pg;
const setupPath = "db/pgadmin-setup.sql";
const seedPath = "db/master-seed.sql";

describe("fresh database schema and master development seed", () => {
  it("keeps setup admin-only and seeds usable identities and records", async () => {
    const setup = await readFile(setupPath, "utf8");
    const seed = await readFile(seedPath, "utf8");

    expect(setup).toMatch(
      /CREATE TABLE IF NOT EXISTS\s+owner_document_uploads/i,
    );
    expect(setup).not.toMatch(
      /CREATE TABLE IF NOT EXISTS\s+vehicle_documents/i,
    );
    expect(setup).toMatch(
      /document_id UUID PRIMARY KEY REFERENCES owner_document_uploads/i,
    );
    expect(setup).toMatch(/address TEXT NOT NULL DEFAULT ''/);
    expect(setup).not.toMatch(
      /CREATE TABLE IF NOT EXISTS area_manager_assignments\s*\([^;]*active_to/i,
    );
    expect(setup).toMatch(/'0000000000',\s*'system_admin'/);
    expect(setup).not.toMatch(/INSERT INTO\s+areas/i);
    expect(setup).not.toMatch(/INSERT INTO\s+area_manager_assignments/i);
    expect(seed).toMatch(/'0000000004',\s*'area_manager'/);
    expect(seed).toMatch(/'0000000005',\s*'police_officer'/);
    expect(setup).not.toMatch(
      /CREATE TABLE IF NOT EXISTS\s+(roles|user_roles|owners)\b/i,
    );
    expect(setup).not.toMatch(
      /CREATE TABLE IF NOT EXISTS\s+(otp_challenges|login_attempts)\b/i,
    );
    expect(setup).not.toMatch(/'9876543210'/);
    expect(seed).toMatch(/'9876543210'/);
    expect(seed).toMatch(/'KA01 20210001234'/);
    expect(seed).toMatch(/INSERT INTO\s+officer_area_assignments/i);
    expect(seed).toMatch(/INSERT INTO\s+owner_document_uploads/i);
    expect(seed).toMatch(/INSERT INTO\s+payments/i);
    expect(setup).not.toMatch(
      /CREATE TABLE IF NOT EXISTS\s+(owner_vehicles|payment_events|notification_deliveries)\b/i,
    );
    expect(setup).toMatch(
      /CREATE TABLE IF NOT EXISTS challans\s*\([^;]*area_id UUID NOT NULL REFERENCES areas/i,
    );
    expect(setup).not.toMatch(/challan_jurisdictions|challan_records/i);
    expect(seed).not.toMatch(/challan_jurisdictions/i);
    expect(seed).toMatch(/INSERT INTO\s+appeals/i);
    expect(setup).toMatch(/\bCOMMIT;\s*$/);
  });

  it.skipIf(process.env.TARS_TEST_SETUP !== "1")(
    "creates an admin-only schema and a repeatable master seed",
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
              (SELECT count(*)::int FROM owner_document_uploads) AS documents
          `);
          expect(firstCounts.rows[0]).toEqual({
            violations: 0,
            challans: 0,
            payments: 0,
            appeals: 0,
            documents: 0,
          });
          expect((await client.query("SELECT role FROM users")).rows).toEqual([
            { role: "system_admin" },
          ]);
          const seed = await readFile(seedPath, "utf8");
          await client.query(seed);
          const roleCounts = await client.query(
            "SELECT role,count(*)::int AS count FROM users GROUP BY role ORDER BY role",
          );
          expect(roleCounts.rows).toEqual([
            { role: "area_manager", count: 3 },
            { role: "police_officer", count: 5 },
            { role: "system_admin", count: 1 },
            { role: "vehicle_owner", count: 2 },
          ]);
          expect(
            (
              await client.query(
                "SELECT count(*)::int AS count FROM officer_area_assignments",
              )
            ).rows[0].count,
          ).toBe(1);

          const reviewTargets = await client.query(`
            SELECT
              (SELECT id FROM owner_document_uploads LIMIT 1) AS document_id,
              (SELECT id FROM users WHERE role='police_officer' LIMIT 1) AS officer_id
          `);
          const { document_id: documentId, officer_id: officerId } =
            reviewTargets.rows[0];
          for (const outcome of ["issue_found", "not_available"]) {
            await client.query(
              `INSERT INTO document_verifications (document_id,officer_id,outcome)
               VALUES ($1,$2,$3)
               ON CONFLICT (document_id) DO UPDATE SET outcome=EXCLUDED.outcome`,
              [documentId, officerId, outcome],
            );
          }
          const currentReview = await client.query(
            "SELECT document_id,outcome FROM document_verifications WHERE document_id=$1",
            [documentId],
          );
          expect(currentReview.rows).toEqual([
            { document_id: documentId, outcome: "not_available" },
          ]);

          const officer = await client.query(`
            SELECT officer.mobile, manager.mobile AS "managerMobile", area.name AS area
              FROM users officer
              JOIN officer_area_assignments assignment ON assignment.officer_id = officer.id AND assignment.active_from <= CURRENT_DATE
              JOIN areas area ON area.id = assignment.area_id
              JOIN area_manager_assignments manager_assignment ON manager_assignment.area_id = area.id
              JOIN users manager ON manager.id = manager_assignment.manager_id
             WHERE officer.mobile = '0000000005'
          `);
          expect(officer.rows).toEqual([
            {
              mobile: "0000000005",
              managerMobile: "0000000004",
              area: "Bengaluru Central",
            },
          ]);

          const owner = await client.query(`
            SELECT licence.licence_number AS licence
              FROM users owner
              JOIN driver_licences licence ON licence.owner_id = owner.id
             WHERE owner.mobile = '9876543210'
          `);
          expect(owner.rows[0]?.licence).toBe("KA01 20210001234");

          await client.query(seed);
          const secondCounts = await client.query(`
            SELECT
              (SELECT count(*)::int FROM violation_types) AS violations,
              (SELECT count(*)::int FROM challans) AS challans,
              (SELECT count(*)::int FROM payments) AS payments,
              (SELECT count(*)::int FROM appeals) AS appeals,
              (SELECT count(*)::int FROM owner_document_uploads) AS documents
          `);
          expect(secondCounts.rows[0]).toEqual({
            violations: 5,
            challans: 4,
            payments: 1,
            appeals: 3,
            documents: 6,
          });

          await client.query(setup);
          const jurisdictions = await client.query(
            "SELECT id,area_id FROM challans ORDER BY id",
          );
          expect(jurisdictions.rows).toHaveLength(4);
          expect(jurisdictions.rows.every((row) => row.area_id)).toBe(true);

          // Recreate the previous schema to exercise a real upgrade with data.
          await client.query(`
            CREATE TABLE challan_jurisdictions (
              challan_id UUID PRIMARY KEY REFERENCES challans(id) ON DELETE CASCADE,
              area_id UUID NOT NULL REFERENCES areas(id)
            );
            INSERT INTO challan_jurisdictions SELECT id,area_id FROM challans;
            ALTER TABLE challans DROP COLUMN area_id;
            CREATE VIEW challan_records AS
              SELECT c.*,j.area_id FROM challans c
              JOIN challan_jurisdictions j ON j.challan_id=c.id;
          `);
          const upgrade = await readFile("db/move-challan-area.sql", "utf8");
          const original = jurisdictions.rows[0];
          await client.query(
            "DELETE FROM challan_jurisdictions WHERE challan_id=$1",
            [original.id],
          );
          await expect(client.query(upgrade)).rejects.toMatchObject({
            code: "23502",
          });
          await client.query("ROLLBACK");
          expect(
            (
              await client.query(
                "SELECT to_regclass('challan_jurisdictions') AS name",
              )
            ).rows[0].name,
          ).toBe("challan_jurisdictions");
          await client.query(
            "INSERT INTO challan_jurisdictions VALUES ($1,$2)",
            [original.id, original.area_id],
          );
          await client.query(upgrade);
          expect(
            (await client.query("SELECT id,area_id FROM challans ORDER BY id"))
              .rows,
          ).toEqual(jurisdictions.rows);
          expect(
            (
              await client.query(
                "SELECT to_regclass('challan_jurisdictions') AS old_table, to_regclass('challan_records') AS old_view",
              )
            ).rows[0],
          ).toEqual({ old_table: null, old_view: null });
          await expect(
            client.query("UPDATE challans SET area_id=NULL WHERE id=$1", [
              original.id,
            ]),
          ).rejects.toMatchObject({ code: "23502" });
          await expect(
            client.query(
              "UPDATE challans SET area_id=gen_random_uuid() WHERE id=$1",
              [original.id],
            ),
          ).rejects.toMatchObject({ code: "23503" });

          const legacyTables = await client.query(`
            SELECT table_name FROM information_schema.tables
            WHERE table_schema='public' AND table_name IN ('owners','roles','user_roles')
          `);
          expect(legacyTables.rows).toEqual([]);

          const legacyColumns = await client.query(`
            SELECT column_name FROM information_schema.columns
            WHERE table_name='users' AND column_name IN ('email','password_hash')
          `);
          expect(legacyColumns.rows).toEqual([]);
          const assignmentColumns = await client.query(`
            SELECT column_name FROM information_schema.columns
            WHERE table_name='area_manager_assignments' AND column_name='active_to'
          `);
          expect(assignmentColumns.rows).toEqual([]);
          const developmentAuthTables = await client.query(`
            SELECT table_name FROM information_schema.tables
            WHERE table_schema='public' AND table_name IN ('otp_challenges','login_attempts')
          `);
          expect(developmentAuthTables.rows).toEqual([]);

          const oldDatabaseUrl = process.env.DATABASE_URL;
          process.env.DATABASE_URL = databaseUrl.toString();
          const require = createRequire(import.meta.url);
          const database = require("../src/shared/db.js");
          const administration = require("../src/modules/administration/administration.repository.js");
          const staff = require("../src/modules/auth/staff.repository.js");
          const authentication = require("../src/modules/auth/auth.repository.js");
          const ownerRepository = require("../src/modules/owner/owner.repository.js");
          const ownerDocuments = require("../src/modules/owner/owner.documents.repository.js");
          const officerRepository = require("../src/modules/officer/officer.repository.js");
          const managerRepository = require("../src/modules/manager/manager.repository.js");

          try {
            const admin = await staff.findByMobile("0000000000");
            expect(admin.role).toBe("system_admin");
            const challenge = await authentication.createChallenge(
              admin,
              "482913",
            );
            const verified = await authentication.verifyChallenge(
              challenge.challengeId,
              "482913",
            );
            expect(verified.user.role).toBe("system_admin");
            expect(
              await authentication.verifyChallenge(
                challenge.challengeId,
                "000000",
              ),
            ).toEqual({ error: "OTP_INVALID" });
            expect(
              await authentication.verifyChallenge(
                `${challenge.challengeId}x`,
                "482913",
              ),
            ).toEqual({ error: "OTP_INVALID" });

            const verifiedOwner = await ownerRepository.findOwnerByIdentity(
              "9876543210",
              "KA01 20210001234",
            );
            expect(verifiedOwner.mobile).toBe("9876543210");
            const ownerChallenge = await authentication.createChallenge(
              verifiedOwner,
              "719346",
            );
            const ownerSession = await authentication.verifyChallenge(
              ownerChallenge.challengeId,
              "719346",
            );
            expect(ownerSession.user.role).toBe("vehicle_owner");
            const dashboard = await ownerRepository.ownerDashboard(
              verifiedOwner.id,
            );
            expect(dashboard.vehicles.length).toBeGreaterThan(0);
            const manager = await staff.findByMobile("0000000004");
            expect(await managerRepository.overview(manager.id)).toBeTruthy();
            const fieldOfficer = await staff.findByMobile("0000000005");
            expect(
              await officerRepository.overview(fieldOfficer.id),
            ).toBeTruthy();
            expect(await staff.findByMobile("0000000008")).toBeNull();
            expect(
              (
                await client.query(
                  "SELECT count(*)::int AS count FROM users u LEFT JOIN officer_area_assignments a ON a.officer_id=u.id WHERE u.role='police_officer' AND a.id IS NULL",
                )
              ).rows[0].count,
            ).toBe(4);

            const vehicle = dashboard.vehicles.find(
              (item) => item.registration === "KA01AB1234",
            );
            const documents = await ownerDocuments.listDocuments(
              verifiedOwner.id,
              vehicle.id,
            );
            const document = documents.find(
              (item) => item.type === "registration_certificate",
            );
            await client.query(
              `INSERT INTO document_verifications (document_id,officer_id,outcome)
               VALUES ($1,$2,'issue_found')
               ON CONFLICT (document_id) DO UPDATE SET outcome='issue_found'`,
              [document.id, fieldOfficer.id],
            );
            await ownerDocuments.saveDocument(
              verifiedOwner.id,
              vehicle.id,
              {
                type: document.type,
                customName: document.customName,
                number: document.number,
                validUntil: document.validUntil,
              },
              document.id,
            );
            const refreshedDocuments = await ownerDocuments.listDocuments(
              verifiedOwner.id,
              vehicle.id,
            );
            expect(
              refreshedDocuments.find((item) => item.id === document.id)
                .verificationOutcome,
            ).toBeNull();

            const unpaid = await client.query(
              `SELECT c.id,v.owner_id FROM challans c JOIN vehicles v ON v.id=c.vehicle_id
               WHERE c.challan_number='TARS-DEMO-001'`,
            );
            const paid = await ownerRepository.completeSimulatedPayment(
              unpaid.rows[0].owner_id,
              unpaid.rows[0].id,
            );
            expect(paid.status).toBe("paid");
            expect(
              await ownerRepository.completeSimulatedPayment(
                unpaid.rows[0].owner_id,
                unpaid.rows[0].id,
              ),
            ).toEqual({ error: "CHALLAN_ALREADY_PAID" });
            expect(
              await ownerRepository.registerOwner(
                "Duplicate Licence",
                "9999900042",
                "KA01-20210001234",
              ),
            ).toEqual({ error: "OWNER_EXISTS" });

            await client.query(
              "INSERT INTO areas (name,address) VALUES ('Bengaluru West','West Bengaluru')",
            );
            const west = await client.query(
              "SELECT id FROM areas WHERE name='Bengaluru West'",
            );
            const violation = await client.query(
              "SELECT id FROM violation_types WHERE is_active AND fine_effective_from <= CURRENT_DATE LIMIT 1",
            );
            const issued = await officerRepository.createChallan(
              fieldOfficer.id,
              {
                vehicleId: vehicle.id,
                violationIds: [violation.rows[0].id],
                location: "Jurisdiction regression test",
              },
            );
            expect(issued.id).toBeTruthy();
            const issuedArea = await client.query(
              "SELECT area_id FROM challans WHERE id=$1",
              [issued.id],
            );
            const originalArea = jurisdictions.rows[0].area_id;
            expect(issuedArea.rows[0].area_id).toBe(originalArea);
            await client.query(
              "UPDATE officer_area_assignments SET area_id=$1 WHERE officer_id=$2",
              [west.rows[0].id, fieldOfficer.id],
            );
            expect(
              (
                await client.query("SELECT area_id FROM challans WHERE id=$1", [
                  issued.id,
                ])
              ).rows,
            ).toEqual(issuedArea.rows);
            const report = await managerRepository.reports(manager.id);
            expect(
              report.records.some((record) => record.id === issued.id),
            ).toBe(true);
            expect(
              (await ownerRepository.listManagerAppeals(manager.id)).length,
            ).toBe(3);
            await client.query(
              "UPDATE officer_area_assignments SET area_id=$1 WHERE officer_id=$2",
              [originalArea, fieldOfficer.id],
            );

            const created = await administration.createManager(
              {
                name: "Deletion Test Manager",
                mobile: "9999900000",
                areaId: west.rows[0].id,
              },
              admin.id,
            );
            const newArea = await administration.createArea(
              {
                name: "Deletion Test Area",
                address: "15 Test Road",
                isActive: true,
              },
              admin.id,
            );
            const futureDate = new Date(Date.now() + 30 * 86400000)
              .toISOString()
              .slice(0, 10);
            const scheduled = await administration.assignManager(
              {
                managerId: created.id,
                areaId: newArea.id,
                activeFrom: futureDate,
              },
              admin.id,
            );
            expect(scheduled.assignment.status).toBe("scheduled");
            expect(await staff.findByMobile("9999900000")).toBeNull();
            const areaRows = await administration.listAreas();
            expect(
              areaRows.find((area) => area.id === newArea.id),
            ).toMatchObject({
              address: "15 Test Road",
              isActive: true,
            });
            const editedArea = await administration.updateArea(
              newArea.id,
              {
                name: "Deletion Test Area",
                address: "27 Updated Road",
                isActive: false,
              },
              admin.id,
            );
            expect(editedArea).toMatchObject({
              address: "27 Updated Road",
              isActive: false,
            });
            const assignments = await client.query(
              "SELECT area_id FROM area_manager_assignments WHERE manager_id=$1",
              [created.id],
            );
            expect(assignments.rows).toEqual([{ area_id: newArea.id }]);

            await administration.removeManagerAssignment(created.id, admin.id);
            const removedAssignment = await client.query(
              "SELECT 1 FROM area_manager_assignments WHERE manager_id=$1",
              [created.id],
            );
            expect(removedAssignment.rowCount).toBe(0);

            await administration.removeManager(created.id, admin.id);
            const removedAccount = await client.query(
              "SELECT 1 FROM users WHERE id=$1",
              [created.id],
            );
            expect(removedAccount.rowCount).toBe(0);
            const audit = await client.query(
              "SELECT 1 FROM audit_logs WHERE resource_id=$1 AND action='AREA_MANAGER_REMOVED'",
              [created.id],
            );
            expect(audit.rowCount).toBe(1);
          } finally {
            await database.requireDatabase().end();
            if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
            else process.env.DATABASE_URL = oldDatabaseUrl;
          }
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
