// The BSE layer must not know about our API or database, and the API must reach it through one door.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const importsOf = (file: string) => [...fs.readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);

describe("layers", () => {
  it("server/bse imports nothing from server/api, drizzle or the database", () => {
    for (const f of files("server/bse")) {
      for (const i of importsOf(f)) {
        expect(i, `${f} imports ${i}`).not.toMatch(/\.\.\/api|drizzle|mysql|\.\.\/\.\.\/drizzle/);
      }
    }
  });

  it("only the provider bridge in server/api imports server/bse", () => {
    const allowed = new Set(["server/api/providers/bse.ts".replace(/\//g, path.sep), "server/api/providers/bseRecorder.ts".replace(/\//g, path.sep)]);
    for (const f of files("server/api")) {
      const touches = importsOf(f).some((i) => /(^|\/)bse(\/|$)/.test(i) && !/providers\/bse/.test(i) && /\.\.\/.*bse/.test(i));
      if (touches) expect(allowed.has(f), `${f} imports server/bse directly`).toBe(true);
    }
  });
});
