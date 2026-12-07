import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const REGISTRY_PATH = path.join(__dirname, 'apps-registry.json');
const RUNTIME_PATH = path.join(ROOT_DIR, 'scripts/shared/everything-internal-runtime.js');

test('apps-registry.json covers all 51 apps under src/ with valid icons and routing', () => {
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const srcApps = fs.readdirSync(path.join(ROOT_DIR, 'src'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const regIds = registry.apps.map((a) => a.id).sort();
  assert.deepEqual(regIds, srcApps, 'Registry apps must match src/ directories');
  assert.equal(regIds.length, 51, 'Expected 51 apps');

  for (const app of registry.apps) {
    assert.ok(app.id && app.productName && app.appId, `Missing metadata for ${app.id}`);
    assert.ok(app.icon, `Missing icon for ${app.id}`);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, app.icon)), `Icon not found for ${app.id}: ${app.icon}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT_DIR, registry.allInOne.icon)), 'All-in-one icon must exist');

  for (const [ext, targetApp] of Object.entries(registry.extensionRouting)) {
    assert.ok(regIds.includes(targetApp), `Extension .${ext} routes to unknown app ${targetApp}`);
  }
});

test('JS syntax checks pass for desktop scripts and internal runtime', () => {
  const files = [
    path.join(__dirname, 'main.template.js'),
    path.join(__dirname, 'preload.js'),
    path.join(__dirname, 'build-app.mjs'),
    path.join(__dirname, 'build-all.mjs'),
    RUNTIME_PATH
  ];
  for (const f of files) {
    execSync(`node --check "${f}"`, { stdio: 'pipe' });
  }
});

test('everything-internal-runtime.js bridges host files for read, write, stat, onLaunchedWithItems, and launchQueue', async () => {
  const runtimeCode = fs.readFileSync(RUNTIME_PATH, 'utf8');

  let openFilesCb = null;
  let signalReadyCalled = false;
  const hostFiles = new Map([
    ['tok-1', {
      token: 'tok-1',
      name: 'budget.xlsx',
      size: 11,
      mtime: 1700000000000,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      writable: true,
      content: new TextEncoder().encode('hello-excel')
    }]
  ]);

  const storage = new Map();
  const mockLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };

  const mockDocument = {
    readyState: 'complete',
    documentElement: { lang: 'en' },
    head: { appendChild() {} },
    body: null,
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent() {}
  };

  const mockWindow = {
    location: { pathname: '/', href: 'http://127.0.0.1:1234/', origin: 'http://127.0.0.1:1234' },
    localStorage: mockLocalStorage,
    document: mockDocument,
    navigator: { language: 'en-US', languages: ['en-US'] },
    addEventListener() {},
    dispatchEvent() {},
    everythingDesktop: {
      isDesktop: true,
      platform: 'darwin',
      onOpenFiles(cb) { openFilesCb = cb; return () => {}; },
      onMenuAction() { return () => {}; },
      signalReady() { signalReadyCalled = true; },
      async readHostFile(token) {
        return hostFiles.get(token).content;
      },
      async writeHostFile(token, data) {
        const entry = hostFiles.get(token);
        entry.content = new Uint8Array(data);
        entry.size = entry.content.byteLength;
        entry.mtime = Date.now();
        return { ...entry };
      },
      async statHostFile(token) {
        const entry = hostFiles.get(token);
        return { ...entry };
      },
      async showSaveDialog({ suggestedName }) {
        const token = 'tok-save';
        hostFiles.set(token, {
          token,
          name: suggestedName,
          size: 0,
          mtime: Date.now(),
          mimeType: 'text/plain',
          writable: true,
          content: new Uint8Array(0)
        });
        return { canceled: false, ...hostFiles.get(token) };
      }
    }
  };
  mockWindow.window = mockWindow;
  mockWindow.self = mockWindow;
  mockWindow.globalThis = mockWindow;

  const context = vm.createContext({
    ...mockWindow,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Blob,
    File: typeof File !== 'undefined' ? File : class MockFile extends Blob {
      constructor(parts, name, opts) { super(parts, opts); this.name = name; }
    },
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    Map,
    Set,
    Promise,
    KeyboardEvent: class {},
    CustomEvent: class {}
  });

  vm.runInContext(runtimeCode, context);

  assert.equal(signalReadyCalled, true, 'signalReady should be called onReady');
  assert.equal(typeof openFilesCb, 'function', 'onOpenFiles callback must be registered');

  // Simulate OS opening file BEFORE app registers onLaunchedWithItems (cold start queue)
  openFilesCb([{
    token: 'tok-1',
    name: 'budget.xlsx',
    size: 11,
    mtime: 1700000000000,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    writable: true
  }]);

  let launchedItems = null;
  mockWindow.puter.ui.onLaunchedWithItems((items) => {
    launchedItems = items;
  });

  assert.ok(Array.isArray(launchedItems) && launchedItems.length === 1, 'Pending launch items must replay');
  const item = launchedItems[0];
  assert.equal(item.name, 'budget.xlsx');
  assert.equal(item.path, '/__host__/tok-1/budget.xlsx');

  const blob = await mockWindow.puter.fs.read(item.path);
  assert.equal(await blob.text(), 'hello-excel');

  await mockWindow.puter.fs.write(item.path, 'updated-excel');
  assert.equal(new TextDecoder().decode(hostFiles.get('tok-1').content), 'updated-excel');

  const stat = await mockWindow.puter.fs.stat(item.path);
  assert.equal(stat.isFile(), true);
  assert.equal(stat.size, 'updated-excel'.length);

  // Verify launchQueue replay
  let queueFiles = null;
  mockWindow.launchQueue.setConsumer((params) => {
    queueFiles = params.files;
  });
  assert.ok(queueFiles && queueFiles.length === 1);
  const f = await queueFiles[0].getFile();
  assert.equal(await f.text(), 'updated-excel');

  // Verify showSaveFilePicker writes to native dialog target
  const saved = await mockWindow.puter.ui.showSaveFilePicker(new Blob(['saved-data']), 'report.txt');
  assert.equal(saved.name, 'report.txt');
  assert.equal(new TextDecoder().decode(hostFiles.get('tok-save').content), 'saved-data');
});

test('build-app.mjs --prepare-only generates valid Mac & Windows staging config for standalone app', () => {
  execSync('node scripts/desktop/build-app.mjs --app contacts --platform mac --prepare-only', {
    cwd: ROOT_DIR,
    stdio: 'pipe'
  });

  const buildDir = path.join(ROOT_DIR, '.desktop-build/contacts');
  assert.ok(fs.existsSync(path.join(buildDir, 'main.js')));
  assert.ok(fs.existsSync(path.join(buildDir, 'preload.js')));
  assert.ok(fs.existsSync(path.join(buildDir, 'icon.png')));

  const cfg = JSON.parse(fs.readFileSync(path.join(buildDir, 'desktop-config.json'), 'utf8'));
  assert.equal(cfg.mode, 'standalone');
  assert.equal(cfg.appName, 'contacts');

  const pkg = JSON.parse(fs.readFileSync(path.join(buildDir, 'package.json'), 'utf8'));
  assert.equal(pkg.build.appId, 'com.everything.contacts');
  assert.equal(pkg.build.productName, 'Everything 通讯录');
  assert.ok(pkg.build.fileAssociations.some((fa) => fa.ext.includes('vcf')));
  assert.equal(pkg.build.mac.target[0].arch[0], 'arm64');
  assert.equal(pkg.build.win.target[0].arch[0], 'x64');

  const html = fs.readFileSync(path.join(buildDir, 'dist/index.html'), 'utf8');
  assert.ok(html.includes('id="everything-internal-runtime-inline"'), 'Runtime must be injected into standalone HTML');
});
