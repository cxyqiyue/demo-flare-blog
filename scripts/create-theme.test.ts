import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("generates a theme that satisfies the actual current TypeScript contract", () => {
  const projectRoot = process.cwd();
  const cacheRoot = path.join(projectRoot, ".cache");
  mkdirSync(cacheRoot, { recursive: true });
  const temporaryRoot = mkdtempSync(path.join(cacheRoot, "theme-contract-"));
  if (path.dirname(temporaryRoot) !== cacheRoot)
    throw new Error("Unexpected fixture path");
  try {
    execFileSync(
      process.execPath,
      [path.join(projectRoot, "scripts/create-theme.ts"), "audit-fixture"],
      { cwd: temporaryRoot, stdio: "pipe" },
    );
    const themeDir = path.join(
      temporaryRoot,
      "src/features/theme/themes/audit-fixture",
    );
    const config = ts.readConfigFile(
      path.join(projectRoot, "tsconfig.json"),
      ts.sys.readFile,
    );
    expect(config.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      projectRoot,
    );
    const options: ts.CompilerOptions = {
      ...parsed.options,
      incremental: false,
      noEmit: true,
      types: ["react", "vite/client"],
    };
    const host = ts.createCompilerHost(options);
    const substitutions = new Map<string, string>();
    const sourceRoot = path.join(projectRoot, "src");
    const contractPath = path.join(
      sourceRoot,
      "features/theme/contract/components.ts",
    );
    const contract = ts.createSourceFile(
      contractPath,
      readFileSync(contractPath, "utf8"),
      ts.ScriptTarget.Latest,
    );
    // Keep the real ThemeComponents and ThemeConfig definitions. The generated
    // placeholders do not inspect page props: replace only those leaf imports
    // (and the shared Toaster) so the route tree does not load the entire app.
    // The repository type check separately validates the complete prop graph.
    for (const statement of contract.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      )
        continue;
      const moduleName = statement.moduleSpecifier.text;
      if (moduleName === "./config") continue;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      const filename = moduleName.startsWith("@/")
        ? path.join(sourceRoot, `${moduleName.slice(2)}.ts`)
        : path.resolve(path.dirname(contractPath), `${moduleName}.ts`);
      substitutions.set(
        filename,
        bindings.elements
          .map(
            (element) =>
              `export type ${element.propertyName?.text ?? element.name.text} = Record<string, never>;`,
          )
          .join("\n"),
      );
    }
    substitutions.set(
      path.join(sourceRoot, "components/ui/toaster.tsx"),
      'import type { ComponentType } from "react"; declare const Toaster: ComponentType; export default Toaster;',
    );
    const readOriginal = host.readFile.bind(host);
    host.readFile = (filename) =>
      substitutions.get(path.resolve(filename)) ?? readOriginal(filename);
    const entryPath = path.join(themeDir, "index.ts");
    const program = ts.createProgram([entryPath], options, host);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    const report = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => projectRoot,
      getNewLine: () => "\n",
    });
    expect(report).toBe("");
    expect(
      program
        .getSourceFiles()
        .some((file) => file.fileName.endsWith("routeTree.gen.ts")),
    ).toBe(false);

    // Demonstrate that this is a live contract check, not a stale copied list.
    substitutions.set(
      entryPath,
      readFileSync(entryPath, "utf8").replace("  AboutPageSkeleton,", ""),
    );
    const incomplete = ts.createProgram([entryPath], options, host);
    const missing = incomplete.getSemanticDiagnostics(
      incomplete.getSourceFile(entryPath),
    );
    expect(
      missing.some((diagnostic) =>
        ts
          .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
          .includes("AboutPageSkeleton"),
      ),
    ).toBe(true);
  } finally {
    // mkdtemp created this previously checked task-owned child.
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}, 60_000);
