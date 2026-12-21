import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { Router, static as serveStatic } from "express";
import { Scalar } from "@scalar/express-api-reference";
import scalar from "../scalar-browser.json" with { type: "json" };
import { ENVIRONMENT } from "../utils/secret.js";
import { compat } from "../utils/expressCompat.js";

function loadSpec(): object {
  const spec: unknown = JSON.parse(
    readFileSync(new URL("../../openapi.json", import.meta.url), "utf8"),
  );
  if (
    !spec ||
    typeof spec !== "object" ||
    !("servers" in spec) ||
    !Array.isArray(spec.servers)
  ) {
    throw new Error("Invalid openapi.json. Rebuild @lyricova/api.");
  }
  if (ENVIRONMENT === "development") {
    spec.servers.unshift({
      url: "http://localhost:8083/api",
      description: "Local server",
    });
  }
  return spec;
}

export class DocsController {
  public router: Router;
  public swaggerSpec: object;

  constructor() {
    this.router = Router();
    this.swaggerSpec = loadSpec();
    this.router.get("/swagger.json", this.swaggerJson);
    const assets = `/docs/scalar/${scalar.version}`;
    this.router.use(
      assets,
      serveStatic(
        resolve(import.meta.dirname, "../../build/scalar", scalar.version),
        {
          immutable: true,
          maxAge: "1y",
          index: false,
          redirect: false,
        },
      ),
    );
    this.router.get(
      "/docs",
      compat(
        Scalar({
          cdn: `/api${assets}/standalone.js`,
          content: this.swaggerSpec,
          pageTitle: "Lyricova API Documentation",
          title: "Lyricova API Documentation",
          telemetry: false,
        }),
      ),
    );
  }

  public swaggerJson = async (req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.send(this.swaggerSpec);
  };
}
