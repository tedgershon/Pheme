import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = process.argv[2]
  ? path.resolve(process.argv[2])
  : fileURLToPath(new URL("../src/lib/server", import.meta.url));

const runtimeSource = /\.[cm]?[jt]sx?$/;
const exempt = /\.d\.[cm]?ts$|\.(test|spec)\.[^.]+$|(^|[\\/])__tests__[\\/]/;

function* filesUnder(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesUnder(file);
    else yield file;
  }
}

function isMarker(statement) {
  return (
    ts.isImportDeclaration(statement) &&
    !statement.importClause &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    statement.moduleSpecifier.text === "server-only"
  );
}

function isTypeOnly(statement) {
  if (ts.isInterfaceDeclaration(statement)) return true;
  if (ts.isTypeAliasDeclaration(statement)) return true;
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    return (
      !clause.name &&
      clause.namedBindings !== undefined &&
      ts.isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.every((element) => element.isTypeOnly)
    );
  }
  if (ts.isExportDeclaration(statement)) {
    if (statement.isTypeOnly) return true;
    return (
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause) &&
      statement.exportClause.elements.every((element) => element.isTypeOnly)
    );
  }
  return false;
}

function lacksMarker(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
  );
  if (source.statements.some(isMarker)) return false;
  return !source.statements.every(isTypeOnly);
}

const missing = [...filesUnder(root)]
  .filter((file) => runtimeSource.test(file))
  .filter((file) => !exempt.test(path.relative(root, file)))
  .filter(lacksMarker)
  .map((file) => path.relative(process.cwd(), file));

if (missing.length > 0) {
  console.error(
    `Add \`import "server-only";\` to each runtime module under ${path.relative(process.cwd(), root)}:`,
  );
  for (const file of missing) console.error(`  ${file}`);
  process.exitCode = 1;
} else {
  console.log(
    `Every runtime module under ${path.relative(process.cwd(), root)} imports "server-only".`,
  );
}
