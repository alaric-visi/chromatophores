import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vitest/config";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build` emits:
//   dist/index.html             one self-contained file (JS + CSS inlined), like the original:
//                               open it from disk or embed it anywhere
//   dist/manifest.webmanifest   } when served over http(s), these make it an installable app
//   dist/sw.js, dist/icons/     } that works offline (the single file still works without them)
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

function serviceWorker(): Plugin {
  return {
    name: "chromatophores-sw",
    apply: "build",
    generateBundle() {
      const version = `${pkg.version}-${Date.now().toString(36)}`;
      const assets = ["./", "./index.html", "./manifest.webmanifest",
        "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/icon.svg", "./icons/apple-touch-icon.png"];
      const source = readFileSync(new URL("./src/sw-source.js", import.meta.url), "utf8")
        .replaceAll("__VERSION__", version)
        .replaceAll("__ASSETS__", JSON.stringify(assets));
      if (source.includes("__VERSION__") || source.includes("__ASSETS__")) this.error("sw.js placeholders were not replaced");
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [viteSingleFile(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: "es2022" },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
