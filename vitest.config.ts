import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 30_000, // password hashing is slow on purpose
    hookTimeout: 60_000,
    // Every harness has a database of its own, also on a real server. Each one needs a few hundred MB.
    maxWorkers: 4,
    minWorkers: 1,
  },
});
