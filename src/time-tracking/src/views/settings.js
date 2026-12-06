/** Settings: account, appearance, billing defaults, and your data. */

import { el, clear, keepFocus } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog } from '../ui/modal.js';
import { applyTheme, currentTheme } from '../ui/theme.js';
import { field, fieldError, switchField, rateHistoryLine, RATE_ERROR } from '../ui/fields.js';
import { store, rateAt, withRateFrom } from '../lib/store.js';
import { entriesToCSV } from '../lib/csv.js';
import { wipeSampleData } from '../lib/sample.js';
import { offline } from '../lib/offline.js';
import { openOnboarding } from '../ui/onboarding.js';
import { openImporter } from '../ui/importer.js';
import { logoURL, prepareLogo } from '../ui/logo.js';
import { isPuterApp } from '../lib/env.js';
import {
  CURRENCIES, ROUNDINGS, TERM_DAYS, roundingLabel, termsLabel,
  parseAmount, downloadFile, debounce,
} from '../lib/util.js';
import { todayISO, fmtDay } from '../lib/time.js';

/** Confirm-and-sign-out, shared by Settings and the sidebar user block. */
export async function confirmSignOut() {
  const pending = store.pendingWrites();
  const ok = await confirmDialog({
    title: '确认退出登录？',
    message: pending
      ? `仍有 ${pending} 项更改尚未同步到本地存储，退出后将会丢失。本设备上的本地数据副本也将被移除。`
      : '您的数据安全保存在本地账户中。本设备上的本地缓存副本将被移除。',
    confirmLabel: '退出登录',
    danger: pending > 0,
  });
  if (!ok) return;
  offline.clearAll();
  puter.auth.signOut();
  location.reload();
}

/** "1日", "7日", "15日": the day a monthly reminder starts looking. */
function ordinal(n) {
  return `${n} 日`;
}

/* Wording for a weekly target that will not parse, phrased like the rate
   errors the sheets share. */
const TARGET_ERROR = '请输入目标小时数，例如 30';

/* Wording for a tax rate that will not parse, shared with the client
   sheet through the same phrasing the rate errors use. */
const TAX_ERROR = '请输入数字形式的税率，例如 13';

