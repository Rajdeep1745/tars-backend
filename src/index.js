require("dotenv").config({ quiet: true });
const { app } = require("./app");
const { requireDatabase } = require("./shared/db");

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST;

// Do not force IPv4 here. Node's default listener is dual-stack where the
// operating system supports it, so the browser's localhost resolution works.
async function start() {
  try {
    await requireDatabase().query("SELECT 1");
    const server = host
      ? app.listen(port, host, started)
      : app.listen(port, started);
    server.on("error", (error) => {
      console.error(`TARS API could not start: ${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`TARS API could not connect to PostgreSQL: ${error.message}`);
    process.exitCode = 1;
  }
}

function started() {
  console.log(`TARS API listening at http://localhost:${port}`);
}

start();
