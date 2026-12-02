import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const officer = require("../src/modules/officer/officer.repository.js");

describe("vehicle history repository", () => {
  it("returns every violation across officers and areas using bound vehicle ID", async () => {
    const entries = [
      { id: "violation-1", paymentStatus: "paid" },
      { id: "violation-2", paymentStatus: "unpaid" },
    ];
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ officerId: "officer" }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: entries });
    expect(
      await officer.vehicleHistory("officer", "vehicle", { query }),
    ).toEqual(entries);
    expect(query.mock.calls[2][1]).toEqual(["vehicle"]);
    expect(query.mock.calls[2][0]).toContain("WHERE c.vehicle_id=$1");
    expect(query.mock.calls[2][0]).not.toContain("c.officer_id=$");
    expect(query.mock.calls[2][0]).toContain("LEFT JOIN violation_types");
  });
  it("rejects officers without an operational assignment before reading vehicle history", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(
      await officer.vehicleHistory("officer", "vehicle", { query }),
    ).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("distinguishes a missing vehicle from an empty history", async () => {
    const missing = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{}] })
      .mockResolvedValueOnce({ rowCount: 0 });
    expect(
      await officer.vehicleHistory("officer", "missing", { query: missing }),
    ).toEqual({ error: "VEHICLE_NOT_FOUND" });
    const empty = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{}] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });
    expect(
      await officer.vehicleHistory("officer", "vehicle", { query: empty }),
    ).toEqual([]);
  });
  it("propagates database failures for the route to report", async () => {
    const query = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(
      officer.vehicleHistory("officer", "vehicle", { query }),
    ).rejects.toThrow("offline");
  });
});
