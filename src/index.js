const { app } = require("./app");

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? "127.0.0.1";

const server = app.listen(port, host, () => {
  console.log(`TARS API listening at http://${host}:${port}`);
});

server.on("error", (error) => {
  console.error(`TARS API could not start: ${error.message}`);
  process.exitCode = 1;
});
