import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { build } from "esbuild";

const root = import.meta.dirname;

await mkdir(path.join(root, "dist"), { recursive: true });

await build({
  entryPoints: [path.join(root, "src/main.ts")],
  bundle: true,
  format: "iife",
  target: "es2017",
  outfile: path.join(root, "dist/game.js"),
  define: {
    __API_BASE__: JSON.stringify(process.env.API_BASE || "http://localhost:3000"),
  },
});

for (const name of ["game.json", "project.config.json"]) {
  const from = path.join(root, name);
  if (existsSync(from)) {
    await copyFile(from, path.join(root, "dist", name));
  } else {
    console.warn(`[build] 缺少 ${name}，已跳过复制`);
  }
}
