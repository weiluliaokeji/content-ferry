import { createDecipheriv } from "node:crypto";
import fs from "node:fs";
import type { DpapiExecutor } from "./windows-dpapi-credential-vault";

const ENCRYPTED_KEY_PREFIX = Buffer.from("DPAPI", "ascii");
const VALUE_PREFIX = Buffer.from("v10", "ascii");
const KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

/** Read-only compatibility decryptor for Chromium's Windows OSCrypt v10 format. */
export class ChromiumLegacyCredentialDecryptor {
  constructor(
    private readonly localStatePath: string,
    private readonly dpapi: DpapiExecutor
  ) {}

  decrypt(encryptedValue: Buffer): string {
    if (encryptedValue.length < VALUE_PREFIX.length + NONCE_LENGTH + AUTH_TAG_LENGTH ||
        !encryptedValue.subarray(0, VALUE_PREFIX.length).equals(VALUE_PREFIX)) {
      throw new Error("旧凭据格式不受支持。");
    }

    const key = this.readProfileKey();
    try {
      const nonceStart = VALUE_PREFIX.length;
      const nonce = encryptedValue.subarray(nonceStart, nonceStart + NONCE_LENGTH);
      const ciphertextAndTag = encryptedValue.subarray(nonceStart + NONCE_LENGTH);
      const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - AUTH_TAG_LENGTH);
      const authTag = ciphertextAndTag.subarray(ciphertextAndTag.length - AUTH_TAG_LENGTH);
      const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: AUTH_TAG_LENGTH });
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      try {
        return plaintext.toString("utf8");
      } finally {
        plaintext.fill(0);
      }
    } finally {
      key.fill(0);
    }
  }

  private readProfileKey(): Buffer {
    try {
      const localState = JSON.parse(fs.readFileSync(this.localStatePath, "utf8")) as unknown;
      if (typeof localState !== "object" || localState === null ||
          typeof (localState as { os_crypt?: unknown }).os_crypt !== "object" ||
          (localState as { os_crypt?: unknown }).os_crypt === null) {
        throw new Error("invalid state");
      }
      const encodedKey = (localState as { os_crypt: { encrypted_key?: unknown } }).os_crypt.encrypted_key;
      if (typeof encodedKey !== "string" || encodedKey.length === 0) throw new Error("missing key");
      const wrappedKey = Buffer.from(encodedKey, "base64");
      if (wrappedKey.length <= ENCRYPTED_KEY_PREFIX.length || !wrappedKey.subarray(0, ENCRYPTED_KEY_PREFIX.length).equals(ENCRYPTED_KEY_PREFIX)) {
        throw new Error("unsupported key format");
      }
      const rawKey = Buffer.from(this.dpapi.execute("unprotect", wrappedKey.subarray(ENCRYPTED_KEY_PREFIX.length).toString("base64")), "base64");
      if (rawKey.length !== KEY_LENGTH) {
        rawKey.fill(0);
        throw new Error("invalid key length");
      }
      return rawKey;
    } catch {
      throw new Error("无法读取或解锁文渡 Electron 用户配置中的旧凭据密钥。");
    }
  }
}