export function settingsView() {
  const root = el('div.view');

  root.append(
    el('div.page-head', {},
      el('div', {},
        el('h1.page-title', {}, '设置'),
        el('p.page-sub', {}, '账户、外观、计费规则与您的数据')
      )
    )
  );

  /* --- Account --- */
  const username = store.user?.username || '本地用户';
  root.append(group('账户',
    el('div.user-chip', {},
      el('span.user-avatar', {}, username.charAt(0).toUpperCase()),
      el('div.grow', {},
        el('div.title', {}, username),
        el('div.sub', {}, '已与本地存储同步')
      ),
      // Inside Puter, the platform owns the session; no sign-out offered.
      !isPuterApp() && el('button.btn.btn-ghost', { onclick: confirmSignOut }, '退出登录')
    )
  ));

  /* --- Appearance --- */
  const themeSeg = el('div.segmented', { role: 'group', 'aria-label': '主题' });
  let shownTheme = null;
  function renderTheme() {
    shownTheme = currentTheme();
    clear(themeSeg);
    for (const [value, label, ic] of [['light', '浅色', 'sun'], ['dark', '深色', 'moon'], ['system', '跟随系统', 'monitor']]) {
      themeSeg.append(el('button', {
        type: 'button',
        className: currentTheme() === value ? 'active' : '',
        'aria-pressed': currentTheme() === value ? 'true' : 'false',
        html: icon(ic, 15, 2),
        onclick: () => {
          applyTheme(value);
          store.updateSettings({ theme: value }).catch(() => {});
          keepFocus(themeSeg, renderTheme);
        },
      }, ` ${label}`));
    }
  }
  renderTheme();
  /* The theme syncs like every other setting, so another device changing
     it repaints this screen; the control has to say which option is on
     rather than keep pointing at the one that was. Only a theme that
     really differs rebuilds it, so the many other writes this view makes
     never disturb the option under the cursor. */
  const onThemeChange = () => {
    if (currentTheme() !== shownTheme) keepFocus(themeSeg, renderTheme);
  };
  store.addEventListener('change', onThemeChange);
  root.destroy = () => store.removeEventListener('change', onThemeChange);
  root.append(group('外观', themeSeg));

  /* --- Billing --- */
  const currency = el('select.select', {
    onchange: () => save({ currency: currency.value }),
  }, CURRENCIES.map((c) => el('option', { value: c, selected: c === store.settings.currency }, c)));

  /* The rate and applies-from fields express ONE pending edit, always
     applied to the history as it stood when this view opened: the
     debounced save that fires while the user is still reaching for the
     date field must not become the base of the dated edit, or the rate
     for work from before that date is silently overwritten. */
  const rateBase = store.settings.defaultRate || null;
  const rateHistory = el('div');
  const renderRateHistory = () => {
    clear(rateHistory);
    const line = rateHistoryLine(store.settings.defaultRate, store.settings.currency);
    if (line) rateHistory.append(line);
  };
  /* These fields save themselves as you type, so a value that will not
     parse used to be dropped in silence: nothing was written and nothing
     said so, leaving the old rate in force behind a field that showed the
     new one. It says what it needs instead, in the same slot the sheets
     use, and clears the moment the value reads as a number. Focus is left
     alone: the user is still typing in the field. */
  const saveRate = debounce(() => {
    const n = rate.value.trim() === '' ? 0 : parseAmount(rate.value);
    if (!Number.isFinite(n) || n < 0) {
      rateErr.show(RATE_ERROR);
      return;
    }
    rateErr.hide();
    // An empty rate clears the history; otherwise the edit lands on
    // the period picked by the applies-from date (empty = today's).
    save({
      defaultRate: rate.value.trim() === '' ? 0 : withRateFrom(rateBase, n, rateFrom.value || null),
    }, { quiet: true }).then(renderRateHistory);
  }, 600);
  let rateTouched = false;
  const rate = el('input.input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off',
    value: rateAt(store.settings.defaultRate, todayISO()) || '',
    oninput: () => { rateTouched = true; saveRate(); },
  });
  const rateErr = fieldError(rate);
  const rateFrom = el('input.input', {
    type: 'date', 'aria-label': '默认费率生效日期',
    // Picking the date after typing the rate must re-land the same edit
    // on that date. Untouched, the field just shows the current rate:
    // there is no edit to apply, and saving would only append a period
    // restating it.
    onchange: () => { if (rateTouched && rate.value.trim() !== '') saveRate(); },
  });
  renderRateHistory();

  const rounding = el('select.select', {
    onchange: () => save({ rounding: Number(rounding.value) }),
  }, ROUNDINGS.map((v) => el('option', { value: v, selected: v === store.settings.rounding }, roundingLabel(v))));

  const weekStart = el('select.select', {
    onchange: () => save({ weekStart: Number(weekStart.value) }),
  },
    el('option', { value: 1, selected: store.settings.weekStart === 1 }, '周一'),
    el('option', { value: 0, selected: store.settings.weekStart === 0 }, '周日')
  );

  const weeklyTarget = el('input.input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off',
    value: store.settings.weeklyTargetHours || '',
    placeholder: '例如：30',
    oninput: debounce(() => {
      const n = weeklyTarget.value.trim() === '' ? 0 : parseAmount(weeklyTarget.value);
      if (!Number.isFinite(n) || n < 0) {
        targetErr.show(TARGET_ERROR);
        return;
      }
      targetErr.hide();
      save({ weeklyTargetHours: n }, { quiet: true });
    }, 600),
  });
  const targetErr = fieldError(weeklyTarget);
  const weeklyTargetKind = el('select.select', {
    onchange: () => save({ weeklyTargetKind: weeklyTargetKind.value }),
  },
    el('option', { value: 'billable', selected: store.settings.weeklyTargetKind !== 'tracked' }, '可计费工时'),
    el('option', { value: 'tracked', selected: store.settings.weeklyTargetKind === 'tracked' }, '全部已记录工时')
  );

  root.append(group('计费',
    field('货币', currency),
    // The rate and its applies-from date are one edit, so they sit side
    // by side like they do on the client and project sheets. Three
    // fields in a two-column grid wrapped the date under the currency,
    // where it read as belonging to it.
    el('div.form-grid', {},
      el('div', {}, field('默认小时费率', rate), rateErr),
      field('费率生效日期', rateFrom, { hint: '留空将直接修改当前费率；选择日期则从该日起启用新费率。' })
    ),
    rateHistory,
    field('可计费工时取整', rounding, { hint: '计算金额和导出时，可计费时长将按此步长向上取整。可为单个客户设置独立规则。' }),
    field('每周起始日', weekStart),
    el('div.form-grid', {},
      el('div', {}, field('每周目标（小时）', weeklyTarget), targetErr),
      field('目标统计口径', weeklyTargetKind)
    ),
    el('p.field-hint', { style: { marginTop: '-6px' } },
      '可选。计时器和工时表页面的“本周”卡片会静默展示完成进度，不会打扰您。')
  ));

  async function save(patch, { quiet = false } = {}) {
    try {
      await store.updateSettings(patch);
      if (!quiet) toast('已保存');
    } catch (err) {
      console.error(err);
      toast('无法保存，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  /* --- Invoicing --- */
  const bizText = (key, node) => {
    node.addEventListener('input', debounce(() => save({ [key]: node.value.trim() }, { quiet: true }), 600));
    return node;
  };
  const businessName = bizText('businessName', el('input.input', {
    type: 'text', maxLength: 120, autocomplete: 'off', value: store.settings.businessName || '',
    placeholder: '例如：星河设计咨询工作室',
  }));
  const businessAddress = bizText('businessAddress', el('textarea.input.textarea', {
    rows: 2, maxLength: 400, placeholder: '街道、城市、国家/地区',
  }, store.settings.businessAddress || ''));
  const businessTaxId = bizText('businessTaxId', el('input.input', {
    type: 'text', maxLength: 60, autocomplete: 'off', value: store.settings.businessTaxId || '',
  }));
  const invoiceTerms = bizText('invoiceTerms', el('input.input', {
    type: 'text', maxLength: 200, autocomplete: 'off', value: store.settings.invoiceTerms || '',
    placeholder: '例如：请在 14 天内完成付款',
  }));
  const paymentDetails = bizText('paymentDetails', el('textarea.input.textarea', {
    rows: 3, maxLength: 600,
    placeholder: '开户行与银行账号\n或支付宝 / 微信 / PayPal 收款方式\n汇款附言说明',
  }, store.settings.paymentDetails || ''));

  /* Logo: picked here, stored in the user's own local files, and
     snapshotted onto each invoice, so replacing it never touches an
     invoice already issued. Removing it only stops future invoices from
     carrying one, which is why the hint says so out loud. */
  const logoBox = el('div.logo-field');
  const logoInput = el('input', {
    type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', hidden: true,
    onchange: async () => {
      const file = logoInput.files?.[0];
      logoInput.value = '';
      if (!file) return;
      let blob;
      try {
        blob = await prepareLogo(file);
      } catch (err) {
        toast(err?.message || '无法读取该图片', { icon: 'x' });
        return;
      }
      try {
        await store.saveLogo(blob);
      } catch (err) {
        console.error(err);
        toast('无法保存徽标，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      toast('徽标已保存');
      renderLogo();
    },
  });

  async function renderLogo() {
    const path = store.settings.businessLogo || '';
    const url = await logoURL(path).catch(() => null);
    clear(logoBox);
    logoBox.append(
      url
        ? el('img.logo-preview', { src: url, alt: '发票徽标' })
        : el('span.logo-empty', { 'aria-hidden': 'true', html: icon('receipt', 20, 1.8) }),
      el('div.grow', {},
        el('button.btn.btn-ghost.btn-slim', {
          type: 'button',
          onclick: () => logoInput.click(),
        }, url ? '更换徽标' : '上传徽标'),
        path && el('button.btn.btn-ghost.btn-slim.btn-danger-ghost', {
          type: 'button',
          style: { marginTop: 0, marginInlineStart: '8px' },
          onclick: async () => {
            try {
              await store.updateSettings({ businessLogo: '' });
            } catch (err) {
              console.error(err);
              toast('无法保存，请检查网络连接', { icon: 'wifiOff' });
              return;
            }
            toast('徽标已移除');
            renderLogo();
          },
        }, '移除'),
        // A stored path that cannot be read is worth saying: offline, or a
        // file moved out from under the app.
        path && !url && el('p.field-hint', { style: { margin: '6px 0 0' } },
          '暂时无法加载您的徽标，恢复前打印发票将不显示徽标。')
      )
    );
  }
  renderLogo().catch(console.error);

  const paymentTerms = el('select.select', {
    onchange: () => save({ paymentTermsDays: paymentTerms.value === '' ? null : Number(paymentTerms.value) }),
  },
    el('option', { value: '', selected: store.settings.paymentTermsDays == null }, termsLabel(null)),
    TERM_DAYS.map((d) => el('option', {
      value: d,
      selected: store.settings.paymentTermsDays != null && Number(store.settings.paymentTermsDays) === d,
    }, termsLabel(d)))
  );

  const taxRate = el('input.input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off',
    value: store.settings.taxRate || '',
    placeholder: '例如：13',
    oninput: debounce(() => {
      const n = taxRate.value.trim() === '' ? 0 : parseAmount(taxRate.value);
      if (!Number.isFinite(n) || n < 0) {
        taxErr.show(TAX_ERROR);
        return;
      }
      taxErr.hide();
      save({ taxRate: n }, { quiet: true });
    }, 600),
  });
  const taxErr = fieldError(taxRate);

  root.append(group('开票信息',
    el('p.field-hint', { style: { marginBottom: '12px' } },
      '将打印在您于「报表」中从待开票工时生成的发票上。均为可选项，且每张发票都会保留开具当日的快照。'),
    field('企业 / 个人名称', businessName),
    field('地址', businessAddress),
    el('div.form-grid', {},
      field('税号 / 纳税人识别号', businessTaxId),
      el('div', {}, field('默认税率（%）', taxRate, {
        hint: '新建发票时自动预填，也可为单个客户设置独立税率。',
      }), taxErr)
    ),
    el('div.form-grid', {},
      field('付款期限', paymentTerms, {
        hint: '根据开票日期自动推算到期日，便于在「报表 → 发票」中标记逾期账单。可为单个客户单独设置。',
      }),
      field('条款说明', invoiceTerms, { hint: '按原样打印在发票底部。' })
    ),
    field('收款方式', paymentDetails, {
      hint: '打印在发票的独立收款区块中，无需混写在条款说明里。',
    }),
    // Not field(): a <label for> belongs to a form control, and this is a
    // preview with buttons. The heading names the block instead.
    el('div.field', {},
      el('span.field-label', {}, '徽标'),
      logoBox,
      el('p.field-hint', {},
        '保存在您的本地文件中，并以固定高度打印在发票抬头。更换或移除不会影响已开具的发票。')
    ),
    logoInput
  ));

  /* --- Reminders --- */
  const longTimer = el('select.select', {
    onchange: () => save({ longTimerHours: Number(longTimer.value) }),
  }, [[0, '关闭'], [4, '超过 4 小时'], [8, '超过 8 小时'], [12, '超过 12 小时']].map(([v, label]) =>
    el('option', { value: v, selected: (Number(store.settings.longTimerHours) || 0) === v }, label)));

  const idleGap = el('select.select', {
    onchange: () => save({ idleGapMinutes: Number(idleGap.value) }),
  }, [[0, '关闭'], [5, '离开 5 分钟后'], [10, '离开 10 分钟后'], [20, '离开 20 分钟后'], [30, '离开 30 分钟后']].map(([v, label]) =>
    el('option', { value: v, selected: (Number(store.settings.idleGapMinutes) || 0) === v }, label)));

  const nudge = el('select.select', {
    onchange: () => save({ dailyNudgeHour: nudge.value === '' ? null : Number(nudge.value) }),
  },
    el('option', { value: '', selected: store.settings.dailyNudgeHour == null }, '关闭'),
    [9, 12, 15, 17].map((h) =>
      el('option', { value: h, selected: store.settings.dailyNudgeHour === h }, `工作日 ${h}:00 前`))
  );

  const notify = switchField('系统通知', !!store.settings.notifyNative,
    { hint: '应用在后台时也发送系统通知。在您开启前不会请求浏览器权限。' });
  notify.input.addEventListener('change', async () => {
    if (notify.input.checked) {
      if (typeof Notification === 'undefined') {
        toast('当前浏览器不支持系统通知', { icon: 'x' });
        notify.input.checked = false;
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        toast('系统通知已被浏览器阻止', { icon: 'x' });
        notify.input.checked = false;
        return;
      }
    }
    save({ notifyNative: notify.input.checked });
  });

  /* The money half of the safeguards: tracked work that never became an
     invoice. Once a month at most, and never repeated once seen. */
  const unbilledDay = el('select.select', {
    onchange: () => save({ unbilledReminderDay: unbilledDay.value === '' ? null : Number(unbilledDay.value) }),
  },
    el('option', { value: '', selected: store.settings.unbilledReminderDay == null }, '关闭'),
    [1, 7, 15, 25].map((d) => el('option', {
      value: d,
      selected: Number(store.settings.unbilledReminderDay) === d,
    }, `每月 ${ordinal(d)} 起`))
  );
  const unbilledAge = el('select.select', {
    onchange: () => save({ unbilledAgeDays: Number(unbilledAge.value) }),
  }, [14, 30, 60, 90].map((d) => el('option', {
    value: d,
    selected: (Number(store.settings.unbilledAgeDays) || 30) === d,
  }, `超过 ${d} 天`)));

  root.append(group('提醒',
    field('超长计时提醒', longTimer, { hint: '计时超过该时长时，询问是否忘记停止计时器。' }),
    field('离开与休眠间隔', idleGap, { hint: '计时期间若设备休眠或应用关闭超过该时长，将询问这段时间是否计入工时。' }),
    field('每日记录提醒', nudge, { hint: '工作日到该时间点仍未记录工时时发出轻柔提醒。' }),
    el('div.form-grid', {},
      field('未开票工时提醒', unbilledDay),
      field('视为超期未开票', unbilledAge)
    ),
    el('p.field-hint', { style: { marginTop: '-6px' } },
      '每月最多提醒一次存在未开票工时的客户，随时可在「报表 → 发票」查看完整列表。'),
    notify
  ));

  /* --- Backups --- */

  /* One hardened restore path shared by snapshot rows and the file
     picker: confirm, replace everything, land on a view built from the
     restored data. */
  async function confirmRestore(data) {
    const ok = await confirmDialog({
      title: '恢复备份？',
      message: '当前应用中的所有数据都将被该备份替换，此操作无法撤销。',
      confirmLabel: '全部替换',
    });
    if (!ok) return;
    try {
      await store.importAll(data);
      applyTheme(store.settings.theme || 'system');
      toast('备份已恢复');
      // This view's controls were built from the old settings; leave for
      // a view that reflects the restored data instead of stale values.
      location.hash = '#/';
    } catch (err) {
      console.error(err);
      toast(/更新版本|newer version/.test(String(err?.message))
        ? '此备份来自更新版本的工时统计应用'
        : '恢复失败，数据可能未发生变更', { icon: 'x' });
    }
  }

  const backupInterval = el('select.select', {
    onchange: () => save({ backupInterval: backupInterval.value }),
  },
    el('option', { value: 'off', selected: store.settings.backupInterval === 'off' }, '关闭'),
    el('option', { value: 'weekly', selected: store.settings.backupInterval !== 'off' && store.settings.backupInterval !== 'monthly' }, '每周'),
    el('option', { value: 'monthly', selected: store.settings.backupInterval === 'monthly' }, '每月')
  );

  const prettySize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  const backupList = el('div.settings-list');
  function renderBackups() {
    clear(backupList);
    backupList.append(settingsRow('cloud', '立即备份', '马上将当前数据快照保存到本地存储', async () => {
      try {
        const b = await store.writeBackup();
        toast(`已备份（${prettySize(b.size)}）`, { icon: 'cloud' });
      } catch (err) {
        console.error(err);
        toast('无法备份，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      renderBackups();
    }));
    for (const b of [...store.backups].reverse()) {
      const read = async () => {
        try {
          return await store.readBackup(b.date);
        } catch (err) {
          console.error(err);
          toast('无法读取该备份，请检查网络连接', { icon: 'wifiOff' });
          return null;
        }
      };
      backupList.append(el('div.backup-row', {},
        el('span.settings-row-ic', { html: icon('archive', 19, 1.8) }),
        el('div.grow', {},
          el('div.title', {}, fmtDay(b.date, { year: true })),
          el('div.sub', {}, `快照 · ${prettySize(b.size)}`)
        ),
        el('button.icon-btn', {
          html: icon('download', 17, 2),
          'aria-label': `下载 ${fmtDay(b.date, { year: true })} 的备份`,
          title: '下载',
          onclick: async () => {
            const data = await read();
            if (data) downloadFile(JSON.stringify(data, null, 2), `hourly-backup-${b.date}.json`, 'application/json');
          },
        }),
        el('button.icon-btn', {
          html: icon('reset', 17, 2),
          'aria-label': `恢复 ${fmtDay(b.date, { year: true })} 的备份`,
          title: '恢复',
          onclick: async () => {
            const data = await read();
            if (data) confirmRestore(data);
          },
        })
      ));
    }
  }
  renderBackups();

  root.append(group('备份',
    field('自动备份', backupInterval, {
      hint: '打开应用时自动在本地存储保存完整快照，最多保留最近 8 份。您可以在下方恢复或下载任意一份。',
    }),
    backupList
  ));

  /* --- Data --- */

  /* Both exports read every month file, and a month this device has never
     cached cannot be read at all while offline. Without this the tap was
     simply dead: no file, no message, an unhandled rejection in the
     console and nothing on screen, while every other action in the app
     says why it could not do the thing. */
  async function exportData() {
    try {
      return await store.exportAll();
    } catch (err) {
      console.error(err);
      toast('无法读取所有工时记录，请检查网络连接', { icon: 'wifiOff' });
      return null;
    }
  }

  const dataRows = el('div.settings-list', {},
    settingsRow('fileDown', '导出 CSV', '导出全部工时记录，方便开票或使用电子表格分析', async () => {
      const data = await exportData();
      if (!data) return;
      // Months come oldest-first with entries newest-first inside each;
      // flatten to one newest-first list like every list in the app.
      const entries = Object.values(data.entries).flat()
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
      if (!entries.length) {
        toast('暂无可导出的数据', { icon: 'fileDown' });
        return;
      }
      // BOM: Excel needs it to read UTF-8 CSVs correctly.
      downloadFile('\ufeff' + entriesToCSV(entries, store), `hourly-all-${todayISO()}.csv`, 'text/csv;charset=utf-8');
    }),
    settingsRow('download', '下载备份', '下载包含客户、项目与全部工时记录的 JSON 备份', async () => {
      const data = await exportData();
      if (!data) return;
      downloadFile(JSON.stringify(data, null, 2), `hourly-backup-${todayISO()}.json`, 'application/json');
    }),
    settingsRow('fileUp', '从其他工时工具导入', '支持 Toggl、Clockify 或 Harvest 导出的 CSV 文件', () => openImporter()),
    settingsRow('reset', '恢复备份', '使用备份文件替换当前所有数据', () => importInput.click()),
    store.settings.sampleData && settingsRow('sparkle', '清除示例数据', '移除演示数据并重新开始', async () => {
      const ok = await confirmDialog({
        title: '重新开始？',
        message: '将移除全部示例数据，您可以从头设置自己的客户与项目。',
        confirmLabel: '清除示例数据',
      });
      if (!ok) return;
      try {
        await wipeSampleData(store);
      } catch (err) {
        console.error(err);
        toast('无法清除，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      // Same flow as the banner: back to the start, wizard reopens.
      location.hash = '#/';
      openOnboarding();
    })
  );

  const importInput = el('input', {
    type: 'file', accept: 'application/json,.json', hidden: true,
    onchange: async () => {
      const file = importInput.files?.[0];
      importInput.value = '';
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的备份文件', { icon: 'x' });
        return;
      }
      if (data?.app !== 'hourly') {
        toast('该文件不是工时统计备份文件', { icon: 'x' });
        return;
      }
      confirmRestore(data);
    },
  });

  root.append(group('您的数据', dataRows, importInput));

  /* --- About --- */
  root.append(group('关于',
    el('p.about-text', {},
      `工时统计将所有数据保存在本地存储中，当前默认货币为 ${store.settings.currency}。`)
  ));

  function group(title, ...children) {
    return el('section.settings-group', {},
      el('h2.settings-group-title', {}, title),
      ...children
    );
  }

  function settingsRow(ic, title, sub, onclick) {
    return el('button.settings-row', { type: 'button', onclick },
      el('span.settings-row-ic', { html: icon(ic, 19, 1.8) }),
      el('div.grow', {},
        el('div.title', {}, title),
        el('div.sub', {}, sub)
      ),
      el('span.settings-row-chev', { html: icon('chevR', 17), 'aria-hidden': 'true' })
    );
  }

  return root;
}
