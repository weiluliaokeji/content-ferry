import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { RUNTIME_PROTOCOL_VERSION } from "../../shared/runtime-contracts";

const DESCRIPTOR_FILE = "runtime-instance.json";
const descriptorSchema = z.object({
  version: z.literal(1),
  baseUrl: z.string().url(),
  instanceId: z.string().uuid(),
  protocolVersion: z.literal(RUNTIME_PROTOCOL_VERSION),
  databaseSchemaVersion: z.number().int().nonnegative(),
  protectedBootstrapSecret: z.string().min(1).max(8192)
}).strict().refine((descriptor) => {
  const address = new URL(descriptor.baseUrl);
  return address.protocol === "http:" && address.hostname === "127.0.0.1" && !address.username && !address.password && !address.search && !address.hash;
}, "Runtime descriptor must use an unauthenticated IPv4 loopback URL");

export interface RuntimeInstanceDescriptor {
  version: 1;
  baseUrl: string;
  instanceId: string;
  protocolVersion: typeof RUNTIME_PROTOCOL_VERSION;
  databaseSchemaVersion: number;
  protectedBootstrapSecret: string;
}

export function runtimeInstanceDescriptorPath(dataDirectory: string): string {
  return path.join(dataDirectory, DESCRIPTOR_FILE);
}

/** Atomically publish non-secret runtime discovery data and a user-protected bootstrap secret. */
export function writeRuntimeInstanceDescriptor(dataDirectory: string, descriptor: RuntimeInstanceDescriptor): void {
  const validated = descriptorSchema.parse(descriptor);
  fs.mkdirSync(dataDirectory, { recursive: true });
  const descriptorPath = runtimeInstanceDescriptorPath(dataDirectory);
  const temporaryPath = `${descriptorPath}.${process.pid}.${validated.instanceId}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(validated)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    fs.renameSync(temporaryPath, descriptorPath);
  } finally {
    try { fs.rmSync(temporaryPath, { force: true }); } catch { /* The atomic rename already consumed it. */ }
  }
}

/** Read and validate discovery data before attempting any runtime connection. */
export function readRuntimeInstanceDescriptor(dataDirectory: string): RuntimeInstanceDescriptor | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(runtimeInstanceDescriptorPath(dataDirectory), "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return descriptorSchema.parse(JSON.parse(raw) as unknown);
}

/** A stale process may not remove its descriptor after a crash; only its owner may remove it normally. */
export function removeRuntimeInstanceDescriptor(dataDirectory: string, instanceId: string): void {
  const descriptorPath = runtimeInstanceDescriptorPath(dataDirectory);
  try {
    const current = descriptorSchema.parse(JSON.parse(fs.readFileSync(descriptorPath, "utf8")) as unknown);
    if (current.instanceId === instanceId) fs.rmSync(descriptorPath, { force: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
