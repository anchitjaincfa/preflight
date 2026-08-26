import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integrator-owned.
// - The "@" alias: without it no agent's tests can resolve "@/...".
// - resolve.conditions ["react-server"]: the `server-only` package's default export
//   condition THROWS under plain Node. Any module importing it (fetcher, env, db)
//   blows up at import time without this.
// - ssr.resolve.conditions: under Vitest 4 with environment "node", the top-level
//   resolve.conditions applies to the CLIENT pipeline only — the SSR pipeline still
//   resolves server-only's throwing default export. Both blocks are required.
const conditions = ["react-server", "node", "import", "default"];

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    conditions,
  },
  ssr: {
    resolve: {
      conditions,
    },
  },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    environment: "node",
    passWithNoTests: true,
  },
});
