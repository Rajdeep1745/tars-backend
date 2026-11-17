import { describe, expect, it } from "vitest";
import manager from "../src/modules/manager/manager.repository.js";
import owner from "../src/modules/owner/owner.repository.js";

describe("jurisdiction and owner workflow rules", () => {
  it("only permits an officer assignment when the officer is unassigned or already in the manager's area", () => {
    expect(manager.canAssignOfficer(undefined, "area-central")).toBe(true);
    expect(manager.canAssignOfficer("area-central", "area-central")).toBe(true);
    expect(manager.canAssignOfficer("area-east", "area-central")).toBe(false);
  });

  it("keeps all not-yet-paid challans in My Challans and only paid challans in Violation History", () => {
    const challans = [
      { id: "challan-unpaid", paymentStatus: "unpaid" },
      { id: "challan-awaiting", paymentStatus: "awaiting_confirmation" },
      { id: "challan-paid", paymentStatus: "paid" },
    ];

    expect(
      owner
        .filterChallansByPaymentStatus(challans, "pending")
        .map((challan) => challan.id),
    ).toEqual(["challan-unpaid", "challan-awaiting"]);
    expect(
      owner
        .filterChallansByPaymentStatus(challans, "paid")
        .map((challan) => challan.id),
    ).toEqual(["challan-paid"]);
  });

  it("accepts only safe supported appeal-evidence types with matching base64 content", () => {
    expect(owner.isAllowedEvidenceType("application/pdf")).toBe(true);
    expect(owner.isAllowedEvidenceType("image/png")).toBe(true);
    expect(owner.isAllowedEvidenceType("video/mp4")).toBe(true);
    expect(owner.isAllowedEvidenceType("image/jpeg")).toBe(false);
    expect(owner.isValidEvidenceData("dGVzdA==", 4)).toBe(true);
    expect(owner.isValidEvidenceData("dGVzdA==", 5)).toBe(false);
    expect(owner.isValidEvidenceData("not-valid-base64***", 4)).toBe(false);
  });

  it("allows only the first appeal for a challan, including after an earlier rejection", () => {
    expect(owner.canCreateAppeal(0)).toBe(true);
    expect(owner.canCreateAppeal(1)).toBe(false);
  });
});
