#!/usr/bin/env node
/**
 * Build and stage ONE single app into .cf-deploy-dist/app/<app> safely in isolation.
 * Usage: node scripts/build-one-app.mjs <appName>
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const appName = process.argv[2];
if (!appName) {
  console.error('Usage: node scripts/build-one-app.mjs <appName>');
  process.exit(1);
}

const ROOT_DIR = process.cwd();
const SRC_DIR = path.join(ROOT_DIR, 'src');
const DIST_DIR = path.join(ROOT_DIR, '.cf-deploy-dist');
const appDir = path.join(SRC_DIR, appName);
const appDist = path.join(appDir, 'dist');
const targetDist = path.join(DIST_DIR, 'app', appName);

if (!fs.existsSync(appDir)) {
  console.error(`App directory not found: ${appDir}`);
  process.exit(1);
}

const runtimePath = path.join(ROOT_DIR, 'scripts/shared/everything-internal-runtime.js');
const RUNTIME_CODE = fs.readFileSync(runtimePath, 'utf8');

function prepareHtml(html, currentApp) {
  html = html.replace(/<html(\s+[^>]*)?>/i, (m) => {
    if (m.includes('lang=')) return m.replace(/lang="[^"]*"/, 'lang="zh-CN"');
    return m.replace('<html', '<html lang="zh-CN"');
  });
  html = html.replace(/<script\b[^>]*src=["']https:\/\/js\.puter\.com\/[^"']*["'][^>]*><\/script>/gi, '<!-- [Internal Puter Runtime Active] -->');
  html = html.replace(/<script\b[^>]*src=["']https:\/\/plausible\.io\/[^"']*["'][^>]*><\/script>/gi, '');
  html = html.replace(/s\.src\s*=\s*['"]https:\/\/js\.puter\.com\/v2\/?['"];?/g, '// [Internal Puter Runtime Active]');
  html = html.replace(/<script id="everything-internal-runtime-inline">[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<script\s+src=["']\/assets\/everything-internal-runtime\.js["']><\/script>/gi, '');
  html = html.replace(/<a\b[^>]*id="everything-back-home"[\s\S]*?<\/a>/gi, '');

  if (currentApp) {
    html = html.replace(/(src|href)=["']\/icon(-[0-9]+|\.png|\.svg)/gi, `$1="/app/${currentApp}/icon$2`);
    html = html.replace(/(src|href)=["']\/app-icon(\.png|\.svg)?/gi, `$1="/app/${currentApp}/app-icon$2`);
    html = html.replace(/(src|href)=["']\/icons\//gi, `$1="/app/${currentApp}/icons/`);
    html = html.replace(/(src|href)=["']\/screenshots\//gi, `$1="/app/${currentApp}/screenshots/`);
    html = html.replace(/(src|href)=["']\/favicon(\.ico|-|\.png)/gi, `$1="/app/${currentApp}/favicon$2`);
  }

  const inlineTag = `<script id="everything-internal-runtime-inline">\n${RUNTIME_CODE}\n</script>`;
  if (html.includes('<head>')) {
    html = html.replace('<head>', () => `<head>\n  ${inlineTag}`);
  } else {
    html = `${inlineTag}\n${html}`;
  }
  return html;
}

const hasWorker = fs.existsSync(path.join(appDir, 'vite.worker.config.js'));
const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));

if (!fs.existsSync(path.join(appDir, 'node_modules'))) {
  execSync('npm install --prefer-offline --no-audit', { cwd: appDir, stdio: 'inherit', timeout: 120000 });
}

if (hasWorker || (pkg.scripts && pkg.scripts['build:worker'])) {
  try {
    execSync('npx vite build --config vite.worker.config.js', { cwd: appDir, stdio: 'inherit', timeout: 120000 });
  } catch (e) {
    console.warn(`Worker build warning for ${appName}:`, e.message);
  }
}

execSync(`npx vite build --base=/app/${appName}/`, { cwd: appDir, stdio: 'inherit', timeout: 120000 });

if (!fs.existsSync(path.join(appDist, 'index.html'))) {
  console.error(`Build did not produce dist/index.html for ${appName}`);
  process.exit(1);
}

let html = fs.readFileSync(path.join(appDist, 'index.html'), 'utf8');
html = prepareHtml(html, appName);
fs.writeFileSync(path.join(appDist, 'index.html'), html, 'utf8');

if (fs.existsSync(targetDist)) {
  fs.rmSync(targetDist, { recursive: true, force: true });
}
fs.mkdirSync(path.dirname(targetDist), { recursive: true });
execSync(`cp -r "${appDist}" "${targetDist}"`);

const iconCandidates = [
  'icon-128.png', 'icon.png', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'app-icon.png', 'favicon.ico', 'favicon-32x32.png', 'favicon-16x16.png'
];
for (const iconFile of iconCandidates) {
  const srcIcon = path.join(appDir, iconFile);
  const srcPubIcon = path.join(appDir, 'public', iconFile);
  const dstIcon = path.join(targetDist, iconFile);
  if (fs.existsSync(srcIcon) && !fs.existsSync(dstIcon)) fs.copyFileSync(srcIcon, dstIcon);
  else if (fs.existsSync(srcPubIcon) && !fs.existsSync(dstIcon)) fs.copyFileSync(srcPubIcon, dstIcon);
}

console.log(`✅ [${appName}] built and staged to .cf-deploy-dist/app/${appName}`);
