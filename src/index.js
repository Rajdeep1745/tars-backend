require("dotenv").config({ quiet: true });
const { app } = require("./app");
const { requireDatabase } = require("./shared/db");
const {
  deliverDue,
} = require("./modules/notifications/notifications.repository");

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST;

// Do not force IPv4 here. Node's default listener is dual-stack where the
// operating system supports it, so the browser's localhost resolution works.
async function start() {
  try {
    await requireDatabase().query("SELECT 1");
    await runScheduledUpdates();
    let processing = false;
    const fineTimer = setInterval(async () => {
      if (processing) return;
      processing = true;
      try {
        await runScheduledUpdates();
      } catch (error) {
        console.error(`Scheduled updates failed: ${error.message}`);
      } finally {
        processing = false;
      }
    }, 30000);
    fineTimer.unref();
    const server = host
      ? app.listen(port, host, started)
      : app.listen(port, started);
    server.on("close", () => clearInterval(fineTimer));
    server.on("error", (error) => {
      console.error(`TARS API could not start: ${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`TARS API could not connect to PostgreSQL: ${error.message}`);
    process.exitCode = 1;
  }
}

async function runScheduledUpdates() {
  // Deliver earlier activations before a later fine promotion changes their source.
  await deliverDue();
  await requireDatabase().query("SELECT apply_due_fine_changes()");
}

function started() {
  console.log(`TARS API listening at http://localhost:${port}`);
}

start();
