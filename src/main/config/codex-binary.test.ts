import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findCodexBinary } from "./codex-binary";

const VENDOR_RELATIVE = path.join("node_modules", "@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");

function withTemporaryDirectory(run: (directory: string) => void): void {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-codex-binary-"));
  try {
    run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

describe("findCodexBinary", () => {
  it("locates the bundled binary in a development node_modules tree", () => {
    withTemporaryDirectory((root) => {
      const candidate = path.join(root, VENDOR_RELATIVE);
      fs.mkdirSync(path.dirname(candidate), { recursive: true });
      fs.writeFileSync(candidate, "binary");
      expect(findCodexBinary({ appRoots: [root] })).toBe(candidate);
    });
  });

  it("locates the unpacked asar binary used by installed builds", () => {
    withTemporaryDirectory((root) => {
      const candidate = path.join(root, "app.asar.unpacked", VENDOR_RELATIVE);
      fs.mkdirSync(path.dirname(candidate), { recursive: true });
      fs.writeFileSync(candidate, "binary");
      expect(findCodexBinary({ appRoots: [], resourcesRoots: [root] })).toBe(candidate);
    });
  });

  it("returns null when no bundled binary exists", () => {
    withTemporaryDirectory((root) => {
      expect(findCodexBinary({ appRoots: [root], resourcesRoots: [root] })).toBeNull();
    });
  });

  it("does not import Electron, so it is safe in the standalone runtime process", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src", "main", "config", "codex-binary.ts"), "utf8");
    expect(source).not.toMatch(/from ["']electron["']/);
  });
});
