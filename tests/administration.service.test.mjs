import { describe, expect, it } from "vitest";
import admin from "../src/modules/administration/administration.service.js";

describe("system administration service", () => {
  it("creates and deactivates a violation type with an audit event", () => {
    const violation = admin.createViolation(
      {
        code: "TEST-VIO",
        name: "Test violation",
        category: "Testing",
        description: "A test-only catalog entry.",
      },
      "Administrator",
    );
    expect(violation.isActive).toBe(true);
    expect(
      admin.updateViolation(violation.id, { isActive: false }, "Administrator")
        .isActive,
    ).toBe(false);
    expect(admin.auditLogs[0]).toMatchObject({
      action: "VIOLATION_TYPE_UPDATED",
      resourceId: violation.id,
    });
  });

  it("records future-dated rules without changing prior rules", () => {
    const previousCount = admin.fineRules.length;
    const rule = admin.createFineRule(
      { violationTypeId: "vio-001", amount: 1750, effectiveFrom: "2027-01-01" },
      "Administrator",
    );
    expect(rule.effectiveFrom).toBe("2027-01-01");
    expect(admin.fineRules).toHaveLength(previousCount + 1);
    expect(
      admin.updateFineRule(
        rule.id,
        { amount: 1800, effectiveFrom: "2027-02-01" },
        "Administrator",
      ),
    ).toMatchObject({ amount: 1800, effectiveFrom: "2027-02-01" });
    expect(
      admin.updateFineRule(rule.id, { status: "inactive" }, "Administrator")
        .status,
    ).toBe("inactive");
  });

  it("provisions an area manager and applies an active area assignment", () => {
    const manager = admin.createManager(
      { name: "Test Manager", email: "test.manager@tars.local" },
      "Administrator",
    );
    const result = admin.assignManager(
      { managerId: manager.id, areaId: "area-002", activeFrom: "2026-11-14" },
      "Administrator",
    );
    expect(result.manager).toMatchObject({
      email: "test.manager@tars.local",
      area: "Bengaluru East",
    });
    expect(admin.auditLogs[0].action).toBe("AREA_MANAGER_ASSIGNED");
    expect(admin.deleteManager(manager.id, "Administrator")).toMatchObject({
      id: manager.id,
    });
    expect(admin.managerView(manager).area).toBe("Unassigned");
  });
});
