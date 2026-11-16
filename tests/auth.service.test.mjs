import { describe, expect, it } from "vitest";
import authService from "../src/modules/auth/auth.service.js";

const { hashOtp, safeEqual, makeSession, verifyToken } = authService;

describe("stateless identity helpers", () => {
  it("hashes OTP values without retaining a challenge in process memory", () => {
    expect(hashOtp("482913")).toHaveLength(64);
    expect(hashOtp("482913")).toBe(hashOtp("482913"));
    expect(hashOtp("482913")).not.toBe(hashOtp("482914"));
  });

  it("compares fixed values safely", () => {
    expect(safeEqual("same", "same")).toBe(true);
    expect(safeEqual("same", "different")).toBe(false);
  });

  it("signs and verifies an unexpired session", () => {
    const token = makeSession({
      userId: "staff-1",
      name: "Test Officer",
      role: "police_officer",
      kind: "staff",
    });
    expect(verifyToken(token)).toMatchObject({
      userId: "staff-1",
      role: "police_officer",
    });
    expect(verifyToken(`${token}tampered`)).toBeNull();
  });
});
