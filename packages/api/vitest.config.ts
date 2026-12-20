import { defineConfig } from "vitest/config";

// GraphQL 17's development export and Node's default export have distinct
// schema classes. Resolve test imports the same way as Pothos and Apollo.
const nodeConditions = ["node", "module-sync"];

export default defineConfig({
  resolve: { conditions: nodeConditions },
  ssr: {
    resolve: {
      conditions: nodeConditions,
      externalConditions: nodeConditions,
    },
  },
  test: {
    globals: true,
    environment: "node",
    // Only run the TypeScript sources under src (not compiled output in dist/);
    // mirrors the old Jest `roots: ["<rootDir>/src"]`.
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
