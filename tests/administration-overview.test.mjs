import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

describe("administration overview", () => {
  it("separates effective, scheduled, and deactivated violation counts", async () => {
    const dbPath = require.resolve("../src/shared/db.js");
    const repositoryPath =
      require.resolve("../src/modules/administration/administration.repository.js");
    const originalDb = require(dbPath);
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            activeViolationTypes: 3,
            scheduledFines: 1,
            assignedManagers: 2,
            scheduledManagers: 1,
            deactivatedViolationTypes: 1,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    try {
      require.cache[dbPath].exports = {
        ...originalDb,
        requireDatabase: () => ({ query }),
      };
      delete require.cache[repositoryPath];

      const { overview } = require(repositoryPath);
      const result = await overview();
      const sql = query.mock.calls[1][0];

      expect(sql).toMatch(/is_active AND fine_effective_from <=/);
      expect(sql).toMatch(/is_active AND fine_effective_from >/);
      expect(sql).toMatch(/WHERE NOT is_active/);
      expect(sql).toMatch(/count\(\*\)::int FROM area_manager_assignments/);
      expect(sql).toMatch(/active_from > CURRENT_DATE/);
      expect(result.assignmentSummary).toEqual({
        assigned: "2",
        scheduled: "1",
      });
      expect(result.metrics).toEqual([
        {
          label: "Active violation types",
          value: "3",
          detail: "Available to officers",
        },
        {
          label: "Scheduled violation types",
          value: "1",
          detail: "Future effective dates",
        },
        {
          label: "Area managers",
          value: "2",
          detail: "Managers with an area assigned",
        },
        {
          label: "Deactivated violation types",
          value: "1",
          detail: "Unavailable to officers",
        },
      ]);
    } finally {
      delete require.cache[repositoryPath];
      require.cache[dbPath].exports = originalDb;
    }
  });
});
