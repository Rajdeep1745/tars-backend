import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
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

  it("refuses staff authentication when PostgreSQL is unavailable", async () => {
    await expect(
      staff.authenticate("admin@tars.local", "password"),
    ).rejects.toThrow("DATABASE_URL is not configured");
  });

  it("refuses to retain OTP challenges when PostgreSQL is unavailable", async () => {
    await expect(
      authentication.createOwnerChallenge({ id: "owner-1" }, "482913"),
    ).rejects.toThrow("DATABASE_URL is not configured");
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
