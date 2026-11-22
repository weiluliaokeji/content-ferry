import { spawnSync } from "node:child_process";
import type { CredentialVault } from "./credential-vault";

export type DpapiOperation = "protect" | "unprotect";
const DPAPI_ENVELOPE = Buffer.from("CFDPAPI\0v1\0", "ascii");

export function isWindowsDpapiEnvelope(value: Buffer): boolean {
  return value.length > DPAPI_ENVELOPE.length && value.subarray(0, DPAPI_ENVELOPE.length).equals(DPAPI_ENVELOPE);
}

export interface DpapiExecutor {
  execute(operation: DpapiOperation, base64Input: string): string;
}

/** Uses the current Windows user DPAPI scope without putting credential text in process arguments. */
export class WindowsDpapiExecutor implements DpapiExecutor {
  constructor(private readonly executable = "powershell.exe") {}

  execute(operation: DpapiOperation, base64Input: string): string {
    const action = operation === "protect" ? "Protect" : "Unprotect";
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.Security",
      "$encoded = [Console]::In.ReadToEnd().Trim()",
      "$bytes = [Convert]::FromBase64String($encoded)",
      `$result = [System.Security.Cryptography.ProtectedData]::${action}($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
      "[Console]::Out.Write([Convert]::ToBase64String($result))"
    ].join("; ");
    const result = spawnSync(this.executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      input: base64Input,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 1_048_576
    });
    if (result.error || result.status !== 0 || !result.stdout.trim()) {
      throw new Error("Windows 受保护凭据存储不可用；敏感操作已停止，请检查当前用户凭据保护环境。");
    }
    return result.stdout.trim();
  }
}

/** A standalone-runtime vault backed by Windows DPAPI CurrentUser protection. */
export class WindowsDpapiCredentialVault implements CredentialVault {
  constructor(
    private readonly executor: DpapiExecutor = new WindowsDpapiExecutor(),
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  encrypt(plainText: string): Buffer {
    this.requireWindows();
    const input = Buffer.from(plainText, "utf8").toString("base64");
    return Buffer.concat([DPAPI_ENVELOPE, this.decodeOutput(this.executor.execute("protect", input))]);
  }

  decrypt(encryptedValue: Buffer): string {
    this.requireWindows();
    if (!isWindowsDpapiEnvelope(encryptedValue)) throw new Error("凭据使用旧版加密格式；请通过 Electron 安全迁移或重新连接账号。");
    const input = encryptedValue.subarray(DPAPI_ENVELOPE.length).toString("base64");
    return this.decodeOutput(this.executor.execute("unprotect", input)).toString("utf8");
  }

  private requireWindows(): void {
    if (this.platform !== "win32") {
      throw new Error("文渡独立运行时目前只支持 Windows DPAPI 凭据保护；未执行凭据读写。");
    }
  }

  private decodeOutput(output: string): Buffer {
    if (!output || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(output)) {
      throw new Error("Windows 受保护凭据存储返回无效结果；未写入凭据。");
    }
    return Buffer.from(output, "base64");
  }
}
