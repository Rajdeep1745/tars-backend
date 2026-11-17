import { describe, expect, it } from "vitest";
import officer from "../src/modules/officer/officer.repository.js";

describe("officer workflow helpers", () => {
  it("normalises common vehicle registration formats for an exact lookup", () => {
    expect(officer.normaliseRegistration("ka 01-ab-1234")).toBe("KA01AB1234");
  });

  it("accepts only bounded, correctly encoded evidence files", () => {
    const file = { name: "signal.jpg", type: "image/jpeg", size: 4, data: "dGVzdA==" };
    expect(officer.isAllowedEvidence(file)).toBe(true);
    expect(officer.isAllowedEvidence({ ...file, type: "video/mp4" })).toBe(false);
    expect(officer.isAllowedEvidence({ ...file, size: 5 })).toBe(false);
    expect(officer.isAllowedEvidence({ ...file, data: "not-valid-base64***" })).toBe(false);
  });
});
