import { createContext, generate } from "@graphql-codegen/cli";

// Codegen installs its watch signal handlers only after the initial scan.
// Handle nodemon's interrupt even between generation and subscription.
process.once("SIGINT", () => process.exit(130));

await generate(await createContext({ config: "codegen.schema.ts" }));
await generate(await createContext({ config: "codegen.ts", watch: true }));
