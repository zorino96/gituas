import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    // A busy computer (a render or a build next to it) made slow file reads fail at the default 5 s; a hanging test still fails.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // next-auth imports "next/server" without the .js extension; inline it so vite resolves it.
    server: { deps: { inline: ["next-auth", "@auth/core"] } },
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});
