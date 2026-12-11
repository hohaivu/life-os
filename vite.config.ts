import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
      rollupConfig: {
        external: ["@prisma/client", ".prisma/client"],
      },
    }),
    viteReact(),
  ],
  ssr: {
    external: ["@prisma/client", ".prisma/client"],
  },
  server: {
    port: 3000,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "typescript/no-explicit-any": "error",
      "typescript/ban-ts-comment": "error",
    },
    ignorePatterns: [
      ".output/**",
      ".nitro/**",
      ".tanstack/**",
      "dist/**",
      "src/routeTree.gen.ts",
      "prisma/migrations/**",
    ],
  },
  fmt: {
    ignorePatterns: ["src/routeTree.gen.ts", "bun.lock"],
  },
});
