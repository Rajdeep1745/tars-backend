import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(
  "src/modules/officer/officer.repository.js",
  "utf8",
);
const input = {
  vehicleId: "vehicle",
  violationIds: ["violation"],
  location: "Test Road",
};

function repository(query) {
  const module = { exports: {} };
  runInNewContext(source, {
    module,
    require: () => ({
      transaction: (work) =>
        work({
          query: (sql, values) =>
            sql === "SELECT apply_due_fine_changes()"
              ? Promise.resolve({ rows: [] })
              : query(sql, values),
        }),
    }),
  });
  return module.exports;
}

describe("challan jurisdiction snapshot", () => {
  it("writes the issuing area directly on the challan with server-calculated fines", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ areaId: "issuing-area" }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{}] })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "violation", amount: "500", rateId: "rate-1" }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "challan", number: "CHL-TEST" }] })
      .mockResolvedValue({ rowCount: 0, rows: [] });

    const result = await repository(query).createChallan("officer", input);
    expect(result.id).toBe("challan");
    const insert = query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO challans"),
    );
    expect(insert[0]).toContain("officer_id,area_id,location");
    expect(insert[1]).toEqual([
      "vehicle",
      "officer",
      "issuing-area",
      "Test Road",
      500,
    ]);
    expect(
      query.mock.calls.some(([sql]) => sql.includes("challan_jurisdictions")),
    ).toBe(false);
    const snapshot = query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO challan_violations"),
    );
    expect(snapshot[1]).toEqual(["challan", "violation", "500"]);
    expect(query.mock.calls[2][0]).toContain("Asia/Kolkata");
  });

  it("denies issuance without an active jurisdiction", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await repository(query).createChallan("officer", input)).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("rejects a missing vehicle before inserting a challan", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ areaId: "area" }] })
      .mockResolvedValueOnce({ rowCount: 0 });
    expect(await repository(query).createChallan("officer", input)).toEqual({
      error: "VEHICLE_NOT_FOUND",
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("rejects unavailable violations before inserting a challan", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ areaId: "area" }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 0 });
    expect(await repository(query).createChallan("officer", input)).toEqual({
      error: "VIOLATION_RULE_UNAVAILABLE",
    });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("propagates insertion failures to the transaction rollback", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ areaId: "area" }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ amount: "500" }] })
      .mockRejectedValueOnce(new Error("insert failed"));
    await expect(
      repository(query).createChallan("officer", input),
    ).rejects.toThrow("insert failed");
  });
});
