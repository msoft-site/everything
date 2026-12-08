const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

// ============================================================================
// 1. 运行配置加载 (由 build-app.mjs 在打包时生成 desktop-config.json)
// ============================================================================
function loadDesktopConfig() {
  const cfgPath = path.join(__dirname, 'desktop-config.json');
  try {
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch (e) {
    console.error('Failed to load desktop-config.json:', e);
  }
  return {
    mode: 'standalone',
    appName: 'everything',
    productName: 'Everything',
    apps: {},
    extensionRouting: {}
  };
}

const DESKTOP_CONFIG = loadDesktopConfig();

function parseLaunchAppId(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || typeof arg !== 'string') continue;
    if (arg.startsWith('--app=')) {
      return arg.slice('--app='.length).trim() || null;
    }
    if (arg === '--app' && i + 1 < argv.length) {
      return String(argv[++i] || '').trim() || null;
    }
  }
  return null;
}

const LAUNCH_APP_ID = DESKTOP_CONFIG.mode === 'all-in-one' ? parseLaunchAppId(process.argv.slice(1)) : null;
const ACTIVE_APP_META = (LAUNCH_APP_ID && DESKTOP_CONFIG.apps && DESKTOP_CONFIG.apps[LAUNCH_APP_ID]) || null;
const SUITE_BASE_DATA_DIR = path.join(app.getPath('appData'), 'everything-suite');

if (ACTIVE_APP_META) {
  app.setName(ACTIVE_APP_META.productName);
  app.setPath('userData', path.join(SUITE_BASE_DATA_DIR, 'apps', LAUNCH_APP_ID));
  try {
    process.title = ACTIVE_APP_META.productName;
  } catch {}
}

// ============================================================================
// 2. 单实例锁与全局状态
// ============================================================================
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let server;
let serverUrl = '';
let isAppReady = false;
const preReadyFiles = [];
const preReadyUrls = [];

// 已授权的本地文件句柄表: token -> { token, path, name, size, mimeType, mtime, writable }
const authorizedFiles = new Map();

// 窗口注册表: webContents.id -> { win, appId, ready, pendingTokens }
const windowRegistry = new Map();

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.vcf': 'text/vcard',
  '.ics': 'text/calendar',
  '.eml': 'message/rfc822'
};

function getMimeType(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function registerHostFile(filePath, writable = true) {
  try {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;

    // 复用已授权的同路径句柄
    for (const entry of authorizedFiles.values()) {
      if (entry.path === resolved) {
        entry.size = stat.size;
        entry.mtime = stat.mtimeMs;
        entry.writable = entry.writable || writable;
        return entry;
      }
    }

    const token = crypto.randomUUID();
    const descriptor = {
      token,
      path: resolved,
      name: path.basename(resolved),
      size: stat.size,
      mtime: stat.mtimeMs,
      mimeType: getMimeType(resolved),
      writable
    };
    authorizedFiles.set(token, descriptor);
    return descriptor;
  } catch (e) {
    console.error('registerHostFile error:', filePath, e.message);
    return null;
  }
}

function serializeDescriptor(desc) {
  return {
    token: desc.token,
    name: desc.name,
    size: desc.size,
    mtime: desc.mtime,
    mimeType: desc.mimeType,
    writable: desc.writable,
    hostPath: desc.path
  };
}

// ============================================================================
// 3. 命令行 / URL 参数解析与路由
// ============================================================================
function extractArgsFilesAndUrls(argv) {
  let appId = null;
  const files = [];
  const urls = [];
  if (!Array.isArray(argv)) return { appId, files, urls };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || typeof arg !== 'string') continue;
    if (arg.startsWith('--app=')) {
      appId = arg.slice('--app='.length).trim() || null;
      continue;
    }
    if (arg === '--app' && i + 1 < argv.length) {
      appId = String(argv[++i] || '').trim() || null;
      continue;
    }
    if (arg.startsWith('-')) continue;
    if (arg === '.' || arg.endsWith('electron') || arg.endsWith('electron.exe') || arg.endsWith('main.js')) continue;
    if (arg.startsWith('everything://')) {
      urls.push(arg);
      continue;
    }
    try {
      if (fs.existsSync(arg) && fs.statSync(arg).isFile()) {
        files.push(path.resolve(arg));
      }
    } catch {}
  }
  return { appId, files, urls };
}

