#!/usr/bin/env node
/**
 * Everything Desktop Build Orchestrator (macOS ARM64 DMG & Windows x64 NSIS EXE)
 * Usage:
 *   node scripts/desktop/build-app.mjs --app <app_name|all-in-one> --platform <mac|win> [--sign <identity>] [--prepare-only] [--dir-only]
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const DESKTOP_DIR = path.join(ROOT_DIR, 'scripts/desktop');
const REGISTRY_PATH = path.join(DESKTOP_DIR, 'apps-registry.json');
const RUNTIME_PATH = path.join(ROOT_DIR, 'scripts/shared/everything-internal-runtime.js');

function parseArgs(argv) {
  const args = {
    app: '',
    platform: process.platform === 'darwin' ? 'mac' : 'win',
    sign: '',
    prepareOnly: false,
    dirOnly: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app' && argv[i + 1]) args.app = argv[++i];
    else if (a === '--platform' && argv[i + 1]) args.platform = argv[++i];
    else if (a === '--sign' && argv[i + 1]) args.sign = argv[++i];
    else if (a === '--prepare-only') args.prepareOnly = true;
    else if (a === '--dir-only') args.dirOnly = true;
    else if (!a.startsWith('-') && !args.app) args.app = a;
  }
  return args;
}

function prepareHtml(html, runtimeCode, currentApp = '') {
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

  const inlineTag = `<script id="everything-internal-runtime-inline">\n${runtimeCode}\n</script>`;
  if (html.includes('<head>')) {
    html = html.replace('<head>', () => `<head>\n  ${inlineTag}`);
  } else {
    html = `${inlineTag}\n${html}`;
  }
  return html;
}

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function resolveIconPath(registryEntry, appId) {
  const candidates = [];
  if (registryEntry?.icon) {
    candidates.push(path.join(ROOT_DIR, registryEntry.icon));
  }
  if (appId && appId !== 'all-in-one') {
    candidates.push(
      path.join(SRC_DIR, appId, 'public/icon-512.png'),
      path.join(SRC_DIR, appId, 'public/icons/icon-512.png'),
      path.join(SRC_DIR, appId, 'icon.png'),
      path.join(SRC_DIR, appId, 'icon-128.png')
    );
  }
  candidates.push(path.join(ROOT_DIR, 'assets/icons/icon-512.png'));
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function buildStandaloneApp(appId, buildDistDir, runtimeCode) {
  const appDir = path.join(SRC_DIR, appId);
  if (!fs.existsSync(appDir)) {
    throw new Error(`未找到应用目录: ${appDir}`);
  }

  const pkgPath = path.join(appDir, 'package.json');
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
  const hasWorker = fs.existsSync(path.join(appDir, 'vite.worker.config.js'));

  if (fs.existsSync(pkgPath) && !fs.existsSync(path.join(appDir, 'node_modules'))) {
    execSync('npm install --prefer-offline --no-audit', { cwd: appDir, stdio: 'inherit', timeout: 180000 });
  }
  if (hasWorker || (pkg.scripts && pkg.scripts['build:worker'])) {
    try {
      execSync('npx vite build --config vite.worker.config.js', { cwd: appDir, stdio: 'inherit', timeout: 120000 });
    } catch (e) {
      console.warn(`Worker build warning for ${appId}:`, e.message);
    }
  }

  const hasVite = fs.existsSync(path.join(appDir, 'vite.config.js')) || fs.existsSync(path.join(appDir, 'vite.config.ts'));
  if (hasVite) {
    execSync('npx vite build --base=/', { cwd: appDir, stdio: 'inherit', timeout: 180000 });
  }

  const appDist = path.join(appDir, 'dist');
  if (fs.existsSync(appDist)) {
    copyDirRecursive(appDist, buildDistDir);
  } else {
    copyDirRecursive(appDir, buildDistDir);
  }

  const indexPath = path.join(buildDistDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    const rawHtml = fs.readFileSync(indexPath, 'utf8');
    fs.writeFileSync(indexPath, prepareHtml(rawHtml, runtimeCode, ''), 'utf8');
  }
}

function buildAllInOne(buildDistDir, runtimeCode, registry) {
  const cfDist = path.join(ROOT_DIR, '.cf-deploy-dist');
  if (fs.existsSync(cfDist)) {
    console.log('使用已编译的高性能生产产物 (.cf-deploy-dist)...');
    copyDirRecursive(cfDist, buildDistDir);
  } else {
    fs.mkdirSync(path.join(buildDistDir, 'app'), { recursive: true });
    const portalSrc = path.join(ROOT_DIR, 'scripts/docker/portal.html');
    fs.copyFileSync(portalSrc, path.join(buildDistDir, 'index.html'));

    for (const appEntry of registry.apps) {
      const appId = appEntry.id;
      const appDir = path.join(SRC_DIR, appId);
      const targetAppDist = path.join(buildDistDir, 'app', appId);
      if (!fs.existsSync(appDir)) continue;

      const appDist = path.join(appDir, 'dist');
      if (!fs.existsSync(appDist)) {
        console.log(`即时编译 ${appId} (--base=/app/${appId}/)...`);
        try {
          if (!fs.existsSync(path.join(appDir, 'node_modules'))) {
            execSync('npm install --prefer-offline --no-audit', { cwd: appDir, stdio: 'inherit', timeout: 180000 });
          }
          if (fs.existsSync(path.join(appDir, 'vite.worker.config.js'))) {
            execSync('npx vite build --config vite.worker.config.js', { cwd: appDir, stdio: 'inherit', timeout: 120000 });
          }
          execSync(`npx vite build --base=/app/${appId}/`, { cwd: appDir, stdio: 'inherit', timeout: 180000 });
        } catch (e) {
          console.warn(`构建 ${appId} 警告:`, e.message);
        }
      }

      if (fs.existsSync(appDist)) {
        copyDirRecursive(appDist, targetAppDist);
      } else {
        copyDirRecursive(appDir, targetAppDist);
      }

      const idx = path.join(targetAppDist, 'index.html');
      if (fs.existsSync(idx)) {
        fs.writeFileSync(idx, prepareHtml(fs.readFileSync(idx, 'utf8'), runtimeCode, appId), 'utf8');
      }

      for (const iconFile of ['icon-512.png', 'icon-128.png', 'icon.png']) {
        const srcIcon = fs.existsSync(path.join(appDir, iconFile))
          ? path.join(appDir, iconFile)
          : path.join(appDir, 'public', iconFile);
        const dstIcon = path.join(targetAppDist, iconFile);
        if (fs.existsSync(srcIcon) && !fs.existsSync(dstIcon)) {
          fs.copyFileSync(srcIcon, dstIcon);
        }
      }
    }
  }

  // 清理多余临时文件
  const wbTmp = path.join(buildDistDir, 'app/whiteboard/tmp');
  if (fs.existsSync(wbTmp)) fs.rmSync(wbTmp, { recursive: true, force: true });
}

function collectAllFileAssociations(registry) {
  const byExt = new Map();
  for (const appEntry of registry.apps) {
    for (const assoc of appEntry.fileAssociations || []) {
      for (const ext of assoc.ext || []) {
        const cleanExt = ext.toLowerCase();
        if (!byExt.has(cleanExt)) {
          byExt.set(cleanExt, {
            ext: cleanExt,
            name: assoc.name || `${cleanExt.toUpperCase()} File`,
            description: assoc.description || `${cleanExt.toUpperCase()} 文件`,
            mimeType: assoc.mimeType || 'application/octet-stream',
            role: assoc.role || 'Editor'
          });
        }
      }
    }
  }
  return Array.from(byExt.values());
}

function detectMacSignIdentity(explicitSign) {
  if (explicitSign) return explicitSign;
  if (process.platform !== 'darwin') return '';
  try {
    const out = execSync('security find-identity -v -p codesigning 2>/dev/null', { encoding: 'utf8' });
    const match = out.match(/"([^"]*(?:Developer ID Application|Apple Development|Mac Developer)[^"]*)"/);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.app) {
    console.error('用法: node scripts/desktop/build-app.mjs --app <app_name|all-in-one> --platform <mac|win> [--prepare-only] [--dir-only]');
    process.exit(1);
  }
  if (args.platform !== 'mac' && args.platform !== 'win') {
    console.error(`不支持的平台: ${args.platform}，仅支持 mac 或 win`);
    process.exit(1);
  }

  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const runtimeCode = fs.readFileSync(RUNTIME_PATH, 'utf8');
  const isAllInOne = args.app === 'all-in-one';

  const appEntry = isAllInOne
    ? registry.allInOne
    : registry.apps.find((a) => a.id === args.app);

  if (!appEntry) {
    console.error(`错误: 应用 "${args.app}" 未在 apps-registry.json 中注册`);
    process.exit(1);
  }

  const buildDir = path.join(ROOT_DIR, '.desktop-build', args.app);
  const outputDir = path.join(ROOT_DIR, args.platform === 'mac' ? 'release-dmg' : 'release-exe');
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(buildDir, 'dist'), { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  console.log(`==> [1/4] 准备前端静态产物 (${args.app} -> ${args.platform})...`);
  if (isAllInOne) {
    buildAllInOne(path.join(buildDir, 'dist'), runtimeCode, registry);
  } else {
    buildStandaloneApp(args.app, path.join(buildDir, 'dist'), runtimeCode);
  }

  console.log('==> [2/4] 生成 Electron 主进程、Preload 与文件关联配置...');
  fs.copyFileSync(path.join(DESKTOP_DIR, 'main.template.js'), path.join(buildDir, 'main.js'));
  fs.copyFileSync(path.join(DESKTOP_DIR, 'preload.js'), path.join(buildDir, 'preload.js'));

  const appsMap = {};
  for (const a of registry.apps) {
    appsMap[a.id] = { id: a.id, name: a.name, zhName: a.zhName, productName: a.productName };
  }

  const desktopConfig = {
    mode: isAllInOne ? 'all-in-one' : 'standalone',
    appName: args.app,
    productName: appEntry.productName,
    apps: appsMap,
    extensionRouting: registry.extensionRouting || {}
  };
  fs.writeFileSync(path.join(buildDir, 'desktop-config.json'), JSON.stringify(desktopConfig, null, 2), 'utf8');

  const iconSrc = resolveIconPath(appEntry, args.app);
  if (iconSrc) {
    fs.copyFileSync(iconSrc, path.join(buildDir, 'icon.png'));
  }

  const fileAssociations = isAllInOne
    ? collectAllFileAssociations(registry)
    : (appEntry.fileAssociations || []);

  function pngToIco(pngPath, icoPath) {
    const png = fs.readFileSync(pngPath);
    const header = Buffer.alloc(22);
    header.writeUInt16LE(0, 0); // reserved
    header.writeUInt16LE(1, 2); // type: 1 = icon
    header.writeUInt16LE(1, 4); // count: 1 image
    header.writeUInt8(0, 6);    // width (0 = 256+)
    header.writeUInt8(0, 7);    // height (0 = 256+)
    header.writeUInt8(0, 8);    // color count
    header.writeUInt8(0, 9);    // reserved
    header.writeUInt16LE(1, 10); // color planes
    header.writeUInt16LE(32, 12); // bits per pixel
    header.writeUInt32LE(png.length, 14); // bytes in res
    header.writeUInt32LE(22, 18); // offset of image data
    fs.writeFileSync(icoPath, Buffer.concat([header, png]));
  }

  let hasWinSuiteNsis = false;
  if (isAllInOne && args.platform === 'win') {
    const iconsDir = path.join(buildDir, 'app-icons');
    fs.mkdirSync(iconsDir, { recursive: true });
    const shortcutLines = [
      '!macro customInstall',
      '  CreateDirectory "$SMPROGRAMS\\Everything"',
      '  CreateDirectory "$DESKTOP\\Everything"',
      '  CreateShortCut "$SMPROGRAMS\\Everything\\Everything 软件中心.lnk" "$INSTDIR\\Everything.exe" "" "$INSTDIR\\Everything.exe" 0',
      '  CreateShortCut "$DESKTOP\\Everything\\Everything 软件中心.lnk" "$INSTDIR\\Everything.exe" "" "$INSTDIR\\Everything.exe" 0'
    ];
    for (const a of registry.apps) {
      const aIconSrc = resolveIconPath(a, a.id);
      const icoPath = path.join(iconsDir, `${a.id}.ico`);
      if (aIconSrc && fs.existsSync(aIconSrc)) {
        pngToIco(aIconSrc, icoPath);
      }
      const safeName = String(a.productName || a.name).replace(/"/g, "'");
      shortcutLines.push(
        `  CreateShortCut "$SMPROGRAMS\\Everything\\${safeName}.lnk" "$INSTDIR\\Everything.exe" "--app=${a.id}" "$INSTDIR\\resources\\app-icons\\${a.id}.ico" 0`,
        `  CreateShortCut "$DESKTOP\\Everything\\${safeName}.lnk" "$INSTDIR\\Everything.exe" "--app=${a.id}" "$INSTDIR\\resources\\app-icons\\${a.id}.ico" 0`
      );
    }
    shortcutLines.push(
      '!macroend',
      '!macro customUnInstall',
      '  RMDir /r "$SMPROGRAMS\\Everything"',
      '  RMDir /r "$DESKTOP\\Everything"',
      '!macroend'
    );
    fs.writeFileSync(path.join(buildDir, 'installer.nsh'), shortcutLines.join('\n'), 'utf8');
    hasWinSuiteNsis = true;
  }

  const rawSignIdentity = args.platform === 'mac' ? detectMacSignIdentity(args.sign) : '';
  const signIdentity = rawSignIdentity.replace(
    /^(?:Developer ID Application|Apple Development|Mac Developer|3rd Party Mac Developer Application):\s*/,
    ''
  );
  const pkgJson = {
    name: args.app === 'all-in-one' ? 'everything-suite' : `everything-${args.app}`,
    version: registry.version || '0.1.0',
    description: `${appEntry.productName} - Everything 中文版`,
    main: 'main.js',
    build: {
      appId: appEntry.appId,
      productName: appEntry.productName,
      icon: 'icon.png',
      ...(hasWinSuiteNsis ? { extraResources: [{ from: 'app-icons', to: 'app-icons' }] } : {}),
      ...(fileAssociations.length > 0 ? { fileAssociations } : {}),
      ...(isAllInOne ? {
        protocols: [{
          name: 'Everything App Protocol',
          schemes: ['everything']
        }]
      } : {}),
      mac: {
        category: appEntry.category || 'public.app-category.productivity',
        identity: signIdentity || null,
        hardenedRuntime: Boolean(signIdentity),
        gatekeeperAssess: false,
        target: [{ target: 'dmg', arch: ['arm64'] }]
      },
      dmg: {
        contents: [
          { x: 130, y: 220 },
          { x: 410, y: 220, type: 'link', path: '/Applications' }
        ]
      },
      win: {
        target: isAllInOne
          ? [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }]
          : [{ target: 'nsis', arch: ['x64'] }]
      },
      nsis: {
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: appEntry.productName,
        ...(hasWinSuiteNsis ? { include: 'installer.nsh' } : {})
      }
    }
  };
  fs.writeFileSync(path.join(buildDir, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf8');

  if (args.prepareOnly) {
    console.log(`✅ [--prepare-only] 打包目录已就绪: ${buildDir}`);
    return;
  }

  console.log('==> [3/4] 安装 electron & electron-builder...');
  execSync('npm install electron electron-builder --save-dev --prefer-offline --no-audit', {
    cwd: buildDir,
    stdio: 'inherit',
    timeout: 300000
  });

  console.log(`==> [4/4] 执行 electron-builder (${args.platform})...`);
  if (args.platform === 'mac') {
    const targetFlag = args.dirOnly || process.platform !== 'darwin' ? '--mac dir' : '--mac dmg';
    const signArg = signIdentity ? `--config.mac.identity="${signIdentity}"` : '';
    execSync(`npx electron-builder ${targetFlag} --arm64 ${signArg} --config.directories.output="${outputDir}"`, {
      cwd: buildDir,
      stdio: 'inherit',
      timeout: 1200000
    });
    if (!args.dirOnly && process.platform !== 'darwin') {
      const macArmDir = path.join(outputDir, 'mac-arm64');
      if (fs.existsSync(macArmDir)) {
        const appBundle = fs.readdirSync(macArmDir).find((f) => f.endsWith('.app'));
        if (appBundle) {
          const stageDir = fs.mkdtempSync('/tmp/dmg-stage-');
          execSync(`cp -r "${path.join(macArmDir, appBundle)}" "${stageDir}/" && ln -sf /Applications "${stageDir}/Applications"`);
          const dmgOut = path.join(outputDir, `${appEntry.productName}-${registry.version || '0.1.0'}-arm64.dmg`);
          execSync(`genisoimage -D -V "${appEntry.productName}" -no-pad -r -apple -o "${dmgOut}" "${stageDir}"`, { stdio: 'inherit' });
          fs.rmSync(stageDir, { recursive: true, force: true });
        }
      }
    }
  } else {
    const targetFlag = args.dirOnly ? '--win dir' : (isAllInOne ? '--win nsis zip' : '--win nsis');
    execSync(`npx electron-builder ${targetFlag} --x64 --config.directories.output="${outputDir}"`, {
      cwd: buildDir,
      stdio: 'inherit',
      timeout: 300000
    });
  }

  console.log(`✅ 构建完成！输出目录: ${outputDir}`);
}

main().catch((err) => {
  console.error('❌ 构建失败:', err);
  process.exit(1);
});
