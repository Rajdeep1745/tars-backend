import { describe, expect, it } from "vitest";
import appModule from "../src/app.js";

const { app } = appModule;

function request(url) {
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
      { method: "GET", url, originalUrl: url, headers: {} },
      response,
      reject,
    );
  });
}

describe("API base path", () => {
  it("serves health checks from the unversioned API path", async () => {
    const response = await request("/api/health");

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      service: "tars-api",
      status: "ok",
    });
  });

  it("does not retain the legacy versioned API path", async () => {
    const response = await request("/api/v1/health");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});
