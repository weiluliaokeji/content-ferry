import { describe, expect, it, vi } from "vitest";
import { WindowsDpapiCredentialVault, type DpapiExecutor } from "./windows-dpapi-credential-vault";

describe("WindowsDpapiCredentialVault", () => {
  it("passes only base64 payloads to the OS protection adapter and round-trips values", () => {
    const protectedValues = new Map<string, string>();
    const execute = vi.fn((operation: "protect" | "unprotect", input: string) => {
      if (operation === "protect") {
        const protectedText = `protected:${input}`;
        protectedValues.set(Buffer.from(protectedText).toString("base64"), input);
        return Buffer.from(protectedText).toString("base64");
      }
      const original = protectedValues.get(input);
      if (!original) throw new Error("missing protected value");
      return original;
    });
    const vault = new WindowsDpapiCredentialVault({ execute } satisfies DpapiExecutor, "win32");

    const secret = "token:中文 + punctuation!";
    const encrypted = vault.encrypt(secret);
    expect(encrypted.subarray(0, 10).toString("ascii")).toBe("CFDPAPI\0v1");
    expect(execute.mock.calls[0]?.[1]).not.toContain(secret);
    expect(vault.decrypt(encrypted)).toBe(secret);
    expect(execute.mock.calls.map(([operation]) => operation)).toEqual(["protect", "unprotect"]);
  });

  it("fails closed outside Windows and when the OS returns malformed data", () => {
    const executor: DpapiExecutor = { execute: () => "not base64!" };
    expect(() => new WindowsDpapiCredentialVault(executor, "linux").encrypt("secret")).toThrow(/只支持 Windows/u);
    expect(() => new WindowsDpapiCredentialVault(executor, "win32").encrypt("secret")).toThrow(/无效结果/u);
  });

  it.skipIf(process.platform !== "win32")("round-trips through the current Windows user's DPAPI protection", () => {
    const vault = new WindowsDpapiCredentialVault();
    const secret = "contentferry-dpapi-integration-check";
    const encrypted = vault.encrypt(secret);
    expect(encrypted.toString("utf8")).not.toContain(secret);
    expect(vault.decrypt(encrypted)).toBe(secret);
  });
});
