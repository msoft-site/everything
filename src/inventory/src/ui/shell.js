import { el, clear } from './dom.js';
import { icon } from './icons.js';
import { store } from '../lib/store.js';
import { onOrderQty, reorderAlerts } from '../lib/reorder.js';
import { demandRates } from '../lib/demand.js';
import { wipeSampleData } from '../lib/sample.js';
import { openOnboarding } from './onboarding.js';
import { openProductForm } from './productform.js';
import { initPalette, openPalette } from './palette.js';
import { confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { openModal } from './modal.js';
import { dashboardView } from '../views/dashboard.js';
import { productsView } from '../views/products.js';
import { reorderView } from '../views/reorder.js';
import { stocktakeView } from '../views/stocktake.js';
import { takeoutView } from '../views/takeout.js';
import { productView, productIdFromHash } from '../views/product.js';
import { historyView } from '../views/history.js';
import { reportsView } from '../views/reports.js';
import { suppliersView } from '../views/suppliers.js';
import { locationsView } from '../views/locations.js';
import { settingsView, confirmSignOut } from '../views/settings.js';

/**
 * Every route shows in the desktop sidebar. `tab: true` also earns a
 * slot in the mobile tab bar; the rest live behind its "更多" sheet, so
 * the bar keeps thumb-sized targets however many views we add.
 *
 * A route with `match` is a detail page: it isn't in either navigation
 * (it belongs to no menu — it belongs to an object), it claims the hash
 * itself, and it says which nav item should read as current while it's
 * open.
 */
const ROUTES = [
  { hash: '#/', label: '概览', icon: 'dashboard', view: dashboardView, tab: true },
  { hash: '#/products', label: '商品档案', icon: 'package', view: productsView, tab: true },
  { hash: '#/takeout', label: '出库领用', icon: 'packageMinus', view: takeoutView },
  { hash: '#/reorder', label: '补货采购', icon: 'cart', view: reorderView, tab: true },
  { hash: '#/stocktake', label: '库存盘点', icon: 'clipboard', view: stocktakeView },
  { hash: '#/history', label: '历史记录', icon: 'history', view: historyView, tab: true },
  { hash: '#/reports', label: '统计报表', icon: 'chart', view: reportsView },
  { hash: '#/locations', label: '库位管理', icon: 'pin', view: locationsView },
  { hash: '#/suppliers', label: '供应商', icon: 'truck', view: suppliersView },
  { hash: '#/settings', label: '设置', icon: 'gear', view: settingsView },
  /* The app's one deep-linkable object URL: the thing an owner
     bookmarks, and where a scanned code that resolves to a known
     product can land. */
  {
    hash: '#/product',
    label: '商品详情',
    icon: 'package',
    view: productView,
    detail: true,
    parent: '#/products',
    match: (hash) => !!productIdFromHash(hash),
    title: () => store.productById(productIdFromHash())?.name || '商品详情',
  },
];

export function mountShell(appRoot) {
  const sampleBanner = el('div');
  const viewWrap = el('div');
  /* tabindex -1: navigation moves focus here — see renderRoute. */
  const main = el('main.main', { id: 'main', tabindex: -1 }, sampleBanner, viewWrap);
  let currentView = null;

  /* Sample-data banner: always visible while exploring, one-tap wipe. */
  function renderSampleBanner() {
    clear(sampleBanner);
    if (!store.settings.sampleData) return;
    sampleBanner.append(el('div.main-inner', {}, el('div.sample-banner', {},
      el('span.sample-banner-ic', { html: icon('sparkle', 14, 2.2) }),
      el('span.grow', {}, '当前正在使用示例数据：您可以自由体验，这些数据不会影响您的真实库存'),
      el('button', {
        onclick: async () => {
          const ok = await confirmDialog({
            title: '重新开始？',
            message: '所有示例数据将被清空，您可以从零开始建立自己的真实库存档案。',
            confirmLabel: '清除示例数据',
          });
          if (!ok) return;
          try {
            await wipeSampleData(store);
          } catch (err) {
            console.error(err);
            toast('清除失败，请检查网络连接', { icon: 'wifiOff' });
            return;
          }
          openOnboarding();
        },
      }, '重新开始')
    )));
  }
  store.addEventListener('change', renderSampleBanner);
  renderSampleBanner();

  function routeFor(hash) {
    const clean = (hash || '#/').split('?')[0];
    return ROUTES.find((r) => (r.match ? r.match(clean) : r.hash === clean)) || ROUTES[0];
  }

  /** The nav item that should read as current for this route. */
  function navRouteFor(route) {
    return (route.parent && ROUTES.find((r) => r.hash === route.parent)) || route;
  }

  /* Attention badge on Reorder: products that are low or out and whose
     shortfall open orders don't already cover — the ones still needing
     a decision. Stocktake shows a dot while a count is in progress. */
  function navBadge(route) {
    if (route.hash === '#/stocktake') {
      if (!store.stocktake) return null;
      const label = '盘点进行中';
      return el('span.nav-badge', { role: 'img', 'aria-label': label, title: label }, '…');
    }
    if (route.hash === '#/takeout') {
      const n = store.takeout?.lines.length || 0;
      if (!store.takeout) return null;
      const label = n
        ? `出库篮中有 ${n} 项商品`
        : '已开启出库篮，尚未添加商品';
      return el('span.nav-badge', { role: 'img', 'aria-label': label, title: label },
        n ? (n > 99 ? '99+' : String(n)) : '…');
    }
    if (route.hash !== '#/reorder') return null;
    // Counted the way the Reorder page builds its list, options and
    // all: a badge that worked the number out for itself drifted from
    // the page — it counted kits, which you build rather than buy, and
    // ignored the coverage horizon the suggested quantities use.
    const n = reorderAlerts(store.products, {
      defaultLow: store.settings.defaultLowStock,
      incoming: onOrderQty(store.orders),
      rates: demandRates(store.activity).rates,
      coverageDays: store.settings.coverageDays,
    }).length;
    if (!n) return null;
    const label = `${n} 件商品需要补货`;
    return el('span.nav-badge', { role: 'img', 'aria-label': label, title: label },
      n > 99 ? '99+' : String(n));
  }

  /* Sidebar (desktop) */
  const username = store.user?.username || '本地用户';
  const isPuterApp = typeof puter !== 'undefined' && puter.env === 'app';
  const sidebarNav = el('div', { style: { display: 'contents' } });
  const isMac = /Mac|iP/.test(navigator.platform || '');
  const sidebar = el('nav.sidebar', { 'aria-label': '主导航' },
    el('div.brand', {},
      el('img', { src: './icon-192.png', width: 30, height: 30, alt: '' }),
      '库存管理'
    ),
    el('button.sidebar-search', {
      type: 'button',
      html: icon('search', 16, 2),
      onclick: () => openPalette(),
    },
      el('span.grow', {}, '快速搜索'),
      el('kbd', {}, isMac ? '⌘K' : 'Ctrl K')
    ),
    sidebarNav,
    el('div.sidebar-spacer'),
    el('button.btn.btn-primary.sidebar-add', {
      html: icon('plus', 17, 2.2),
      onclick: () => openProductForm(),
    }, ' 新建商品'),
    el('div.sidebar-user', {},
      el('span.user-avatar', {}, username.charAt(0).toUpperCase()),
      el('span.name', { title: username }, username),
      !isPuterApp && el('button.icon-btn', {
        html: icon('logout', 18, 2),
        'aria-label': '退出登录',
        title: '退出登录',
        onclick: confirmSignOut,
      })
    )
  );

  /* Tab bar (mobile) */
  const tabbar = el('nav.tabbar', { 'aria-label': '主导航' });

  function renderNav() {
    const active = navRouteFor(routeFor(location.hash));
    clear(sidebarNav);
    clear(tabbar);
    for (const r of ROUTES) {
      if (r.detail) continue;
      sidebarNav.append(el('a.nav-item', {
        href: r.hash,
        className: `nav-item${r === active ? ' active' : ''}`,
        html: icon(r.icon, 21, 1.8),
        'aria-current': r === active ? 'page' : null,
      }, el('span', {}, r.label), navBadge(r)));
      if (!r.tab) continue;
      tabbar.append(el('a.tab-item', {
        href: r.hash,
        className: `tab-item${r === active ? ' active' : ''}`,
        html: icon(r.icon, 22, 1.8),
        'aria-current': r === active ? 'page' : null,
      }, el('span', {}, r.label), navBadge(r)));
    }
    /* The palette is the mobile search: one tap from any view. */
    tabbar.append(el('button.tab-item', {
      type: 'button',
      html: icon('search', 22, 1.8),
      'aria-haspopup': 'dialog',
      onclick: () => openPalette(),
    }, el('span', {}, '搜索')));
    const overflow = ROUTES.filter((r) => !r.tab && !r.detail);
    if (!overflow.length) return;
    const inMore = overflow.includes(active);
    tabbar.append(el('button.tab-item', {
      type: 'button',
      className: `tab-item${inMore ? ' active' : ''}`,
      html: icon('more', 22, 1.8),
      'aria-haspopup': 'dialog',
      onclick: () => openMoreSheet(overflow, active),
    }, el('span', {}, '更多')));
  }

  /* Mobile overflow: the routes the tab bar has no room for. */
  function openMoreSheet(routes, active) {
    const content = el('div.item-list', {}, routes.map((r) => el('a.item-row', {
      href: r.hash,
      'aria-current': r === active ? 'page' : null,
      onclick: () => modal.close(),
    },
      el('span.item-ic', { className: `item-ic${r === active ? ' accent' : ''}`, html: icon(r.icon, 18) }),
      el('div.grow', {}, el('div.title', {}, r.label)),
      navBadge(r),
      el('span', { html: icon('chevR', 18), style: { color: 'var(--ink-3)' } })
    )));
    const modal = openModal({ title: '更多', content });
  }

  function renderRoute({ moveFocus = false } = {}) {
    renderNav();
    const route = routeFor(location.hash);
    /* The tab (and the screen reader's page announcement) names where
       the user is; the Overview keeps the app's plain name, and a detail
       page names the object it is showing. */
    const label = route.title ? route.title(location.hash) : route.label;
    document.title = route.hash === '#/' ? '库存管理' : `${label} | 库存管理`;
    currentView?.destroy?.();
    clear(viewWrap);
    currentView = route.view();
    viewWrap.append(currentView);
    window.scrollTo({ top: 0 });
    /* renderNav just rebuilt the link the user activated, so focus fell
       to <body>: a keyboard user would restart Tabbing from the top of
       the document, and nothing would announce that the view changed.
       Focus the freshly filled main region instead — only on real
       navigation; the initial mount must not steal focus. */
    if (moveFocus) main.focus({ preventScroll: true });
  }

  const fab = el('button.fab', {
    html: icon('plus', 26, 2.2),
    'aria-label': '新建商品',
    onclick: () => openProductForm(),
  });

  clear(appRoot);
  appRoot.append(el('div.shell', {}, sidebar, main), tabbar, fab);

  window.addEventListener('hashchange', () => renderRoute({ moveFocus: true }));
  renderRoute();
  initPalette();

  /* Badge counts follow the data: refresh (debounced) after any change. */
  let badgeTimer;
  store.addEventListener('change', () => {
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(renderNav, 300);
  });
}
