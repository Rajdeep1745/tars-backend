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

    expect(source).toMatch(
      /fine_effective_from > CURRENT_DATE THEN 'scheduled'/,
    );
    expect(source).toMatch(/fine_amount::float8 AS amount/);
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

  it("defines fine fields directly on violation types and migrates old data", async () => {
    const [setup, migration] = await Promise.all([
      readFile("db/pgadmin-setup.sql", "utf8"),
      readFile(
        "db/migrations/008_merge_fines_into_violation_types.sql",
        "utf8",
      ),
    ]);

    expect(setup).toMatch(/fine_amount NUMERIC\(12, 2\) NOT NULL/);
    expect(setup).toMatch(/fine_effective_from DATE NOT NULL/);
    expect(setup).not.toMatch(/CREATE TABLE IF NOT EXISTS\s+fine_rules/i);
    expect(migration).toMatch(/DROP TABLE fine_rules/);
  });
});
