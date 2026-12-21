import { once } from "node:events";
import winston from "winston";

const file = new winston.transports.File({
  filename: "debug.log",
  level: "debug",
  maxsize: 10 * 1024 * 1024, // 10MB
  maxFiles: 5,
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  ),
});

const options: winston.LoggerOptions = {
  transports: [
    new winston.transports.Console({
      level: process.env.NODE_ENV === "production" ? "error" : "debug",
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        winston.format.cli(),
        winston.format.printf(({ timestamp, level, message }) => {
          return `${timestamp} ${level}: ${message}`;
        }),
      ),
    }),
    file,
  ],
};

const logger = winston.createLogger(options);

export async function closeLogger(signal: string): Promise<void> {
  // Under backpressure, end() can close a transport before queued records
  // reach it. Wait for the last record to reach the file, then for disk writes.
  const last = Symbol("shutdown");
  const onLogged = (info: { [last]?: boolean }) => {
    if (info[last]) logger.end();
  };
  file.on("logged", onLogged);
  try {
    const finished = once(logger, "finish");
    logger.info("API shutdown", { signal, [last]: true });
    await finished;
  } finally {
    file.off("logged", onLogged);
  }
}

if (process.env.NODE_ENV !== "production") {
  logger.debug("Logging initialized at debug level");
}

export default logger;