function resolveTargetAppForFile(filePath) {
  if (DESKTOP_CONFIG.mode !== 'all-in-one') {
    return DESKTOP_CONFIG.appName || null;
  }
  const ext = path.extname(filePath || '').replace(/^\./, '').toLowerCase();
  if (ext && DESKTOP_CONFIG.extensionRouting && DESKTOP_CONFIG.extensionRouting[ext]) {
    return DESKTOP_CONFIG.extensionRouting[ext];
  }
  return null;
}

function findWindowByAppId(appId) {
  for (const meta of windowRegistry.values()) {
    if (!meta.win.isDestroyed() && meta.appId === appId) {
      return meta;
    }
  }
  return null;
}

function dispatchFilesToWindow(meta, tokens) {
  if (!meta || meta.win.isDestroyed() || !tokens.length) return;
  if (!meta.ready) {
    meta.pendingTokens.push(...tokens);
    return;
  }
  const payloads = tokens
    .map((t) => authorizedFiles.get(t))
    .filter(Boolean)
    .map(serializeDescriptor);
  if (payloads.length > 0) {
    meta.win.webContents.send('desktop:open-files', payloads);
  }
}

function handleOpenFilePaths(filePaths, forcedAppId = null) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) return;

  // 按目标应用分组
  const grouped = new Map();
  for (const fp of filePaths) {
    const desc = registerHostFile(fp, true);
    if (!desc) continue;
    const targetApp = forcedAppId || resolveTargetAppForFile(fp) || (DESKTOP_CONFIG.mode === 'all-in-one' ? '__portal__' : DESKTOP_CONFIG.appName);
    if (!grouped.has(targetApp)) grouped.set(targetApp, []);
    grouped.get(targetApp).push(desc.token);
  }

  for (const [targetApp, tokens] of grouped.entries()) {
    const appId = targetApp === '__portal__' ? null : targetApp;
    let meta = findWindowByAppId(appId);
    if (!meta) {
      meta = createWindow({ appId, initialTokens: tokens });
    } else {
      if (meta.win.isMinimized()) meta.win.restore();
      meta.win.focus();
      dispatchFilesToWindow(meta, tokens);
    }
  }
}

function handleDeepLink(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'everything:') return;
    const appId = (u.hostname || u.pathname.replace(/^\/+/, '')).trim();
    const fileParam = u.searchParams.get('file');
    const tokens = [];
    if (fileParam && fs.existsSync(fileParam)) {
      const desc = registerHostFile(fileParam, true);
      if (desc) tokens.push(desc.token);
    }
    if (DESKTOP_CONFIG.mode === 'all-in-one' && appId && appId !== 'portal') {
      let meta = findWindowByAppId(appId);
      if (!meta) {
        createWindow({ appId, initialTokens: tokens });
      } else {
        if (meta.win.isMinimized()) meta.win.restore();
        meta.win.focus();
        if (tokens.length) dispatchFilesToWindow(meta, tokens);
      }
    } else if (tokens.length) {
      const first = windowRegistry.values().next().value;
      if (first) dispatchFilesToWindow(first, tokens);
    }
  } catch (e) {
    console.error('Invalid deep link:', rawUrl, e.message);
  }
}

