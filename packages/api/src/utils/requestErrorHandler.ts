import { STATUS_CODES } from "node:http";
import type { ErrorRequestHandler } from "express";

function isErrorStatus(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 400 &&
    value < 600
  );
}

function errorStatus(error: unknown, current: number): number {
  if (typeof error === "object" && error !== null) {
    if ("status" in error && isErrorStatus(error.status)) return error.status;
    if ("statusCode" in error && isErrorStatus(error.statusCode)) {
      return error.statusCode;
    }
  }
  return isErrorStatus(current) ? current : 500;
}

export async function createRequestErrorHandler(): Promise<ErrorRequestHandler> {
  if (process.env.NODE_ENV === "development") {
    const { default: errorHandler } = await import("errorhandler");
    return errorHandler();
  }

  return (error: unknown, req, res, next) => {
    if (res.headersSent) return next(error);

    const status = errorStatus(error, res.statusCode);
    const message = STATUS_CODES[status] ?? "Error";
    // Parser errors can include submitted text even in their stack traces.
    const detail =
      status >= 500 && error instanceof Error
        ? (error.stack ?? error.message)
        : message;
    console.error(`HTTP ${status}:`, detail);

    // Preserve content negotiation without serializing the error or request body.
    res.removeHeader("Content-Encoding");
    res.removeHeader("Content-Range");
    res.status(status).vary("Accept").set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const format = req.accepts("html", "json", "text");
    if (format === "json") return res.type("json").json({ error: { message } });
    return res.type(format === "html" ? "html" : "text/plain").send(message);
  };
}
