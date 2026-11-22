import { createCipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChromiumLegacyCredentialDecryptor } from "./chromium-legacy-credential-decryptor";
import { ElectronCredentialVault } from "./credential-vault";

const tempDirectories: string[] = [];

function fixture(): { decryptor: ChromiumLegacyCredentialDecryptor; encryptedValue: Buffer; key: Buffer } {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "contentferry-chromium-credential-"));
  tempDirectories.push(directory);
  const key = randomBytes(32);
  const wrappedKey = Buffer.concat([Buffer.from("DPAPI", "ascii"), Buffer.from("wrapped-test-key")]);
  fs.writeFileSync(path.join(directory, "Local State"), JSON.stringify({
    os_crypt: { encrypted_key: wrappedKey.toString("base64") }
  }));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update("test credential", "utf8"), cipher.final()]);
  const encryptedValue = Buffer.concat([Buffer.from("v10", "ascii"), nonce, ciphertext, cipher.getAuthTag()]);
  return {
    encryptedValue,
    key,
    decryptor: new ChromiumLegacyCredentialDecryptor(path.join(directory, "Local State"), {
      execute: (operation, input) => {
        expect(operation).toBe("unprotect");
        expect(Buffer.from(input, "base64").toString("utf8")).toBe("wrapped-test-key");
        return key.toString("base64");
      }
    })
  };
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe("Chromium legacy credential decryption", () => {
  it("decrypts authenticated v10 credentials using the Electron profile Local State key", () => {
    const { decryptor, encryptedValue, key } = fixture();
    expect(decryptor.decrypt(encryptedValue)).toBe("test credential");
    expect(key.length).toBe(32);
  });

  it("rejects tampered ciphertext without returning plaintext", () => {
    const { decryptor, encryptedValue } = fixture();
    const tampered = Buffer.from(encryptedValue);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptor.decrypt(tampered)).toThrow();
  });

  it("uses the profile-key fallback only when Electron safeStorage cannot decrypt", () => {
    const { decryptor, encryptedValue } = fixture();
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: vi.fn(() => Buffer.from("new ciphertext")),
      decryptString: vi.fn(() => { throw new Error("safeStorage cannot read legacy value"); })
    };
    const vault = new ElectronCredentialVault(safeStorage, decryptor.decrypt.bind(decryptor));
    expect(vault.decrypt(encryptedValue)).toBe("test credential");
    expect(safeStorage.decryptString).toHaveBeenCalledOnce();
  });
});
