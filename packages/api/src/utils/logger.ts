import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import winston from "winston";

const auditDir = process.env.AUDIT_LOG_DIR;
if (auditDir) {
  try {
    mkdirSync(auditDir, { recursive: true, mode: 0o700 });
    // Winston opens asynchronously. Check both rotation and existing files
    // before accepting requests, even when debug.log already exists.
    const probe = join(auditDir, `.write-check-${randomUUID()}`);
    writeFileSync(probe, "ok", { flag: "wx", mode: 0o600 });
    unlinkSync(probe);
    for (const entry of readdirSync(auditDir, { withFileTypes: true })) {
      if (!/^debug\d*\.log$/.test(entry.name)) continue;
      const path = join(auditDir, entry.name);
      if (!entry.isFile()) throw new Error(`${path} is not a regular file`);
      closeSync(openSync(path, "a"));
    }
  } catch (cause) {
    throw new Error(
      `Cannot write API audit logs in AUDIT_LOG_DIR=${auditDir}`,
      {
        cause,
      },
    );
  }
}

const file = new winston.transports.File({
  filename: "debug.log",
  dirname: auditDir,
  options: auditDir ? { flags: "a", mode: 0o600 } : undefined,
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
