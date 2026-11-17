import { describe, expect, it } from "vitest";
import appModule from "../src/app.js";
import authService from "../src/modules/auth/auth.service.js";

const { app } = appModule;
const { makeSession } = authService;

function request(url, cookie, method = "GET") {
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
        resolve({ status: this.statusCode, body, headers });
        return this;
      },
      sendStatus(code) {
        this.statusCode = code;
        resolve({ status: this.statusCode, headers });
        return this;
      },
      end() {
        resolve({ status: this.statusCode, headers });
      },
    };
    app.handle(
      { method, url, originalUrl: url, headers: cookie ? { cookie } : {} },
      response,
      reject,
    );
  });
}

describe("area manager protected routes", () => {
  it("does not allow an area manager to access the administrator dashboard", async () => {
    const token = makeSession({
      userId: "usr-manager-001",
      name: "Vikram Menon",
      role: "area_manager",
      kind: "staff",
    });
    const response = await request(
      "/api/admin/overview",
      `tars_session=${token}`,
    );

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("does not fall back to demo manager data when PostgreSQL is unavailable", async () => {
    const token = makeSession({
      userId: "usr-manager-001",
      name: "Vikram Menon",
      role: "area_manager",
      kind: "staff",
    });
    const response = await request(
      "/api/manager/overview",
      `tars_session=${token}`,
    );

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("DATABASE_UNAVAILABLE");
  });

  it("allows the browser PATCH preflight needed to save an appeal decision", async () => {
    const response = await request(
      "/api/manager/appeals/appeal-1/status",
      undefined,
      "OPTIONS",
    );

    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-methods"]).toContain("PATCH");
  });
});
