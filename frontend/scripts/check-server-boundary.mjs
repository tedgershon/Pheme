import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("..", import.meta.url));
const workRoot = path.join(frontend, ".next-e2e", "server-only");
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const diagnostic = 'You\'re importing a component that needs "server-only"';
const helper = "app/server-value.ts";

const base = {
  "next.config.mjs": `import { fileURLToPath } from "node:url";

export default {
  turbopack: { root: fileURLToPath(new URL("../../..", import.meta.url)) },
};
`,
  "app/layout.tsx": `export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
  "app/server-value.ts": `import "server-only";

export const serverValue = "server";
export type ServerValue = typeof serverValue;
`,
};

const serverPage = `import { Greeting } from "./greeting";
import { serverValue } from "./server-value";

export default function Page() {
  return <Greeting value={serverValue} />;
}
`;

const clientPage = `import { Greeting } from "./greeting";

export default function Page() {
  return <Greeting />;
}
`;

const cases = [
  {
    name: "valid",
    expected: "builds",
    files: {
      "app/page.tsx": serverPage,
      "app/greeting.tsx": `"use client";

import type { ServerValue } from "./server-value";
import { type ServerValue as Value } from "./server-value";

export function Greeting({ value }: { value: ServerValue | Value }) {
  return <p>{value}</p>;
}
`,
    },
  },
  {
    name: "direct",
    expected: "fails",
    files: {
      "app/page.tsx": clientPage,
      "app/greeting.tsx": `"use client";

import { serverValue } from "./server-value";

export function Greeting() {
  return <p>{serverValue}</p>;
}
`,
    },
  },
  {
    name: "reexport",
    expected: "fails",
    files: {
      "app/page.tsx": clientPage,
      "app/shared.ts": `export { serverValue } from "./server-value";
`,
      "app/greeting.tsx": `"use client";

import { serverValue } from "./shared";

export function Greeting() {
  return <p>{serverValue}</p>;
}
`,
    },
  },
];

function build({ name, files }) {
  const dir = path.join(workRoot, name);
  rmSync(dir, { recursive: true, force: true });
  for (const [file, content] of Object.entries({ ...base, ...files })) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  const { FORCE_COLOR: _, ...env } = process.env;
  const result = spawnSync(process.execPath, [nextBin, "build", dir], {
    cwd: frontend,
    encoding: "utf8",
    env: { ...env, NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1" },
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`.replace(/\s+/g, " "),
  };
}

let failed = false;
for (const testCase of cases) {
  const { status, output } = build(testCase);
  const problems = [];
  if (testCase.expected === "builds") {
    if (status !== 0) problems.push(`the build failed (exit ${status})`);
  } else {
    if (status === 0) problems.push("the build succeeded");
    if (!output.includes(diagnostic)) {
      problems.push(`the output lacks: ${diagnostic}`);
    }
    if (!output.includes(helper)) problems.push(`the output lacks ${helper}`);
  }
  if (problems.length === 0) {
    console.log(`ok   ${testCase.name}: ${testCase.expected}`);
  } else {
    failed = true;
    console.error(`FAIL ${testCase.name}: ${problems.join("; ")}`);
    console.error(output);
  }
}
process.exitCode = failed ? 1 : 0;
