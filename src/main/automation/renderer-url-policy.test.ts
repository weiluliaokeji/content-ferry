import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { isTrustedRendererUrl } from "./renderer-url-policy";

describe("renderer URL trust policy", () => {
  it("allows only the configured dev server origin and entry path", () => {
    expect(isTrustedRendererUrl("http://127.0.0.1:5173/", "http://127.0.0.1:5173/", "unused" )).toBe(true);
    expect(isTrustedRendererUrl("http://evil.example/", "http://127.0.0.1:5173/", "unused")).toBe(false);
    expect(isTrustedRendererUrl("http://127.0.0.1:5173/other", "http://127.0.0.1:5173/", "unused")).toBe(false);
  });

  it("allows only the packaged renderer entry file", () => {
    const entry = path.resolve("dist/renderer/index.html");
    const other = path.resolve("dist/renderer/other.html");
    expect(isTrustedRendererUrl(pathToFileURL(entry).href, undefined, entry)).toBe(true);
    expect(isTrustedRendererUrl(pathToFileURL(other).href, undefined, entry)).toBe(false);
    expect(isTrustedRendererUrl("https://example.com/", undefined, entry)).toBe(false);
  });
});
