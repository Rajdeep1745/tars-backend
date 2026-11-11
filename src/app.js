const express = require("express");

const app = express();

app.use(express.json());

app.get("/api/v1/health", (_request, response) => {
  response.status(200).json({
    data: {
      service: "tars-api",
      status: "ok",
      timestamp: new Date().toISOString(),
    },
  });
});

module.exports = { app };
