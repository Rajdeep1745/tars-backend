import { describe, expect, it } from "vitest";
import authService from "./auth.service.js";

const {
  passwordMatches,
  makeSession,
  verifyToken,
  startOwnerChallenge,
  verifyOwnerChallenge,
} = authService;
const { passwordMatches, makeSession, verifyToken, startOwnerChallenge, verifyOwnerChallenge, verifyStaffCredentials, staffUsers, hashPassword } = authService;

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
    expect(startOwnerChallenge({ mobile: "9876543210", licenceNumber: "invalid", vehicleRegistration: "KA01AB1234" })).toBeNull();
    expect(startOwnerChallenge({ mobile: "9876543210", licenceNumber: "KA01 20210001234", vehicleRegistration: "KA01AB1234" })).toBeTruthy();
    const challenge = startOwnerChallenge({ mobile: "9876543210", licenceNumber: "KA01 20210001234", vehicleRegistration: "KA01AB1234" });
    expect(challenge).toBeTruthy();
    expect(verifyOwnerChallenge(challenge.challengeId, "000000")).toMatchObject({ error: "OTP_INVALID", attemptsLeft: 4 });
    expect(verifyOwnerChallenge(challenge.challengeId, "482913").owner.id).toBe("own-001");
    expect(verifyOwnerChallenge(challenge.challengeId, "482913")).toMatchObject({ error: "OTP_INVALID" });
  });

  it("permits manager login only for an active, assigned manager with their own password", () => {
    expect(verifyStaffCredentials("manager@tars.local", "Tars@2026", "area_manager")?.role).toBe("area_manager");
    expect(verifyStaffCredentials("officer@tars.local", "Tars@2026", "area_manager")).toBeNull();
    expect(verifyStaffCredentials("admin@tars.local", "Tars@2026", "area_manager")).toBeNull();
    expect(verifyStaffCredentials("manager@tars.local", "wrong-password", "area_manager")).toBeNull();

    const unassigned = { id: "test-manager-login", name: "Login Test Manager", email: "manager.login.test@tars.local", role: "area_manager", area: "Unassigned", isActive: true, passwordHash: hashPassword("ManagerPass@2026") };
    staffUsers.push(unassigned);
    expect(verifyStaffCredentials(unassigned.email, "ManagerPass@2026")).toBeNull();
    expect(verifyStaffCredentials(unassigned.email, "ManagerPass@2026", "area_manager")).toBeNull();
    unassigned.area = "Bengaluru East";
    expect(verifyStaffCredentials(unassigned.email, "ManagerPass@2026", "area_manager")?.id).toBe(unassigned.id);
    unassigned.isActive = false;
    expect(verifyStaffCredentials(unassigned.email, "ManagerPass@2026", "area_manager")).toBeNull();
  });
});
