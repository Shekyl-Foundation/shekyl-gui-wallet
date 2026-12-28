import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    // One file outside this checkout: shekyl-core's generated names table,
    // which the error-name test reads from the core checkout beside it.
    server: { fs: { allow: [".", "../shekyl-core/docs/generated"] } },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/test/**", "src/main.tsx", "src/vite-env.d.ts"],
      },
    },
  }),
);
