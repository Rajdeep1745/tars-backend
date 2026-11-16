import { describe, expect, it } from "vitest";
import appModule from "../src/app.js";
import authService from "../src/modules/auth/auth.service.js";

const { app } = appModule;
const { makeSession } = authService;
function request(url, cookie) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      setHeader() {},
      getHeader() {},
      removeHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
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

describe("owner protected routes", () => {
  it("rejects anonymous owner data access", async () => {
    const response = await request("/api/challans");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTHENTICATION_REQUIRED");
  });

  it("does not fall back to demo owner records when PostgreSQL is unavailable", async () => {
    const token = makeSession({
      userId: "other-owner",
      name: "Other",
      role: "vehicle_owner",
      kind: "owner",
    });
    const response = await request(
      "/api/challans/chal-001",
      `tars_session=${token}`,
    );
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("DATABASE_UNAVAILABLE");
  });
});
