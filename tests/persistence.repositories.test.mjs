import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import administration from "../src/modules/administration/administration.repository.js";
import authentication from "../src/modules/auth/auth.repository.js";
import staff from "../src/modules/auth/staff.repository.js";
import manager from "../src/modules/manager/manager.repository.js";
import owner from "../src/modules/owner/owner.repository.js";

describe("mandatory PostgreSQL persistence", () => {
  it("refuses administration reads when PostgreSQL is unavailable", async () => {
    await expect(administration.listViolationTypes()).rejects.toThrow(
      "DATABASE_URL is not configured",
    );
  });

  it("refuses staff mobile lookup when PostgreSQL is unavailable", async () => {
    await expect(staff.findByMobile("0000000009")).rejects.toThrow(
      "DATABASE_URL is not configured",
    );
  });

  it("keeps development OTP outside PostgreSQL but requires an account lookup to sign in", async () => {
    const challenge = authentication.createChallenge(
      { id: "owner-1" },
      "482913",
    );
    expect(challenge.challengeId).toBeTruthy();
    await expect(
      authentication.verifyChallenge(challenge.challengeId, "482913"),
    ).rejects.toThrow("DATABASE_URL is not configured");
    await expect(
      authentication.verifyChallenge(challenge.challengeId, "000000"),
    ).resolves.toEqual({ error: "OTP_INVALID" });
  });

  it("rejects an expired development challenge before reading PostgreSQL", async () => {
    const challenge = authentication.createChallenge(
      { id: "owner-1" },
      "482913",
    );
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + 6 * 60 * 1000);
    try {
      await expect(
        authentication.verifyChallenge(challenge.challengeId, "482913"),
      ).resolves.toEqual({ error: "OTP_INVALID" });
    } finally {
      clock.mockRestore();
    }
  });

  it("refuses manager reads when PostgreSQL is unavailable", async () => {
    await expect(manager.findScope("manager-1")).rejects.toThrow(
      "DATABASE_URL is not configured",
    );
  });

  it("refuses owner reads when PostgreSQL is unavailable", async () => {
    await expect(owner.getChallan("owner-1", "challan-1")).rejects.toThrow(
      "DATABASE_URL is not configured",
    );
  });

  it("contains no runtime array-backed domain stores", async () => {
    const files = [
      "src/modules/administration/administration.repository.js",
      "src/modules/manager/manager.repository.js",
      "src/modules/owner/owner.repository.js",
      "src/modules/auth/auth.repository.js",
    ];
    const source = (
      await Promise.all(files.map((file) => readFile(file, "utf8")))
    ).join("\n");
    expect(source).not.toMatch(/const\s+(state|staffUsers|otpChallenges)\s*=/);
  });
});
