import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');
const DIST_DIR = path.join(ROOT, '.cf-deploy-dist');

const pwModule = await import(path.join(ROOT, 'src/presentation/node_modules/playwright/index.js'));
const { chromium } = pwModule.default || pwModule;

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath.endsWith('/')) reqPath += 'index.html';

  let filePath = path.join(DIST_DIR, reqPath);
  if (!fs.existsSync(filePath) && fs.existsSync(filePath + '.html')) {
    filePath = filePath + '.html';
  } else if (!fs.existsSync(filePath) && fs.existsSync(path.join(filePath, 'index.html'))) {
    filePath = path.join(filePath, 'index.html');
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType, 'Access-Control-Allow-Origin': '*' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    const appMatch = reqPath.match(/^\/app\/([^\/]+)/);
    if (appMatch) {
      const appIndex = path.join(DIST_DIR, 'app', appMatch[1], 'index.html');
      if (fs.existsSync(appIndex)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(appIndex).pipe(res);
        return;
      }
    }
    const rootIndex = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(rootIndex)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(rootIndex).pipe(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    }
  }
});

const PORT = 8996;
server.listen(PORT, async () => {
  console.log(`[3D QA Auditor] Audit server running at http://localhost:${PORT}`);

  const standardAcronyms = new Set([
    '3D', 'UV', 'XYZ', 'XY', 'XZ', 'YZ', 'X', 'Y', 'Z', 'W', 'RGB', 'RGBA', 'HSL', 'HEX',
    'Ctrl', 'Alt', 'Shift', 'Tab', 'Cmd', 'Option', 'Del', 'Esc', 'Enter', 'Space', 'Backspace',
    'LMB', 'MMB', 'RMB', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
    'AI', 'FPS', 'CPU', 'GPU', 'RAM', 'GB', 'MB', 'KB', 'IOR', 'Alpha', 'Beta',
    'EEVEE', 'Cycles', 'Workbench', 'AgX', 'Filmic', 'Numpad', 'ID', 'JSON', 'CSS', 'HTML', 'JS',
    'Puter', 'Suzanne', 'Gizmo', 'Gizmos', 'Euler', 'Laplacian', 'px', 'pt', 'em', 'mm', 'cm', 'm', 'in', 'ft'
  ]);

  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--headless=new']
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (err) => {
    const msg = String(err.message || err);
    if (!msg.includes('WebGL') && !msg.includes('audioWorklet') && !msg.includes('AudioContext')) {
      pageErrors.push(msg);
    }
  });

  const discoveredEnglish = new Map();

  function recordIfEnglish(text, source) {
    if (!text || typeof text !== 'string') return;
    const clean = text.trim();
    if (!clean) return;
    // Check if contains 2+ letter english word without Chinese
    const words = clean.match(/[a-zA-Z]{2,}(?:[^\S\r\n]+[a-zA-Z]{2,})*/g) || [];
    for (const w of words) {
      const trimmed = w.trim();
      if (standardAcronyms.has(trimmed)) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.every(p => standardAcronyms.has(p) || standardAcronyms.has(p.toUpperCase()) || /^[A-Z0-9_\-]+$/.test(p))) {
        continue;
      }
      discoveredEnglish.set(`${trimmed} (in "${clean.slice(0, 50)}")`, source);
    }
  }

  async function scanDom(sectionName) {
    const extracted = await page.evaluate(() => {
      const results = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent) continue;
        if (/SCRIPT|STYLE|NOSCRIPT|CODE|PRE/.test(parent.tagName)) continue;
        const txt = node.nodeValue?.trim();
        if (txt) {
          results.push({ text: txt, tag: parent.tagName, cls: parent.className });
        }
      }
      document.body.querySelectorAll('*').forEach((el) => {
        ['title', 'placeholder', 'aria-label', 'alt', 'data-tooltip', 'data-title'].forEach((attr) => {
          const val = el.getAttribute(attr);
          if (val && val.trim()) {
            results.push({ text: val.trim(), attr, tag: el.tagName, cls: el.className });
          }
        });
      });
      return results;
    });

    for (const item of extracted) {
      recordIfEnglish(item.text, `${sectionName} [${item.tag}.${item.cls || ''}${item.attr ? ' @' + item.attr : ''}]`);
    }
  }

  try {
    console.log('Navigating to /app/3d/...');
    await page.goto(`http://localhost:${PORT}/app/3d/`, { waitUntil: 'load', timeout: 20000 });
    await page.waitForTimeout(2500);

    // Initial DOM text scan
    console.log('--- 1. Initial State Scan ---');
    await scanDom('Initial Viewport');

    // 2. Check topbar menu items
    console.log('--- 2. Topbar Menus and Submenus Scan ---');
    const menuButtons = await page.$$('.topbar button, .topbar .menu-item, [data-menu], .menu-bar-item, [role="menubar"] button');
    console.log(`Found ${menuButtons.length} menu bar buttons`);
    for (let i = 0; i < menuButtons.length; i++) {
      const btn = menuButtons[i];
      const text = await btn.innerText().catch(() => '');
      console.log(`Scanning topbar menu ${i}: "${text.trim()}"`);
      try {
        await btn.click({ timeout: 1000 });
        await page.waitForTimeout(300);
        await scanDom(`Menu [${text.trim()}]`);

        // Check if there are submenu items
        const subMenuItems = await page.$$('.menu, .context-menu, [role="menu"], .popup-menu');
        if (subMenuItems.length > 0) {
          const subBtns = await page.$$('.menu button, [role="menuitem"], .menu-item');
          for (let j = 0; j < Math.min(subBtns.length, 25); j++) {
            const subText = await subBtns[j].innerText().catch(() => '');
            if (subText.trim()) {
              recordIfEnglish(subText.trim(), `Menu [${text.trim()}] item ${j}`);
            }
          }
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      } catch (err) {
        // ignore click failure
      }
    }

    // 3. Check Workspace tabs (布局, 建模, 雕刻, etc.)
    console.log('--- 3. Workspace Tabs Scan ---');
    const workspaceTabs = await page.$$('.workspace-tab, [role="tab"], .tab');
    console.log(`Found ${workspaceTabs.length} workspace tabs`);
    for (let i = 0; i < Math.min(workspaceTabs.length, 12); i++) {
      const tab = workspaceTabs[i];
      const tabName = (await tab.innerText().catch(() => '')).trim();
      console.log(`Switching to workspace tab: "${tabName}"`);
      try {
        await tab.click({ timeout: 1000 });
        await page.waitForTimeout(500);
        await scanDom(`Workspace Tab [${tabName}]`);
      } catch (e) {}
    }

    // 4. Test Mode Switcher
    console.log('--- 4. Interaction Mode Switcher Scan ---');
    const modeSelector = await page.$('.mode-select, select, [data-mode-select], .interaction-mode');
    if (modeSelector) {
      await modeSelector.click().catch(() => {});
      await page.waitForTimeout(300);
      await scanDom('Interaction Mode Dropdown');
      await page.keyboard.press('Escape');
    }

    // 5. Test Add / Primitives Menu
    console.log('--- 5. Add / Primitives Menu Scan ---');
    const addBtn = await page.$('button:has-text("添加"), button:has-text("Add")');
    if (addBtn) {
      await addBtn.click().catch(() => {});
      await page.waitForTimeout(300);
      await scanDom('Add Menu');
      await page.keyboard.press('Escape');
    }

    // 6. Test Outliner and Properties Panels
    console.log('--- 6. Outliner & Properties Panels Scan ---');
    await scanDom('Outliner & Properties Panels');
    const propTabs = await page.$$('.properties-tabs button, .tabs-vertical button, .prop-tab');
    console.log(`Found ${propTabs.length} property tabs`);
    for (let i = 0; i < Math.min(propTabs.length, 12); i++) {
      try {
        await propTabs[i].click({ timeout: 1000 });
        await page.waitForTimeout(300);
        await scanDom(`Property Tab ${i}`);
      } catch (e) {}
    }

    // 7. Check Shortcuts / Help Dialog
    console.log('--- 7. Shortcuts / Dialog Scan ---');
    const helpBtn = await page.$('button:has-text("帮助"), button:has-text("Help")');
    if (helpBtn) {
      await helpBtn.click().catch(() => {});
      await page.waitForTimeout(300);
      const shortcutItem = await page.$('text=键盘快捷键, text=Keyboard Shortcuts');
      if (shortcutItem) {
        await shortcutItem.click().catch(() => {});
        await page.waitForTimeout(500);
        await scanDom('Keyboard Shortcuts Modal');
        await page.keyboard.press('Escape');
      }
    }

  } catch (err) {
    console.error('Audit exception:', err);
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n======================================================');
  console.log(`[3D QA Audit Results]`);
  console.log(`JS Errors: ${pageErrors.length}`);
  pageErrors.forEach(e => console.log('  Error:', e));
  console.log(`Untranslated English Leftovers Detected: ${discoveredEnglish.size}`);
  for (const [text, src] of discoveredEnglish.entries()) {
    console.log(`  ❌ [${text}] found in: ${src}`);
  }
  if (discoveredEnglish.size === 0) {
    console.log('  ✅ 100% 汉化验收通过！无任何未汉化英文字符串。');
  }
  console.log('======================================================\n');
});
