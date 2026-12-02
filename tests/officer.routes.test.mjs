import { describe, expect, it } from "vitest";
import appModule from "../src/app.js";
import authService from "../src/modules/auth/auth.service.js";

const { app } = appModule;
const { makeSession } = authService;

function request(url, cookie) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const response = {
      statusCode: 200,
      setHeader(name, value) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name) {
        return headers[name.toLowerCase()];
      },
      removeHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
        return this;
      },
      sendStatus(code) {
        this.statusCode = code;
        resolve({ status: code });
        return this;
      },
      end() {
        resolve({ status: this.statusCode });
      },
    };
    app.handle(
      {
        method: "GET",
        url,
        originalUrl: url,
        headers: cookie ? { cookie } : {},
      },
      response,
      reject,
    );
  });
}

describe("police officer routes", () => {
  it("rejects a manager attempting to access officer-only vehicle data", async () => {
    const token = makeSession({
      userId: "manager-1",
      name: "Manager",
      role: "area_manager",
      kind: "staff",
    });
    const response = await request(
      "/api/officer/vehicles?registration=KA01AB1234",
      `tars_session=${token}`,
    );
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("requires an authenticated police officer session", async () => {
    const response = await request("/api/officer/challans");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTHENTICATION_REQUIRED");
  });
  it("protects vehicle history from unauthenticated and non-officer access", async () => {
    const path =
      "/api/officer/vehicles/11111111-1111-4111-8111-111111111111/history";
    expect((await request(path)).status).toBe(401);
    const token = makeSession({
      userId: "manager-1",
      name: "Manager",
      role: "area_manager",
      kind: "staff",
    });
    expect((await request(path, `tars_session=${token}`)).status).toBe(403);
  });
});
