import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const manager = require("../src/modules/manager/manager.repository.js");
const owner = require("../src/modules/owner/owner.repository.js");
const administration = require("../src/modules/administration/administration.repository.js");
const { managerRouter } = require("../src/modules/manager/manager.routes.js");
const {
  administrationRouter,
} = require("../src/modules/administration/administration.routes.js");
const decision = managerRouter.stack.find(
  (l) => l.route?.path === "/appeals/:id/status",
).route.stack[0].handle;
const cancel = administrationRouter.stack.find(
  (l) => l.route?.path === "/violation-types/:id/scheduled-changes/:changeId",
).route.stack[0].handle;
const id = "11111111-1111-4111-8111-111111111111";
const changeId = "22222222-2222-4222-8222-222222222222";
async function invoke(handler, body, params = { id, changeId }) {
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
  await handler({ session: { userId: "actor" }, params, body }, response);
  return response;
}
afterEach(() => vi.restoreAllMocks());
describe("appeal decision note requirements", () => {
  it.each(["under_review", "approved"])(
    "accepts omitted, blank and short notes for %s",
    async (status) => {
      vi.spyOn(manager, "findScope").mockResolvedValue({});
      const save = vi.spyOn(owner, "updateManagerAppeal").mockResolvedValue({});
      for (const note of [undefined, "", "  ", "OK"]) {
        expect(
          (
            await invoke(decision, {
              status,
              ...(note === undefined ? {} : { note }),
            })
          ).statusCode,
        ).toBe(200);
        expect(save).toHaveBeenLastCalledWith("actor", id, {
          status,
          note: note?.trim() ?? "",
        });
      }
    },
  );
  it.each([undefined, "", "     ", " no "])(
    "rejects missing/short rejection reason %j",
    async (note) => {
      vi.spyOn(manager, "findScope").mockResolvedValue({});
      const save = vi.spyOn(owner, "updateManagerAppeal");
      const result = await invoke(decision, { status: "rejected", note });
      expect(result.statusCode).toBe(400);
      expect(result.body.error.fields.note).toBeTruthy();
      expect(save).not.toHaveBeenCalled();
    },
  );
  it("trims a valid rejection reason and preserves jurisdiction checks", async () => {
    const scope = vi.spyOn(manager, "findScope").mockResolvedValue({});
    const save = vi.spyOn(owner, "updateManagerAppeal").mockResolvedValue({});
    expect(
      (
        await invoke(decision, {
          status: "rejected",
          note: "  Wrong vehicle  ",
        })
      ).statusCode,
    ).toBe(200);
    expect(save).toHaveBeenLastCalledWith("actor", id, {
      status: "rejected",
      note: "Wrong vehicle",
    });
    save.mockClear();
    scope.mockResolvedValue(null);
    expect((await invoke(decision, { status: "approved" })).statusCode).toBe(
      403,
    );
    expect(save).not.toHaveBeenCalled();
  });
  it("keeps the note length limit for optional notes", async () => {
    vi.spyOn(manager, "findScope").mockResolvedValue({});
    expect(
      (await invoke(decision, { status: "approved", note: "a".repeat(1001) }))
        .statusCode,
    ).toBe(400);
  });
});
describe("scheduled fine cancellation endpoint", () => {
  it("passes both identifiers and actor to the repository", async () => {
    const save = vi
      .spyOn(administration, "cancelScheduledFineChange")
      .mockResolvedValue({ id: changeId });
    expect((await invoke(cancel, undefined)).body.data).toEqual({
      id: changeId,
    });
    expect(save).toHaveBeenCalledWith(id, changeId, "actor");
  });
  it("validates UUIDs before deleting", async () => {
    const save = vi.spyOn(administration, "cancelScheduledFineChange");
    expect(
      (await invoke(cancel, undefined, { id: "invalid", changeId })).statusCode,
    ).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });
  it("reports a change already applied/cancelled and database failures", async () => {
    const save = vi
      .spyOn(administration, "cancelScheduledFineChange")
      .mockResolvedValue(null);
    expect((await invoke(cancel)).statusCode).toBe(404);
    save.mockRejectedValue(new Error("offline"));
    expect((await invoke(cancel)).statusCode).toBe(503);
  });
});
