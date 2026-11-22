import path from "node:path";
import { fileURLToPath } from "node:url";

/** Accept only the configured dev renderer or the packaged renderer entry file. */
export function isTrustedRendererUrl(candidate: string, devServerUrl: string | undefined, packagedIndexPath: string): boolean {
  let target: URL;
  try { target = new URL(candidate); } catch { return false; }
  if (devServerUrl) {
    try {
      const dev = new URL(devServerUrl);
      return target.origin === dev.origin && target.pathname === dev.pathname;
    } catch { return false; }
  }
  if (target.protocol !== "file:") return false;
  try {
    return path.resolve(fileURLToPath(target)).toLowerCase() === path.resolve(packagedIndexPath).toLowerCase();
  } catch { return false; }
}
