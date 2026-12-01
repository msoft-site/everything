#!/usr/bin/env node
/**
 * Reusable single-app QA audit tool (Static Source Scan + Playwright Full-View E2E).
 * Usage: node scripts/qa_audit_one_app.mjs <appName>
 */
import http from 'http';
import fs from 'fs';
import path from 'path';

const appName = process.argv[2];
if (!appName) {
  console.error('Usage: node scripts/qa_audit_one_app.mjs <appName>');
  process.exit(1);
}

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, '.cf-deploy-dist');
const APP_SRC = path.join(ROOT, 'src', appName);

// =========================================================================
// 1. Static Source Scan for likely untranslated UI English strings
// =========================================================================
const TECH_ALLOW = new Set([
  'ok','id','ids','uuid','url','urls','uri','http','https','api','apis','json','csv','tsv','pdf','xml','html','css','js','ts',
  'svg','png','jpg','jpeg','webp','gif','ico','ics','vcf','xlsx','xls','doc','docx','txt','md','zip','tar','gz',
  'sku','skus','upc','ean','isbn','qr','ssn','ein','tin','vat','gst','hst','pst','cny','rmb','usd','eur','gbp','cad','aud','jpy','hkd','sgd','chf','nzd','inr','brl','mxn','krw',
  'ip','ipv4','ipv6','dns','tls','ssl','ssh','smtp','imap','pop3','oauth','jwt','cors','csrf','xss','sql','nosql','kv','vfs','pwa','sw','dom','ui','ux','ai','ocr','llm','gpt','sla','okr','kpi','roi','arr','mrr','cac','ltv','nda','msa','sow','po','pos','crm','erp','hr','hvac','vin','vin#','mpg','km','mi','kg','lb','oz','ml','cm','mm','px','rem','em','ms','mb','kb','gb','tb','utc','gmt','cst','est','pst','iso','rfc','utc+8',
  'ctrl','cmd','alt','shift','esc','tab','enter','space','del','delete','backspace','home','end','pgup','pgdn',
  'safe','safes','c-corp','s-corp','llc','inc','ltd','corp','co','iso','nso','rsu','rsus','esop','409a','83(b)','sec','gaap','ifrs','ebitda','ipo','m&a','b2b','b2c','saas','q1','q2','q3','q4',
  'utf-8','base64','sha-256','md5','rgb','rgba','hsl','hex','dpi','fps','hz','khz','db','bpm','midi','wav','mp3','mp4','webm',
  'puter','everything','github','google','apple','macos','windows','linux','ios','android','chrome','firefox','safari','edge','slack','zoom','jira','zendesk','stripe','paypal','wechat','alipay'
]);

