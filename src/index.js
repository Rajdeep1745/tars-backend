const { app } = require("./app");

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST;

// Do not force IPv4 here. Node's default listener is dual-stack where the
// operating system supports it, so the browser's localhost resolution works.
const server = host
  ? app.listen(port, host, started)
  : app.listen(port, started);

function started() {
  console.log(`TARS API listening at http://localhost:${port}`);
}

server.on("error", (error) => {
  console.error(`TARS API could not start: ${error.message}`);
  process.exitCode = 1;
});
