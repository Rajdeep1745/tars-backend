const express = require("express");
const { authRouter } = require("./modules/auth/auth.routes");
const { dashboardRouter } = require("./modules/dashboard/dashboard.routes");
const {
  administrationRouter,
} = require("./modules/administration/administration.routes");
const { failure } = require("./shared/http");

const app = express();

app.use(express.json());
app.use((request, response, next) => {
  response.setHeader(
    "Access-Control-Allow-Origin",
    process.env.WEB_ORIGIN || "http://localhost:3000",
  );
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (request.method === "OPTIONS") return response.sendStatus(204);
  next();
});

app.get("/api/v1/health", (_request, response) => {
  response.status(200).json({
    data: {
      service: "tars-api",
      status: "ok",
      timestamp: new Date().toISOString(),
    },
  });
});

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/dashboard", dashboardRouter);
app.use("/api/v1/admin", administrationRouter);
app.use((request, response) =>
  failure(
    response,
    404,
    "NOT_FOUND",
    `No route matches ${request.method} ${request.path}.`,
  ),
);

module.exports = { app };
