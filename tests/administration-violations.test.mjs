import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import administrationRoutes from "../src/modules/administration/administration.routes.js";

const { violationSchema, violationUpdateSchema } = administrationRoutes;

describe("combined violation type and fine contract", () => {
  const validViolation = {
    code: "SPEED-OVER",
    name: "Overspeeding",
    amount: 2000,
    effectiveFrom: "2026-12-01",
  };

  it("requires the fine fields but keeps the description optional", () => {
    expect(violationSchema.safeParse(validViolation).success).toBe(true);
    expect(
      violationSchema.safeParse({ ...validViolation, amount: undefined })
        .success,
    ).toBe(false);
    expect(
      violationSchema.safeParse({ ...validViolation, effectiveFrom: undefined })
        .success,
    ).toBe(false);
  });

  it("allows status-only activation updates", () => {
    expect(violationUpdateSchema.safeParse({ isActive: true }).success).toBe(
      true,
    );
  });

  it("exposes scheduled fines through the violation-type repository", async () => {
    const source = await readFile(
      "src/modules/administration/administration.repository.js",
      "utf8",
    );

    expect(source).toMatch(/v\.fine_effective_from > .* THEN 'scheduled'/);
    expect(source).toMatch(/v\.fine_amount::float8 AS amount/);
    expect(source).toMatch(/to_char\(v\.fine_effective_from, 'YYYY-MM-DD'\)/);
    expect(source).not.toMatch(/fine_rules/);
  });

  it("does not expose a separate fine-rules administration route", async () => {
    const source = await readFile(
      "src/modules/administration/administration.routes.js",
      "utf8",
    );

    expect(source).not.toMatch(/router\.(get|post|patch)\("\/fine-rules/);
  });

  it("defines versioned rates alongside the initial violation fields", async () => {
    const setup = await readFile("db/pgadmin-setup.sql", "utf8");
    expect(setup).toMatch(/fine_amount NUMERIC\(12, 2\) NOT NULL/);
    expect(setup).toMatch(/fine_effective_from DATE NOT NULL/);
    expect(setup).toMatch(/CREATE TABLE IF NOT EXISTS scheduled_fine_changes/);
    expect(setup).toMatch(/apply_due_fine_changes/);
    expect(setup).not.toMatch(/CREATE TABLE IF NOT EXISTS\s+fine_rules/i);
  });
});
