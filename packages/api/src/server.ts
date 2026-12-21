import { writeFileSync } from "node:fs";
import errorHandler from "errorhandler";
import { printSchema } from "graphql";

import App from "./app.js";
import { pool } from "./drizzle/client.js";
import { applyApollo } from "./graphql/index.js";
import { buildPothosSchema } from "./graphql/pothos/schema.js";
import { closeLogger } from "./utils/logger.js";
import { postHog } from "./utils/posthog.js";
import { compat } from "./utils/expressCompat.js";

(async () => {
  const app = await App();

  app.enable("trust proxy");

  const schema = buildPothosSchema();
  try {
    writeFileSync(
      new URL("../schema.graphql", import.meta.url),
      printSchema(schema),
    );
  } catch (error) {
    console.error("Failed to emit schema.graphql:", error);
  }
  const { httpServer, stop } = await applyApollo(app, schema);

  app.use(compat(errorHandler()));

  let stopping = false;
  const gracefulShutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n${signal} received. Starting graceful shutdown...`);

    setTimeout(() => {
      console.error("Forcing shutdown after timeout");
      process.exit(1);
    }, 30000).unref();

    try {
      await stop();
      await Promise.all([pool.end(), postHog?.shutdown()]);
      await closeLogger(signal);
      console.log("Graceful shutdown complete.");
      process.exit();
    } catch (error) {
      console.error("Error during server shutdown:", error);
      process.exit(1);
    }
  };

  // Handle various shutdown signals
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  process.on("SIGUSR2", () => gracefulShutdown("SIGUSR2")); // nodemon restart

  // Handle uncaught exceptions and unhandled rejections
  process.on("uncaughtException", (err) => {
    console.error("Uncaught Exception:", err);
    process.exitCode = 1;
    gracefulShutdown("uncaughtException");
  });

  process.on("unhandledRejection", (reason, promise) => {
    console.error("Unhandled Rejection at:", promise, "reason:", reason);
    process.exitCode = 1;
    gracefulShutdown("unhandledRejection");
  });

  httpServer.listen(app.get("port"), () => {
    console.log(
      "  App is running at http://localhost:%d in %s mode",
      app.get("port"),
      app.get("env"),
    );
    console.log("  Press CTRL-C to stop\n");
  });
})();
