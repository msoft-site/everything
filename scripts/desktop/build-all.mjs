#!/usr/bin/env node
/**
 * Batch build all 51 standalone apps + all-in-one for macOS (arm64) or Windows (x64).
 * Usage:
 *   node scripts/desktop/build-all.mjs --platform <mac|win> [--apps spreadsheet,documents] [--include-suite] [--prepare-only] [--dir-only]
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REGISTRY_PATH = path.join(__dirname, 'apps-registry.json');
const BUILD_APP_SCRIPT = path.join(__dirname, 'build-app.mjs');

function parseArgs(argv) {
  const args = {
    platform: process.platform === 'darwin' ? 'mac' : 'win',
    apps: '',
    includeSuite: true,
    prepareOnly: false,
    dirOnly: false,
    sign: ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--platform' && argv[i + 1]) args.platform = argv[++i];
    else if (a === '--apps' && argv[i + 1]) args.apps = argv[++i];
    else if (a === '--sign' && argv[i + 1]) args.sign = argv[++i];
    else if (a === '--no-suite') args.includeSuite = false;
    else if (a === '--prepare-only') args.prepareOnly = true;
    else if (a === '--dir-only') args.dirOnly = true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));

let targets = args.apps
  ? args.apps.split(',').map((s) => s.trim()).filter(Boolean)
  : registry.apps.map((a) => a.id);

if (args.includeSuite && !args.apps && !targets.includes('all-in-one')) {
  targets.push('all-in-one');
}

console.log(`🚀 开始批量构建 (${args.platform})，共 ${targets.length} 个目标...`);

const succeeded = [];
const failed = [];

for (const target of targets) {
  console.log(`\n----------------------------------------------------------`);
  console.log(`📦 正在构建: ${target} (${args.platform})`);
  console.log(`----------------------------------------------------------`);
  const cmdParts = [
    `node "${BUILD_APP_SCRIPT}"`,
    `--app "${target}"`,
    `--platform "${args.platform}"`
  ];
  if (args.sign) cmdParts.push(`--sign "${args.sign}"`);
  if (args.prepareOnly) cmdParts.push('--prepare-only');
  if (args.dirOnly) cmdParts.push('--dir-only');

  try {
    execSync(cmdParts.join(' '), { stdio: 'inherit', timeout: 600000 });
    succeeded.push(target);
  } catch (err) {
    console.error(`❌ 构建失败 [${target}]:`, err.message);
    failed.push({ target, error: err.message });
  }
}

console.log(`\n==========================================================`);
console.log(`批量构建完成: 成功 ${succeeded.length} / ${targets.length}，失败 ${failed.length}`);
if (failed.length > 0) {
  console.log('失败列表:', failed.map((f) => f.target).join(', '));
  process.exit(1);
}
