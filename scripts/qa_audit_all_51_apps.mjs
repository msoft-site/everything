import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.join(__dirname, '..');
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
  '.woff': 'font/woff',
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
    res.writeHead(200, {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*'
    });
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
    res.writeHead(404);
    res.end('Not found: ' + reqPath);
  }
});

await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
console.log(`QA Verification Server listening on port ${port}`);

const browser = await chromium.launch({
  headless: true,
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--headless=new']
});

const allApps = fs.readdirSync(path.join(ROOT, 'src')).filter(f => {
  const p = path.join(ROOT, 'src', f);
  return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'package.json'));
}).sort();

console.log(`Starting Independent QA Localization Audit across ${allApps.length} applications...`);

const auditResults = [];

for (let i = 0; i < allApps.length; i++) {
  const app = allApps[i];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  
  const consoleErrors = [];
  page.on('pageerror', err => consoleErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('favicon') && !txt.includes('404')) {
        consoleErrors.push(txt);
      }
    }
  });

  try {
    await page.goto(`http://127.0.0.1:${port}/app/${app}/`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForSelector('.everything-native-back-nav', { timeout: 6000 });
    } catch(e) {}
    await page.waitForTimeout(1000);

    const stats = await page.evaluate(() => {
      // 1. Check native nav
      const nav = document.querySelector('.everything-native-back-nav');
      const floatingBtn = document.querySelector('#everything-back-home');

      // 2. Scan all visible text nodes and placeholder / aria-label
      let totalNodes = 0;
      let chineseNodes = 0;
      let rawEnglishWords = [];

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
          if (!node.textContent || !node.textContent.trim()) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg' || tag === 'path') return NodeFilter.FILTER_REJECT;
          const style = window.getComputedStyle(parent);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let currentNode;
      while (currentNode = walker.nextNode()) {
        const text = currentNode.textContent.trim();
        // Ignore single symbols, numbers, punctuation, file extensions
        if (/^[\d\s\-_.,/\\()%$#@!+*&^~`|:;'"?><=[\]{}]+$/.test(text)) continue;
        if (/^(v\d+|\d+px|\d+kb|\d+mb|\d+gb|\d+s|\d+ms|ok|id)$/i.test(text)) continue;
        
        totalNodes++;
        if (/[\u4e00-\u9fa5]/.test(text)) {
          chineseNodes++;
        } else if (/^[a-zA-Z\s]{3,}$/.test(text)) {
          rawEnglishWords.push(text.slice(0, 40));
        }
      }

      // Check inputs placeholder
      const inputs = Array.from(document.querySelectorAll('input[placeholder], textarea[placeholder]'));
      for (const inp of inputs) {
        const ph = inp.getAttribute('placeholder')?.trim();
        if (ph && !/^[\d\s\-_.,]+$/.test(ph)) {
          totalNodes++;
          if (/[\u4e00-\u9fa5]/.test(ph)) {
            chineseNodes++;
          } else if (/^[a-zA-Z\s]{3,}$/.test(ph)) {
            rawEnglishWords.push(ph.slice(0, 40));
          }
        }
      }

      const l10nRate = totalNodes === 0 ? 100 : Math.round((chineseNodes / totalNodes) * 100);

      return {
        hasNativeNav: !!nav,
        navTag: nav?.tagName,
        navParentClass: nav?.parentElement?.className || nav?.parentElement?.tagName,
        hasFloatingBtn: !!floatingBtn,
        totalNodes,
        chineseNodes,
        rawEnglishWords: rawEnglishWords.slice(0, 10),
        l10nRate
      };
    });

    const passed = stats.hasNativeNav && !stats.hasFloatingBtn && stats.l10nRate >= 98 && consoleErrors.length === 0;

    auditResults.push({
      app,
      index: i + 1,
      passed,
      l10nRate: stats.l10nRate,
      chineseNodes: stats.chineseNodes,
      totalNodes: stats.totalNodes,
      hasNativeNav: stats.hasNativeNav,
      hasFloatingBtn: stats.hasFloatingBtn,
      consoleErrorsCount: consoleErrors.length,
      sampleEnglish: stats.rawEnglishWords
    });

    console.log(`[${i + 1}/${allApps.length}] ${app.padEnd(20)}: ${passed ? '✅ PASS' : '⚠️ CHECK'} (汉化率: ${stats.l10nRate}%, 原生导航: ${stats.hasNativeNav ? 'YES' : 'NO'}, 悬浮按钮: ${stats.hasFloatingBtn ? 'FAIL' : 'CLEAN'}, 错误: ${consoleErrors.length})`);
  } catch (err) {
    console.error(`[${i + 1}/${allApps.length}] ${app.padEnd(20)}: ❌ ERROR: ${err.message}`);
    auditResults.push({
      app,
      index: i + 1,
      passed: false,
      error: err.message
    });
  } finally {
    await page.close();
    await context.close();
  }
}

await browser.close();
server.close();

fs.writeFileSync(path.join(ROOT, 'audit_all_51_results.json'), JSON.stringify(auditResults, null, 2), 'utf8');

const passCount = auditResults.filter(r => r.passed).length;
console.log(`\n==================================================`);
console.log(`Audit Complete! Passed: ${passCount} / ${allApps.length}`);
console.log(`Results saved to audit_all_51_results.json`);
console.log(`==================================================\n`);
