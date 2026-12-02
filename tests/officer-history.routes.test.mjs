import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const repository = require("../src/modules/officer/officer.repository.js");
const { officerRouter } = require("../src/modules/officer/officer.routes.js");
const handler = officerRouter.stack.find(
  (layer) => layer.route?.path === "/vehicles/:id/history",
).route.stack[0].handle;
const vehicleId = "11111111-1111-4111-8111-111111111111";
async function request(id = vehicleId) {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await handler({ session: { userId: "officer" }, params: { id } }, response);
  return response;
}
afterEach(() => vi.restoreAllMocks());
describe("officer vehicle history endpoint", () => {
  it("returns history from the repository", async () => {
    vi.spyOn(repository, "findScope").mockResolvedValue({});
    const history = vi
      .spyOn(repository, "vehicleHistory")
      .mockResolvedValue([{ id: "violation" }]);
    const result = await request();
    expect(result.body.data).toEqual([{ id: "violation" }]);
    expect(history).toHaveBeenCalledWith("officer", vehicleId);
  });
  it("validates vehicle UUIDs before querying history", async () => {
    vi.spyOn(repository, "findScope").mockResolvedValue({});
    const history = vi.spyOn(repository, "vehicleHistory");
    expect((await request("invalid")).statusCode).toBe(400);
    expect(history).not.toHaveBeenCalled();
  });
  it("rejects an unassigned officer", async () => {
    vi.spyOn(repository, "findScope").mockResolvedValue(null);
    expect((await request()).statusCode).toBe(403);
  });
  it("reports missing vehicles and database failures", async () => {
    vi.spyOn(repository, "findScope").mockResolvedValue({});
    const history = vi
      .spyOn(repository, "vehicleHistory")
      .mockResolvedValue({ error: "VEHICLE_NOT_FOUND" });
    expect((await request()).statusCode).toBe(404);
    history.mockRejectedValue(new Error("offline"));
    expect((await request()).statusCode).toBe(503);
  });
});
