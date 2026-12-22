import { createRailServer } from "./app.js";
import { readPaymentConfig } from "./payment.js";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const server = createRailServer(readPaymentConfig());
server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ event: "server_started", port }));
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close((error) => {
      if (error) {
        console.error(JSON.stringify({ event: "server_close_failed" }));
        process.exitCode = 1;
      }
    });
  });
}
