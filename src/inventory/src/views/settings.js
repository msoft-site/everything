import { el, clear, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store } from '../lib/store.js';
import { pendingWrites, releaseAccount } from '../lib/cloud.js';
import { applyTheme } from '../ui/theme.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { openImporter } from '../ui/importer.js';
import { CURRENCIES } from '../lib/currencies.js';
import { sortProducts } from '../lib/inventory.js';
import { productsToCSV } from '../lib/csv.js';
import { buildBackup, backupFilename, validateBackup, describeBackup } from '../lib/backup.js';
import { downloadFile, formatQty, dateStamp, timeAgo } from '../lib/util.js';
import { DEFAULT_SAFETY_DAYS } from '../lib/demand.js';

const THEMES = [
  { key: 'system', label: '跟随系统', icon: 'monitor' },
  { key: 'light', label: '浅色', icon: 'sun' },
  { key: 'dark', label: '深色', icon: 'moon' },
];

const SNAPSHOT_REASONS = {
  erase: '清空数据前自动备份',
  import: 'CSV 导入前自动备份',
  restore: '恢复备份前自动备份',
  stocktake: '提交盘点前自动备份',
  takeout: '提交出库前自动备份',
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

async function saveSettings(patch, okMessage = '') {
  try {
    await store.updateSettings(patch);
    if (okMessage) toast(okMessage);
    return true;
  } catch (err) {
    console.error(err);
    toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    return false;
  }
}

export async function confirmSignOut() {
  const unsynced = pendingWrites();
  const ok = await confirmDialog({
    title: '确认退出登录？',
    message: unsynced
      ? `当前有 ${unsynced} 项变更尚未同步，现在退出登录将导致这些离线变更丢失；已同步的数据均会安全保留。`
      : '您的库存数据已安全保存在您的账户中，下次登录即可继续使用。',
    confirmLabel: '退出登录',
    danger: unsynced > 0,
  });
  if (!ok) return;
  // Let sign-out finish before reloading, or the reload can cut off the
  // session teardown and come back still signed in.
  try { await puter.auth.signOut(); } catch {}
  // The mirror and queue hold this account's data; the next person on
  // this browser must not browse it or replay it into their account.
  await releaseAccount().catch(() => {});
  location.reload();
}

export function settingsView() {
  const root = el('div.main-inner');
  renderInto(root);
  return root;
}

function renderInto(root) {
  clear(root);
  const s = store.settings;

  /* The export row and the snapshot row show live data; update them in
     place so the rest of the form never re-renders under the user (no
     focus loss). */
  const exportSubText = () => {
    const n = store.products.length;
    return `共 ${formatQty(n)} 件商品，支持重新导入`;
  };
  const exportCount = el('span', {}, exportSubText());
  const backupList = el('div.settings-list');
  const onChange = () => {
    exportCount.textContent = exportSubText();
    renderBackupList();
  };
  store.addEventListener('change', onChange);
  root.destroy = () => store.removeEventListener('change', onChange);

  root.append(el('div.view-head', {},
    el('div', {},
      el('h1.view-title', {}, '设置'),
      el('p.view-sub', {}, '外观偏好、库存参数、数据备份与账户管理')
    )
  ));

  root.append(el('section', {},
    el('h2.section-title', {}, '帮助与资源'),
    el('div.row', {},
      el('a', { href: '/docs/', target: '_blank', rel: 'noopener' }, '使用文档'),
      el('a', { href: '/guides/', target: '_blank', rel: 'noopener' }, '实战指南')
    )
  ));

  /* Appearance */
  const themeSeg = el('div.segmented', { role: 'group', 'aria-label': '外观主题' },
    THEMES.map((t) => el('button', {
      type: 'button',
      html: icon(t.icon, 14, 2),
      dataset: { theme: t.key },
      'aria-pressed': String((s.theme || 'system') === t.key),
      onclick: async () => {
        applyTheme(t.key);
        markTheme(t.key);
        // The theme is its own feedback; only a failure needs saying — and
        // then the screen goes back to the theme the account still holds.
        if (!await saveSettings({ theme: t.key })) {
          const held = store.settings.theme || 'system';
          applyTheme(held);
          markTheme(held);
        }
      },
    }, ` ${t.label}`))
  );

  function markTheme(key) {
    for (const b of themeSeg.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.theme === key));
    }
  }

  const currencySelect = el('select.select', {
    id: 'set-currency',
    'aria-label': '结算币种',
    onchange: async () => {
      if (!await saveSettings({ currency: currencySelect.value }, '结算币种已更新')) {
        currencySelect.value = store.settings.currency;
      }
    },
  }, CURRENCIES.map((c) => el('option', { value: c.code, selected: c.code === s.currency }, `${c.code} - ${c.name}`)));

  const lowInput = el('input.input', {
    id: 'set-lowstock',
    type: 'number', min: 0, step: 1, inputmode: 'numeric',
    value: String(s.defaultLowStock),
    style: { maxWidth: '120px' },
    onchange: async () => {
      const n = lowInput.valueAsNumber;
      if (!Number.isFinite(n) || n < 0) { lowInput.value = String(store.settings.defaultLowStock); return; }
      const ok = await saveSettings({ defaultLowStock: Math.round(n) }, '默认预警阈值已更新');
      if (!ok) lowInput.value = String(store.settings.defaultLowStock);
    },
  });

  const safetyInput = el('input.input', {
    id: 'set-safety',
    type: 'number', min: 0, max: 365, step: 1, inputmode: 'numeric',
    value: String(s.safetyDays ?? DEFAULT_SAFETY_DAYS),
    style: { maxWidth: '120px' },
    onchange: async () => {
      const n = safetyInput.valueAsNumber;
      if (!Number.isFinite(n) || n < 0) { safetyInput.value = String(store.settings.safetyDays); return; }
      const ok = await saveSettings({ safetyDays: Math.min(365, Math.round(n)) }, '安全库存天数已更新');
      safetyInput.value = String(store.settings.safetyDays);
      if (!ok) return;
    },
  });

  const coverageInput = el('input.input', {
    id: 'set-coverage',
    type: 'number', min: 0, max: 365, step: 1, inputmode: 'numeric',
    value: String(s.coverageDays ?? 0),
    style: { maxWidth: '120px' },
    onchange: async () => {
      const n = coverageInput.valueAsNumber;
      if (!Number.isFinite(n) || n < 0) { coverageInput.value = String(store.settings.coverageDays); return; }
      const ok = await saveSettings({ coverageDays: Math.min(365, Math.round(n)) }, '目标备货天数已更新');
      coverageInput.value = String(store.settings.coverageDays);
      if (!ok) return;
    },
  });

  root.append(
    el('h2.section-title', {}, '外观'),
    el('div.settings-list', {},
      el('div.settings-row.row-stacks', {},
        el('div.grow', {},
          el('div.title', {}, '界面主题'),
          el('div.sub', {}, '“跟随系统”将自动适配当前设备深浅色模式')
        ),
        themeSeg
      )
    ),

    el('h2.section-title', {}, '库存参数'),
    el('div.settings-list', {},
      el('div.settings-row.row-stacks', {},
        el('div.grow', {},
          el('label.title', { htmlFor: 'set-currency' }, '结算币种'),
          el('div.sub', {}, '用于采购成本、销售价格与库存货值展示')
        ),
        el('div.select-wrap.settings-control', {}, currencySelect)
      ),
      el('div.settings-row.row-stacks', {},
        el('div.grow', {},
          el('label.title', { htmlFor: 'set-lowstock' }, '默认低库存预警阈值'),
          el('div.sub', {}, '未单独设置预警阈值的商品将按此数量触发预警')
        ),
        lowInput
      )
    ),

    el('h2.section-title', {}, '补货测算'),
    el('div.settings-list', {},
      el('div.settings-row.row-stacks', {},
        el('div.grow', {},
          el('label.title', { htmlFor: 'set-safety' }, '安全缓冲天数'),
          el('div.sub', {}, '在供应商交货周期基础上额外预留的安全天数，用于推算补货线及判断“即将售罄”')
        ),
        safetyInput
      ),
      el('div.settings-row.row-stacks', {},
        el('div.grow', {},
          el('label.title', { htmlFor: 'set-coverage' }, '目标备货天数'),
          el('div.sub', {}, '建议补货量默认覆盖的预计销售天数；填 0 则默认补足至预警阈值的两倍')
        ),
        coverageInput
      )
    ),

    el('h2.section-title', {}, '数据导入导出'),
    el('div.settings-list', {},
      settingsButton('fileDown', '导出商品为 CSV', exportCount, () => {
        if (!store.products.length) {
          toast('暂无可导出的商品', { icon: 'info' });
          return;
        }
        const csv = productsToCSV(sortProducts(store.products, 'name', 1), { locations: store.locations, suppliers: store.suppliers });
        downloadFile(`inventory-${dateStamp()}.csv`, csv);
        toast('商品 CSV 已下载', { icon: 'fileDown' });
      }),
      settingsButton('fileUp', '从 CSV 导入商品', '按 SKU 匹配批量更新信息或累加库存', () => openImporter())
    ),

    el('h2.section-title', {}, '备份与恢复'),
    backupList,
    el('p.small.muted', { style: { margin: '8px 4px 0' } },
      'JSON 完整备份包含 CSV 无法涵盖的全部数据：历史变动流水、系统设置、供应商及库位完整信息。'),

    el('h2.section-title', {}, '危险操作'),
    el('div.settings-list', {},
      settingsButton('trash', '清空全部库存数据', '移除所有商品、库位、供应商及历史流水', async () => {
        const ok = await confirmDialog({
          title: '确认清空全部数据？',
          message: '所有商品、库位、供应商和历史流水都将被清除。系统会提前为您保存一份安全快照，清空后仍可在本页一键恢复。',
          confirmLabel: '清空全部数据',
        });
        if (!ok) return;
        try {
          await store.wipeAll();
          await store.updateSettings({ onboarded: false });
          toast('全部数据已清空', { icon: 'trash' });
          location.hash = '#/';
        } catch (err) {
          console.error(err);
          toast(err.message || '清空失败，请检查网络连接', { icon: 'wifiOff' });
        }
      }, { danger: true })
    )
  );

  /* Backup & restore rows. Rebuilt on change so the snapshot row can
     appear (and age) as snapshots are taken. */
  const restoreInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    style: { display: 'none' },
    onchange: async () => {
      const file = restoreInput.files?.[0];
      // Reset first: picking the same file twice must fire change again.
      restoreInput.value = '';
      if (file) await restoreFromFile(file);
    },
  });

  function renderBackupList() {
    clear(backupList);
    const snap = store.latestSnapshot();
    const snapProducts = snap?.counts?.products || 0;
    append(backupList, [
      settingsButton('download', '下载完整备份', '导出包含全部库存、历史与配置的 JSON 文件', async () => {
        if (!store.hasData) {
          toast('暂无可备份的数据', { icon: 'info' });
          return;
        }
        let archives;
        try {
          archives = await store.loadAllArchives();
        } catch (err) {
          console.error(err);
          toast('无法读取归档历史用于备份，请检查网络连接后重试', { icon: 'wifiOff' });
          return;
        }
        downloadFile(backupFilename(), JSON.stringify(buildBackup(store, Date.now(), archives), null, 2), 'application/json');
        toast('备份文件已下载', { icon: 'download' });
      }),
      settingsButton('upload', '从备份文件恢复', '使用 JSON 备份文件完整替换当前数据', () => restoreInput.click()),
      snap && settingsButton('rotateCcw', '恢复自动安全快照',
        `${timeAgo(snap.at)}（${SNAPSHOT_REASONS[snap.reason] || '系统自动保存'}）`
          + ` · 共 ${formatQty(snapProducts)} 件商品`,
        () => restoreSnapshot(snap)),
    ]);
  }
  renderBackupList();
  root.append(restoreInput);

  async function restoreFromFile(file) {
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast('该文件不是有效的 JSON 格式', { icon: 'circleAlert' });
      return;
    }
    const res = validateBackup(parsed);
    if (!res.ok) {
      toast(res.error, { icon: 'circleAlert' });
      return;
    }
    const made = res.exportedAt ? ` 备份日期：${new Date(res.exportedAt).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' })}。` : '';
    const ok = await confirmDialog({
      title: '确认恢复此备份？',
      message: `${describeBackup(res.data)}。${made}当前账户中的全部数据将被替换，系统会在替换前自动为您保留一份安全快照。`,
      confirmLabel: '确认恢复',
      danger: false,
    });
    if (!ok) return;
    await applyRestore(res.data);
  }

  async function restoreSnapshot(snap) {
    const data = await store.readSnapshot(snap.id);
    if (!data) {
      toast('该安全快照已不可用', { icon: 'circleAlert' });
      return;
    }
    const ok = await confirmDialog({
      title: '确认恢复安全快照？',
      message: `将恢复至 ${timeAgo(snap.at)}（${SNAPSHOT_REASONS[snap.reason] || '系统自动保存'}）时的数据：${describeBackup(data)}。当前数据将被替换。`,
      confirmLabel: '确认恢复',
      danger: false,
    });
    if (!ok) return;
    await applyRestore(data);
  }

  async function applyRestore(data) {
    try {
      await store.restoreBackup(data);
      applyTheme(store.settings.theme || 'system');
      toast('备份恢复成功', { icon: 'rotateCcw' });
      location.hash = '#/';
    } catch (err) {
      console.error(err);
      toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  const username = store.user?.username;
  const isPuterApp = typeof puter !== 'undefined' && puter.env === 'app';
  root.append(
    el('h2.section-title', {}, '账户'),
    el('div.settings-list', {},
      el('div.settings-row.row-stacks', {},
        el('span.user-avatar', {}, (username || '本').charAt(0).toUpperCase()),
        el('div.grow', {},
          el('div.title', {}, username || '本地用户'),
          el('div.sub', {}, isPuterApp ? '已登录' : '已连接存储空间')
        ),
        !isPuterApp && el('button.btn.btn-secondary', { onclick: confirmSignOut }, '退出登录')
      )
    ),
    el('p.small.muted', { style: { margin: '18px 4px' } },
      '所有库存数据均安全保存在您的专属存储空间中。')
  );
}

function settingsButton(ic, title, sub, onclick, { danger = false } = {}) {
  return el(`button.settings-row${danger ? '.danger' : ''}`, { type: 'button', onclick },
    el('span.settings-ic', { html: icon(ic, 19, 1.8), style: danger ? { color: 'var(--danger)' } : null }),
    el('div.grow', {},
      el('div.title', {}, title),
      el('div.sub', {}, sub)
    ),
    el('span', { html: icon('chevR', 17), style: { color: 'var(--ink-3)' } })
  );
}
