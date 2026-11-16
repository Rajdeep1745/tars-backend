import { describe, expect, it } from "vitest";
import manager from "../src/modules/manager/manager.service.js";

describe("area manager service", () => {
  it("limits officers and reports to the manager's active jurisdiction", () => {
    expect(manager.scope("usr-manager-001")).toMatchObject({ id: "area-001", name: "Bengaluru Central" });
    expect(manager.scope("unknown-manager")).toBeUndefined();
    expect(manager.officers("area-001").every((officer) => officer.role === "police_officer")).toBe(true);
    expect(manager.reports("usr-manager-001").summary).toMatchObject({ challans: 2, totalViolations: 3 });
  });

  it("prevents an area manager from provisioning an officer outside their scope", () => {
    const denied = manager.createOfficer({ name: "Outside Scope", email: "outside.scope@tars.local", password: "OfficerPass@2026", areaId: "area-002" }, "usr-manager-001");
    expect(denied).toBeNull();
  });

  it("requires a manager-scoped appeal and appends the decision history", () => {
    const appeal = manager.managerAppeals("usr-manager-001")[0];
    const result = manager.updateAppeal(appeal.id, { status: "approved", note: "Evidence is being reviewed." }, "usr-manager-001");
    expect(result.appeal.history.at(-1)).toMatchObject({ status: "approved", note: "Evidence is being reviewed.", actor: "usr-manager-001" });
    expect(manager.updateAppeal("not-owned", { status: "approved", note: "Not accessible." }, "usr-manager-001")).toBeNull();
  });
});
