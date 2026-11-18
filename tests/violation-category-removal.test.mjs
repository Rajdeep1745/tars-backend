import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("violation category removal", () => {
  it("does not expose or persist a category for violation types", async () => {
    const files = [
      "src/modules/administration/administration.routes.js",
      "src/modules/administration/administration.repository.js",
      "src/modules/officer/officer.repository.js",
      "db/pgadmin-setup.sql",
      "db/seeds/003_operational_demo.sql",
      "db/seeds/004_comprehensive_demo.sql",
    ];
    const source = (
      await Promise.all(files.map((file) => readFile(file, "utf8")))
    ).join("\n");

    expect(source).not.toMatch(/\bcategory\b/i);
  });

  it("includes a forward migration for databases created before the change", async () => {
    const migration = await readFile(
      "db/migrations/007_remove_violation_categories.sql",
      "utf8",
    );

    expect(migration).toMatch(/DROP COLUMN IF EXISTS category/i);
  });
});