function isLikelyUiEnglish(str) {
  const s = str.trim();
  if (s.length < 3 || s.length > 140) return false;
  if (/[\u4e00-\u9fa5]/.test(s)) return false; // already has Chinese
  if (!/[A-Za-z]{2,}/.test(s)) return false;
  if (/^(https?:|mailto:|data:|blob:|\/|#|\.\.?\/|@|var\(|calc\(|rgb|hsl|M\d|L\d|C\d|Z$)/.test(s)) return false;
  if (/^[a-z0-9_.:/-]+$/.test(s)) return false; // snake_case / kebab-case / route / css class / file path
  if (/^[a-z]+[A-Z][a-zA-Z0-9]*$/.test(s)) return false; // camelCase identifier
  if (/^[A-Z][a-zA-Z0-9]*Error$/.test(s)) return false; // Error class name
  if (/^[A-Z0-9_]+$/.test(s) && s.length <= 16) return false; // CONSTANT_NAME or acronym
  if (/[{}[\]$\\=<>|^*~`]/.test(s)) return false;
  if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|application\/|text\/|image\/|audio\/|video\/|multipart\/)/.test(s)) return false;
  // Filter single allowed tech terms
  const words = s.toLowerCase().replace(/[^a-z0-9+#.-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.every(w => TECH_ALLOW.has(w) || /^\d+(\.\d+)?$/.test(w))) return false;
  // Require at least one capitalized word or 2+ words with spaces (typical UI copy)
  if (words.length === 1 && !/^[A-Z][a-z]{2,}/.test(s)) return false;
  return true;
}

function scanSourceFiles() {
  const findings = [];
  const srcRoot = path.join(APP_SRC, 'src');
  const files = [];
  if (fs.existsSync(path.join(APP_SRC, 'index.html'))) files.push(path.join(APP_SRC, 'index.html'));
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const fp = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (['node_modules', 'dist', 'tests', 'test', 'dev', 'styles', 'assets', 'icons'].includes(ent.name)) continue;
        walk(fp);
      } else if (/\.(js|ts|jsx|tsx|svelte|vue|html)$/.test(ent.name) && !ent.name.includes('icons')) {
        files.push(fp);
      }
    }
  }
  walk(srcRoot);

  const strRe = /'([^'\\\n]{3,140})'|"([^"\\\n]{3,140})"|>([^<>{}\n]{3,140})</g;
  for (const fp of files) {
    const rel = path.relative(ROOT, fp);
    const lines = fs.readFileSync(fp, 'utf8').split('\n');
    let inBlockComment = false;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      const trimmed = line.trim();
      if (inBlockComment) {
        if (trimmed.includes('*/')) inBlockComment = false;
        continue;
      }
      if (trimmed.startsWith('/*')) {
        if (!trimmed.includes('*/')) inBlockComment = true;
        continue;
      }
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('import ') || trimmed.startsWith('export {')) continue;
      // strip inline // comment outside quotes (rough)
      let m;
      strRe.lastIndex = 0;
      while ((m = strRe.exec(line)) !== null) {
        const val = m[1] || m[2] || m[3] || '';
        // Skip console.log / console.error / console.warn / throw new TypeError internal diagnostics? Keep user-facing errors!
        const before = line.slice(0, m.index);
        if (/console\.(log|warn|error|debug|info)\s*\($/.test(before.trim())) continue;
        if (/(querySelector|querySelectorAll|closest|matches|getElementById|getAttribute|setAttribute|classList|addEventListener|removeEventListener|createElement|createElementNS|Intl\.|fontFamily|font-family|font:|stroke|fill|viewBox|xmlns|DateTimeFormat|NumberFormat|toLocale)/.test(before.slice(-60))) continue;
        if (isLikelyUiEnglish(val)) {
          findings.push({ file: rel, line: i + 1, text: val.trim() });
        }
      }
    }
  }
  return findings;
}

// =========================================================================
// 2. Dynamic Playwright Real-Browser Full-View Audit
// =========================================================================
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};

const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath.endsWith('/')) reqPath += 'index.html';
  let filePath = path.join(DIST_DIR, reqPath);
  if (!fs.existsSync(filePath) && fs.existsSync(filePath + '.html')) filePath += '.html';
  if (!fs.existsSync(filePath) && fs.existsSync(path.join(filePath, 'index.html'))) filePath = path.join(filePath, 'index.html');
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    const appIndex = path.join(DIST_DIR, 'app', appName, 'index.html');
    if (reqPath.startsWith(`/app/${appName}`) && fs.existsSync(appIndex)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(appIndex).pipe(res);
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  }
});

async function runDynamicAudit() {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const pwModule = await import(path.join(ROOT, 'src/presentation/node_modules/playwright/index.js'));
  const { chromium } = pwModule.default || pwModule;
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu']
  });

  const consoleErrors = [];
  const pageErrors = [];
  const viewReports = [];
  let dockReport = null;
  let persistenceOk = true;

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error') {
        const t = m.text();
        if (!t.includes('favicon') && !t.includes('404')) consoleErrors.push(t);
      }
    });

    const extractVisibleEnglish = async (label) => {
      const data = await page.evaluate(() => {
        const raw = new Set();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          const p = n.parentElement;
          if (!p) continue;
          const tag = p.tagName.toLowerCase();
          if (['script','style','noscript','svg','path','code','pre'].includes(tag)) continue;
          const cs = window.getComputedStyle(p);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
          const t = n.textContent.trim();
          if (t) raw.add(t);
        }
        for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder], [title], [aria-label], option')) {
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          if (el.getAttribute('placeholder')) raw.add('placeholder:' + el.getAttribute('placeholder').trim());
          if (el.getAttribute('title')) raw.add('title:' + el.getAttribute('title').trim());
          if (el.getAttribute('aria-label')) raw.add('aria:' + el.getAttribute('aria-label').trim());
          if (el.tagName === 'OPTION' && el.textContent.trim()) raw.add('option:' + el.textContent.trim());
        }
        return { title: document.title, items: Array.from(raw) };
      });
      const eng = [];
      for (const item of data.items) {
        const pure = item.replace(/^(placeholder|title|aria|option):/, '');
        // Flag any pure-English string OR mixed English phrases with 2+ English words (ignoring tech allowlist)
        if (isLikelyUiEnglish(pure)) {
          eng.push(item);
        } else if (/[\u4e00-\u9fa5]/.test(pure)) {
          // Check for embedded multi-word English sentences inside Chinese strings
          const chunks = pure.match(/[A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){1,}/g) || [];
          for (const c of chunks) {
            if (isLikelyUiEnglish(c)) eng.push(`${item} [embedded: "${c}"]`);
          }
        }
      }
      if (isLikelyUiEnglish(data.title)) eng.push(`document.title:${data.title}`);
      viewReports.push({ view: label, title: data.title, englishCount: eng.length, english: eng.slice(0, 40) });
    };

    await page.goto(`http://127.0.0.1:${port}/app/${appName}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    await extractVisibleEnglish('initial');

    // Handle onboarding / sample data / create desk
    const sampleBtn = await page.$('button:has-text("示例数据"), button:has-text("使用示例"), button:has-text("体验示例"), button:has-text("加载示例")');
    if (sampleBtn) {
      await sampleBtn.click().catch(() => {});
      await page.waitForTimeout(2500);
      await extractVisibleEnglish('after_sample_data');
    } else if (appName === 'help-desk') {
      const inputs = await page.$$('input');
      if (inputs[0]) await inputs[0].fill('星河客服中心');
      if (inputs[1]) await inputs[1].fill('管理员');
      const submitBtn = await page.$('button[type="submit"], button.btn-primary');
      if (submitBtn) await submitBtn.click().catch(() => {});
      await page.waitForTimeout(2500);
      await extractVisibleEnglish('after_create_desk');
    } else {
      const skipBtn = await page.$('button:has-text("暂时跳过"), button:has-text("跳过"), button:has-text("开始使用")');
      if (skipBtn) {
        await skipBtn.click().catch(() => {});
        await page.waitForTimeout(1000);
      }
    }

    // Reload to verify persistence
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    const afterReloadText = await page.evaluate(() => document.body.innerText.slice(0, 400));
    if (afterReloadText.includes('Couldn’t load') || afterReloadText.includes("Couldn't load") || afterReloadText.includes('创建您的服务支持台') || afterReloadText.includes('无法加载')) {
      persistenceOk = false;
    }
    await extractVisibleEnglish('after_reload');

    // Inspect sidebar bottom dock
    dockReport = await page.evaluate(() => {
      const sidebar = document.querySelector('aside, nav.sidebar, .sidebar, nav.rail, .rail, .home-side, .home-nav');
      const dock = document.querySelector('.everything-sidebar-dock');
      const backNav = document.querySelector('.everything-native-back-nav');
      if (!dock) return { hasSidebar: !!sidebar, hasDock: false, hasBackNav: !!backNav };
      const btns = Array.from(dock.children).map(b => ({
        tag: b.tagName, title: b.title, text: b.textContent.trim(),
        w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height)
      }));
      const prev = dock.previousElementSibling;
      const gap = prev ? Math.round(dock.getBoundingClientRect().top - prev.getBoundingClientRect().bottom) : null;
      return { hasSidebar: !!sidebar, hasDock: true, hasBackNav: !!backNav, btns, gapFromPrev: gap };
    });

    // Click through all visible sidebar / nav links
    const navHrefs = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('aside a[href^="#"], nav a[href^="#"], .sidebar a[href^="#"], .rail a[href^="#"]'));
      const seen = new Set();
      const out = [];
      for (const a of links) {
        const href = a.getAttribute('href');
        if (!href || seen.has(href)) continue;
        seen.add(href);
        out.push({ href, label: (a.textContent || a.title || href).trim() });
      }
      return out.slice(0, 18);
    });

    for (const item of navHrefs) {
      await page.evaluate((h) => { location.hash = h; }, item.href);
      await page.waitForTimeout(700);
      await extractVisibleEnglish(`route:${item.href}(${item.label})`);
    }

    // Try clicking docked settings icon if present
    const settingsIcon = await page.$('.everything-dock-settings-btn');
    if (settingsIcon) {
      await settingsIcon.click().catch(() => {});
      await page.waitForTimeout(700);
      await extractVisibleEnglish('docked_settings');
    }

    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }

  return { consoleErrors, pageErrors, persistenceOk, dockReport, viewReports };
}

const staticFindings = scanSourceFiles();
const dynamic = await runDynamicAudit();

console.log(JSON.stringify({
  app: appName,
  staticFindingsCount: staticFindings.length,
  staticFindingsSample: staticFindings.slice(0, 80),
  dynamic
}, null, 2));
