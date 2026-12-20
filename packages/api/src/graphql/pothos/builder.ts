import SchemaBuilder from "@pothos/core";
import ScopeAuthPlugin from "@pothos/plugin-scope-auth";
import DrizzlePlugin from "@pothos/plugin-drizzle";
import { enableDevMode, GraphQLError } from "graphql";
import { GraphQLJSONObject } from "graphql-scalars";
import type { Request } from "express";
import type { fullSchema } from "../../drizzle/client.js";
import { db } from "../../drizzle/client.js";
import type { RequestAuth, AuthUser } from "../../auth/session.js";

if (process.env.NODE_ENV !== "production") enableDevMode();

/**
 * Pothos schema builder (replaced the former TypeGraphQL setup).
 *
 * Object types are backed by Drizzle via `builder.drizzleObject`
 * (`@pothos/plugin-drizzle`) plus plain object refs for mapped/computed shapes.
 * The emitted schema must stay in sync with the committed schema.graphql
 * (`npm run pothos:emit`).
 */

export interface Context {
  auth?: RequestAuth | null;
  user?: AuthUser | null;
  req?: Request;
}

export const builder = new SchemaBuilder<{
  Context: Context;
  DrizzleSchema: typeof fullSchema;
  DefaultFieldNullability: false;
  DefaultInputFieldRequiredness: true;
  Scalars: {
    Timestamp: { Input: Date; Output: Date | number };
    JSONObject: { Input: unknown; Output: unknown };
  };
  AuthScopes: {
    /** A user is logged in (any role). Mirrors `@Authorized()`. */
    loggedIn: boolean;
    /** The logged-in user is an admin. Mirrors `@Authorized("ADMIN")`. */
    admin: boolean;
  };
}>({
  plugins: [ScopeAuthPlugin, DrizzlePlugin],
  drizzle: {
    client: db,
  },
  // Match TypeGraphQL defaults so the emitted schema stays parity-compatible
  // without per-field annotations: output fields non-null, input fields required.
  defaultFieldNullability: false,
  defaultInputFieldRequiredness: true,
  scopeAuth: {
    authScopes: (context) => ({
      loggedIn: !!context.user,
      admin: context.user?.role === "admin",
    }),
  },
});

// --- Scalars (descriptions match schema.graphql for parity) ---

builder.addScalarType("JSONObject", GraphQLJSONObject);

builder.scalarType("Timestamp", {
  description:
    "The javascript `Date` as integer. Type represents date and time as number of milliseconds from start of UNIX epoch.",
  coerceOutputValue: (value) =>
    value instanceof Date ? value.getTime() : value,
  coerceInputValue: (value) => {
    if (typeof value === "number" || typeof value === "string") {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return date;
    }
    throw new GraphQLError(
      "Timestamp must be valid epoch milliseconds or a date string.",
    );
  },
});

// --- Root operation types (fields are attached by resolver modules) ---

builder.queryType({});
builder.mutationType({});
builder.subscriptionType({});
