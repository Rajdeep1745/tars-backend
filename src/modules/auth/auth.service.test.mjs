import { describe, expect, it } from "vitest";
import authService from "./auth.service.js";

const {
  passwordMatches,
  makeSession,
  verifyToken,
  startOwnerChallenge,
  verifyOwnerChallenge,
} = authService;

describe("identity service", () => {
  it("accepts the seeded staff password without accepting an incorrect password", () => {
    expect(passwordMatches("Tars@2026")).toBe(true);
    expect(passwordMatches("wrong-password")).toBe(false);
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

  it("issues a challenge only for the linked owner identity and consumes a valid OTP once", () => {
    expect(
      startOwnerChallenge({ mobile: "9876543210", licenceNumber: "invalid" }),
    ).toBeNull();
    const challenge = startOwnerChallenge({
      mobile: "9876543210",
      licenceNumber: "KA01 20210001234",
    });
    expect(challenge).toBeTruthy();
    expect(verifyOwnerChallenge(challenge.challengeId, "000000")).toMatchObject(
      { error: "OTP_INVALID", attemptsLeft: 4 },
    );
    expect(verifyOwnerChallenge(challenge.challengeId, "482913").owner.id).toBe(
      "own-001",
    );
    expect(verifyOwnerChallenge(challenge.challengeId, "482913")).toMatchObject(
      { error: "OTP_INVALID" },
    );
  });
});
