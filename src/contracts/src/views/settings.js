import { el, clear, append } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { store, annualByCurrency, TRASH_DAYS } from '../lib/store.js';
import { openTrash } from '../ui/trash.js';
import { openCsvImport, openRestore } from '../ui/import.js';
import { calendarFeedSection, downloadBookCalendar } from '../ui/calendar-settings.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { confirmDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { downloadBlob, formatMoney } from '../lib/util.js';
import { todayISO, formatDate } from '../lib/dates.js';
import { COMMON_CURRENCIES, normalizeCurrency, isCurrencyCode, sortedTotals, convertTotals } from '../lib/money.js';
import { sampleDataset, wipeSampleData } from '../lib/sample.js';
import { openOnboarding } from '../ui/onboarding.js';
import { avatar, field, textInput } from '../ui/bits.js';

/** Confirm-and-sign-out, shared by Settings and the sidebar user block. */
export async function confirmSignOut() {
  const ok = await confirmDialog({
    title: '退出登录？',
    message: '您的数据会安全保留在本地账号中。',
    confirmLabel: '退出登录',
    danger: false,
  });
  if (!ok) return;
  puter.auth.signOut();
  location.reload();
}

export function settingsView() {
  const root = el('div.view');
  // Inside a Puter app the platform owns the session — no sign-out.
  const isApp = typeof puter !== 'undefined' && puter.env === 'app';

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '设置'),
        el('p.page-sub', {}, '账号、外观与数据管理')
      )
    )
  );

  /* --- Account --- */
  const username = store.user?.username || '本地用户';
  root.append(group('账号',
    el('div.user-chip', {},
      avatar(username),
      // min0, like every other row in the app: without it the name and the
      // line under it hold their full width, and the Sign out button beside
      // them is pushed out through the side of the card on a phone.
      el('div.grow.min0', {},
        el('div.row-title', {}, username),
        // A sentence, and the only place it is said: on a phone the one-line
        // cut left "Synced with …" beside the Sign out button.
        el('div.row-sub.wrap', {}, '已同步至本地存储')
      ),
      !isApp && el('button.btn.btn-ghost', { onclick: confirmSignOut }, '退出登录')
    )
  ));

  /* --- Appearance --- */
  const themeSeg = el('div.segmented', { role: 'group', 'aria-label': '主题外观' });
  function renderTheme() {
    // Rebuilding drops focus; put keyboard users back on the active button.
    const hadFocus = themeSeg.contains(document.activeElement);
    clear(themeSeg);
    for (const [value, label, ic] of [['light', '浅色', 'sun'], ['dark', '深色', 'moon'], ['system', '跟随系统', 'monitor']]) {
      themeSeg.append(el('button', {
        type: 'button',
        className: currentTheme() === value ? 'active' : '',
        'aria-pressed': String(currentTheme() === value),
        html: icon(ic, 15, 2),
        onclick: () => {
          const previous = currentTheme();
          applyTheme(value);
          renderTheme();
          // The store rolls the setting back on failure; put the visual
          // theme back too, or it silently reverts on the next boot.
          store.updateSettings({ theme: value }).catch(() => {
            applyTheme(previous);
            renderTheme();
            toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          });
        },
      }, ` ${label}`));
    }
    if (hadFocus) themeSeg.querySelector('button.active')?.focus();
  }
  renderTheme();
  root.append(group('外观', themeSeg));

  /* --- Defaults --- */
  const currencyList = el('datalist', { id: 'st-currency-codes' },
    COMMON_CURRENCIES.map((c) => el('option', { value: c })));
  const currencyInput = textInput({
    value: store.settings.currency, maxLength: 3, className: 'input code-input',
    autocomplete: 'off', spellcheck: false, list: 'st-currency-codes',
  });
  const noticeInput = textInput({
    value: store.settings.noticeDefault, type: 'number', min: '0', max: '365', inputmode: 'numeric',
  });
  const saveDefaults = async () => {
    const code = currencyInput.value.trim();
    // The same rule the reporting currency below already enforces. Without it
    // "12" saved happily, was then ignored by every contract (which normalize
    // back to USD) and printed raw on the dashboard as "12 0".
    if (code && !isCurrencyCode(code)) {
      toast('请输入三位字母币种代码，例如 CNY、USD', { icon: 'info' });
      currencyInput.focus();
      return;
    }
    const currency = normalizeCurrency(code);
    currencyInput.value = currency;
    const noticeDefault = Math.max(0, Math.min(365, Number(noticeInput.value) || 0));
    try {
      await store.updateSettings({ currency, noticeDefault });
      toast('默认设置已保存');
    } catch {
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    }
  };
  root.append(group('默认设置',
    el('div.field-row', {},
      field('默认币种代码', currencyInput, { grow: true, hint: '新建合同时自动预填，不影响已有合同的币种。' }),
      field('默认提前通知期（天）', noticeInput, { grow: true, hint: '新建合同时自动预填。' })
    ),
    currencyList,
    el('button.btn.btn-primary', { onclick: saveDefaults }, '保存默认设置')
  ));

  /* --- Mixed-currency totals ---
     Totals stay per-currency by default. A single comparable figure is opt-in
     and built from rates the user types in, so no third party is involved and
     the number is never presented as more authoritative than its source. */
  const ratesWrap = el('div');
  const rateInputs = new Map();
  let reporting = normalizeCurrency(store.settings.reportingCurrency, '');

  const reportingInput = textInput({
    value: reporting, maxLength: 3, placeholder: '例如 CNY',
    className: 'input code-input', autocomplete: 'off', spellcheck: false,
    list: 'st-currency-codes',
  });
  reportingInput.addEventListener('input', () => {
    const next = normalizeCurrency(reportingInput.value, '');
    if (next === reporting) return;
    reporting = next;
    renderRates();
  });

  /** Currencies actually in the book, so nobody types rates they don't need. */
  function currenciesInUse() {
    return sortedTotals(annualByCurrency(store.contracts)).map((t) => t.currency);
  }

  function renderRates() {
    clear(ratesWrap);
    rateInputs.clear();
    if (!reporting) {
      ratesWrap.append(el('p.quiet-note', {},
        '未设置报表币种：各币种将始终独立汇总，保持完全精确。'));
      return;
    }
    // Rates are expressed in the reporting currency, so switching it makes the
    // saved ones meaningless — start blank rather than silently reusing them.
    const saved = reporting === normalizeCurrency(store.settings.reportingCurrency, '')
      ? (store.settings.rates || {}) : {};
    const others = currenciesInUse().filter((c) => c !== reporting);
    if (!others.length) {
      ratesWrap.append(el('p.quiet-note', {},
        `所有含金额的合同均已采用 ${reporting} 计价，无需额外配置汇率。`));
      return;
    }
    const preview = el('p.field-hint', { style: { marginTop: '10px' } });
    const updatePreview = () => {
      const { total } = convertTotals(annualByCurrency(store.contracts), reporting, ratesFromInputs(saved));
      preview.textContent = total !== null
        ? `首页概览将显示为约 ${formatMoney(total, reporting)} / 年。`
        : '请填全所有币种的汇率，以便在首页展示统一的估算总额。';
    };
    for (const code of others) {
      const input = textInput({
        value: saved[code]?.rate ?? '', type: 'number', min: '0', step: 'any',
        inputmode: 'decimal', placeholder: '0.00', 'aria-label': `汇率：1 ${code} 折合 ${reporting}`,
        oninput: () => updatePreview(),
      });
      rateInputs.set(code, input);
      ratesWrap.append(el('div.rate-row', {},
        el('span.rate-label', {}, `1 ${code} =`),
        input,
        el('span.rate-label', {}, reporting),
        saved[code]?.at
          ? el('span.rate-at', {}, `录入于 ${formatDate(saved[code].at)}`)
          : null
      ));
    }
    updatePreview();
    ratesWrap.append(preview);
  }

  function ratesFromInputs(saved = store.settings.rates || {}) {
    const out = {};
    for (const [code, input] of rateInputs) {
      const rate = Number(input.value);
      if (!Number.isFinite(rate) || rate <= 0) continue;
      // Keep the original date when the number hasn't changed: re-saving the
      // page shouldn't make a six-month-old rate look fresh.
      const at = Number(saved[code]?.rate) === rate && saved[code]?.at
        ? saved[code].at : todayISO();
      out[code] = { rate, at };
    }
    return out;
  }

  const saveRates = async () => {
    const code = reportingInput.value.trim();
    if (code && !isCurrencyCode(code)) {
      toast('请输入三位字母币种代码，例如 CNY、USD', { icon: 'info' });
      reportingInput.focus();
      return;
    }
    const next = normalizeCurrency(code, '');
    const saved = next === normalizeCurrency(store.settings.reportingCurrency, '')
      ? (store.settings.rates || {}) : {};
    try {
      await store.updateSettings({
        reportingCurrency: next || null,
        rates: next ? { ...saved, ...ratesFromInputs(saved) } : {},
      });
      renderRates();
      toast(next ? '币种折算设置已保存' : '已关闭币种折算');
    } catch {
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    }
  };

  renderRates();

  /*
   * Everything above was drawn from settings once. A restore replaces settings
   * wholesale — and Settings is the page it happens from — so the inputs went
   * on showing the values the backup had just replaced, and "Save defaults"
   * would have written them straight back over it. Loading the sample book has
   * the same problem one step removed: it brings in a second currency the rate
   * list had already decided nobody needed.
   *
   * Re-read only when what is stored actually differs from what is on screen,
   * so an unrelated save — a theme switch, an emptied trash — never clears a
   * rate somebody is halfway through typing.
   */
  const storedSnapshot = () => JSON.stringify([
    store.settings.currency,
    store.settings.noticeDefault,
    normalizeCurrency(store.settings.reportingCurrency, ''),
    store.settings.rates || {},
    currenciesInUse(),
  ]);
  let shownSnapshot = storedSnapshot();

  function syncStoredSettings() {
    const next = storedSnapshot();
    if (next === shownSnapshot) return;
    shownSnapshot = next;
    currencyInput.value = store.settings.currency;
    noticeInput.value = store.settings.noticeDefault;
    reporting = normalizeCurrency(store.settings.reportingCurrency, '');
    reportingInput.value = reporting;
    renderRates();
  }

  root.append(group('多币种汇总折算',
    el('p.about-text', { style: { marginBottom: '14px' } },
      '合同金额默认按各自币种独立统计。如需查看统一的折算估算总额，可指定报表币种并录入自定义汇率。汇率由您自主维护，并会标注录入日期。'),
    field('报表币种', reportingInput, { hint: '留空则保持各币种分别汇总。' }),
    ratesWrap,
    el('button.btn.btn-primary', { style: { marginTop: '14px' }, onclick: saveRates }, '保存折算设置')
  ));

  /* --- Calendar ---
     The one channel that reaches the user when the app is closed. */
  const feedSection = calendarFeedSection();
  root.append(group('日历提醒',
    el('p.about-text', { style: { marginBottom: '12px' } },
      '将合同续约截止日、提前通知期及带日期的履约义务导出为日历日程，默认在到期前 7 天和前 1 天自动提醒。'),
    el('button.btn.btn-primary', {
      html: icon('calendar', 15, 2),
      onclick: downloadBookCalendar,
    }, ' 下载日历文件 (.ics)'),
    el('div', { style: { marginTop: '16px' } }, feedSection)
  ));

  /* --- Data --- */
  /* The sample-data row depends on the store, so it re-renders with it:
     otherwise a stale "Load sample data" row lingers after loading. */
  const dataRows = el('div.settings-list');
  function renderDataRows() {
    clear(dataRows);
    append(dataRows, [
      settingRow('download', '导出全部数据', '将合同与联系人导出为 JSON 备份文件（合同附件仍保留在本地存储中）。', () => {
        const data = JSON.stringify(store.exportAll(), null, 2);
        downloadBlob(new Blob([data], { type: 'application/json' }), `contract-manager-export-${todayISO()}.json`);
      }),
      settingRow('upload', '从电子表格导入',
        '导入 CSV 格式的合同清单，并自由映射各列字段。', openCsvImport),
      settingRow('undo', '从备份恢复',
        '读取由本应用导出的 JSON 备份文件，并替换当前全部数据。', openRestore),
      trashRow(),
      // Shown only once the permission exists, like the sample-data row below:
      // the one thing this app sends out of the user's own cloud has to be
      // takeable back, and somewhere they can find it.
      store.settings.ocrConsent
        ? settingRow('sparkle', '扫描件 OCR 识别前每次询问',
          '当前已允许直接通过 AI 识别无文本层的扫描文档，点击可恢复为每次询问。', async () => {
            try {
              await store.updateSettings({ ocrConsent: false });
              toast('下次识别扫描件时将再次询问您');
            } catch {
              toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
            }
          })
        : null,
      store.settings.sampleData
        ? settingRow('sparkle', '清除示例数据', '移除全部演示合同，从零开始录入您的真实数据。', async () => {
          const ok = await confirmDialog({
            title: '重新开始？',
            message: '当前应用内的全部数据（包括示例数据以及您在体验期间添加的内容）都将被清空。',
            confirmLabel: '清除示例数据',
          });
          if (!ok) return;
          try {
            await wipeSampleData(store);
            openOnboarding();
          } catch {
            toast('清除失败，请检查网络连接', { icon: 'wifiOff' });
          }
        })
        : (store.contracts.length === 0 && store.contacts.length === 0
          ? settingRow('sparkle', '加载示例数据', '使用一套预设商业合同台账快速体验全部功能。', async () => {
            try {
              await store.importAll(sampleDataset(store));
              toast('示例数据已加载', { icon: 'sparkle' });
            } catch {
              toast('加载失败，请检查网络连接', { icon: 'wifiOff' });
            }
          })
          : null),
    ]);
  }
  renderDataRows();
  root.append(group('数据管理', dataRows));
  /* Every block on this page is drawn from settings, so they all follow them:
     the theme's active pill (main.js has already applied the theme itself by
     the time this runs), the defaults, the rates, and the rows above. */
  const onStoreChange = () => {
    renderTheme();
    syncStoredSettings();
    renderDataRows();
  };
  store.addEventListener('change', onStoreChange);
  root.destroy = () => {
    store.removeEventListener('change', onStoreChange);
    feedSection.destroy?.();
  };

  /* --- About --- */
  root.append(group('关于',
    el('p.about-text', {},
      '「合同管理」将您的所有数据保存在本地存储中，不会主动发送到其他服务器。使用 AI 提取履约义务时，仅会发送您提供的合同文本；遇到无文本层的扫描件时，也只会在征得您同意后才以页面图像形式发送至 AI 识别。')
  ));

  function group(title, ...children) {
    return el('section.card', {},
      el('h2.card-title', { style: { marginBottom: '12px' } }, title),
      ...children
    );
  }

  /** Always present, so the trash is somewhere you can look — not a surprise. */
  function trashRow() {
    const n = store.trashCount();
    return settingRow('trashBin', '回收站',
      n
        ? `共有 ${n} 个已删除项目，将于移入 ${TRASH_DAYS} 天后彻底清除。`
        : `已删除的项目将在此保留 ${TRASH_DAYS} 天，逾期后自动彻底清除。`,
      openTrash);
  }

  function settingRow(ic, title, sub, onclick) {
    return el('button.settings-row', { type: 'button', onclick },
      el('span.settings-ic', { html: icon(ic, 18, 1.8) }),
      el('div.grow.min0', {},
        el('div.row-title', {}, title),
        el('div.row-sub.wrap', {}, sub)
      ),
      el('span.row-chev', { html: icon('chevR', 18) })
    );
  }

  return root;
}
