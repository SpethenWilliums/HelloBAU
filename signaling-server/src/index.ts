import { loadConfig } from "./config.js";
import { createSignalingServer } from "./server.js";

function main(): void {
  const config = loadConfig();
  const server = createSignalingServer(config);

  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(`Received ${signal}; shutting down signaling server.`);
    server
      .close()
      .then(() => {
        process.exit(0);
      })
      .catch(() => {
        console.error("Error while shutting down signaling server.");
        process.exit(1);
      });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  server.httpServer.listen(config.port, "0.0.0.0", () => {
    console.log(
      `Hello BAU signaling server listening on port ${config.port} (${config.nodeEnv})`,
    );
  });
}

main();
