#!/usr/bin/env node
/**
 * Package macOS ARM64 Suite DMG & ZIP containing:
 *   - Everything.app (shared Electron runtime + all 51 web apps)
 *   - 51 standalone .app launchers (each with its own icon, bundle ID, Info.plist, and file associations)
 *
 * Usage:
 *   node scripts/desktop/package-mac-suite.mjs [--version 0.1.0] [--sign "<identity>"] [--skip-core-build]
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const REGISTRY_PATH = path.join(__dirname, 'apps-registry.json');
const BUILD_APP_SCRIPT = path.join(__dirname, 'build-app.mjs');

function parseArgs(argv) {
  const args = { version: '', sign: '', skipCoreBuild: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version' && argv[i + 1]) args.version = argv[++i];
    else if (a === '--sign' && argv[i + 1]) args.sign = argv[++i];
    else if (a === '--skip-core-build') args.skipCoreBuild = true;
  }
  return args;
}

const LAUNCHER_OBJC = `
#import <Cocoa/Cocoa.h>

@interface EverythingLauncherDelegate : NSObject <NSApplicationDelegate>
@property (nonatomic, strong) NSMutableArray<NSString *> *pendingFiles;
@property (nonatomic, assign) BOOL launched;
@end

@implementation EverythingLauncherDelegate

- (instancetype)init {
  self = [super init];
  if (self) {
    _pendingFiles = [NSMutableArray array];
    _launched = NO;
  }
  return self;
}

- (NSURL *)findCoreAppURL {
  NSBundle *bundle = [NSBundle mainBundle];
  NSString *bundleDir = [[bundle bundlePath] stringByDeletingLastPathComponent];
  NSString *sibling = [bundleDir stringByAppendingPathComponent:@"Everything.app"];
  if ([[NSFileManager defaultManager] fileExistsAtPath:sibling]) {
    return [NSURL fileURLWithPath:sibling];
  }
  NSArray<NSString *> *candidates = @[
    @"/Applications/Everything/Everything.app",
    @"/Applications/Everything.app"
  ];
  for (NSString *c in candidates) {
    if ([[NSFileManager defaultManager] fileExistsAtPath:c]) {
      return [NSURL fileURLWithPath:c];
    }
  }
  return [[NSWorkspace sharedWorkspace] URLForApplicationWithBundleIdentifier:@"com.everything.suite"];
}

- (void)launchCore {
  if (self.launched) return;
  self.launched = YES;

  NSDictionary *info = [[NSBundle mainBundle] infoDictionary];
  NSString *appId = info[@"EverythingAppId"] ?: @"";
  NSURL *coreURL = [self findCoreAppURL];

  if (!coreURL) {
    NSAlert *alert = [[NSAlert alloc] init];
    [alert setMessageText:@"未找到 Everything 核心应用"];
    [alert setInformativeText:@"请将整个 Everything 文件夹拖入「应用程序 (Applications)」目录后再打开。"];
    [alert runModal];
    [NSApp terminate:nil];
    return;
  }

  NSMutableArray<NSString *> *args = [NSMutableArray array];
  if ([appId length] > 0) {
    [args addObject:[NSString stringWithFormat:@"--app=%@", appId]];
  }
  [args addObjectsFromArray:self.pendingFiles];

  NSArray<NSString *> *procArgs = [[NSProcessInfo processInfo] arguments];
  for (NSUInteger i = 1; i < [procArgs count]; i++) {
    NSString *arg = procArgs[i];
    if (![arg hasPrefix:@"-psn_"]) {
      [args addObject:arg];
    }
  }

  NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
  [config setArguments:args];
  [config setActivates:YES];
  [config setCreatesNewApplicationInstance:YES];

  [[NSWorkspace sharedWorkspace] openApplicationAtURL:coreURL configuration:config completionHandler:^(NSRunningApplication *app, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [NSApp terminate:nil];
    });
  }];
}

- (void)application:(NSApplication *)sender openFiles:(NSArray<NSString *> *)filenames {
  [self.pendingFiles addObjectsFromArray:filenames];
  [sender replyToOpenOrPrint:NSApplicationDelegateReplySuccess];
  [self launchCore];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.12 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [self launchCore];
  });
}

@end

int main(int argc, const char * argv[]) {
  @autoreleasepool {
    NSApplication *app = [NSApplication sharedApplication];
    EverythingLauncherDelegate *delegate = [[EverythingLauncherDelegate alloc] init];
    [app setDelegate:delegate];
    [app run];
  }
  return 0;
}
`;

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildInfoPlist(appEntry, version) {
  const docTypes = (appEntry.fileAssociations || []).map((assoc) => {
    const exts = (assoc.ext || []).map((e) => `<string>${escapeXml(e)}</string>`).join('\n        ');
    return `    <dict>
      <key>CFBundleTypeName</key>
      <string>${escapeXml(assoc.name || assoc.description || appEntry.name)}</string>
      <key>CFBundleTypeRole</key>
      <string>${escapeXml(assoc.role || 'Editor')}</string>
      <key>CFBundleTypeExtensions</key>
      <array>
        ${exts}
      </array>
    </dict>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>${escapeXml(appEntry.productName)}</string>
  <key>CFBundleExecutable</key>
  <string>${escapeXml(appEntry.id)}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${escapeXml(appEntry.appId)}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${escapeXml(appEntry.productName)}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${escapeXml(version)}</string>
  <key>CFBundleVersion</key>
  <string>${escapeXml(version)}</string>
  <key>LSApplicationCategoryType</key>
  <string>${escapeXml(appEntry.category || 'public.app-category.productivity')}</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>EverythingAppId</key>
  <string>${escapeXml(appEntry.id)}</string>${docTypes ? `\n  <key>CFBundleDocumentTypes</key>\n  <array>\n${docTypes}\n  </array>` : ''}
</dict>
</plist>
`;
}

function pngToIcns(pngPath, icnsPath, workDir) {
  const iconsetDir = path.join(workDir, 'AppIcon.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });
  const sizes = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png']
  ];
  for (const [sz, fname] of sizes) {
    execSync(`sips -s format png -z ${sz} ${sz} "${pngPath}" --out "${path.join(iconsetDir, fname)}" >/dev/null 2>&1`);
  }
  execSync(`iconutil -c icns "${iconsetDir}" -o "${icnsPath}"`);
  fs.rmSync(iconsetDir, { recursive: true, force: true });
}

async function main() {
  if (process.platform !== 'darwin') {
    console.error('❌ package-mac-suite.mjs 必须在 macOS 环境下运行（需要 clang / sips / iconutil / hdiutil）。');
    process.exit(1);
  }

  const args = parseArgs(process.argv.slice(2));
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const version = args.version || registry.version || '0.1.0';
  const outputDir = path.join(ROOT_DIR, 'release-dmg');
  fs.mkdirSync(outputDir, { recursive: true });

  if (!args.skipCoreBuild) {
    console.log('==> [1/4] 构建共享核心应用 Everything.app (macOS arm64)...');
    const signArg = args.sign ? `--sign "${args.sign}"` : '';
    execSync(`node "${BUILD_APP_SCRIPT}" --app all-in-one --platform mac --dir-only ${signArg}`, {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      timeout: 1800000
    });
  }

  const coreApp = path.join(outputDir, 'mac-arm64', 'Everything.app');
  if (!fs.existsSync(coreApp)) {
    throw new Error(`未找到核心应用: ${coreApp}`);
  }

  console.log('==> [2/4] 编译 macOS Cocoa 原生独立启动器 (arm64)...');
  const tmpDir = fs.mkdtempSync('/tmp/everything-mac-suite-');
  const launcherSrc = path.join(tmpDir, 'launcher.m');
  const launcherBin = path.join(tmpDir, 'launcher');
  fs.writeFileSync(launcherSrc, LAUNCHER_OBJC, 'utf8');
  execSync(`clang -arch arm64 -framework Cocoa -O2 "${launcherSrc}" -o "${launcherBin}"`, { stdio: 'inherit' });

  console.log(`==> [3/4] 生成全部 ${registry.apps.length} 款独立 .app 入口...`);
  const stageRoot = path.join(tmpDir, 'dmg-stage');
  const suiteFolder = path.join(stageRoot, 'Everything');
  fs.mkdirSync(suiteFolder, { recursive: true });

  // 拷贝核心 Everything.app
  execSync(`ditto "${coreApp}" "${path.join(suiteFolder, 'Everything.app')}"`);

  const signIdentity = args.sign || '-';
  const isRealSign = signIdentity !== '-';
  for (const appEntry of registry.apps) {
    const appBundle = path.join(suiteFolder, `${appEntry.productName}.app`);
    const macosDir = path.join(appBundle, 'Contents', 'MacOS');
    const resDir = path.join(appBundle, 'Contents', 'Resources');
    fs.mkdirSync(macosDir, { recursive: true });
    fs.mkdirSync(resDir, { recursive: true });

    const execPath = path.join(macosDir, appEntry.id);
    fs.copyFileSync(launcherBin, execPath);
    fs.chmodSync(execPath, 0o755);

    fs.writeFileSync(path.join(appBundle, 'Contents', 'Info.plist'), buildInfoPlist(appEntry, version), 'utf8');

    const iconSrc = path.join(ROOT_DIR, appEntry.icon || 'assets/icons/icon-512.png');
    if (fs.existsSync(iconSrc)) {
      pngToIcns(iconSrc, path.join(resDir, 'AppIcon.icns'), tmpDir);
    }

    if (isRealSign) {
      execSync(`codesign --force --deep --options runtime --timestamp --sign "${signIdentity}" "${appBundle}"`, { stdio: 'inherit' });
    } else {
      execSync(`codesign --force --deep --sign "-" "${appBundle}" 2>/dev/null || true`);
    }
  }

  if (isRealSign) {
    console.log('==> 验证核心应用与全部独立启动器签名...');
    execSync(`codesign --verify --deep --strict "${path.join(suiteFolder, 'Everything.app')}"`, { stdio: 'inherit' });
    for (const appEntry of registry.apps) {
      const appBundle = path.join(suiteFolder, `${appEntry.productName}.app`);
      execSync(`codesign --verify --deep --strict "${appBundle}"`, { stdio: 'inherit' });
    }
  }

  // 创建 /Applications 快捷替身，拖拽 Everything 文件夹即可一次性安装全部 51 款应用
  execSync(`ln -sf /Applications "${path.join(stageRoot, 'Applications')}"`);

  console.log('==> [4/4] 打包 Everything-' + version + '-macOS-arm64.dmg 与 .zip...');
  const dmgPath = path.join(outputDir, `Everything-${version}-macOS-arm64.dmg`);
  const zipPath = path.join(outputDir, `Everything-${version}-macOS-arm64.zip`);
  fs.rmSync(dmgPath, { force: true });
  fs.rmSync(zipPath, { force: true });

  execSync(`hdiutil create -volname "Everything ${version}" -srcfolder "${stageRoot}" -ov -format UDZO "${dmgPath}"`, { stdio: 'inherit' });
  if (isRealSign) {
    execSync(`codesign --force --sign "${signIdentity}" --timestamp "${dmgPath}"`, { stdio: 'inherit' });
  }
  execSync(`ditto -c -k --sequesterRsrc --keepParent "${suiteFolder}" "${zipPath}"`, { stdio: 'inherit' });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`✅ macOS 打包完成:\n  - ${dmgPath}\n  - ${zipPath}`);
}

main().catch((err) => {
  console.error('❌ macOS 套件打包失败:', err);
  process.exit(1);
});
