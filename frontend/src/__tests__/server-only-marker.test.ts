import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

const script = fileURLToPath(
  new URL("../../scripts/check-server-only.mjs", import.meta.url),
);
const marked = 'import "server-only";\nexport const value = 1;\n';
const unmarked = {
  "missing.ts": "export const value = 1;\n",
  "comment.ts": '// import "server-only";\nexport const value = 1;\n',
  "string.ts": "export const value = 'import \"server-only\"';\n",
  "bound.ts":
    'import marker from "server-only";\nexport const value = marker;\n',
  "type-and-runtime.ts":
    'import type { A } from "./a";\nexport const value: A | null = null;\n',
  "barrel.ts": 'export { value } from "./missing";\n',
  "nested/deep/helper.tsx": "export const Helper = () => null;\n",
};
const exempt = {
  "marked.ts": marked,
  "single-quoted.mjs": "import 'server-only'\nexport const value = 1\n",
  "nested/marked.tsx": marked,
  "types.ts": [
    'import type { A } from "./a";',
    'import { type B } from "./b";',
    "export interface C { a: A; b: B }",
    "export type D = C;",
    'export type { A } from "./a";',
    'export { type B } from "./b";',
    "",
  ].join("\n"),
  "ambient.d.ts": "export declare const value: number;\n",
  "__tests__/helper.ts": "export const value = 1;\n",
  "server.test.ts": "export const value = 1;\n",
  "server.spec.tsx": "export const value = 1;\n",
  "notes.md": 'import "server-only" is required here\n',
  "data.json": "{}\n",
};

vi.setConfig({ testTimeout: 30_000 });

let parent: string;

afterEach(() => rmSync(parent, { recursive: true, force: true }));

function check(files: Record<string, string>) {
  parent = mkdtempSync(path.join(tmpdir(), "server-only-"));
  const root = path.join(parent, "server");
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  const result = spawnSync(process.execPath, [script, root], {
    cwd: parent,
    encoding: "utf8",
  });
  const listed = result.stderr
    .split("\n")
    .filter((line) => line.startsWith("  "))
    .map((line) => line.trim().split(path.sep).join("/"));
  return { status: result.status, listed };
}

it("names every runtime module that lacks a side-effect import", () => {
  const { status, listed } = check({ ...unmarked, ...exempt });
  expect(status).toBe(1);
  expect(listed.sort()).toEqual(
    Object.keys(unmarked)
      .map((name) => `server/${name}`)
      .sort(),
  );
});

it("accepts marked, type-only, declaration, test and non-source files", () => {
  expect(check(exempt)).toEqual({ status: 0, listed: [] });
});
