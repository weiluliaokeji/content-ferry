import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = path.join(root, 'integrations', 'deepseek-harness');
const runtimeRoot = path.join(pluginRoot, 'runtime-lib');
const runtimePackageSource = path.join(pluginRoot, 'runtime-commonjs-package.json');
const runtimePackageTarget = path.join(runtimeRoot, 'package.json');

fs.mkdirSync(runtimeRoot, { recursive: true });
fs.rmSync(path.join(runtimeRoot, 'main'), { recursive: true, force: true });
fs.copyFileSync(runtimePackageSource, runtimePackageTarget);

execFileSync(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.harness-runtime.json'], {
  cwd: root,
  stdio: 'inherit',
});

await import('./verify-harness-plugin.mjs');