// ============================================================================
// 4. 内嵌静态 HTTP 服务器 (支持 WASM / COOP / COEP / Web Worker)
// ============================================================================
function startLocalServer(callback) {
  const appDistDir = path.join(__dirname, 'dist');

  server = http.createServer((req, res) => {
    let reqPath = '/';
    try {
      reqPath = decodeURI((req.url || '/').split('?')[0]);
    } catch {
      reqPath = (req.url || '/').split('?')[0];
    }
    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';
    let targetPath = path.join(appDistDir, reqPath);

    fs.stat(targetPath, (err, stats) => {
      let finalFile = targetPath;
      if (!err && stats.isDirectory()) {
        finalFile = path.join(targetPath, 'index.html');
      }

      fs.stat(finalFile, (statErr, finalStats) => {
        if (statErr || !finalStats.isFile()) {
          const ext = path.extname(reqPath).toLowerCase();
          if (ext && ext !== '.html') {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            return res.end('404 Not Found: ' + reqPath);
          }
          // SPA fallback: 若在 /app/<id>/ 子路径下回退到对应应用的 index.html
          const appMatch = reqPath.match(/^\/app\/([^/]+)\//);
          if (appMatch) {
            const subIndex = path.join(appDistDir, 'app', appMatch[1], 'index.html');
            if (fs.existsSync(subIndex)) {
              finalFile = subIndex;
            } else {
              finalFile = path.join(appDistDir, 'index.html');
            }
          } else {
            finalFile = path.join(appDistDir, 'index.html');
          }
        }

        const ext = path.extname(finalFile).toLowerCase();
        const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';

        fs.readFile(finalFile, (readErr, content) => {
          if (readErr) {
            res.writeHead(500);
            res.end('Error reading file: ' + readErr.code);
          } else {
            res.writeHead(200, {
              'Content-Type': contentType,
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp'
            });
            res.end(content);
          }
        });
      });
    });
  });

  server.on('error', (e) => {
    console.error('Local server error:', e);
  });

  server.listen(0, '127.0.0.1', () => {
    const assignedPort = server.address().port;
    serverUrl = `http://127.0.0.1:${assignedPort}`;
    callback(serverUrl);
  });
}

// ============================================================================
// 5. 原生菜单与窗口管理
// ============================================================================
function setupMenu() {
  const isMac = process.platform === 'darwin';
  const displayName = (ACTIVE_APP_META && ACTIVE_APP_META.productName) || DESKTOP_CONFIG.productName || app.name || 'Everything';

  const sendMenuAction = (action) => {
    const focused = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (focused && !focused.isDestroyed()) {
      focused.webContents.send('desktop:menu-action', action);
    }
  };

  const template = [
    ...(isMac ? [{
      label: displayName,
      submenu: [
        { role: 'about', label: `关于 ${displayName}` },
        { type: 'separator' },
        {
          label: 'AI 大模型设置...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-ai-settings')
        },
        {
          label: '数据存储目录设置...',
          click: () => sendMenuAction('open-storage-settings')
        },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${displayName}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${displayName}` }
      ]
    }] : []),
    {
      label: '文件',
      submenu: [
        {
          label: '打开文件...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const focused = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
            const result = await dialog.showOpenDialog(focused || undefined, {
              properties: ['openFile', 'multiSelections']
            });
            if (!result.canceled && result.filePaths.length > 0) {
              handleOpenFilePaths(result.filePaths);
            }
          }
        },
        { type: 'separator' },
        ...(DESKTOP_CONFIG.mode === 'all-in-one' ? [{
          label: '打开软件中心主页',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: () => {
            const portal = findWindowByAppId(null);
            if (portal) {
              portal.win.focus();
            } else {
              createWindow({ appId: null });
            }
          }
        }, { type: 'separator' }] : []),
        {
          label: '保存',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuAction('save')
        },
        {
          label: '另存为...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuAction('save-as')
        },
        ...(isMac ? [] : [
          { type: 'separator' },
          {
            label: 'AI 大模型设置...',
            accelerator: 'CmdOrCtrl+,',
            click: () => sendMenuAction('open-ai-settings')
          },
          {
            label: '数据存储目录设置...',
            click: () => sendMenuAction('open-storage-settings')
          },
          { type: 'separator' },
          { role: 'quit', label: '退出' }
        ])
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '切换开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front', label: '前置全部窗口' }
        ] : [
          { role: 'close', label: '关闭' }
        ])
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function resolveWindowIcon(appId) {
  const candidates = [];
  if (appId && DESKTOP_CONFIG.mode === 'all-in-one') {
    candidates.push(
      path.join(__dirname, 'dist', 'app', appId, 'icon-512.png'),
      path.join(__dirname, 'dist', 'app', appId, 'icon-128.png'),
      path.join(__dirname, 'dist', 'app', appId, 'icon.png')
    );
  }
  candidates.push(path.join(__dirname, 'icon.png'));
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function createWindow({ appId = null, initialTokens = [] } = {}) {
  const appMeta = (appId && DESKTOP_CONFIG.apps && DESKTOP_CONFIG.apps[appId]) || null;
  const windowTitle = appMeta
    ? appMeta.productName
    : (DESKTOP_CONFIG.productName || 'Everything');

  const iconPath = resolveWindowIcon(appId);
  const win = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: windowTitle,
    ...(iconPath ? { icon: iconPath } : {}),
    titleBarStyle: 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  const effectiveAppId = DESKTOP_CONFIG.mode === 'all-in-one' ? appId : (DESKTOP_CONFIG.appName || null);
  const wcId = win.webContents.id;
  const meta = {
    win,
    appId: effectiveAppId,
    ready: false,
    pendingTokens: [...initialTokens]
  };
  windowRegistry.set(wcId, meta);

  const targetUrl = (DESKTOP_CONFIG.mode === 'all-in-one' && appId)
    ? `${serverUrl}/app/${appId}/`
    : `${serverUrl}/`;

  win.loadURL(targetUrl);

  win.once('ready-to-show', () => {
    win.show();
  });

  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  }, 1200);

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('页面加载异常:', errorCode, errorDescription);
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    windowRegistry.delete(wcId);
  });

  return meta;
}

// ============================================================================
// 6. IPC 处理器 (受控本地文件读写与多窗口唤醒)
// ============================================================================
function setupIpc() {
  const aiSettingsPath = path.join(SUITE_BASE_DATA_DIR, 'ai-settings.json');
  const storageConfigPath = path.join(SUITE_BASE_DATA_DIR, 'storage-config.json');
  const activeAiRequests = new Map();

  function getDefaultDataDir() {
    try {
      return path.join(app.getPath('documents'), 'EverythingData');
    } catch {
      return path.join(SUITE_BASE_DATA_DIR, 'data');
    }
  }

  function getDataDir() {
    let dir = getDefaultDataDir();
    try {
      if (fs.existsSync(storageConfigPath)) {
        const cfg = JSON.parse(fs.readFileSync(storageConfigPath, 'utf8'));
        if (cfg && typeof cfg.dataDir === 'string' && cfg.dataDir.trim()) {
          dir = path.resolve(cfg.dataDir.trim());
        }
      }
    } catch (e) {
      console.error('Failed to read storage-config.json:', e.message);
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.error('Failed to ensure dataDir:', dir, e.message);
    }
    return dir;
  }

  function getLocalStorageFilePath() {
    return path.join(getDataDir(), 'localstorage.json');
  }

  function readLocalStorageDisk() {
    const filePath = getLocalStorageFilePath();
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (e) {
      console.error('Failed to read localstorage.json:', e.message);
    }
    return {};
  }

  function writeLocalStorageDisk(mapObj) {
    const filePath = getLocalStorageFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(mapObj, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  function sanitizeAccountId(accountId) {
    const clean = String(accountId || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
    return clean || 'default';
  }

  function getAccountFsRoot(accountId) {
    const root = path.resolve(path.join(getDataDir(), 'accounts', sanitizeAccountId(accountId), 'fs'));
    fs.mkdirSync(root, { recursive: true });
    return root;
  }

  function resolveAccountFsPath(accountId, relPath) {
    const root = getAccountFsRoot(accountId);
    const cleaned = String(relPath || '').replace(/^\/+/, '');
    const target = path.resolve(root, cleaned);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error('Invalid path outside storage root');
    }
    return { root, target, cleaned };
  }

  ipcMain.handle('desktop:get-storage-settings', async () => ({
    dataDir: getDataDir(),
    defaultDataDir: getDefaultDataDir()
  }));

  ipcMain.handle('desktop:open-data-dir', async () => {
    const dir = getDataDir();
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle('desktop:select-data-dir', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const oldDir = getDataDir();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: '选择本地数据存储目录',
      defaultPath: oldDir,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true, dataDir: oldDir };
    }
    const newDir = path.resolve(result.filePaths[0]);
    if (newDir !== oldDir) {
      try {
        const oldLs = path.join(oldDir, 'localstorage.json');
        const newLs = path.join(newDir, 'localstorage.json');
        if (fs.existsSync(oldLs) && !fs.existsSync(newLs)) {
          fs.copyFileSync(oldLs, newLs);
        }
        const oldAcc = path.join(oldDir, 'accounts');
        const newAcc = path.join(newDir, 'accounts');
        if (fs.existsSync(oldAcc)) {
          fs.cpSync(oldAcc, newAcc, { recursive: true, force: false });
        }
      } catch (e) {
        console.error('Data migration warning:', e.message);
      }
      fs.mkdirSync(SUITE_BASE_DATA_DIR, { recursive: true });
      fs.writeFileSync(storageConfigPath, JSON.stringify({ dataDir: newDir }, null, 2), 'utf8');
    }
    return { canceled: false, dataDir: newDir, changed: newDir !== oldDir };
  });

  ipcMain.on('desktop:ls-load-sync', (event) => {
    event.returnValue = {
      dataDir: getDataDir(),
      entries: readLocalStorageDisk()
    };
  });

  ipcMain.on('desktop:ls-set-sync', (event, key, value) => {
    try {
      const data = readLocalStorageDisk();
      data[String(key)] = String(value);
      writeLocalStorageDisk(data);
      event.returnValue = true;
    } catch (e) {
      console.error('ls-set-sync error:', e.message);
      event.returnValue = false;
    }
  });

  ipcMain.on('desktop:ls-remove-sync', (event, key) => {
    try {
      const data = readLocalStorageDisk();
      delete data[String(key)];
      writeLocalStorageDisk(data);
      event.returnValue = true;
    } catch (e) {
      console.error('ls-remove-sync error:', e.message);
      event.returnValue = false;
    }
  });

  ipcMain.on('desktop:ls-clear-sync', (event) => {
    try {
      writeLocalStorageDisk({});
      event.returnValue = true;
    } catch (e) {
      console.error('ls-clear-sync error:', e.message);
      event.returnValue = false;
    }
  });

  ipcMain.handle('desktop:fs-write', async (_event, accountId, relPath, data) => {
    const { target, cleaned } = resolveAccountFsPath(accountId, relPath);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const buf = Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    await fs.promises.writeFile(target, buf);
    const st = await fs.promises.stat(target);
    return {
      name: path.basename(target),
      path: cleaned,
      size: st.size,
      mtime: st.mtimeMs
    };
  });

  ipcMain.handle('desktop:fs-read', async (_event, accountId, relPath) => {
    const { target } = resolveAccountFsPath(accountId, relPath);
    const buf = await fs.promises.readFile(target);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });

  ipcMain.handle('desktop:fs-stat', async (_event, accountId, relPath) => {
    const { target } = resolveAccountFsPath(accountId, relPath);
    const st = await fs.promises.stat(target);
    return {
      isFile: st.isFile(),
      isDirectory: st.isDirectory(),
      size: st.size,
      mtime: st.mtimeMs
    };
  });

  ipcMain.handle('desktop:fs-readdir', async (_event, accountId, relDir) => {
    const { root, target } = resolveAccountFsPath(accountId, relDir);
    if (!fs.existsSync(target)) return [];
    const results = [];
    async function walk(dir) {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const st = await fs.promises.stat(full);
          results.push({
            name: entry.name,
            path: rel,
            is_dir: false,
            isDir: false,
            size: st.size,
            modified: st.mtimeMs,
            mtime: st.mtimeMs
          });
        }
      }
    }
    const st = await fs.promises.stat(target);
    if (st.isDirectory()) {
      await walk(target);
    }
    return results;
  });

  ipcMain.handle('desktop:fs-delete', async (_event, accountId, relPath) => {
    const { target } = resolveAccountFsPath(accountId, relPath);
    if (!fs.existsSync(target)) return false;
    await fs.promises.rm(target, { recursive: true, force: true });
    return true;
  });

  ipcMain.handle('desktop:fs-mkdir', async (_event, accountId, relPath) => {
    const { target } = resolveAccountFsPath(accountId, relPath);
    await fs.promises.mkdir(target, { recursive: true });
    return true;
  });

  ipcMain.handle('desktop:fs-rename', async (_event, accountId, oldRelPath, newRelPath) => {
    const { target: oldTarget } = resolveAccountFsPath(accountId, oldRelPath);
    const { target: newTarget } = resolveAccountFsPath(accountId, newRelPath);
    await fs.promises.mkdir(path.dirname(newTarget), { recursive: true });
    await fs.promises.rename(oldTarget, newTarget);
    return true;
  });

  ipcMain.handle('desktop:get-app-info', (event) => {
    const meta = windowRegistry.get(event.sender.id);
    const appMeta = (meta?.appId && DESKTOP_CONFIG.apps?.[meta.appId]) || ACTIVE_APP_META;
    return {
      mode: DESKTOP_CONFIG.mode,
      appName: meta?.appId || DESKTOP_CONFIG.appName,
      productName: appMeta?.productName || DESKTOP_CONFIG.productName,
      platform: process.platform
    };
  });

  ipcMain.handle('desktop:get-ai-settings', async () => {
    try {
      if (fs.existsSync(aiSettingsPath)) {
        return JSON.parse(await fs.promises.readFile(aiSettingsPath, 'utf8'));
      }
    } catch (e) {
      console.error('Failed to read ai-settings.json:', e.message);
    }
    return null;
  });

  ipcMain.handle('desktop:save-ai-settings', async (_event, settings) => {
    await fs.promises.mkdir(SUITE_BASE_DATA_DIR, { recursive: true });
    await fs.promises.writeFile(aiSettingsPath, JSON.stringify(settings || {}, null, 2), 'utf8');
    return true;
  });

  ipcMain.on('desktop:ai-chat-abort', (_event, requestId) => {
    const ctrl = activeAiRequests.get(requestId);
    if (ctrl) {
      try { ctrl.abort(); } catch {}
      activeAiRequests.delete(requestId);
    }
  });

  ipcMain.handle('desktop:ai-chat-start', async (event, payload = {}) => {
    const { requestId, url, headers = {}, body = '', stream = false } = payload;
    const controller = new AbortController();
    if (requestId) activeAiRequests.set(requestId, controller);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
        signal: controller.signal
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, error: errText || `HTTP ${resp.status}` };
      }
      if (!stream) {
        const data = await resp.json();
        return { ok: true, status: resp.status, data };
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            if (chunk && !event.sender.isDestroyed()) {
              event.sender.send('desktop:ai-chat-event', { requestId, type: 'chunk', chunk });
            }
          }
          if (!event.sender.isDestroyed()) {
            event.sender.send('desktop:ai-chat-event', { requestId, type: 'done' });
          }
        } catch (err) {
          if (!event.sender.isDestroyed()) {
            event.sender.send('desktop:ai-chat-event', {
              requestId,
              type: 'error',
              error: err?.name === 'AbortError' ? 'ABORTED' : (err?.message || String(err))
            });
          }
        } finally {
          if (requestId) activeAiRequests.delete(requestId);
        }
      })();
      return { ok: true, status: resp.status, streaming: true };
    } catch (err) {
      if (requestId) activeAiRequests.delete(requestId);
      return {
        ok: false,
        status: 0,
        error: err?.name === 'AbortError' ? 'ABORTED' : (err?.message || String(err))
      };
    }
  });

  ipcMain.on('desktop:renderer-ready', (event) => {
    const meta = windowRegistry.get(event.sender.id);
    if (!meta) return;
    meta.ready = true;
    if (meta.pendingTokens.length > 0) {
      const tokens = meta.pendingTokens.splice(0, meta.pendingTokens.length);
      dispatchFilesToWindow(meta, tokens);
    }
  });

  ipcMain.handle('desktop:read-host-file', async (_event, token) => {
    const entry = authorizedFiles.get(token);
    if (!entry) throw new Error('Unauthorized or unknown host file token');
    const buf = await fs.promises.readFile(entry.path);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });

  ipcMain.handle('desktop:write-host-file', async (_event, token, data) => {
    const entry = authorizedFiles.get(token);
    if (!entry) throw new Error('Unauthorized or unknown host file token');
    if (!entry.writable) throw new Error('Host file is read-only');
    const buf = Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    await fs.promises.writeFile(entry.path, buf);
    const stat = await fs.promises.stat(entry.path);
    entry.size = stat.size;
    entry.mtime = stat.mtimeMs;
    return serializeDescriptor(entry);
  });

  ipcMain.handle('desktop:stat-host-file', async (_event, token) => {
    const entry = authorizedFiles.get(token);
    if (!entry) throw new Error('Unauthorized or unknown host file token');
    const stat = await fs.promises.stat(entry.path);
    entry.size = stat.size;
    entry.mtime = stat.mtimeMs;
    return serializeDescriptor(entry);
  });

  ipcMain.handle('desktop:show-open-dialog', async (event, options = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const props = ['openFile'];
    if (options.multiple) props.push('multiSelections');
    const result = await dialog.showOpenDialog(win || undefined, {
      properties: props,
      filters: Array.isArray(options.filters) ? options.filters : undefined
    });
    if (result.canceled) return [];
    return result.filePaths
      .map((fp) => registerHostFile(fp, true))
      .filter(Boolean)
      .map(serializeDescriptor);
  });

  ipcMain.handle('desktop:show-save-dialog', async (event, options = {}) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showSaveDialog(win || undefined, {
      defaultPath: options.suggestedName || undefined,
      filters: Array.isArray(options.filters) ? options.filters : undefined
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    const targetPath = path.resolve(result.filePath);
    if (!fs.existsSync(targetPath)) {
      await fs.promises.writeFile(targetPath, Buffer.alloc(0));
    }
    const desc = registerHostFile(targetPath, true);
    return {
      canceled: false,
      ...(desc ? serializeDescriptor(desc) : { name: path.basename(targetPath), hostPath: targetPath })
    };
  });

  ipcMain.handle('desktop:open-app-window', (_event, appId, fileTokens = []) => {
    if (!appId) return false;
    const existing = findWindowByAppId(appId);
    if (existing) {
      if (existing.win.isMinimized()) existing.win.restore();
      existing.win.focus();
      if (Array.isArray(fileTokens) && fileTokens.length > 0) {
        dispatchFilesToWindow(existing, fileTokens);
      }
      return true;
    }
    createWindow({ appId, initialTokens: Array.isArray(fileTokens) ? fileTokens : [] });
    return true;
  });
}

// ============================================================================
// 7. OS 生命周期与文件关联事件监听
// ============================================================================
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (!isAppReady) {
    preReadyFiles.push(filePath);
  } else {
    handleOpenFilePaths([filePath]);
  }
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  if (!isAppReady) {
    preReadyUrls.push(url);
  } else {
    handleDeepLink(url);
  }
});

app.on('second-instance', (_event, commandLine) => {
  const { appId, files, urls } = extractArgsFilesAndUrls(commandLine.slice(1));
  if (files.length > 0) {
    handleOpenFilePaths(files, appId);
  } else if (urls.length > 0) {
    urls.forEach(handleDeepLink);
  } else if (appId && DESKTOP_CONFIG.mode === 'all-in-one') {
    const existing = findWindowByAppId(appId);
    if (existing && !existing.win.isDestroyed()) {
      if (existing.win.isMinimized()) existing.win.restore();
      existing.win.focus();
    } else {
      createWindow({ appId });
    }
  } else {
    const first = windowRegistry.values().next().value;
    if (first && !first.win.isDestroyed()) {
      if (first.win.isMinimized()) first.win.restore();
      first.win.focus();
    }
  }
});

app.whenReady().then(() => {
  isAppReady = true;
  if (process.platform === 'darwin' && app.dock && LAUNCH_APP_ID) {
    const dockIcon = resolveWindowIcon(LAUNCH_APP_ID);
    if (dockIcon) {
      try { app.dock.setIcon(dockIcon); } catch (e) { console.error('dock.setIcon error:', e.message); }
    }
  }
  if (DESKTOP_CONFIG.mode === 'all-in-one' && !LAUNCH_APP_ID) {
    app.setAsDefaultProtocolClient('everything');
  }
  setupIpc();
  setupMenu();

  const { appId: argvAppId, files: argvFiles, urls: argvUrls } = extractArgsFilesAndUrls(process.argv.slice(1));
  const initialFiles = [...preReadyFiles, ...argvFiles];
  const initialUrls = [...preReadyUrls, ...argvUrls];

  startLocalServer(() => {
    if (initialFiles.length > 0) {
      handleOpenFilePaths(initialFiles, argvAppId);
    } else if (initialUrls.length > 0) {
      initialUrls.forEach(handleDeepLink);
    } else if (argvAppId && DESKTOP_CONFIG.mode === 'all-in-one') {
      createWindow({ appId: argvAppId });
    } else {
      createWindow({ appId: null });
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (serverUrl) {
        createWindow({ appId: null });
      } else {
        startLocalServer(() => createWindow({ appId: null }));
      }
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (server) server.close();
    app.quit();
  }
});

app.on('before-quit', () => {
  if (server) server.close();
});
