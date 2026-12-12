import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function prismjsGlobalShim() {
  return {
    name: "prismjs-global-shim",
    transform(code: string, id: string) {
      const normalized = id.replaceAll("\\", "/");
      const isPrismComponent =
        normalized.includes("/prismjs/components/") &&
        !normalized.endsWith("/prism-core.js") &&
        !normalized.endsWith("/prism-core.min.js");
      const isLexicalCodeImpl =
        normalized.includes("/@lexical/code/LexicalCode.") &&
        !normalized.endsWith("/LexicalCode.mjs");

      if (isPrismComponent || isLexicalCodeImpl) {
        return {
          code: `import Prism from "prismjs";\nif (typeof globalThis !== "undefined") { globalThis.Prism = Prism; }\n${code}`,
          map: null,
        };
      }
      return null;
    },
  };
}

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [
    prismjsGlobalShim(),
    tailwindcss(),
    tanstackStart(),
    nitro({
      traceDeps: ["@prisma/client*", ".prisma*"],
    }),
    viteReact({ compiler: true }),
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
