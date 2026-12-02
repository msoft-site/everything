import { el, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { toast } from '../ui/toast.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { store } from '../lib/store.js';
import {
  openStages, isTerminalStage, MAX_OPEN_STAGES, DEFAULT_STALE_DAYS,
} from '../lib/forecast.js';
import { DEFAULT_COLD_DAYS } from '../lib/attention.js';
import { normalizeTouchTargets, touchTarget } from '../lib/activity.js';
import { aiAvailable } from '../lib/ai.js';
import { openOfflineSheet, kvLabel } from '../ui/offline.js';
import { ACTIVITY_TYPES } from '../lib/store.js';
import {
  CUSTOM_KINDS, FIELD_TYPES, MAX_CUSTOM_FIELDS, MAX_FIELD_NAME, MAX_FIELD_OPTIONS,
  MAX_OPTION_LENGTH, blankField, fieldTypeInfo, hasOptions, isBlankValue, retypeReport,
} from '../lib/fields.js';
import { notificationPermission, requestNotifications } from '../lib/reminders.js';
import { downloadOpenICS } from '../ui/calendar.js';
import { downloadFile, pickFile } from '../ui/download.js';
import { openCSVImport, openCSVExport } from '../ui/csv.js';
import { openDuplicatesReview } from '../ui/merge.js';
import { openTemplateForm } from '../ui/email.js';
import { openPlaybookForm } from '../ui/playbooks.js';
import { MAX_PLAYBOOKS, playbookSummary } from '../lib/playbooks.js';
import { deletedToast } from '../ui/bits.js';
import { listBackups, readBackup, writeBackup } from '../lib/backups.js';
import { formatBytes } from '../lib/files.js';
import { applyTheme } from '../ui/theme.js';
import { pageHead, section, stageBadge, stageRampStyle } from '../ui/bits.js';
import { sampleDataset } from '../lib/sample.js';
import { todayISO, clamp, formatMoney, timeAgo, formatDate } from '../lib/util.js';

export async function confirmSignOut() {
  const ok = await confirmDialog({
    title: '退出登录？',
    message: '您的数据会安全保留在本地账户中，下次登录时即可恢复查看。',
    confirmLabel: '退出登录',
    danger: false,
  });
  if (!ok) return;
  // Let the SDK finish clearing the session before the reload re-runs the
  // auth check, or a raced reload can boot back into a half-signed-out state.
  try {
    await puter.auth.signOut();
  } catch {}
  location.reload();
}

const THEMES = [
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'system', label: '跟随系统', icon: 'monitor' },
  { value: 'dark', label: '深色', icon: 'moon' },
];

const CURRENCIES = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY', 'CAD', 'AUD', 'INR', 'BRL', 'CHF', 'SEK'];

