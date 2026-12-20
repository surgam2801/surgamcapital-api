// Builds the Lambda bundle into .aws-build/ for infra/template.yaml: `pnpm build:lambda`.
// Everything is bundled into one file except PGlite (development only, with files of its own), which
// is copied next to it. Migrations are copied too: the "migrate" job reads them from drizzle/migrations.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const out = path.resolve(".aws-build");
fs.rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: { lambda: "server/lambda.ts" },
  outdir: out,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external: ["@electric-sql/pglite", "pg-native"],
  // Some bundled packages still call require(); give ESM output one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
fs.cpSync("drizzle/migrations", path.join(out, "drizzle/migrations"), { recursive: true });
const pglite = fs.realpathSync("node_modules/@electric-sql/pglite");
fs.cpSync(pglite, path.join(out, "node_modules/@electric-sql/pglite"), { recursive: true, dereference: true });
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "module" }));
console.log(`[build-lambda] wrote ${out}`);
