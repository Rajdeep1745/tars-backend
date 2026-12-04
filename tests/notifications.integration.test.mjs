import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import dotenv from "dotenv";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Run explicitly against a disposable local database; never mutate the application DB.
describe.skipIf(process.env.TARS_TEST_NOTIFICATIONS !== "1")(
  "shared notifications",
  () => {
    let admin,
      client,
      url,
      name,
      created = false,
      repository,
      owner,
      officer,
      server,
      session,
      db;
    let ids = {};
    const require = createRequire(import.meta.url);
    const oldUrl = process.env.DATABASE_URL;
    beforeAll(async () => {
      const env = dotenv.parse(await readFile(".env"));
      url = new URL(env.DATABASE_URL);
      if (!["localhost", "127.0.0.1", "::1"].includes(url.hostname))
        throw new Error("Local PostgreSQL required");
      admin = new pg.Client({ connectionString: url.toString() });
      await admin.connect();
      name = `tars_notifications_test_${randomBytes(6).toString("hex")}`;
      await admin.query(`CREATE DATABASE "${name}"`);
      created = true;
      url.pathname = `/${name}`;
      client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      await client.query(await readFile("db/pgadmin-setup.sql", "utf8"));
      await client.query(await readFile("db/master-seed.sql", "utf8"));
      // The upgrade must be safe to reapply and preserve existing owner history.
      const before = (
        await client.query("SELECT count(*)::int AS count FROM notifications")
      ).rows[0].count;
      await client.query(
        await readFile("db/migrations/003_shared_notifications.sql", "utf8"),
      );
      expect(
        (await client.query("SELECT count(*)::int AS count FROM notifications"))
          .rows[0].count,
      ).toBe(before);
      process.env.DATABASE_URL = url.toString();
      db = require("../src/shared/db.js");
      repository = require("../src/modules/notifications/notifications.repository.js");
      owner = require("../src/modules/owner/owner.repository.js");
      officer = require("../src/modules/officer/officer.repository.js");
      const users = (await client.query("SELECT id,mobile,role FROM users"))
        .rows;
      for (const u of users) {
        if (!ids[u.role]) ids[u.role] = u.id;
      }
      session = require("../src/modules/auth/auth.service.js").makeSession;
      const app = require("../src/app.js").app;
      server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
    }, 30000);
    afterAll(async () => {
      if (server) await new Promise((resolve) => server.close(resolve));
      if (db) await db.requireDatabase().end();
      // Close all connections before removing the disposable database.
      if (client) await client.end();
      if (admin && created) await admin.query(`DROP DATABASE "${name}"`);
      if (admin) await admin.end();
      if (oldUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldUrl;
    });
    async function events(userId, type) {
      return (
        await client.query(
          "SELECT * FROM notifications WHERE owner_id=$1 AND ($2::text IS NULL OR type=$2) ORDER BY created_at",
          [userId, type ?? null],
        )
      ).rows;
    }
    async function request(path, role = "vehicle_owner", options = {}) {
      const token = session({
        userId: ids[role],
        role,
        kind: role === "vehicle_owner" ? "owner" : "staff",
        name: "Test",
      });
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/notifications${path}`,
        {
          ...options,
          headers: {
            cookie: `tars_session=${token}`,
            "Content-Type": "application/json",
          },
        },
      );
      return { status: response.status, body: await response.json() };
    }
    it("scopes lists, counts and mark-as-read to the authenticated recipient", async () => {
      const inbox = await request("/inbox");
      expect(inbox.status).toBe(200);
      expect(inbox.body.data.items.length).toBeGreaterThan(0);
      const foreign = (await events(ids.area_manager))[0];
      expect(foreign).toBeTruthy();
      expect(
        (
          await request(`/${foreign.id}/read`, "vehicle_owner", {
            method: "PATCH",
          })
        ).status,
      ).toBe(404);
      const item = inbox.body.data.items.find((n) => !n.read);
      const count = (await request("/unread-count")).body.data.count;
      expect(
        (
          await request(`/${item.id}/read`, "vehicle_owner", {
            method: "PATCH",
          })
        ).body.data.read,
      ).toBe(true);
      await request(`/${item.id}/read`, "vehicle_owner", { method: "PATCH" });
      expect((await request("/unread-count")).body.data.count).toBe(count - 1);
      expect(
        (
          await client.query("SELECT read_at FROM notifications WHERE id=$1", [
            foreign.id,
          ])
        ).rows[0].read_at,
      ).toBeNull();
    });
    it("filters, sorts, paginates and validates query input", async () => {
      for (let i = 0; i < 28; i++)
        await client.query(
          "SELECT emit_notification($1,'Test','Message','fine',$2,'/owner/challans',$2)",
          [ids.vehicle_owner, `test:${i}`],
        );
      const first = await request("/inbox?type=fine&status=unread&sort=oldest");
      expect(first.body.data.total).toBe(28);
      expect(first.body.data.items).toHaveLength(25);
      const second = await request(
        "/inbox?type=fine&status=unread&sort=oldest&page=2",
      );
      expect(second.body.data.items).toHaveLength(3);
      expect(
        first.body.data.items.some((a) =>
          second.body.data.items.some((b) => a.id === b.id),
        ),
      ).toBe(false);
      expect((await request("/inbox?sort=invalid")).status).toBe(400);
      expect((await request("/inbox?page=0")).status).toBe(400);
      expect(
        (await request("/bad-id/read", "vehicle_owner", { method: "PATCH" }))
          .status,
      ).toBe(400);
    });
    it("marks all read without changing another account", async () => {
      const before = (await events(ids.area_manager)).filter(
        (n) => !n.read_at,
      ).length;
      expect(
        (await request("/read-all", "vehicle_owner", { method: "POST" }))
          .status,
      ).toBe(200);
      expect((await request("/unread-count")).body.data.count).toBe(0);
      expect(
        (await events(ids.area_manager)).filter((n) => !n.read_at),
      ).toHaveLength(before);
    });
    it("allows every role its inbox and rejects unauthenticated access", async () => {
      for (const role of Object.keys(ids))
        expect((await request("/inbox", role)).status).toBe(200);
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/notifications/inbox`,
      );
      expect(response.status).toBe(401);
    });
    it("notifies manager and officer assignments, then activates schedules only once", async () => {
      const area = (
        await client.query(
          "SELECT area_id FROM area_manager_assignments WHERE manager_id=$1",
          [ids.area_manager],
        )
      ).rows[0].area_id;
      const u = (
        await client.query(
          "INSERT INTO users(mobile,role,display_name) VALUES('9876543201','police_officer','Scheduled officer') RETURNING id",
        )
      ).rows[0].id;
      const assignment = (
        await client.query(
          "INSERT INTO officer_area_assignments(officer_id,area_id,active_from) VALUES($1,$2,CURRENT_DATE+1) RETURNING id",
          [u, area],
        )
      ).rows[0].id;
      expect(await events(u, "assignment")).toHaveLength(1);
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      const count = (await events(ids.area_manager)).filter(
        (n) => n.title === "Scheduled officer is active",
      ).length;
      expect(count).toBe(1);
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      expect(
        (await events(ids.area_manager)).filter(
          (n) => n.title === "Scheduled officer is active",
        ),
      ).toHaveLength(count);
      // Cancelling/rescheduling a source replaces its pending job.
      await client.query(
        "UPDATE officer_area_assignments SET active_from=CURRENT_DATE+3 WHERE id=$1",
        [assignment],
      );
      await client.query("DELETE FROM officer_area_assignments WHERE id=$1", [
        assignment,
      ]);
      expect(
        (
          await client.query(
            "SELECT * FROM notification_jobs WHERE source_id=$1",
            [assignment],
          )
        ).rowCount,
      ).toBe(0);
    });
    it("delivers scheduled manager activation to admins and the area's officers", async () => {
      const row = (
        await client.query(
          "SELECT * FROM area_manager_assignments WHERE manager_id=$1",
          [ids.area_manager],
        )
      ).rows[0];
      await client.query(
        "UPDATE area_manager_assignments SET active_from=CURRENT_DATE+1 WHERE id=$1",
        [row.id],
      );
      expect(
        (await events(ids.area_manager, "assignment")).length,
      ).toBeGreaterThan(0);
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      expect(
        (await events(ids.system_admin)).some(
          (n) => n.title === "Scheduled manager is active",
        ),
      ).toBe(true);
      expect(
        (await events(ids.police_officer)).some(
          (n) => n.title === "New area manager",
        ),
      ).toBe(true);
      await client.query(
        "UPDATE area_manager_assignments SET active_from=CURRENT_DATE WHERE id=$1",
        [row.id],
      );
    });
    it("delivers scheduled violation and fine changes and ignores cancelled schedules", async () => {
      const violation = (
        await client.query(
          "INSERT INTO violation_types(code,name,description,fine_amount,fine_effective_from) VALUES('NOTIFY-TEST','Test violation','Test',100,CURRENT_DATE+1) RETURNING id",
        )
      ).rows[0].id;
      expect(
        (await events(ids.area_manager)).some(
          (n) => n.title === "Violation type scheduled",
        ),
      ).toBe(true);
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      expect(
        (await events(ids.system_admin)).some(
          (n) => n.title === "Scheduled violation type is active",
        ),
      ).toBe(true);
      await client.query(
        "INSERT INTO scheduled_fine_changes(violation_type_id,amount,effective_from) VALUES($1,200,CURRENT_DATE+2)",
        [violation],
      );
      expect(
        (await events(ids.area_manager)).some(
          (n) => n.title === "Fine change scheduled",
        ),
      ).toBe(true);
      await client.query("SELECT apply_due_fine_changes(CURRENT_DATE+2)");
      expect(
        (await events(ids.system_admin)).some(
          (n) => n.title === "Scheduled fine change is active",
        ),
      ).toBe(true);
      expect(
        (await events(ids.area_manager)).some(
          (n) => n.title === "Scheduled fine change is active",
        ),
      ).toBe(true);
      await client.query(
        "INSERT INTO scheduled_fine_changes(violation_type_id,amount,effective_from) VALUES($1,300,CURRENT_DATE+3)",
        [violation],
      );
      await client.query(
        "DELETE FROM scheduled_fine_changes WHERE violation_type_id=$1",
        [violation],
      );
      await client.query("SELECT apply_due_fine_changes(CURRENT_DATE+3)");
      expect(
        (await events(ids.system_admin)).filter(
          (n) => n.title === "Scheduled fine change is active",
        ),
      ).toHaveLength(1);
      const notices = (
        await repository.list(ids.area_manager, { type: "fine" })
      ).items;
      expect(notices.length).toBeGreaterThan(0);
      expect(
        notices.every((item) => item.target === "/manager/notifications"),
      ).toBe(true);
    });
    it("notifies expired documents once per expiry and supports renewal", async () => {
      const vehicle = (
        await client.query(
          "SELECT id FROM vehicles WHERE owner_id=$1 LIMIT 1",
          [ids.vehicle_owner],
        )
      ).rows[0].id;
      const doc = (
        await client.query(
          "INSERT INTO owner_document_uploads(owner_id,vehicle_id,document_type,custom_name,document_number,valid_until,file_name,mime_type,content,byte_size) VALUES($1,$2,'other','Permit','PRIVATE-NUMBER',CURRENT_DATE,'permit.pdf','application/pdf',decode('255044462d','hex'),5) RETURNING id",
          [ids.vehicle_owner, vehicle],
        )
      ).rows[0].id;
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE)");
      expect(
        (await events(ids.vehicle_owner)).filter((n) =>
          n.event_key?.startsWith(`document-expired:${doc}`),
        ),
      ).toHaveLength(0);
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+1)");
      let notices = (await events(ids.vehicle_owner)).filter((n) =>
        n.event_key?.startsWith(`document-expired:${doc}`),
      );
      expect(notices).toHaveLength(1);
      expect(notices[0].target).toBe(`/owner/vehicles/${vehicle}/documents`);
      expect(notices[0].message).not.toContain("PRIVATE-NUMBER");
      await client.query(
        "UPDATE owner_document_uploads SET valid_until=CURRENT_DATE+2 WHERE id=$1",
        [doc],
      );
      await client.query("SELECT deliver_due_notifications(CURRENT_DATE+3)");
      expect(
        (await events(ids.vehicle_owner)).filter((n) =>
          n.event_key?.startsWith(`document-expired:${doc}`),
        ),
      ).toHaveLength(2);
    });
    it("creates an owner notification when an officer issues a challan", async () => {
      const vehicle = (
        await client.query(
          "SELECT id FROM vehicles WHERE owner_id=$1 LIMIT 1",
          [ids.vehicle_owner],
        )
      ).rows[0].id;
      const rule = (
        await client.query(
          "SELECT id FROM violation_types WHERE is_active AND fine_effective_from <= CURRENT_DATE LIMIT 1",
        )
      ).rows[0].id;
      const challan = await officer.createChallan(ids.police_officer, {
        vehicleId: vehicle,
        violationIds: [rule],
        location: "Notification test road",
      });
      expect(challan.id).toBeTruthy();
      const notices = (
        await repository.list(ids.vehicle_owner, { type: "challan" })
      ).items.filter((n) => n.reference === challan.number);
      expect(notices).toHaveLength(1);
      expect(notices[0].target).toBe("/owner/challans");
    });
    it("notifies managers of appeals and preserves owner payment/status confirmations", async () => {
      // Create an independent challan when the master seed already has appeals on unpaid records.
      const vehicle = (
        await client.query(
          "SELECT id FROM vehicles WHERE owner_id=$1 LIMIT 1",
          [ids.vehicle_owner],
        )
      ).rows[0].id;
      const area = (
        await client.query(
          "SELECT area_id FROM area_manager_assignments WHERE manager_id=$1",
          [ids.area_manager],
        )
      ).rows[0].area_id;
      const id = (
        await client.query(
          "INSERT INTO challans(challan_number,vehicle_id,area_id,total_amount) VALUES('NOTIFY-CHALLAN',$1,$2,100) RETURNING id",
          [vehicle, area],
        )
      ).rows[0].id;
      const result = await owner.createAppeal(ids.vehicle_owner, {
        challanId: id,
        reason: "Notification test",
      });
      expect(
        (await events(ids.area_manager)).some(
          (n) => n.reference === result.appeal.reference,
        ),
      ).toBe(true);
      await owner.updateManagerAppeal(ids.area_manager, result.appeal.id, {
        status: "under_review",
        note: "Review",
      });
      expect(
        (await events(ids.vehicle_owner)).some(
          (n) =>
            n.title === "Appeal status updated" &&
            n.reference === result.appeal.reference,
        ),
      ).toBe(true);
      const payment = await owner.completeSimulatedPayment(
        ids.vehicle_owner,
        id,
      );
      expect(payment.status).toBe("paid");
      expect(
        (
          await repository.list(ids.vehicle_owner, { type: "payment" })
        ).items.some((n) => n.target === "/owner/payments"),
      ).toBe(true);
      const duplicate = await owner.completeSimulatedPayment(
        ids.vehicle_owner,
        id,
      );
      expect(duplicate.error).toBe("CHALLAN_ALREADY_PAID");
    });
    it("rolls back notifications with failed writes and allows deleting notified manager accounts", async () => {
      await client.query("BEGIN");
      await client.query(
        "SELECT emit_notification($1,'Rollback','Rollback','fine','rollback','/admin/violation-types','rollback')",
        [ids.system_admin],
      );
      await client.query("ROLLBACK");
      expect(
        (await events(ids.system_admin)).some(
          (n) => n.event_key === "rollback",
        ),
      ).toBe(false);
      const user = (
        await client.query(
          "INSERT INTO users(mobile,role,display_name) VALUES('9876543299','area_manager','Temporary manager') RETURNING id",
        )
      ).rows[0].id;
      await client.query(
        "SELECT emit_notification($1,'Assignment','Assignment','assignment',null,'/manager/overview','delete-test')",
        [user],
      );
      await client.query("DELETE FROM users WHERE id=$1", [user]);
      expect(await events(user)).toHaveLength(0);
    });
  },
);