export function settingsView() {
  const root = el('div.view');

  /* ----- appearance ----- */
  const themeGroup = el('div.seg-group', { role: 'group', 'aria-label': '主题外观' });
  function renderThemes() {
    clear(themeGroup);
    const current = store.settings.theme || 'system';
    for (const t of THEMES) {
      themeGroup.append(el('button.seg', {
        type: 'button',
        'aria-pressed': String(current === t.value),
        className: `seg${current === t.value ? ' active' : ''}`,
        html: icon(t.icon, 16, 2),
        onclick: (e) => {
          applyTheme(t.value);
          store.updateSettings({ theme: t.value })
            .catch(() => toast('保存失败，请检查网络连接', { icon: 'wifiOff' }));
          // Move the highlight in place instead of rebuilding the group -
          // a rebuild drops keyboard focus on the floor mid-interaction.
          for (const b of e.currentTarget.parentElement.children) {
            const on = b === e.currentTarget;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', String(on));
          }
        },
      }, ` ${t.label}`));
    }
  }
  renderThemes();

  const currencySelect = el('select.select', {
    'aria-label': '币种',
    onchange: async (e) => {
      const saved = store.updateSettings({ currency: e.target.value });
      // The goal field spells the currency out beside the number; it has to
      // follow, not wait for a reload.
      syncCurrencyLabels();
      try {
        await saved;
      } catch {
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      toast('币种已更新');
    },
  }, CURRENCIES.map((c) => el('option', { value: c, selected: c === store.settings.currency }, c)));

  /* Controls that mirror a settings value, so a bulk replace (import,
     snapshot restore) can pull the whole page back in step. */
  const settingsFields = [];

  /* ----- pipeline stages (order, names, win probabilities) ----- */
  const stageRows = el('div.stage-edit-list');

  /** The editable part of the funnel as a fresh, mutable copy. */
  const currentOpen = () => openStages(store.stages()).map((s) => ({ ...s }));

  /** Readable, collision-free id for a new stage ("Demo booked" → demo-booked). */
  function makeStageId(label, taken) {
    const base = String(label).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'stage';
    let id = base;
    for (let n = 2; isTerminalStage(id) || taken.has(id); n++) id = `${base}-${n}`;
    return id;
  }

  /** Persist a structural change, then rebuild the editor (focus restored). */
  async function saveStages(list, { remap = {}, focus = null, message = null } = {}) {
    try {
      const moved = await store.setStages(list, remap);
      renderStageRows(focus);
      if (message) toast(typeof message === 'function' ? message(moved) : message);
    } catch {
      renderStageRows(focus);
      toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  /** Removing a stage that holds deals: pick where those deals land. */
  function askReassign(stage, count, targets) {
    return new Promise((resolve) => {
      let picked = null;
      const modal = openModal({
        title: `移除阶段「${stage.label}」？`,
        content: el('div', {},
          el('p.confirm-message', {},
            `当前有 ${count} 个商机处于该阶段，请选择将它们迁移至哪个阶段。`),
          el('div.settings-list', {}, targets.map((t) => el('button.settings-row', {
            type: 'button',
            onclick: () => { picked = t.id; modal.close(); },
          },
            stageBadge(t.id),
            el('div.grow'),
            el('span.row-chev', { html: icon('chevR', 18) })
          )))
        ),
        onClose: () => resolve(picked),
      });
    });
  }

  function renderStageRows(focus = null) {
    clear(stageRows);
    const open = currentOpen();
    const probs = store.settings.stageProbabilities || {};

    open.forEach((s, i) => {
      const override = probs[s.id];
      const pct = Math.round((Number.isFinite(override) ? override : s.probability) * 100);

      const name = el('input.input.stage-name-input', {
        type: 'text', value: s.label, maxlength: 40, autocomplete: 'off',
        'aria-label': `第 ${i + 1} 阶段名称`,
        onchange: () => {
          const label = name.value.trim();
          if (!label || label === s.label) { name.value = s.label; return; }
          const list = currentOpen();
          list[i].label = label;
          saveStages(list, { focus: { id: s.id, control: '.stage-name-input' } });
        },
      });

      const prob = el('input.input.prob-input', {
        // Whole percents, not fives. A coarser step reads as a spinner
        // nicety and lands as validation: this field exists to be tuned to
        // the conversion rate that actually emerged, so "43" is the whole
        // point of typing in it - and the browser called it invalid ("the
        // two nearest valid values are 40 and 45") about a number the app
        // then stored exactly as typed. Same trade the deal form's
        // confidence percent already makes.
        type: 'number', min: '0', max: '100', step: '1', value: String(pct),
        'aria-label': `${s.label}赢单概率（百分比）`,
        onchange: async () => {
          const v = clamp(Math.round(Number(prob.value) || 0), 0, 100);
          prob.value = String(v);
          await store.updateSettings({
            stageProbabilities: { ...store.settings.stageProbabilities, [s.id]: v / 100 },
          }).catch(() => toast('保存失败，请检查网络连接', { icon: 'wifiOff' }));
        },
      });

      const move = (dir) => el(`button.icon-btn.stage-move.stage-move-${dir > 0 ? 'down' : 'up'}`, {
        type: 'button',
        html: icon(dir > 0 ? 'chevD' : 'chevU', 17, 2.2),
        'aria-label': `将「${s.label}」${dir > 0 ? '后移' : '前移'}`,
        disabled: dir > 0 ? i === open.length - 1 : i === 0,
        onclick: () => {
          const list = currentOpen();
          [list[i], list[i + dir]] = [list[i + dir], list[i]];
          // A stage that has just arrived at an end of the funnel has this
          // arrow disabled in its rebuilt row, so the keyboard falls back
          // to the one still pointing somewhere.
          saveStages(list, {
            focus: {
              id: s.id,
              control: `.stage-move-${dir > 0 ? 'down' : 'up'}`,
              orElse: [`.stage-move-${dir > 0 ? 'up' : 'down'}`],
            },
          });
        },
      });

      const remove = el('button.icon-btn.stage-remove', {
        type: 'button',
        html: icon('trash', 16, 2),
        'aria-label': `移除阶段 ${s.label}`,
        disabled: open.length <= 1,
        title: open.length <= 1 ? '销售漏斗至少需要保留一个进行中阶段' : null,
        onclick: async () => {
          const held = store.deals.filter((d) => d.stage === s.id);
          const targets = open.filter((o) => o.id !== s.id);
          let remap = {};
          if (held.length) {
            const to = await askReassign(s, held.length, targets);
            if (!to) return;
            remap = { [s.id]: to };
          } else {
            const ok = await confirmDialog({
              title: `移除「${s.label}」？`,
              message: '当前没有商机处于该阶段，不会影响现有数据。您随时可以重新添加。',
              confirmLabel: '移除阶段',
            });
            if (!ok) return;
          }
          await saveStages(targets, {
            remap,
            message: (moved) => moved
              ? `已移除「${s.label}」· ${moved} 个商机已迁移`
              : `已移除「${s.label}」`,
          });
        },
      });

      stageRows.append(el('div.stage-edit-row', {
        dataset: { stageId: s.id },
        style: stageRampStyle(s.id),
      },
        el('span.stage-dot.stage-edit-dot', { 'aria-hidden': 'true' }),
        name,
        el('div.stage-edit-controls', {},
          el('span.stage-prob-field', {}, prob, el('span.prob-unit', { 'aria-hidden': 'true' }, '%')),
          move(-1),
          move(1),
          remove
        )
      ));
    });

    /* Won and Lost are the funnel's terminals: shown, never editable. */
    stageRows.append(el('div.stage-edit-row.static', {},
      stageBadge('won'), el('div.grow'), el('span.prob-unit', {}, '100%')
    ));
    stageRows.append(el('div.stage-edit-row.static', {},
      stageBadge('lost'), el('div.grow'), el('span.prob-unit', {}, '0%')
    ));

    const atCap = open.length >= MAX_OPEN_STAGES;
    stageRows.append(el('div.stage-edit-actions', {},
      el('button.btn.btn-ghost.btn-sm.btn-dashed', {
        type: 'button',
        html: icon('plus', 14, 2.2),
        disabled: atCap,
        title: atCap ? `最多支持 ${MAX_OPEN_STAGES} 个进行中阶段` : null,
        onclick: () => {
          const list = currentOpen();
          const label = '新阶段';
          const id = makeStageId(label, new Set(list.map((x) => x.id)));
          list.push({ id, label, probability: 0.5 });
          // Land the caret in the new name so it can be typed over at once.
          saveStages(list, { focus: { id, control: '.stage-name-input', select: true } });
        },
      }, ' 添加阶段'),
      el('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        html: icon('reset', 14, 2),
        onclick: async () => {
          const ok = await confirmDialog({
            title: '重置销售阶段？',
            message: '将恢复默认漏斗阶段（初步接触、需求确认、方案报价、商务谈判）及默认赢单概率。处于已删除阶段的商机将移至第一个阶段。',
            confirmLabel: '重置阶段',
            danger: false,
          });
          if (!ok) return;
          await store.updateSettings({ stageProbabilities: {} }).catch(() => {});
          await saveStages(null, { message: '已重置为默认销售阶段' });
        },
      }, ' 恢复默认')
    ));

    if (focus) {
      const row = stageRows.querySelector(`[data-stage-id="${CSS.escape(focus.id)}"]`);
      // First control that is actually there and actually takes focus:
      // handing the keyboard to a disabled button hands it to the body.
      const target = [focus.control, ...(focus.orElse || [])]
        .map((sel) => row?.querySelector(sel))
        .find((node) => node && !node.disabled);
      if (target) {
        target.focus();
        if (focus.select) target.select?.();
      }
    }
  }
  renderStageRows();

  /* ----- custom fields ----------
     Definitions live in settings, values on the records (lib/fields.js).
     One record type is edited at a time, because a founder adds a field
     while thinking about one kind of record. */
  let fieldKind = CUSTOM_KINDS[0].key;
  const fieldKindGroup = el('div.seg-group', { role: 'group', 'aria-label': '选择记录类型' });
  const fieldRows = el('div.stage-edit-list.field-edit-list');

  /** The current definitions as a fresh, mutable copy. */
  const currentFields = () => store.customFields(fieldKind)
    .map((f) => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) }));

  /** Records of the kind being edited - what a type change has to convert. */
  const fieldRecords = () => store[fieldKind] || [];

  /** How many records hold a value for a field. */
  const valueCount = (field) =>
    fieldRecords().filter((r) => !isBlankValue(r.custom?.[field.id])).length;

  async function saveFields(list, { focus = null, message = null } = {}) {
    try {
      const result = await store.setCustomFields(fieldKind, list);
      renderFieldRows(focus);
      if (message) toast(typeof message === 'function' ? message(result) : message);
    } catch (err) {
      renderFieldRows(focus);
      // The store refuses a type change it can't make without losing a
      // value; anything else is the connection.
      toast(err.message === 'custom-field-type'
        ? '部分记录中的值无法转换为该字段类型'
        : '保存失败，请检查网络连接',
      { icon: err.message === 'custom-field-type' ? 'alert' : 'wifiOff' });
    }
  }

  function renderFieldKinds() {
    clear(fieldKindGroup);
    for (const kind of CUSTOM_KINDS) {
      const on = kind.key === fieldKind;
      fieldKindGroup.append(el('button.seg', {
        type: 'button',
        className: `seg${on ? ' active' : ''}`,
        'aria-pressed': String(on),
        dataset: { focusKey: `field-kind-${kind.key}` },
        onclick: () => {
          if (on) return;
          fieldKind = kind.key;
          renderFieldKinds();
          renderFieldRows();
        },
      }, kind.label));
    }
  }

  function renderFieldRows(focus = null) {
    clear(fieldRows);
    const fields = currentFields();
    const kind = CUSTOM_KINDS.find((k) => k.key === fieldKind);

    fields.forEach((field, i) => {
      const name = el('input.input.field-name-input', {
        type: 'text', value: field.name, maxlength: MAX_FIELD_NAME, autocomplete: 'off',
        'aria-label': `第 ${i + 1} 个字段名称`,
        onchange: () => {
          const label = name.value.trim();
          if (!label || label === field.name) { name.value = field.name; return; }
          const list = currentFields();
          list[i].name = label;
          saveFields(list, { focus: { id: field.id, control: '.field-name-input' } });
        },
      });

      const type = el('select.select.field-type-select', {
        'aria-label': `${field.name} 字段类型`,
        onchange: async () => {
          const next = type.value;
          if (next === field.type) return;
          const report = retypeReport(fieldRecords(), field, next);
          if (report.blocked.length) {
            // Refuse rather than drop what people typed. The count is the
            // useful part: it says how much work fixing it would be.
            type.value = field.type;
            const n = report.blocked.length;
            await confirmDialog({
              title: `无法将“${field.name}”更改为${fieldTypeInfo(next).label}类型`,
              message: `有 ${n} 条${kind.label}记录的值无法识别为${fieldTypeInfo(next).noun}，直接更改会丢失这些数据。请先清空或修正这些记录中的值。`,
              confirmLabel: '知道了',
              danger: false,
              cancelLabel: null,
            });
            return;
          }
          if (report.total) {
            const ok = await confirmDialog({
              title: `将“${field.name}”更改为${fieldTypeInfo(next).label}类型？`,
              message: `将有 ${report.total} 条已保存的记录值随之转换。`,
              confirmLabel: '确认更改',
              danger: false,
            });
            if (!ok) { type.value = field.type; return; }
          }
          const list = currentFields();
          list[i].type = next;
          if (hasOptions(next)) list[i].options = list[i].options || [];
          else delete list[i].options;
          saveFields(list, { focus: { id: field.id, control: '.field-type-select' } });
        },
      }, FIELD_TYPES.map((t) =>
        el('option', { value: t.value, selected: t.value === field.type }, t.label)));

      const move = (dir) => el(`button.icon-btn.stage-move.stage-move-${dir > 0 ? 'down' : 'up'}`, {
        type: 'button',
        html: icon(dir > 0 ? 'chevD' : 'chevU', 17, 2.2),
        'aria-label': `将 ${field.name} ${dir > 0 ? '下移' : '上移'}`,
        disabled: dir > 0 ? i === fields.length - 1 : i === 0,
        onclick: () => {
          const list = currentFields();
          [list[i], list[i + dir]] = [list[i + dir], list[i]];
          saveFields(list, {
            focus: {
              id: field.id,
              control: `.stage-move-${dir > 0 ? 'down' : 'up'}`,
              orElse: [`.stage-move-${dir > 0 ? 'up' : 'down'}`],
            },
          });
        },
      });

      const remove = el('button.icon-btn.stage-remove', {
        type: 'button',
        html: icon('trash', 16, 2),
        'aria-label': `删除字段 ${field.name}`,
        onclick: async () => {
          const n = valueCount(field);
          const ok = await confirmDialog({
            title: `删除字段“${field.name}”？`,
            message: n
              ? `有 ${n} 条${kind.label}记录在该字段存有数据，删除字段后这些数据也将一并移除且不可恢复。`
              : '目前没有记录使用该字段，删除不会影响其他数据。您随时可以重新添加。',
            confirmLabel: '删除字段',
          });
          if (!ok) return;
          await saveFields(fields.filter((f) => f.id !== field.id), {
            message: (result) => (result.removed
              ? `已删除“${field.name}” · 同时清除了 ${result.removed} 条字段值`
              : `已删除“${field.name}”`),
          });
        },
      });

      const optionsInput = hasOptions(field.type) && el('input.input.field-options-input', {
        type: 'text', value: (field.options || []).join(', '), autocomplete: 'off',
        placeholder: '例如：高意向, 中意向, 待观察',
        'aria-label': `${field.name} 的选项列表（英文逗号分隔）`,
        onchange: () => {
          const list = currentFields();
          list[i].options = optionsInput.value.split(',')
            .map((o) => o.trim().slice(0, MAX_OPTION_LENGTH))
            .filter(Boolean)
            .slice(0, MAX_FIELD_OPTIONS);
          saveFields(list, { focus: { id: field.id, control: '.field-options-input' } });
        },
      });

      const n = valueCount(field);
      fieldRows.append(el('div.stage-edit-row.field-edit-row', { dataset: { fieldId: field.id } },
        el('div.field-edit-main', {},
          name,
          el('div.select-wrap.field-type-wrap', {}, type)
        ),
        el('div.stage-edit-controls', {}, move(-1), move(1), remove),
        optionsInput && el('div.field-edit-options', {},
          optionsInput,
          el('span.field-hint', {}, '多个选项请用英文逗号分隔。')
        ),
        n > 0 && el('span.field-edit-note', {},
          `${n} 条${kind.label}已填写该字段`)
      ));
    });

    if (!fields.length) {
      fieldRows.append(el('p.card-empty', {},
        `${kind.label}暂无自定义字段。您可以添加业务所需的额外字段，来补充内置字段未覆盖的信息。`));
    }

    const atCap = fields.length >= MAX_CUSTOM_FIELDS;
    fieldRows.append(el('div.stage-edit-actions', {},
      el('button.btn.btn-ghost.btn-sm.btn-dashed', {
        type: 'button',
        html: icon('plus', 14, 2.2),
        disabled: atCap,
        title: atCap ? `每种记录类型最多支持 ${MAX_CUSTOM_FIELDS} 个自定义字段` : null,
        onclick: () => {
          const field = blankField(new Set(fields.map((f) => f.id)));
          // Land the caret in the new name so it can be typed over at once.
          saveFields([...fields, field], {
            focus: { id: field.id, control: '.field-name-input', select: true },
          });
        },
      }, ' 添加字段')
    ));

    if (focus) {
      const row = fieldRows.querySelector(`[data-field-id="${CSS.escape(focus.id)}"]`);
      const target = [focus.control, ...(focus.orElse || [])]
        .map((sel) => row?.querySelector(sel))
        .find((node) => node && !node.disabled);
      if (target) {
        target.focus();
        if (focus.select) target.select?.();
      }
    }
  }
  renderFieldKinds();
  renderFieldRows();

  /* ----- reminders ----- */
  const notifyRow = el('div.switch-slot');
  function renderNotify() {
    // The row is rebuilt after every toggle; a keyboard user's focus has
    // to land back on the switch or Tab restarts from the top of the page.
    const hadFocus = notifyRow.contains(document.activeElement);
    clear(notifyRow);
    const permission = notificationPermission();
    const blocked = permission === 'denied';
    const unsupported = permission === 'unsupported';
    const on = !!store.settings.notifications && permission === 'granted';

    const toggle = el('button.switch', {
      type: 'button',
      role: 'switch',
      id: 'notify-switch',
      'aria-checked': String(on),
      className: `switch${on ? ' on' : ''}`,
      disabled: blocked || unsupported,
      onclick: async () => {
        if (on) {
          try {
            await store.updateSettings({ notifications: false });
          } catch {
            toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          }
          renderNotify();
          return;
        }
        const result = await requestNotifications();
        if (result !== 'granted') {
          renderNotify();
          toast(result === 'denied'
            ? '您的浏览器已拦截本站的通知权限'
            : '未能开启桌面通知', { icon: 'alert' });
          return;
        }
        // The success message is reserved for a save that actually
        // persisted - a failed write here would quietly re-flip the
        // toggle on the next visit.
        try {
          await store.updateSettings({ notifications: true });
        } catch {
          renderNotify();
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        renderNotify();
        toast('提醒已开启，应用打开期间将按时向您推送提醒', { icon: 'check' });
      },
    }, el('span.switch-knob', { 'aria-hidden': 'true' }));

    notifyRow.append(el('div.switch-row', {},
      el('div.grow.min0', {},
        el('label.title', { for: 'notify-switch' }, '浏览器桌面通知'),
        el('div.sub', {}, unsupported
          ? '当前浏览器不支持桌面通知功能。'
          : blocked
            ? '本站的通知权限已被拦截，请先在浏览器设置中允许通知。'
            : '每天首次打开应用时发送待办摘要，并在定时跟进任务到期时发出提醒。')
      ),
      toggle
    ));
    if (hadFocus && !toggle.disabled) toggle.focus();
  }
  renderNotify();

  /* ----- next-step nudges ----- */
  const nudgeRow = el('div.switch-slot');
  function renderNudges() {
    const hadFocus = nudgeRow.contains(document.activeElement);
    clear(nudgeRow);
    const on = store.settings.nextStepNudges !== false;
    const toggle = el('button.switch', {
      type: 'button',
      role: 'switch',
      id: 'nudge-switch',
      'aria-checked': String(on),
      className: `switch${on ? ' on' : ''}`,
      onclick: async () => {
        try {
          await store.updateSettings({ nextStepNudges: !on });
        } catch {
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        }
        renderNudges();
      },
    }, el('span.switch-knob', { 'aria-hidden': 'true' }));
    nudgeRow.append(el('div.switch-row', {},
      el('div.grow.min0', {},
        el('label.title', { for: 'nudge-switch' }, '下一步跟进提示'),
        el('div.sub', {}, '当您完成跟进任务、记录动态或推进商机阶段后，若该客户暂无后续计划，系统会主动提示安排下一步。')
      ),
      toggle
    ));
    if (hadFocus) toggle.focus();
  }
  renderNudges();

  /* ----- AI assist -----
     Opt-out, and only where the platform offers it. The copy says plainly
     what leaves the user's cloud, because "your data stays in your Puter
     cloud" is the promise this feature has to keep honest. */
  const aiRow = el('div.switch-slot');
  function renderAI() {
    const hadFocus = aiRow.contains(document.activeElement);
    clear(aiRow);
    const available = aiAvailable();
    const on = available && store.settings.aiAssist !== false;
    const toggle = el('button.switch', {
      type: 'button',
      role: 'switch',
      id: 'ai-switch',
      'aria-checked': String(on),
      className: `switch${on ? ' on' : ''}`,
      disabled: !available,
      onclick: async () => {
        try {
          await store.updateSettings({ aiAssist: !on });
        } catch {
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        }
        renderAI();
      },
    }, el('span.switch-knob', { 'aria-hidden': 'true' }));

    aiRow.append(el('div.switch-row', {},
      el('div.grow.min0', {},
        el('label.title', { for: 'ai-switch' }, 'AI 智能辅助'),
        el('div.sub', {}, available
          ? '提供三项快捷功能：从粘贴文本自动识别填充线索/公司信息、AI 起草邮件正文、AI 速览长历史动态。所有操作均由您主动点击触发，生成内容可供编辑，不会自动保存。'
          : '当前本地会话暂不支持 AI 引擎，相关辅助按钮已隐藏。')
      ),
      toggle
    ));
    if (available) {
      aiRow.append(el('p.settings-note.mt-sm', {},
        '仅在您主动点击辅助按钮时，当前这一条记录的必要上下文才会发送至本地 AI 引擎处理。关闭此开关后，应用将完全不会调用任何模型。'));
    }
    if (hadFocus && !toggle.disabled) toggle.focus();
  }
  renderAI();

  /* ----- attention thresholds ----- */

  /** A days field that saves itself; 0 means "never flag". */
  function daysField(id, label, key, fallback, hint) {
    const input = el('input.input.prob-input', {
      id, type: 'number', min: '0', max: '365', step: '1',
      value: String(store.settings[key] ?? fallback),
      onchange: async () => {
        const v = clamp(Math.round(Number(input.value) || 0), 0, 365);
        input.value = String(v);
        await store.updateSettings({ [key]: v })
          .catch(() => toast('保存失败，请检查网络连接', { icon: 'wifiOff' }));
      },
    });
    settingsFields.push(() => { input.value = String(store.settings[key] ?? fallback); });
    return el('div.threshold-field', {},
      el('label.field-label.grow', { for: id }, label),
      input,
      el('span.prob-unit', {}, '天'),
      el('span.field-hint', {}, hint)
    );
  }

  /* ----- monthly revenue goal ----- */
  const goalCurrency = el('span.goal-currency', {}, store.settings.currency);
  const goalInput = el('input.input.goal-input', {
    // Whole currency units, for the same reason the stage percent above
    // takes them: a goal of 12,345 is saved as 12,345, and a step of 100
    // only made the control call it invalid.
    type: 'number', min: '0', step: '1', inputmode: 'decimal',
    value: store.settings.revenueGoal ? String(store.settings.revenueGoal) : '',
    placeholder: '0',
    'aria-label': `月度营收目标（${store.settings.currency}）`,
    onchange: async () => {
      const v = Math.max(0, Math.round(Number(goalInput.value) || 0));
      goalInput.value = v ? String(v) : '';
      try {
        await store.updateSettings({ revenueGoal: v });
      } catch {
        toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
        return;
      }
      toast(v ? `月度目标已设为 ${formatMoney(v, store.settings.currency)}` : '月度目标已清除');
    },
  });

  /* ----- weekly touch target -----
     The leading number beside the lagging one: revenue is what happened,
     touches are what you can still do something about today. One overall
     figure, or per type for a founder who runs a specific cadence. */
  const touchInputs = [];

  /** A whole-count field that saves itself. `key` is 'all' or a type id. */
  function touchInput(key) {
    const id = `touch-${key}`;
    const input = el('input.input.prob-input.touch-input', {
      id, type: 'number', min: '0', max: '999', step: '1', inputmode: 'numeric',
      value: normalizeTouchTargets(store.settings.touchTargets)[key] || '',
      placeholder: '0',
      onchange: async () => {
        const next = normalizeTouchTargets(store.settings.touchTargets);
        next[key] = clamp(Math.round(Number(input.value) || 0), 0, 999);
        input.value = next[key] || '';
        try {
          await store.updateSettings({ touchTargets: next });
        } catch {
          toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          return;
        }
        syncTouchHint();
      },
    });
    touchInputs.push(() => {
      input.value = normalizeTouchTargets(store.settings.touchTargets)[key] || '';
    });
    return { id, input };
  }

  /** The overall target: a threshold row like the attention ones. */
  function touchTotalField() {
    const { id, input } = touchInput('all');
    return el('div.threshold-field', {},
      el('label.field-label.grow', { for: id }, '任意类型触达总数'),
      input,
      el('span.prob-unit', {}, '次/周')
    );
  }

  /* Per type, side by side: four stacked rows of zeroes made an optional
     setting look like the main event. */
  function touchTypeFields() {
    return el('div.touch-types', {}, ACTIVITY_TYPES.map((t) => {
      const { id, input } = touchInput(t.value);
      return el('div.touch-type', {},
        el('label.field-label', { for: id }, `${t.label}`),
        input
      );
    }));
  }

  const touchHint = el('p.settings-note.mt-sm');
  function syncTouchHint() {
    const total = touchTarget(store.settings.touchTargets);
    const targets = normalizeTouchTargets(store.settings.touchTargets);
    const perType = ACTIVITY_TYPES.filter((t) => targets[t.value] > 0)
      .map((t) => `${targets[t.value]} 次${t.label}`);
    touchHint.textContent = total
      ? `每周目标：${total} 次跟进触达`
        + (perType.length ? ` · ${perType.join('、')}` : '')
        + (targets.all && perType.length ? '（以总目标数为准）' : '')
      : '未设置目标。设置后将在“首页概览”和“动态记录”中显示本周进度。';
  }
  syncTouchHint();
  touchInputs.push(syncTouchHint);

  function syncCurrencyLabels() {
    goalCurrency.textContent = store.settings.currency;
    goalInput.setAttribute('aria-label', `月度营收目标（${store.settings.currency}）`);
  }

  settingsFields.push(() => {
    goalInput.value = store.settings.revenueGoal ? String(store.settings.revenueGoal) : '';
  });

  /**
   * Put every settings-backed control back in step. An import or a snapshot
   * restore swaps the whole settings object, so the page has to re-read it
   * or it shows the previous account's thresholds until the next reload.
   */
  function syncSettingsUI() {
    applyTheme(store.settings.theme || 'system');
    renderThemes();
    renderStageRows();
    renderFieldKinds();
    renderFieldRows();
    renderNotify();
    renderNudges();
    renderAI();
    currencySelect.value = store.settings.currency;
    syncCurrencyLabels();
    for (const sync of settingsFields) sync();
    for (const sync of touchInputs) sync();
    renderTemplates();
    renderPlaybooks();
    renderTags();
    renderTrash();
    renderBackup();
  }

  /**
   * Rebuild a list and hand the keyboard back, the way renderNotify and
   * renderTrash already do for theirs. Renaming a tag or deleting a
   * template throws the whole list away and builds it again, which left
   * focus on the body - so the next Tab restarted at the top of a page
   * this long.
   *
   * The control is found again by the accessible name it still carries.
   * A rename changes that name, so callers can pass the one it becomes;
   * when the row is gone for good the list's first control takes the
   * keyboard rather than nothing at all. Focus that had already left the
   * list is left where the user put it.
   */
  function refocusList(list, render, renamedTo = null) {
    const label = list.contains(document.activeElement)
      ? document.activeElement.getAttribute('aria-label')
      : null;
    render();
    if (label === null) return;
    const byLabel = (name) => (name ? list.querySelector(`[aria-label=${CSS.escape(name)}]`) : null);
    (byLabel(label) || byLabel(renamedTo) || list.querySelector('input, button'))?.focus();
  }

  /* ----- email templates ----- */
  const templatesList = el('div');
  const renderTemplates = () => refocusList(templatesList, buildTemplates);
  function buildTemplates() {
    clear(templatesList);
    if (!store.templates.length) {
      templatesList.append(el('p.card-empty', {},
        '把常用的开发信、会议纪要或回访邮件保存为模板，发送时会自动填入客户与商机信息。'));
      return;
    }
    templatesList.append(el('div.settings-list', {},
      [...store.templates].sort((a, b) => a.name.localeCompare(b.name)).map((t) =>
        el('div.settings-row.static', {},
          el('span.row-ic', { html: icon('mail', 20, 1.8) }),
          el('div.grow.min0', {},
            el('div.title', {}, t.name || '未命名模板'),
            t.subject && el('div.sub', {}, t.subject)
          ),
          el('button.icon-btn', {
            html: icon('pencil', 16, 2),
            'aria-label': `编辑模板 ${t.name}`,
            onclick: () => openTemplateForm(t, { onSaved: renderTemplates }),
          }),
          el('button.icon-btn', {
            html: icon('trash', 16, 2),
            'aria-label': `删除模板 ${t.name}`,
            onclick: async () => {
              const ok = await confirmDialog({
                title: `删除“${t.name}”？`,
                message: '模板将移至“最近删除”保留 30 天，已记录的邮件动态不受影响。',
              });
              if (!ok) return;
              try {
                deletedToast('模板已删除', await store.deleteTemplate(t.id));
              } catch {
                toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
              }
              renderTemplates();
            },
          })
        ))));
  }
  renderTemplates();

  /* ----- playbooks -----
     The follow-up cadence a founder runs every time, saved once. */
  const playbooksList = el('div');
  const newPlaybookBtn = el('button.btn.btn-ghost.btn-sm', {
    html: icon('plus', 14, 2.2),
    onclick: () => openPlaybookForm(null, { onSaved: renderPlaybooks }),
  }, ' 新建');
  const renderPlaybooks = () => refocusList(playbooksList, buildPlaybooks);
  function buildPlaybooks() {
    clear(playbooksList);
    const books = store.playbooks();
    // The cap is reached by adding one, so the button has to answer for
    // itself on every render rather than at page build time.
    newPlaybookBtn.disabled = books.length >= MAX_PLAYBOOKS;
    newPlaybookBtn.title = newPlaybookBtn.disabled
      ? `最多支持 ${MAX_PLAYBOOKS} 个跟进流程` : null;
    if (!books.length) {
      playbooksList.append(el('p.card-empty', {},
        '暂无跟进流程。将常用的销售跟进节奏保存为标准流程（如：演示当天发纪要、3 天后跟进、2 周后回访），即可在客户或商机页一键生成整套待办。'));
      return;
    }
    const stages = store.stages();
    playbooksList.append(el('div.settings-list', {}, books.map((book) => {
      const stage = book.trigger && stages.find((s) => s.id === book.trigger);
      return el('div.settings-row.static', {},
        el('span.row-ic', { html: icon('listChecks', 20, 1.8) }),
        el('div.grow.min0', {},
          el('div.title', {}, book.name),
          el('div.sub', {}, playbookSummary(book)
            + (stage ? ` · 进入「${stage.label}」时提示` : ''))
        ),
        el('button.icon-btn', {
          html: icon('pencil', 16, 2),
          'aria-label': `编辑流程 ${book.name}`,
          onclick: () => openPlaybookForm(book, { onSaved: renderPlaybooks }),
        })
      );
    })));
  }
  renderPlaybooks();

  /* ----- tags ----- */
  const tagsList = el('div');
  const renderTags = (renamedTo = null) =>
    refocusList(tagsList, buildTags, renamedTo && `重命名标签 ${renamedTo}`);
  function buildTags() {
    clear(tagsList);
    const all = store.allTags();
    if (!all.length) {
      tagsList.append(el('p.card-empty', {},
        '暂无标签。在线索、公司或商机上添加标签后，可在此统一重命名或清理。'));
      return;
    }
    tagsList.append(el('div.settings-list', {}, all.map((t) => {
      const name = el('input.input.tag-name-input', {
        type: 'text', value: t.name, maxlength: 40, autocomplete: 'off',
        'aria-label': `重命名标签 ${t.name}`,
        onchange: async () => {
          const next = name.value.trim();
          if (!next || next === t.name) { name.value = t.name; return; }
          try {
            const n = await store.renameTag(t.name, next);
            toast(`已更新 ${n} 条记录上的标签`);
          } catch {
            toast('保存失败，请检查网络连接', { icon: 'wifiOff' });
          }
          renderTags(next);
        },
      });
      return el('div.settings-row.static.tag-manage-row', {},
        el('span.row-ic', { html: icon('tag', 18, 2) }),
        el('div.grow.min0', {},
          name,
          el('div.sub', {}, `${t.count} 条记录`)
        ),
        el('button.icon-btn', {
          html: icon('trash', 16, 2),
          'aria-label': `删除标签 ${t.name}`,
          onclick: async () => {
            const ok = await confirmDialog({
              title: `删除标签“${t.name}”？`,
              message: `将从 ${t.count} 条记录中移除该标签，记录本身的数据不受影响。`,
              confirmLabel: '删除标签',
            });
            if (!ok) return;
            try {
              await store.deleteTag(t.name);
              toast('标签已删除', { icon: 'trash' });
            } catch {
              toast('删除失败，请检查网络连接', { icon: 'wifiOff' });
            }
            renderTags();
          },
        })
      );
    })));
  }
  renderTags();

  /* ----- data ----- */

  /** Undo the last bulk replace by swapping the snapshot back in. */
  async function undoBulk() {
    try {
      await store.restoreBackup();
      syncSettingsUI();
      toast('已恢复之前的数据', { icon: 'undo' });
    } catch {
      toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  function exportData() {
    downloadFile(`crm-export-${todayISO()}.json`,
      JSON.stringify(store.exportAll(), null, 2), 'application/json');
    toast('导出文件已下载', { icon: 'fileDown' });
  }

  function importData() {
    pickFile('application/json,.json', async (file) => {
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        toast('该文件不是有效的 JSON 格式', { icon: 'alert' });
        return;
      }
      const ok = await confirmDialog({
        title: '覆盖当前所有数据？',
        message: '导入将使用文件中的内容替换当前所有线索、企业客户、商机、跟进任务与动态记录。导入前会自动保留一份当前数据快照，支持随时撤销恢复。',
        confirmLabel: '导入并覆盖',
      });
      if (!ok) return;
      const hadData = store.hasData();
      try {
        await store.importAll(data);
        // The file's settings replace the current ones; reflect them in
        // the app and this view now rather than on the next full reload.
        syncSettingsUI();
        // The snapshot taken inside importAll makes this reversible.
        toast('导入完成', {
          icon: 'fileUp',
          action: hadData && { label: '撤销', onClick: undoBulk },
        });
      } catch (err) {
        console.error(err);
        toast(err.message === '不是有效的 CRM 导出文件'
          ? '该文件不是有效的 CRM 导出文件' : '导入失败，请检查网络连接', { icon: 'alert' });
      }
    });
  }

  async function loadSample() {
    const ok = await confirmDialog({
      title: '加载示例数据？',
      message: '当前数据将被替换为一套可供体验的演示数据。替换前会自动保留当前数据快照，您可以随时恢复。',
      confirmLabel: '加载示例数据',
      danger: store.contacts.length > 0 || store.deals.length > 0,
    });
    if (!ok) return;
    const hadData = store.hasData();
    try {
      await store.importAll(sampleDataset(store), { reason: 'sample' });
      syncSettingsUI();
      toast('示例数据已加载', {
        icon: 'sparkle',
        action: hadData && { label: '撤销', onClick: undoBulk },
      });
    } catch {
      toast('加载示例数据失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  async function eraseAll() {
    const ok = await confirmDialog({
      title: '清空所有数据？',
      message: '此操作将清除当前本地账户中的所有线索、企业客户、商机、跟进任务与动态记录。系统会保留一份快照供您在此页面撤销恢复。',
      confirmLabel: '全部清空',
    });
    if (!ok) return;
    const hadData = store.hasData();
    try {
      await store.importAll({
        app: 'crm', version: 1,
        settings: { ...store.settings, onboarded: false, sampleData: false },
        companies: [], contacts: [], deals: [], activities: [], tasks: [],
      }, { reason: 'erase' });
      await store.emptyTrash();
      syncSettingsUI();
      toast('所有数据已清空', {
        icon: 'trash',
        action: hadData && { label: '撤销', onClick: undoBulk },
      });
      location.hash = '#/';
    } catch {
      toast('清空失败，请检查网络连接', { icon: 'wifiOff' });
    }
  }

  /* ----- what hasn't reached the cloud yet -----
     The outbox keeps offline writes; this says whether it is holding any,
     because "saved" should never be a guess. */
  const syncRow = el('div');
  /* One settle of the outbox emits more than once - a failed write marks
     the connection down and then reports the new queue length - so two of
     these can be in flight at a time. Reading the queue is a round trip to
     IndexedDB, and clearing before that await let both renders clear an
     empty row and then both append, listing every pending write twice.
     Clear after the read instead, and let the newest render win. */
  let syncRenderId = 0;
  async function renderSync() {
    const id = ++syncRenderId;
    const pending = await store.pendingWrites().catch(() => []);
    if (id !== syncRenderId) return;
    clear(syncRow);
    const conflicts = pending.filter((row) => row.conflict);
    if (!pending.length) {
      syncRow.append(el('p.card-empty', {},
        store.offline.offline
          ? '当前处于离线模式。之前的更改已保存在存储中，您现在做的修改会暂存本地并在恢复连接后自动同步。'
          : '所有数据均已保存在本地存储中。离线期间的修改会暂存于此，待连接恢复后同步。'));
      return;
    }
    syncRow.append(el('div.settings-list', {},
      pending.map((row) => el('div.settings-row.static', {},
        el('span.row-ic', { html: icon(row.conflict ? 'alert' : 'wifiOff', 20, 1.8) }),
        el('div.grow.min0', {},
          el('div.title', {}, kvLabel(row.key)),
          el('div.sub', {}, row.conflict
            ? '另一处也发生了变更 — 需要您确认'
            : `于 ${timeAgo(row.at)} 保存在此设备`)
        )
      ))
    ),
    el('div.settings-body', {},
      el('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        html: icon(conflicts.length ? 'alert' : 'upload', 14, 2),
        onclick: openOfflineSheet,
      }, conflicts.length ? ' 查看冲突' : ' 立即重试')
    ));
  }
  renderSync();
  const onOffline = () => { renderSync(); };
  store.addEventListener('offline', onOffline);

  /* ----- automatic cloud backups ----- */
  const cloudBackups = el('div');

  async function restoreCloudBackup(b) {
    let data;
    try {
      data = await readBackup(b.path);
    } catch {
      toast('无法读取该备份，请检查网络连接', { icon: 'wifiOff' });
      return;
    }
    const ok = await confirmDialog({
      title: '恢复此备份？',
      message: `将使用 ${formatDate(todayISO(new Date(b.at)), { year: 'always' })} 的备份替换当前所有数据。恢复前会自动保留当前数据快照，支持随时撤销。`,
      confirmLabel: '恢复备份',
    });
    if (!ok) return;
    const hadData = store.hasData();
    try {
      await store.importAll(data, { reason: 'cloud-backup' });
      syncSettingsUI();
      toast('备份已恢复', {
        icon: 'undo',
        action: hadData && { label: '撤销', onClick: undoBulk },
      });
    } catch (err) {
      console.error(err);
      toast(err.message === '不是有效的 CRM 导出文件'
        ? '该文件不是有效的 CRM 备份' : '恢复失败，请检查网络连接', { icon: 'alert' });
    }
  }

  async function backupNow(btn) {
    btn.disabled = true;
    try {
      await writeBackup(store);
      toast('已备份至本地存储', { icon: 'check' });
    } catch {
      toast('备份失败，请检查网络连接', { icon: 'wifiOff' });
    }
    btn.disabled = false;
    renderCloudBackups();
  }

  async function renderCloudBackups() {
    // Reading the folder is a round trip to the user's cloud. This section
    // had an error state and an empty state but nothing for the wait, so on
    // a slow connection it stood blank and read as "no backups" - the one
    // wrong answer to give about the copies that exist to be relied on.
    clear(cloudBackups);
    cloudBackups.append(el('p.card-empty', {}, '正在检查备份目录…'));
    let backups;
    try {
      backups = await listBackups();
    } catch {
      backups = null;
    }
    clear(cloudBackups);
    if (backups === null) {
      cloudBackups.append(el('p.card-empty', {},
        '无法访问备份目录，请检查网络连接。'));
      return;
    }
    if (!backups.length) {
      cloudBackups.append(el('p.card-empty', {},
        '暂无备份。打开应用时会自动创建备份，您也可以立即手动备份。'));
      return;
    }
    cloudBackups.append(
      el('div.settings-body', {},
        el('p.settings-note', {}, `最近一次自动备份：${timeAgo(backups[0].at)}。`)
      ),
      el('div.settings-list', {}, backups.map((b) => el('div.settings-row.static', {},
        el('span.row-ic', { html: icon('fileDown', 20, 1.8) }),
        el('div.grow.min0', {},
          el('div.title', {}, formatDate(todayISO(new Date(b.at)), { year: 'always' })),
          el('div.sub', {}, `${timeAgo(b.at)}${b.size ? ` · ${formatBytes(b.size)}` : ''}`)
        ),
        el('button.icon-btn', {
          html: icon('download', 16, 2),
          'aria-label': `下载 ${timeAgo(b.at)} 的备份`,
          onclick: async () => {
            try {
              const data = await readBackup(b.path);
              downloadFile(b.name, JSON.stringify(data, null, 2), 'application/json');
              toast('备份已下载', { icon: 'fileDown' });
            } catch {
              toast('无法读取该备份，请检查网络连接', { icon: 'wifiOff' });
            }
          },
        }),
        el('button.btn.btn-ghost.btn-sm', {
          html: icon('undo', 14, 2),
          onclick: () => restoreCloudBackup(b),
        }, ' 恢复')
      )))
    );
  }
  renderCloudBackups();

  /* ----- recently deleted ----- */
  const TRASH_KINDS = {
    company: { icon: 'company', label: '企业客户' },
    contact: { icon: 'user', label: '线索' },
    deal: { icon: 'deal', label: '商机' },
    activity: { icon: 'video', label: '动态记录' },
    task: { icon: 'followups', label: '跟进任务' },
    template: { icon: 'mail', label: '邮件模板' },
    attachment: { icon: 'paperclip', label: '附件文件' },
  };

  const trashSection = el('div');
  function renderTrash() {
    // Restoring an entry rebuilds this list under the keyboard user's
    // focus; hand it to the next actionable control rather than the body.
    const hadFocus = trashSection.contains(document.activeElement);
    clear(trashSection);
    if (!store.trash.length) {
      trashSection.append(el('p.card-empty', {},
        '暂无最近删除的记录。删除的记录会在此保留 30 天，到期后永久清除。'));
      return;
    }
    trashSection.append(
      el('div.settings-list', {}, store.trash.map((entry) => {
        const kind = TRASH_KINDS[entry.kind] || { icon: 'inbox', label: '记录' };
        return el('div.settings-row.static', {},
          el('span.row-ic', { html: icon(kind.icon, 20, 1.8) }),
          el('div.grow.min0', {},
            el('div.title', {}, entry.name || '未命名'),
            el('div.sub', {}, `${kind.label} · 删除于 ${timeAgo(entry.at)}`)
          ),
          el('button.btn.btn-ghost.btn-sm', {
            type: 'button',
            html: icon('undo', 14, 2),
            onclick: async () => {
              try {
                await store.restoreTrash(entry.id);
                toast(`${kind.label}已恢复`, { icon: 'undo' });
              } catch {
                toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
              }
              renderTrash();
            },
          }, ' 恢复')
        );
      })),
      el('div.settings-body', {},
        el('button.btn.btn-ghost.btn-sm.btn-danger-ghost', {
          type: 'button',
          html: icon('trash', 14, 2),
          onclick: async () => {
            const n = store.trash.length;
            const ok = await confirmDialog({
              title: '清空回收站？',
              message: `这 ${n} 条已删除的记录将被永久清除，无法恢复。`,
              confirmLabel: '清空回收站',
            });
            if (!ok) return;
            try {
              await store.emptyTrash();
              toast('回收站已清空', { icon: 'trash' });
            } catch {
              toast('清空失败，请检查网络连接', { icon: 'wifiOff' });
            }
            renderTrash();
          },
        }, ' 清空回收站')
      )
    );
    if (hadFocus) trashSection.querySelector('button')?.focus();
  }
  renderTrash();

  /* ----- safety snapshot ----- */
  const backupRow = el('div');
  function renderBackup() {
    clear(backupRow);
    if (!store.backup) return;
    const when = timeAgo(store.backup.at);
    const why = {
      sample: '加载示例数据',
      erase: '清空数据',
      restore: '上次恢复快照',
      wipe: '清除示例数据',
      'cloud-backup': '恢复云端备份',
    }[store.backup.reason] || '上次导入';
    backupRow.append(dataRow('undo', '恢复之前的数据',
      `快照保存于 ${when}（${why}前）`, async () => {
        const ok = await confirmDialog({
          title: '恢复此数据快照？',
          message: `所有数据将回滚至 ${when} 的状态。回滚前会再次保存当前数据快照，方便您随时切回。`,
          confirmLabel: '恢复',
          danger: false,
        });
        if (!ok) return;
        try {
          await store.restoreBackup();
          syncSettingsUI();
          toast('已恢复之前的数据', { icon: 'undo' });
        } catch {
          toast('恢复失败，请检查网络连接', { icon: 'wifiOff' });
        }
      }));
  }

  const dataRow = (name, title, sub, onclick, danger = false) =>
    el(`button.settings-row${danger ? '.danger' : ''}`, { type: 'button', onclick },
      el('span.row-ic', { html: icon(name, 20, 1.8) }),
      el('div.grow', {},
        el('div.title', {}, title),
        el('div.sub', {}, sub)
      ),
      el('span.row-chev', { html: icon('chevR', 18) })
    );

  /* ----- account ----- */
  const username = store.user?.username || '本地用户';
  const accountRows = el('div.settings-list', {},
    el('div.settings-row.static', {},
      el('span.avatar', {}, username.charAt(0).toUpperCase()),
      el('div.grow', {},
        el('div.title', {}, username),
        el('div.sub', {}, '已登录')
      )
    ),
    // Inside Puter's desktop the platform owns the session - no sign-out.
    puter.env !== 'app' && dataRow('logout', '退出登录', '您的数据会安全保存在本地账户中', confirmSignOut)
  );

  renderBackup();

  /* Trash and the snapshot row change from outside this page's own buttons
     - a CSV import writes a new snapshot, a toast Undo restores a trash
     entry - so they follow the store. Only these two: re-rendering the
     input-bearing sections on every save would steal focus mid-edit. */
  const syncPassive = () => {
    renderTrash();
    renderBackup();
    // No inputs in the templates list, so following the store is safe -
    // and a template restored from the trash reappears without a reload.
    renderTemplates();
  };
  store.addEventListener('change', syncPassive);
  root.destroy = () => {
    store.removeEventListener('change', syncPassive);
    store.removeEventListener('offline', onOffline);
  };

  root.append(
    pageHead('系统设置'),
    section('外观与币种', null,
      el('div.settings-body', {},
        el('div.field', {},
          el('label.field-label', {}, '主题模式'),
          themeGroup
        ),
        el('div.field', {},
          el('label.field-label', { for: 'currency-select' }, '结算币种'),
          el('div.select-wrap', {}, Object.assign(currencySelect, { id: 'currency-select' }))
        )
      )
    ),
    section('销售漏斗阶段', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '按销售流程顺序排列的商机阶段。您可以重命名、调整顺序、新增或移除阶段以贴合实际业务。右侧百分比为各阶段的赢单概率，用于计算加权业绩预测。'),
        stageRows
      )
    ),
    section('自定义字段', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '用于记录内置字段以外的业务信息（如席位数、试用期结束日、客户匹配度、推荐人等）。字段会显示在新建/编辑表单与详情页中，其中单选和是/否字段还支持在列表页筛选。'),
        fieldKindGroup,
        fieldRows
      )
    ),
    section('提醒与日历', null,
      el('div.settings-body', {},
        notifyRow,
        nudgeRow,
        el('p.settings-note.mt-sm', {}, '桌面通知仅在浏览器标签页打开时生效。如需在关闭网页后仍能收到提醒，建议将跟进任务导出至系统日历。')
      ),
      el('div.settings-list', {},
        dataRow('calendar', '导出待办日程 (.ics)',
          '包含所有待处理跟进任务与进行中商机的预计成交日，兼容各类日历应用',
          downloadOpenICS)
      )
    ),
    section('AI 智能辅助', null,
      el('div.settings-body', {}, aiRow)
    ),
    section('预警阈值', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '设置看板与首页概览在何时发出提醒。设为 0 表示关闭该项提醒。'),
        daysField('stale-days', '商机停滞超过', 'staleDays', DEFAULT_STALE_DAYS,
          '在看板卡片上标记停滞状态，并在首页列出停滞最久的商机。'),
        daysField('cold-days', '线索未联系超过', 'coldDays', DEFAULT_COLD_DAYS,
          '用于驱动线索列表的“久未联系”筛选与首页提醒卡片。')
      )
    ),
    section('月度营收目标', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '您的月度销售目标。首页概览将展示本月已赢单金额的达标进度（按当月已过天数计算进度条），业绩预测页也会将其绘制为目标参考线。'),
        el('div.goal-field', {},
          goalCurrency,
          Object.assign(goalInput, { id: 'revenue-goal' }),
          el('label.field-hint', { for: 'revenue-goal' }, '每月 · 留空表示不设目标')
        )
      )
    ),
    section('每周跟进目标', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '营收是结果指标，每周跟进触达才是今天就能掌控的行动指标。设置每周计划记录的会议、电话、邮件与备注次数，首页与动态记录页将实时追踪本周进度。'),
        touchTotalField(),
        el('p.field-hint.mt-sm', {}, '或按跟进方式分别设定每周目标（例如：每周电话和会议次数）：'),
        touchTypeFields(),
        touchHint
      )
    ),
    section('邮件模板',
      el('button.btn.btn-ghost.btn-sm', {
        html: icon('plus', 14, 2.2),
        onclick: () => openTemplateForm(null, { onSaved: renderTemplates }),
      }, ' 新建'),
      el('div.settings-body', {},
        el('p.settings-note', {}, '可在商机或线索详情页点击“发邮件”按钮直接调用。支持 {{firstName}}、{{dealValue}} 等变量自动填充客户信息。')
      ),
      templatesList
    ),
    section('标准跟进流程',
      newPlaybookBtn,
      el('div.settings-body', {},
        el('p.settings-note', {}, '将常用的跟进节奏保存为标准流程：在线索或商机页面一键应用即可生成整套定时待办；也可设置为当商机进入特定阶段时自动弹出提示。')
      ),
      playbooksList
    ),
    section('标签管理', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '汇总了线索、公司与商机中使用的全部标签。重命名标签会同步更新所有关联记录；删除标签仅移除该标签本身。')
      ),
      tagsList
    ),
    section('数据管理', null,
      el('div.settings-list', {},
        dataRow('merge', '查重与合并', '检查并合并姓名、邮箱、电话或域名疑似重复的线索与企业客户', openDuplicatesReview),
        dataRow('fileUp', '从 CSV 导入', '从电子表格批量导入线索、企业客户或商机', openCSVImport),
        dataRow('fileDown', '导出为 CSV', '按数据类型分别导出为 CSV 表格文件', openCSVExport),
        dataRow('fileDown', '导出全部数据', '下载包含所有 CRM 数据的 JSON 备份文件', exportData),
        dataRow('fileUp', '从导出文件恢复', '使用之前导出的 JSON 文件覆盖当前数据', importData),
        dataRow('sparkle', '加载示例数据', '生成一套完整的演示数据以探索各项功能', loadSample),
        dataRow('trash', '清空所有数据', '清除当前本地账户下的全部业务数据', eraseAll, true)
      ),
      backupRow
    ),
    section('待同步更改', null,
      el('div.settings-body', {},
        el('p.settings-note', {}, '所有修改会优先保存在当前设备，确保断网时也不会丢失，随后再写入本地存储。尚未完成同步的项目会显示在这里。')
      ),
      syncRow
    ),
    section('本地定期备份',
      (() => {
        const btn = el('button.btn.btn-ghost.btn-sm', {
          html: icon('upload', 14, 2),
        }, ' 立即备份');
        btn.addEventListener('click', () => backupNow(btn));
        return btn;
      })(),
      el('div.settings-body', {},
        el('p.settings-note', {}, '自动在本地存储的 backups 目录中保留滚动备份，防止误操作或批量修改造成数据损失。过期旧备份会自动清理。'),
        daysField('backup-days', '自动备份间隔', 'autoBackupDays', 7,
          '每次打开应用时检查。设为 0 表示关闭自动备份。')
      ),
      cloudBackups
    ),
    section('最近删除', null, trashSection),
    section('账户信息', null, accountRows)
  );

  return root;
}
