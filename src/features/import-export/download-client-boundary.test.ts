import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build } from "vite";
import { expect, it } from "vitest";
import { getExportDownloadUrl } from "./utils/download-url";

it("keeps the backup UI download helper browser-only", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const component = fileURLToPath(
    new URL("./components/backup-restore-section.tsx", import.meta.url),
  );
  const source = ts.createSourceFile(
    component,
    readFileSync(component, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const declaration = source.statements.find(
    (statement): statement is ts.ImportDeclaration =>
      ts.isImportDeclaration(statement) &&
      !!statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) => element.name.text === "getExportDownloadUrl",
      ),
  );
  expect(declaration).toBeDefined();
  const specifier = declaration?.moduleSpecifier;
  if (!specifier || !ts.isStringLiteral(specifier))
    throw new Error("Backup UI download helper import not found");
  const modules: string[] = [];
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    resolve: { alias: { "@": path.join(root, "src") } },
    plugins: [
      {
        name: "download-client-boundary",
        generateBundle() {
          modules.push(...this.getModuleIds());
        },
      },
    ],
    build: {
      write: false,
      emptyOutDir: false,
      minify: false,
      lib: {
        entry: specifier.text.startsWith("@/")
          ? path.join(root, "src", specifier.text.slice(2))
          : path.resolve(path.dirname(component), specifier.text),
        formats: ["es"],
      },
    },
  });
  expect(modules.some((id) => id.endsWith("/utils/download-url.ts"))).toBe(
    true,
  );
  expect(modules.join("\n")).not.toMatch(
    /\.service\.|native-(?:import|export)|@aws-sdk|@smithy|node:/,
  );
  expect(getExportDownloadUrl("task-123")).toBe(
    "/api/admin/export/download/task-123",
  );
});
