import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Integrator-owned.
// - The "@" alias: without it no agent's tests can resolve "@/..." in CI.
// - resolve.conditions ["react-server"]: the `server-only` package's default export
//   condition THROWS under plain Node. Any module importing it (fetcher, env, db)
//   would blow up in vitest without this.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    conditions: ["react-server", "node", "import", "default"],
  },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    environment: "node",
    passWithNoTests: true,
  },
});
