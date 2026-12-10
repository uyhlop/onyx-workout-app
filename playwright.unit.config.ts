import { defineConfig } from "@playwright/test";

/** Node-only tests: database (needs ONYX_TEST_DATABASE_URL), API/MCP server, pure logic. */
export default defineConfig({
  testDir: "./tests",
  testMatch: ["db/**/*.spec.ts", "server/**/*.spec.ts", "unit/**/*.spec.ts"],
  timeout: 60_000,
  workers: 2,
  reporter: [["list"]],
});
