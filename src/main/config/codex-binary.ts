import fs from "node:fs";
import path from "node:path";

/** Locates the bundled codex.exe without Electron APIs. The Electron main
 *  process and the standalone runtime process (ELECTRON_RUN_AS_NODE=1, where
 *  `app` is undefined) both need this, so path resolution must stay host
 *  neutral and live outside first-run.ts. */

const VENDOR_SUFFIX = path.join(
  "@openai",
  "codex-win32-x64",
  "vendor",
  "x86_64-pc-windows-msvc",
  "bin",
  "codex.exe"
);

/** electron-builder may hoist the platform package to the top level or keep
 *  it nested below @openai/codex or @openai/codex-sdk. */
const NODE_MODULES_PREFIXES = [
  "node_modules",
  path.join("node_modules", "@openai", "codex", "node_modules"),
  path.join("node_modules", "@openai", "codex-sdk", "node_modules", "@openai", "codex", "node_modules")
];

export interface CodexBinaryRoots {
  /** App/project roots whose own node_modules tree should be inspected. */
  appRoots: string[];
  /** Electron resourcesPath candidates owning an app.asar.unpacked tree. */
  resourcesRoots?: string[];
}

/** Roots derived only from the process environment; safe in a Node-only
 *  runtime process. The Electron launcher sets cwd to app.getAppPath() in dev
 *  and to process.resourcesPath in installed builds. */
export function defaultCodexBinaryRoots(): CodexBinaryRoots {
  const cwd = process.cwd();
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  return {
    appRoots: [cwd],
    resourcesRoots: [cwd, ...(resourcesPath ? [resourcesPath] : [])]
  };
}

function candidatesFor(base: string): string[] {
  return NODE_MODULES_PREFIXES.map((prefix) => path.join(base, prefix, VENDOR_SUFFIX));
}

export function findCodexBinary(roots: CodexBinaryRoots): string | null {
  const candidates = [
    ...(roots.resourcesRoots ?? []).flatMap((root) => candidatesFor(path.join(root, "app.asar.unpacked"))),
    ...roots.appRoots.flatMap(candidatesFor)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}
