const assert = require('node:assert/strict');
const path = require('node:path');

const runtimePath = path.resolve('integrations/deepseek-harness/runtime-lib/main/runtime/start-runtime.js');
const runtime = require(runtimePath);

assert.equal(typeof runtime.startContentFerryRuntime, 'function');
assert.equal(typeof runtime.connectRuntimeClient, 'function');
console.log('Harness 共享运行时可在 Electron Node 环境中加载。');
