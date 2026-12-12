import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 30_000, // password hashing is slow on purpose
    hookTimeout: 60_000,
    // Test files share one database when TEST_DATABASE_URL is set.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
