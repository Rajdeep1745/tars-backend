import { describe, expect, it } from "vitest";
import authService from "../src/modules/auth/auth.service.js";

const { safeEqual, makeSession, verifyToken } = authService;

describe("stateless identity helpers", () => {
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
