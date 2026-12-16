import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

export default mergeConfig(base, defineConfig({
  test: { include: ["tests/**/*.integration.ts"], exclude: ["tests/**/*.test.ts"], testTimeout: 15_000, hookTimeout: 20_000 },
}));
