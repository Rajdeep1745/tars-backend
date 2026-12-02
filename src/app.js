require("dotenv").config({ quiet: true });
const express = require("express");
const { authRouter } = require("./modules/auth/auth.routes");
const { dashboardRouter } = require("./modules/dashboard/dashboard.routes");
const {
  administrationRouter,
} = require("./modules/administration/administration.routes");
const { ownerRouter } = require("./modules/owner/owner.routes");
const ownerRepository = require("./modules/owner/owner.repository");
const { managerRouter } = require("./modules/manager/manager.routes");
const { officerRouter } = require("./modules/officer/officer.routes");
const { failure } = require("./shared/http");

const app = express();

// Appeal evidence is sent as base64 JSON and is capped again at the route.
app.use(express.json({ limit: "25mb" }));
app.use((request, response, next) => {
  response.setHeader(
    "Access-Control-Allow-Origin",
    process.env.WEB_ORIGIN || "http://localhost:3000",
  );
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Payment-Signature",
  );
  response.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
  if (request.method === "OPTIONS") return response.sendStatus(204);
  next();
});

// The active API base is /api. Keep the former versioned path from falling
// through to the owner router, which would incorrectly return 401 instead of 404.
app.use("/api/v1", (request, response) =>
  failure(
    response,
    404,
    "NOT_FOUND",
    `No route matches ${request.method} ${request.path}.`,
  ),
);

app.get("/api/health", (_request, response) => {
  response.status(200).json({
    data: {
      service: "tars-api",
      status: "ok",
      timestamp: new Date().toISOString(),
    },
  });
});

app.use("/api/auth", authRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/admin", administrationRouter);
app.use("/api/manager", managerRouter);
app.use("/api/officer", officerRouter);
app.use("/api", ownerRouter);
app.post("/api/webhooks/payments", async (request, response) => {
  if (
    !process.env.PAYMENT_SIMULATOR_SECRET ||
    request.get("x-payment-signature") !== process.env.PAYMENT_SIMULATOR_SECRET
  )
    return failure(
      response,
      401,
      "INVALID_WEBHOOK_SIGNATURE",
      "Payment callback could not be verified.",
    );
  const { eventId, paymentId, status } = request.body ?? {};
  if (
    typeof eventId !== "string" ||
    typeof paymentId !== "string" ||
    !["successful", "failed", "pending", "awaiting_confirmation"].includes(
      status,
    )
  )
    return failure(
      response,
      400,
      "VALIDATION_ERROR",
      "Payment callback payload is invalid.",
    );
  try {
    const result = await ownerRepository.applyPaymentCallback({
      eventId,
      paymentId,
      status,
    });
    return result.error
      ? failure(response, 404, result.error, "Payment record was not found.")
      : response.json({ data: result });
  } catch {
    return failure(
      response,
      503,
      "DATABASE_UNAVAILABLE",
      "The payment callback could not be saved.",
    );
  }
});
app.use((request, response) =>
  failure(
    response,
    404,
    "NOT_FOUND",
    `No route matches ${request.method} ${request.path}.`,
  ),
);

module.exports = { app };
